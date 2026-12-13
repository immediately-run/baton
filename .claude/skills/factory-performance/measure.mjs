#!/usr/bin/env node
// Measure the factory over one or two windows. Reads only: Baton's ticket histories, GitHub's PRs
// and git. See SKILL.md for what it can and cannot show.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fixKind, median, tally } from './analyse.mjs';

const USAGE = `measure.mjs --from TIME [--split TIME] [--to TIME] [-i KEY] [--cli PATH] [--repo ID]
  [--tickets B-1,B-2] [--log-ref REF] [--json]
TIME is ISO (2026-12-01T08:36; local time unless it ends in Z) or a span back from now (24h, 7d).
--split compares the window before it with the window after. Without --tickets, every ticket with a
claude/<ID>-* branch whose PR was updated since --from is read.`;
const { values: a } = parseArgs({ options: {
  from: { type: 'string' }, to: { type: 'string' }, split: { type: 'string' }, i: { type: 'string', short: 'i' },
  cli: { type: 'string', default: 'baton' }, repo: { type: 'string', default: 'baton' }, tickets: { type: 'string' },
  'log-ref': { type: 'string', default: 'origin/main' }, json: { type: 'boolean' }, help: { type: 'boolean' },
} });
if (a.help || !a.from) { console.log(USAGE); process.exit(a.help ? 0 : 2); }

process.on('uncaughtException', (e) => { console.error(`measure: ${e.message}`); process.exit(2); });
const now = Date.now();
function time(s) {
  const span = /^(\d+)([hd])$/.exec(s);
  const t = span ? now - Number(span[1]) * (span[2] === 'h' ? 3_600_000 : 86_400_000) : Date.parse(s);
  if (Number.isNaN(t)) throw new Error(`not a time: ${s}`);
  return t;
}
const from = time(a.from), to = a.to ? time(a.to) : now, split = a.split ? time(a.split) : null;
if (!(from < to) || (split !== null && !(from < split && split < to))) throw new Error('--from < --split < --to, please');
const windows = split === null ? [{ name: 'window', from, to }] : [{ name: 'before', from, to: split }, { name: 'after', from: split, to }];

const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
const tryRun = (cmd, args) => { try { return run(cmd, args); } catch { return null; } };

// Ticket PRs: GitHub's list, by the branch name Baton gives a ticket's work.
const day = new Date(from).toISOString().slice(0, 10);
const prs = JSON.parse(run('gh', ['pr', 'list', '--state', 'all', '--limit', '500', '--search', `updated:>=${day}`, '--json', 'number,headRefName,createdAt,mergedAt']));
const ticketOf = (b) => /^claude\/([A-Z]{1,8}-\d+)-/.exec(b)?.[1] ?? null;
const ids = a.tickets ? a.tickets.split(',') : [...new Set(prs.map((p) => ticketOf(p.headRefName)).filter(Boolean))];
for (const id of ids) if (!/^[A-Z]{1,8}-\d+$/.test(id)) throw new Error(`not a ticket id: ${id}`);

const histories = [], unread = [];
for (const ticket of ids) {
  const rows = [];
  let before = null, ok = true;
  for (let page = 0; page < 40; page++) {
    const text = tryRun(a.cli, ['ticket', 'history', ...(a.i ? ['-i', a.i] : []), `${a.repo}:${ticket}`, ...(before === null ? [] : ['--before', String(before)])]);
    const at = text?.indexOf('{') ?? -1;
    let d = null;
    try { d = at < 0 ? null : JSON.parse(text.slice(at)); } catch { /* counted below */ }
    if (!d?.rows) { ok = false; break; }
    rows.push(...d.rows);
    // One leg may have started before the window: read a page more than the window needs.
    if (d.next_before == null || d.rows.some((r) => r.at < from - 6 * 3_600_000)) break;
    before = d.next_before;
  }
  if (ok && rows.length) histories.push({ ticket, rows }); else unread.push(ticket);
}

if (!histories.length) throw new Error(`no ticket history could be read (${unread.length} tried): check --cli, -i and the tickets`);

function has(sha) {
  if (tryRun('git', ['cat-file', '-e', `${sha}^{commit}`]) !== null) return true;
  tryRun('git', ['fetch', '-q', 'origin', sha]);
  return tryRun('git', ['cat-file', '-e', `${sha}^{commit}`]) !== null;
}
function classify(prev, sha) {
  if (!has(prev) || !has(sha)) return 'unreadable';
  const text = tryRun('git', ['log', '--first-parent', '--format=%x00%P%x01%s', '--name-only', `${prev}..${sha}`]);
  if (text === null) return 'unreadable';
  return fixKind(text.split('\0').slice(1).map((c) => {
    const [head, ...rest] = c.split('\n');
    const [parents, subject] = head.split('\x01');
    return { parents: parents.split(' ').filter(Boolean).length, subject: subject ?? '', files: rest.filter(Boolean).length };
  }));
}
const result = tally(histories, windows, classify);
const log = tryRun('git', ['show', `${a['log-ref']}:docs/interventions.mdx`]);
for (const w of windows) {
  const merged = prs.filter((p) => p.mergedAt && Date.parse(p.mergedAt) >= w.from && Date.parse(p.mergedAt) < w.to);
  const mine = merged.filter((p) => ticketOf(p.headRefName));
  Object.assign(result[w.name], {
    hours: (w.to - w.from) / 3_600_000,
    ticketPrsMerged: mine.length, otherPrsMerged: merged.length - mine.length,
    medianHoursOpen: median(mine.map((p) => (Date.parse(p.mergedAt) - Date.parse(p.createdAt)) / 3_600_000)),
    interventions: log === null ? null : [...log.matchAll(/^## (\d{4}-\d\d-\d\d) (\d\d:\d\d)/gm)]
      .map((m) => Date.parse(`${m[1]}T${m[2]}`)).filter((t) => t >= w.from && t < w.to).length,
  });
}

if (a.json) {
  const file = join(mkdtempSync(join(tmpdir(), 'factory-performance-')), 'result.json');
  writeFileSync(file, JSON.stringify({ from, to, split, ids, unread, result }, null, 2));
  console.log(file);
}
const fmt = (n, d = 1) => (n == null ? '–' : Number(n).toFixed(d).replace(/\.0$/, ''));
const kinds = ['implement', 'fix', 'run-tests', 'review', 'merge'];
const lines = [
  ['hours', (o) => fmt(o.hours)], ['ticket PRs merged', (o) => o.ticketPrsMerged],
  ['… per day', (o) => (o.hours < 24 ? 'window under a day' : fmt((o.ticketPrsMerged / o.hours) * 24))], ['median hours open', (o) => fmt(o.medianHoursOpen)],
  ['other PRs merged', (o) => o.otherPrsMerged],
  ['reached merged by a merge leg', (o) => o.mergedByLeg.join(' ') || '0'],
  ['reached merged otherwise (by hand)', (o) => o.mergedOtherwise.join(' ') || '0'],
  ...kinds.map((k) => [`${k}: legs, median min, hours`, (o) => `${o.legs[k] ?? 0}, ${fmt(median(o.minutes[k] ?? []), 0)}, ${fmt((o.minutes[k] ?? []).reduce((x, y) => x + y, 0) / 60)}`]),
  ...['changed', 'merge only', 'nothing', 'unreadable'].map((k) => [`fix: ${k}`, (o) => o.fixes[k] ?? 0]),
  ['review led to', (o) => Object.entries(o.reviewNext).map(([k, n]) => `${k} ${n}`).join(', ') || '–'],
  ['legs abandoned', (o) => Object.entries(o.ended).map(([k, n]) => `${k} ×${n}`).join('; ') || '–'],
  ['intervention log entries', (o) => o.interventions ?? 'log not read'],
  ['legs with no start read', (o) => o.noStart],
];
const names = windows.map((w) => w.name);
console.log(`| | ${names.join(' | ')} |\n|---|${names.map(() => '---').join('|')}|`);
for (const [label, f] of lines) console.log(`| ${label} | ${names.map((n) => f(result[n])).join(' | ')} |`);
console.log(`\nTickets read: ${histories.map((h) => h.ticket).join(' ') || 'none'}${unread.length ? `\nNot read (no history, or refused): ${unread.join(' ')}` : ''}`);

#!/usr/bin/env node
// review-stats.mjs — whether create-pr's review rounds converge (B-432). It reads the inline review
// comments on a repository's merged ticket PRs in a window and reports, per round, how many
// findings were blocking, should-fix and nit, and how many of the blocking ones carry an earlier
// finding over, so a change to the review leg can be measured.
//
//   node scripts/review-stats.mjs --repo immediately-run/baton --from 2026-10-26 --to 2026-11-29 [--json]
//   node scripts/review-stats.mjs --fixture <dir> [--json]      (prs.json and comments-<n>.json, as GitHub serves them)
//
// GitHub's REST API only (pull requests and their review comments); the token is GITHUB_TOKEN, else
// `gh auth token`. A ticket PR is one whose title starts with a ticket id (`B-12`, `R3-1240`). A
// round is one PR review that left inline comments, in the order the reviews were posted; a
// round whose review left no inline comment is not seen. A finding's severity is the word its
// comment starts with (`blocking`, `should-fix`, `nit`); others are counted as `other`.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TICKET_PR = /^(?:B|R3)-\d+/;
const SEVERITY = /^[*_\s[]*(blocking|blocker|should[- ]fix|nit)\b/i;
const CARRIED = /\b(still open|remains open|not addressed|still (?:fails|unresolved)|earlier .{0,40} still)\b/i;
const ROUND_CAP = 6;

/** A finding's severity from its first words. */
export function severityOf(body) {
  const m = SEVERITY.exec(String(body ?? ''));
  if (!m) return 'other';
  const w = m[1].toLowerCase();
  return w === 'blocker' || w === 'blocking' ? 'blocking' : w.startsWith('should') ? 'should-fix' : 'nit';
}

/** The report for one set of PRs and their review comments. Pure. */
export function reviewStats(prs, commentsByPr) {
  const rounds = new Map();
  const roundsPerPr = new Map();
  let ticketPrs = 0;
  for (const pr of prs) {
    if (!TICKET_PR.test(pr.title ?? '') || !pr.merged_at) continue;
    ticketPrs++;
    const top = (commentsByPr.get(pr.number) ?? []).filter((c) => !c.in_reply_to_id && c.pull_request_review_id != null);
    const firstAt = new Map();
    for (const c of top) {
      const at = c.created_at ?? '';
      if (!firstAt.has(c.pull_request_review_id) || at < firstAt.get(c.pull_request_review_id)) firstAt.set(c.pull_request_review_id, at);
    }
    const order = [...firstAt.entries()].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)).map(([id]) => id);
    if (order.length) roundsPerPr.set(order.length, (roundsPerPr.get(order.length) ?? 0) + 1);
    for (const c of top) {
      const n = Math.min(order.indexOf(c.pull_request_review_id) + 1, ROUND_CAP);
      const row = rounds.get(n) ?? { round: n === ROUND_CAP ? `${ROUND_CAP}+` : String(n), blocking: 0, 'should-fix': 0, nit: 0, other: 0, carried: 0 };
      const sev = severityOf(c.body);
      row[sev]++;
      if (sev === 'blocking' && n > 1 && CARRIED.test(c.body ?? '')) row.carried++;
      rounds.set(n, row);
    }
  }
  const table = [...rounds.entries()].sort((a, b) => a[0] - b[0]).map(([, r]) => r);
  const later = table.filter((r) => r.round !== '1');
  const laterBlocking = later.reduce((n, r) => n + r.blocking, 0);
  const carried = later.reduce((n, r) => n + r.carried, 0);
  return {
    ticket_prs: ticketPrs,
    prs_with_findings: [...roundsPerPr.values()].reduce((a, b) => a + b, 0),
    rounds_per_pr: Object.fromEntries([...roundsPerPr.entries()].sort((a, b) => a[0] - b[0])),
    rounds: table,
    later_blocking: laterBlocking,
    later_blocking_new: laterBlocking - carried,
  };
}

/** The report as text. */
export function formatStats(s) {
  const lines = [`${s.ticket_prs} merged ticket PRs, ${s.prs_with_findings} with inline review findings.`, '', 'round  blocking  should-fix  nit  other  carried-over'];
  for (const r of s.rounds) lines.push(`${r.round.padEnd(5)}  ${String(r.blocking).padStart(8)}  ${String(r['should-fix']).padStart(10)}  ${String(r.nit).padStart(3)}  ${String(r.other).padStart(5)}  ${String(r.carried).padStart(12)}`);
  lines.push('', `After round one: ${s.later_blocking} blocking, ${s.later_blocking_new} of them new (not carrying an earlier finding over).`);
  lines.push(`Reviews with findings per PR: ${Object.entries(s.rounds_per_pr).map(([k, v]) => `${k}: ${v}`).join(', ') || 'none'}.`);
  return lines.join('\n');
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (['--repo', '--from', '--to', '--fixture'].includes(a)) out[a.slice(2)] = argv[++i];
    else throw new Error(`review-stats: unknown argument ${a}`);
  }
  return out;
}

async function fetchAll(repo, from, to) {
  const token = process.env.GITHUB_TOKEN || execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
  const get = async (path) => {
    const r = await fetch(`https://api.github.com/${path}`, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' } });
    if (!r.ok) throw new Error(`review-stats: GET ${path}: HTTP ${r.status}`);
    return r.json();
  };
  const prs = [];
  for (let page = 1; ; page++) {
    const batch = await get(`repos/${repo}/pulls?state=closed&per_page=100&sort=created&direction=desc&page=${page}`);
    prs.push(...batch.filter((p) => p.merged_at && p.merged_at >= from && p.merged_at <= `${to}T23:59:59Z`));
    if (batch.length < 100 || batch.at(-1).created_at < from) break;
  }
  const comments = new Map();
  for (const pr of prs.filter((p) => TICKET_PR.test(p.title ?? ''))) {
    const all = [];
    for (let page = 1; ; page++) {
      const batch = await get(`repos/${repo}/pulls/${pr.number}/comments?per_page=100&page=${page}`);
      all.push(...batch);
      if (batch.length < 100) break;
    }
    comments.set(pr.number, all);
  }
  return { prs, comments };
}

function readFixture(dir) {
  const prs = JSON.parse(readFileSync(join(dir, 'prs.json'), 'utf8'));
  const comments = new Map(prs.map((p) => {
    try {
      return [p.number, JSON.parse(readFileSync(join(dir, `comments-${p.number}.json`), 'utf8'))];
    } catch {
      return [p.number, []];
    }
  }));
  return { prs, comments };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.fixture && !(args.repo && args.from && args.to)) {
    console.error('usage: review-stats.mjs --repo <owner/name> --from YYYY-MM-DD --to YYYY-MM-DD [--json] | --fixture <dir>');
    process.exit(2);
  }
  const { prs, comments } = args.fixture ? readFixture(args.fixture) : await fetchAll(args.repo, args.from, args.to);
  const stats = reviewStats(prs, comments);
  console.log(args.json ? JSON.stringify(stats, null, 2) : formatStats(stats));
}

#!/usr/bin/env node
// spec-tools.mjs — two checks that keep a spec amendment from stopping half-way.
//
//   npm run spec:impact -- R-BTN-39 [R-BTN-35 …] [--term "course history" …]
//       every rule, scenario, gate and decision of the spec, and every live ticket and context
//       page, that cites one of the ids or uses one of the terms, plus code and tests that cite
//       the ids. Printed as a checklist for the PR body.
//
//   patchNotes(spec, prefix) — the rules whose heading is followed by an italic sentence
//       (`- **R-BTN-35 (…).** *Except …*`): an exception stated on top of a rule whose body still
//       says the opposite. check-spec fails on any not in its shrinking allowlist.
//
// The same file lives in immediately-run/baton and immediately-run/fieldhouse (one copy each,
// since neither imports the other's scripts). Four differences: CONFIG below; baton's spec is
// a directory (B-179), which `readSpecAt` reads through baton's own spec-files.mjs; baton's
// spec files are Grove pages (B-180), whose frontmatter `readSpecAt` skips through
// scripts/lib/stripFrontmatter.mjs; and baton's scenarios are a file each (B-608), whose rows
// `readSpecAt` adds after the parts — re-syncing from fieldhouse's single-file copy keeps all four.
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { joinParts, locate, specParts } from './spec-files.mjs';
import { frontmatterBlock } from './lib/stripFrontmatter.mjs';
import { fileURLToPath } from 'node:url';
import { readSpecCode } from './lib/spec-code.mjs';
import { readScenarioFiles, scenarioRows, sortScenarios } from './lib/scenarioFiles.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const CONFIG = {
  prefix: 'R-BTN',
  /** The spec: a file, or a directory of part files joined in name order (BATON_SPEC since B-179). */
  spec: 'spec/BATON_SPEC',
  /** Live tickets (the archive is history) and the context corpus, which restate rules. */
  dirs: ['tickets', 'docs/context'],
};

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The ids a rule heading line defines: `- **R-X-1 (…)**` or `- **R-X-1 / R-X-2 (…)**`. */
function headingIds(line, prefix) {
  const m = new RegExp(`^- \\*\\*(${esc(prefix)}-\\d+(?: \\/ ${esc(prefix)}-\\d+)*)`).exec(line);
  return m ? m[1].split(' / ') : null;
}

/** The rule ids whose heading is followed by an italic sentence. */
export function patchNotes(spec, prefix = CONFIG.prefix) {
  const re = new RegExp(`^- \\*\\*(${esc(prefix)}-\\d+)\\b[^\\n]*?\\*\\*\\.?(?:[ \\t]+\`status:[^\`\\n]*\`)*[ \\t]+\\*(?!\\*)`, 'gm');
  return [...spec.matchAll(re)].map((m) => m[1]);
}

/** The spec cut into units: rules (a heading to the next heading or section), scenario and gate
 *  rows, and Decisions bullets. Each unit: {kind, label, line, text}. */
export function units(spec, prefix = CONFIG.prefix) {
  const lines = spec.split('\n');
  const out = [];
  let rule = null;
  let section = '';
  const close = () => { if (rule) { out.push(rule); rule = null; } };
  lines.forEach((line, i) => {
    const n = i + 1;
    if (/^#{1,4} /.test(line)) { close(); section = line.replace(/^#+ /, ''); return; }
    const ids = headingIds(line, prefix);
    if (ids) {
      close();
      // A title may wrap onto the next line: take what the heading line holds.
      const title = /\(([^)]*)(?:\)|$)/.exec(line)?.[1]?.trim() ?? '';
      rule = { kind: 'rule', label: `${ids.join(' / ')} (${title})`, ids, line: n, text: line };
      return;
    }
    const row = /^\| *([SG]-[A-Z]+-\d+)\b/.exec(line);
    if (row) {
      close();
      out.push({ kind: row[1].startsWith('S') ? 'scenario' : 'gate', label: row[1], line: n, text: line });
      return;
    }
    if (section.startsWith('Decisions') && line.startsWith('- ')) {
      close();
      rule = { kind: 'decision', label: line.slice(2, 80) + (line.length > 80 ? '…' : ''), line: n, text: line };
      return;
    }
    if (rule) rule.text += `\n${line}`;
  });
  close();
  return out;
}

/** Why a text matches: the ids it cites and the terms it uses. */
function reasons(text, ids, terms) {
  const r = [];
  for (const id of ids) if (new RegExp(`\\b${esc(id)}\\b`).test(text)) r.push(`cites ${id}`);
  for (const t of terms) if (text.toLowerCase().includes(t.toLowerCase())) r.push(`uses "${t}"`);
  return r;
}

/** The impact of amending `ids` (and anything using `terms`): the units and files to check. */
export function impact(spec, ids, terms = [], files = [], prefix = CONFIG.prefix) {
  const changed = [];
  const spec_hits = [];
  for (const u of units(spec, prefix)) {
    if (u.ids && u.ids.some((id) => ids.includes(id))) { changed.push(u); continue; }
    const why = reasons(u.text, ids, terms);
    if (why.length) spec_hits.push({ ...u, why });
  }
  const file_hits = [];
  for (const [path, text] of files) {
    const why = reasons(text, ids, terms);
    if (why.length) file_hits.push({ path, why });
  }
  return { changed, spec: spec_hits, files: file_hits };
}

/** The spec at `path` under `root` as one text, and a locator from a line of it to where it is:
 *  a file is its body, its frontmatter stripped (B-180), each line placed as the file's own
 *  (`l. n`); a directory is its parts joined, read as check:spec reads them (spec-files.mjs's
 *  `specParts`, which strips each part's frontmatter the same way), each line placed as
 *  `file:line`. */
export function readSpecAt(root, path) {
  const at = join(root, path);
  if (!statSync(at).isDirectory()) {
    const raw = readFileSync(at, 'utf8');
    const fm = frontmatterBlock(raw);
    const offset = fm.split('\n').length - 1;
    return { text: raw.slice(fm.length), where: (n) => `l. ${n + offset}` };
  }
  const parts = specParts(root, path);
  const text = joinParts(parts);
  // B-608: each scenario is a file; its row follows the parts, placed as its own file.
  const scenarios = sortScenarios(path === CONFIG.spec ? readScenarioFiles(root).scenarios : []);
  const rows = scenarios.map((s) => scenarioRows([s])[1]);
  const end = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  return {
    text: rows.length ? `${text}${rows.join('\n')}\n` : text,
    where: (n) => (n > end && scenarios[n - end - 1] ? scenarios[n - end - 1].path : locate(parts, n, path)),
  };
}

/** The checklist an amendment's PR body carries. `where` turns a line of the spec into its place. */
export function render(result, specPath = CONFIG.spec, where = (n) => `l. ${n}`) {
  const out = ['### Impact', ''];
  out.push(`Changed: ${result.changed.map((u) => `${u.label} (${where(u.line)})`).join('; ') || 'none of the ids is a rule heading'}`, '');
  out.push(`In \`${specPath}\` — mark each **changed** or **still true**:`, '');
  for (const u of result.spec) out.push(`- [ ] ${u.kind} ${u.label} — ${where(u.line)} — ${u.why.join(', ')}`);
  if (!result.spec.length) out.push('- (nothing else cites them)');
  out.push('', 'Outside the spec (live tickets, context pages, code and tests):', '');
  for (const f of result.files) out.push(`- [ ] \`${f.path}\` — ${f.why.join(', ')}`);
  if (!result.files.length) out.push('- (nothing)');
  return out.join('\n');
}

function mdx(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && /\.mdx?$/.test(e.name))
    .map((e) => join(dir, e.name));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] !== 'impact' || args.length < 2) {
    console.error('usage: spec-tools.mjs impact <rule id>… [--term "<words>"]…');
    process.exit(2);
  }
  const ids = [];
  const terms = [];
  for (let i = 1; i < args.length; i++) {
    if (args[i] === '--term') terms.push(args[++i]);
    else ids.push(args[i]);
  }
  const { text: spec, where } = readSpecAt(REPO, CONFIG.spec);
  const files = CONFIG.dirs.flatMap((d) => mdx(join(REPO, d)))
    .map((p) => [p.slice(REPO.length + 1), readFileSync(p, 'utf8')]);
  const result = impact(spec, ids, terms, files);
  // Terms are often ordinary domain words. Only explicit rule citations pull code into the list.
  for (const [path, text] of readSpecCode(REPO)) {
    const why = reasons(text, ids, []);
    if (why.length) result.files.push({ path, why });
  }
  console.log(render(result, CONFIG.spec, where));
}

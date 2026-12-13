// scenarioFiles.mjs — each built scenario is its own file under spec/scenarios/ (B-608).
//
// A scenario was a row of one table in spec/BATON_SPEC/15-verification.md, so two ticket PRs that
// shared no subject conflicted there. Now `spec/scenarios/S-BTN-<n>.md` holds one scenario, a page
// of the spec bundle:
//
//   ---
//   title: "S-BTN-18 Baton owns the position"     the row's first cell: the id, then its name
//   description: "A first post starts at …"       plain text, the first sentence of what it establishes
//   section: "§1"                                 the spec section it is grouped under
//   order: 10                                     its place in that group (ties by id)
//   ---
//   A first post starts at the course's start …   what it establishes, one paragraph
//
//   **Rules:** R-BTN-5, R-BTN-85                  the rules it tests (absent where the row had no
//                                                 Rules cell and named them in its text)
//
// The table is generated from the files and never committed: `npm run spec:index` writes it into
// the ignored index, and the tools that read scenarios (spec-ledger's ledger, check:spec,
// spec:impact) read the spec with the generated table put back under §15's *Scenarios*
// (`withScenarioTable`), so they parse what they always parsed. Links in a file are relative to
// the file; the generated rows rebase them to wherever the table is written.
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { frontmatterBlock } from './stripFrontmatter.mjs';

export const SCENARIOS_DIR = 'spec/scenarios';
/** Where the table stood, and the directory its links were relative to. */
export const VERIFICATION_PART = 'spec/BATON_SPEC/15-verification.md';
export const VERIFICATION_DIR = 'spec/BATON_SPEC';

const FILE = /^(S-BTN-[1-9]\d*)\.md$/;
const SECTION = /^§[1-9]\d*$/;
const HEADER = ['| Scenario | Establishes | Rules |', '|---|---|---|'];
const RULES = /^\*\*Rules:\*\* (.*)$/s;

/** A table row's cells: split on unescaped pipes, outer pipes optional, each trimmed. */
export function cells(line) {
  const out = line.trim().split(/(?<!\\)\|/);
  if (out[0] === '') out.shift();
  if (out.at(-1) === '') out.pop();
  return out.map((c) => c.trim());
}

/** Rebase every relative markdown link in `text` from directory `from` to directory `to`
 *  (repository-relative). Absolute URLs, site paths and anchors alone are left as they are. */
export function rebaseLinks(text, from, to) {
  if (from === to) return text;
  return text.replace(/\]\(([^)\s]+)\)/g, (whole, target) => {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(target)) return whole;
    const [path, anchor = ''] = target.split(/(?=#)/);
    let rel = posix.relative(to, posix.join(from, path));
    if (!rel.startsWith('.')) rel = rel || '.';
    return `](${rel}${anchor})`;
  });
}

/** Inline markdown as plain text, for a description. */
const plain = (s) => s
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/`+([^`]*)`+/g, '$1')
  .replace(/\*\*|__/g, '')
  .replace(/\s+/g, ' ')
  .trim();

/** A scenario's description: the first sentence of what it establishes, as plain text. */
export const describe = (establishes) => (/^(.+?[.!?])(?=\s+[A-Z(`"*§]|$)/.exec(plain(establishes))?.[1] ?? plain(establishes)).trim();

/** The file `spec/scenarios/<id>.md` for a scenario, its links relative to the file. */
export function scenarioFileText(s) {
  const fm = ['---', `title: ${JSON.stringify(s.title)}`, `description: ${JSON.stringify(describe(s.establishes))}`,
    `section: ${JSON.stringify(s.section)}`, `order: ${s.order}`, '---', ''];
  return `${fm.join('\n')}${s.establishes}\n${s.rules == null ? '' : `\n**Rules:** ${s.rules}\n`}`;
}

/** One file's scenario, or its problems (`{problems}`). `path` is repository-relative. */
export function parseScenarioFile(path, raw) {
  const name = posix.basename(path);
  const problems = [];
  const id = FILE.exec(name)?.[1];
  if (!id) return { problems: [`${path}: a scenario file is named S-BTN-<n>.md`] };
  const block = frontmatterBlock(raw);
  let meta = null;
  try { meta = block ? parseYaml(block.split('\n').slice(1, -2).join('\n')) : null; } catch (e) { problems.push(`${path}: its frontmatter does not parse: ${e.message}`); }
  if (!meta || typeof meta !== 'object') return { problems: problems.length ? problems : [`${path}: no frontmatter`] };
  const title = typeof meta.title === 'string' ? meta.title : null;
  const titled = title && /^(S-BTN-\d+)\b/.exec(title)?.[1];
  if (!title) problems.push(`${path}: frontmatter has no title`);
  else if (titled !== id) problems.push(`${path}: its title names ${titled ?? 'no scenario id'}, not ${id}, the id of its file name`);
  if (typeof meta.description !== 'string') problems.push(`${path}: frontmatter has no description`);
  if (typeof meta.section !== 'string' || !SECTION.test(meta.section)) problems.push(`${path}: section is a spec section, "§<n>"`);
  if (!Number.isInteger(meta.order)) problems.push(`${path}: order is an integer, its place in its section`);
  const paragraphs = raw.slice(block.length).trim().split(/\n[ \t]*\n/).map((p) => p.split('\n').map((l) => l.trim()).join(' '));
  const rulesAt = paragraphs.length === 2 ? RULES.exec(paragraphs[1]) : null;
  if (!paragraphs[0] || paragraphs.length > 2 || (paragraphs.length === 2 && !rulesAt) || RULES.test(paragraphs[0])) {
    problems.push(`${path}: the body is one paragraph, what the scenario establishes, then optionally \`**Rules:** <ids>\``);
  }
  for (const text of [title ?? '', ...paragraphs]) if (/(?<!\\)\|/.test(text)) problems.push(`${path}: a pipe in a scenario is written \`\\|\`, as a table cell needs it`);
  if (problems.length) return { path, title, problems };
  return { id, path, title, section: meta.section, order: meta.order, establishes: paragraphs[0], rules: rulesAt ? rulesAt[1] : null, problems };
}

/** Every scenario file under `root`, sorted by id, and the problems with the directory: a name
 *  outside the grammar, a file that does not parse, a title naming another id, an id twice. */
export function readScenarioFiles(root, dir = SCENARIOS_DIR) {
  const at = posix.join(root, dir);
  const entry = lstatSync(at, { throwIfNoEntry: false });
  if (!entry) return { scenarios: [], problems: [] };
  if (!entry.isDirectory()) return { scenarios: [], problems: [`${dir}: expected a directory`] };
  const scenarios = [];
  const titled = [];
  const problems = [];
  for (const f of readdirSync(at, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = `${dir}/${f.name}`;
    if (!f.isFile()) { problems.push(`${path}: expected a regular S-BTN-<n>.md file`); continue; }
    const s = parseScenarioFile(path, readFileSync(posix.join(at, f.name), 'utf8'));
    problems.push(...s.problems);
    if (s.title) titled.push(s);
    if (!s.problems.length) scenarios.push(s);
  }
  problems.push(...duplicateProblems(titled));
  return { scenarios: sortScenarios(scenarios), problems };
}

/** Two files that name one id by their titles (a file name is unique by itself). */
export function duplicateProblems(scenarios) {
  const seen = new Map();
  const out = [];
  for (const s of scenarios) {
    const id = /^(S-BTN-\d+)\b/.exec(s.title)?.[1];
    if (!id) continue;
    if (seen.has(id)) out.push(`${id} is defined twice: ${seen.get(id)} and ${s.path}`);
    else seen.set(id, s.path);
  }
  return out;
}

const num = (id) => Number(/(\d+)$/.exec(id)[1]);
/** By section number, then order, then id. */
export const sortScenarios = (list) => [...list].sort((a, b) =>
  num(a.section) - num(b.section) || a.order - b.order || num(a.id) - num(b.id));

/** The table rows for `scenarios`, grouped by section under a `**§n**` row as §15 had them, their
 *  links rebased from the files' directory to `base` (the directory the table is written in). */
export function scenarioRows(scenarios, base = VERIFICATION_DIR, from = SCENARIOS_DIR) {
  const out = [];
  let section = null;
  for (const s of sortScenarios(scenarios)) {
    if (s.section !== section) { section = s.section; out.push(`| **${section}** | | |`); }
    const row = [s.title, s.establishes, ...(s.rules == null ? [] : [s.rules])].map((c) => rebaseLinks(c, from, base));
    out.push(`| ${row.join(' | ')} |`);
  }
  return out;
}

/** The whole table: its header and its rows. */
export const scenarioTable = (scenarios, base) => [...HEADER, ...scenarioRows(scenarios, base)].join('\n');

/** The scenario rows of §15's *Scenarios* in `text` (a part's text, or the joined spec), in
 *  order: each `{id, title, establishes, rules, section, line}`, `line` 0-based. A row before any
 *  `**§n**` row has section null. */
export function tableScenarios(text) {
  const lines = text.split('\n');
  const out = [];
  let inVerification = false;
  let inScenarios = false;
  let inTable = false;
  let section = null;
  for (const [i, line] of lines.entries()) {
    const heading = /^ {0,3}(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (heading) {
      const [, level, title] = heading;
      if (level.length <= 2) inVerification = level === '##' && /^15\.\s/.test(title);
      inScenarios = inVerification && level === '###' && title === 'Scenarios';
      inTable = false;
      continue;
    }
    if (!inScenarios) continue;
    if (/^\|\s*Scenario\s*\|/.test(line) && /^\|(?:\s*:?-+:?\s*\|){3}\s*$/.test(lines[i + 1] ?? '')) { inTable = true; continue; }
    if (!inTable) continue;
    if (!line.startsWith('|')) { inTable = false; continue; }
    const c = cells(line);
    const group = /^\*\*(§\d+)\*\*$/.exec(c[0] ?? '');
    if (group) { section = group[1]; continue; }
    const id = /^(S-BTN-\d+)\b/.exec(c[0] ?? '')?.[1];
    if (id && c.length >= 2) out.push({ id, title: c[0], establishes: c[1], rules: c.length >= 3 ? c[2] : null, section, line: i });
  }
  return out;
}

/** The joined spec with the table generated from `scenarios` put back at the end of §15's
 *  *Scenarios* (before the next heading), where the tools that read scenarios look for it. */
export function withScenarioTable(spec, scenarios) {
  if (!scenarios.length) return spec;
  const lines = spec.split('\n');
  let start = -1;
  let inVerification = false;
  for (const [i, line] of lines.entries()) {
    const heading = /^ {0,3}(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (!heading) continue;
    const [, level, title] = heading;
    if (start >= 0) { return [...lines.slice(0, i), ...insertion(lines, start, i, scenarios), ...lines.slice(i)].join('\n'); }
    if (level.length <= 2) inVerification = level === '##' && /^15\.\s/.test(title);
    if (inVerification && level === '###' && title === 'Scenarios') start = i;
  }
  if (start < 0) return spec;
  return [...lines, ...insertion(lines, start, lines.length, scenarios)].join('\n');
}

const insertion = (lines, start, end, scenarios) => {
  const before = lines.slice(start, end);
  const blankEnd = before.length && before.at(-1).trim() === '';
  return [...(blankEnd ? [] : ['']), scenarioTable(scenarios, VERIFICATION_DIR), ''];
};

/** The scenarios the conversion writes from §15's table text: each row's section and its place,
 *  its links rebased from §15's directory to the files'. */
export function convertTable(text) {
  const rows = tableScenarios(text);
  const counts = new Map();
  return rows.map((r) => {
    if (!r.section) throw new Error(`${r.id}: a scenario row before any **§n** row`);
    const n = (counts.get(r.section) ?? 0) + 1;
    counts.set(r.section, n);
    const move = (c) => (c == null ? null : rebaseLinks(c, VERIFICATION_DIR, SCENARIOS_DIR));
    return { id: r.id, path: `${SCENARIOS_DIR}/${r.id}.md`, title: r.title, section: r.section, order: n * 10, establishes: move(r.establishes), rules: move(r.rules) };
  });
}

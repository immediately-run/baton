#!/usr/bin/env node
// scenario-files.mjs — the scenario table's one conversion into a file per scenario, and its proof
// (B-608; the format is scripts/lib/scenarioFiles.mjs's).
//
//   node scripts/scenario-files.mjs --convert
//       writes spec/scenarios/S-BTN-<n>.md for every row of §15's Scenarios tables and takes the
//       tables out of spec/BATON_SPEC/15-verification.md, leaving its prose. Run once, by the
//       conversion; it refuses a tree that already has scenario files.
//   node scripts/scenario-files.mjs --prove <before> <after>
//       the conversion's proof, recorded in its PR: the table generated from <after>'s files equals
//       <before>'s table row for row (id, name, text, rules, section, in order), and the ledger's
//       scenario evidence (spec-ledger.mjs: the scenarios, their rules, which a test names) over
//       this checkout's code is the same for both trees.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SPEC_DIR, joinParts, part, PART } from './lib/specParts.mjs';
import { codeTexts, ruleLedger } from './spec-ledger.mjs';
import {
  SCENARIOS_DIR, VERIFICATION_PART, convertTable, parseScenarioFile, scenarioFileText, scenarioRows,
  tableScenarios, withScenarioTable,
} from './lib/scenarioFiles.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** §15's text without its scenario tables: every table under *Scenarios* whose header is
 *  `| Scenario | …`, and the blank line after it. The prose stays. */
export function withoutScenarioTables(text) {
  const lines = text.split('\n');
  const drop = new Set();
  let inScenarios = false;
  for (let i = 0; i < lines.length; i++) {
    const heading = /^ {0,3}(#{1,6})\s+(.+?)\s*$/.exec(lines[i]);
    if (heading) { inScenarios = heading[1] === '###' && heading[2] === 'Scenarios'; continue; }
    if (!inScenarios || !/^\|\s*Scenario\s*\|/.test(lines[i])) continue;
    let j = i;
    while (j < lines.length && lines[j].startsWith('|')) drop.add(j++);
    if (lines[j]?.trim() === '' && (i === 0 || lines[i - 1].trim() === '')) drop.add(j);
  }
  return lines.filter((_, i) => !drop.has(i)).join('\n');
}

/** The rows a table yields, as compared by the proof. */
const comparable = (rows) => rows.map(({ id, title, establishes, rules, section }) => ({ id, title, establishes, rules, section }));

/** The scenarios' evidence in a ledger: each scenario's rules, and the ones a test names. */
const evidence = (ledger) => ({
  scenarios: [...ledger.scenarios].map(([id, rules]) => [id, [...rules].sort()]).sort(([a], [b]) => a.localeCompare(b)),
  covered: [...ledger.covered].sort(),
});

/** The proof's comparison, from the two trees' joined specs and the after tree's scenarios. */
export function proveConversion(beforeSpec, afterSpec, afterScenarios, code) {
  const before = comparable(tableScenarios(beforeSpec));
  const generated = `## 15. Verification\n\n### Scenarios\n\n| Scenario | Establishes | Rules |\n|---|---|---|\n${scenarioRows(afterScenarios).join('\n')}\n`;
  const after = comparable(tableScenarios(generated));
  const rows = JSON.stringify(before) === JSON.stringify(after);
  const firstDiff = rows ? -1 : before.findIndex((r, i) => JSON.stringify(r) !== JSON.stringify(after[i]));
  const ledger = JSON.stringify(evidence(ruleLedger(beforeSpec, code))) === JSON.stringify(evidence(ruleLedger(withScenarioTable(afterSpec, afterScenarios), code)));
  const leftover = tableScenarios(afterSpec).length;
  return { rows, ledger, leftover, before: before.length, after: after.length, firstDiff: firstDiff < 0 ? null : { before: before[firstDiff], after: after[firstDiff] } };
}

const git = (...args) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 1 << 26 });

/** A commit's joined spec, read from git. */
function specAt(commit) {
  const names = git('ls-tree', '--name-only', `${commit}:${SPEC_DIR}`).split('\n').filter((n) => PART.test(n)).sort();
  return joinParts(names.map((name) => part(name, `${SPEC_DIR}/${name}`, git('show', `${commit}:${SPEC_DIR}/${name}`))));
}

/** A commit's scenario files, read from git. */
function scenariosAt(commit) {
  const names = git('ls-tree', '--name-only', `${commit}:${SCENARIOS_DIR}`).split('\n').filter(Boolean);
  return names.map((name) => {
    const s = parseScenarioFile(`${SCENARIOS_DIR}/${name}`, git('show', `${commit}:${SCENARIOS_DIR}/${name}`));
    if (s.problems.length) throw new Error(s.problems.join('; '));
    return s;
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [flag, before, after] = process.argv.slice(2);
  if (flag === '--convert') {
    const dir = join(REPO, SCENARIOS_DIR);
    mkdirSync(dir, { recursive: true });
    if (readdirSync(dir).length) { console.error(`${SCENARIOS_DIR}/ already holds scenario files: the conversion runs once`); process.exit(1); }
    const path = join(REPO, VERIFICATION_PART);
    const raw = readFileSync(path, 'utf8');
    const scenarios = convertTable(raw);
    for (const s of scenarios) writeFileSync(join(REPO, s.path), scenarioFileText(s), { flag: 'wx' });
    writeFileSync(path, withoutScenarioTables(raw));
    console.log(`scenario-files --convert: wrote ${scenarios.length} file(s) to ${SCENARIOS_DIR}/ and took the tables out of ${VERIFICATION_PART}`);
  } else if (flag === '--prove' && before && after) {
    const proof = proveConversion(specAt(before), specAt(after), scenariosAt(after), codeTexts(REPO));
    console.log(`${before}: ${proof.before} scenario row(s) in §15; ${after}: ${proof.after} generated from ${SCENARIOS_DIR}/, ${proof.leftover} left in §15`);
    console.log(proof.rows ? 'rows: identical, row for row' : `rows: DIFFERENT, first at ${JSON.stringify(proof.firstDiff)}`);
    console.log(proof.ledger ? 'ledger: the same scenario evidence' : 'ledger: DIFFERENT scenario evidence');
    process.exit(proof.rows && proof.ledger && proof.leftover === 0 ? 0 : 1);
  } else {
    console.error('usage: scenario-files.mjs --convert | --prove <before> <after>');
    process.exit(2);
  }
}

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileScenario, testScenarios, verificationRow } from './spec-ledger.mjs';

const DIR = 'spec/proposals';
const TICKET = /(?<![\w-])(?:R3-\d+[a-z]?\d*|B-\d+)\b/g;
const RULE_DEFINITION = /\*\*(R-BTN-\d+(?: \/ R-BTN-\d+)*) \(/g;

export function readProposals(root) {
  const dir = join(root, DIR);
  if (!existsSync(dir)) return new Map();
  function pages(prefix = '') {
    return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
      const name = prefix + entry.name;
      if (entry.isDirectory()) return entry.name.startsWith('_') ? [] : pages(`${name}/`);
      return entry.isFile() && /\.mdx?$/.test(entry.name) ? [name] : [];
    });
  }
  return new Map(pages().sort()
    .map((name) => [name, readFileSync(join(dir, name), 'utf8')]));
}

export function checkProposals(pages, open, specified, tested) {
  const problems = [];
  const listing = [];
  for (const [name, text] of pages) {
    const path = `${DIR}/${name}`;
    const lines = text.split(/\r?\n/);
    const status = lines.filter((line) => line.startsWith('**Status:**'));
    const builders = name === 'scenarios.md'
      ? [...status, ...lines.filter((line) => /^(?:The design: .*?\. )?Tickets: /i.test(line))]
      : status;
    if (status.length !== 1) problems.push(`${path}: expected one **Status:** line`);
    const ids = new Set();
    for (const line of builders) {
      const named = line.match(TICKET) ?? [];
      if (!named.length && !/\btickets: none yet\b/i.test(line)) {
        problems.push(`${path}: name live builders or say "tickets: none yet"`);
      }
      for (const id of named) ids.add(id);
    }
    for (const id of ids) {
      if (!open.has(id)) problems.push(`${path}: builder ${id} is not a live ticket in tickets/`);
    }
    listing.push(`${path}: tickets: ${[...ids].join(', ') || 'none yet'}`);

    for (const line of lines) {
      for (const [, ids] of line.matchAll(RULE_DEFINITION)) {
        for (const id of ids.split(' / ')) problems.push(`${path}: ${id} must be defined in its section, not in a proposal`);
      }
    }
    if (name !== 'scenarios.md') continue;
    const scenarioRows = new Set(lines.map(verificationRow).filter((row) => row?.id.startsWith('S-')).map(({ id }) => id));
    for (const id of scenarioRows) {
      if (tested.has(id)) problems.push(`${path}: ${id} has a test; move it to its own file, spec/scenarios/${id}.md`);
      if (specified.has(id)) problems.push(`${path}: ${id} already has its file, spec/scenarios/${id}.md; keep only one definition`);
    }
  }
  return { problems, listing };
}

export function proposalScenarioTests(root, code) {
  const tested = new Set();
  for (const entry of readdirSync(join(root, 'test'), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const id = fileScenario(entry.name);
    if (id) tested.add(id);
  }
  for (const [path, text] of code) {
    for (const id of testScenarios(path, text)) tested.add(id);
  }
  return tested;
}

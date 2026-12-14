// B-276 / R-BTN-30: rule metadata and scenario evidence. Both spec:index and check:spec
// consume this ledger; neither reads the generated index as evidence. Each scenario is a file
// under spec/scenarios/ (B-608): `specWithScenarios` puts their generated table back under §15's
// Scenarios, so the ledger reads the scenarios where it always read them.
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { SCENARIOS_DIR, readScenarioFiles, withScenarioTable } from './lib/scenarioFiles.mjs';

export const PENDING = 'spec/scenarios-pending';
const LEGACY_PENDING = `${PENDING}.json`;
const RULE = /^- \*\*(R-BTN-\d+(?: \/ R-BTN-\d+)*)\b(.*)$/;
const LABEL = /^- \*\*([^*\n]+)\*\* \((R-BTN-\d+)\)(.*)$/;
const TOKEN = /^`status: (built|partly|specified|retiring)((?: (?:R3|B)-\d+)*)`$/;
const SCENARIO_ID = /^S-BTN-\d+$/;
const PENDING_FILE = /^(S-BTN-\d+)\.json$/;
const PENDING_TICKET_ID = /^B-\d+$/;
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
const isScenarioTest = (path) => path.startsWith('test/') && TEST_FILE.test(path);
const SOURCE = /^(src|cli|scripts)\/.*\.(?:[cm]?[jt]sx?|sql)$/;

export const citedIds = (text) => new Set(text.match(/\bR-BTN-\d+\b/g));
export const fileScenario = (name) => /^(S-BTN-\d+)\.(?:.*\.)?test\.[cm]?[jt]sx?$/.exec(name)?.[1] ?? null;

const VITEST_NAMES = new Set(['test', 'it', 'describe']);
const VITEST_MODIFIERS = new Set(['only', 'concurrent', 'sequential']);
const VITEST_CASES = new Set(['each', 'for']);

function vitestRegistrar(ts, source) {
  // Bind just this file: no dependency resolution, ambient libraries, or test execution.
  const options = { allowJs: true, noResolve: true, noLib: true, types: [] };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (name) => name === source.fileName ? source : undefined;
  const checker = ts.createProgram([source.fileName], options, host).getTypeChecker();
  const imports = new Map();
  let hasVitestImport = false;
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)
      || statement.moduleSpecifier.text !== 'vitest') continue;
    hasVitestImport = true;
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    if (!bindings || clause.isTypeOnly) continue;
    if (ts.isNamespaceImport(bindings)) imports.set(bindings, '*');
    else for (const binding of bindings.elements) {
      if (!binding.isTypeOnly) imports.set(binding, (binding.propertyName ?? binding.name).text);
    }
  }

  const importedName = (symbol) => symbol?.declarations?.length === 1 && imports.get(symbol.declarations[0]);
  const ungroup = (node) => {
    while (ts.isParenthesizedExpression(node)) node = node.expression;
    return node;
  };
  const member = (node) => {
    node = ungroup(node);
    if (ts.isPropertyAccessExpression(node)) return { name: node.name.text, receiver: ungroup(node.expression) };
    if (ts.isElementAccessExpression(node)) {
      const key = ungroup(node.argumentExpression);
      if (ts.isStringLiteral(key) || ts.isNoSubstitutionTemplateLiteral(key)) {
        return { name: key.text, receiver: ungroup(node.expression) };
      }
    }
    return null;
  };
  const api = (node) => {
    node = ungroup(node);
    if (ts.isIdentifier(node)) {
      const symbol = checker.getSymbolAtLocation(node);
      const name = symbol || hasVitestImport ? importedName(symbol) : node.text;
      return VITEST_NAMES.has(name) ? name : null;
    }
    const access = member(node);
    if (access) {
      const { name, receiver } = access;
      if (VITEST_MODIFIERS.has(name)) return api(receiver);
      if (name === 'shuffle') return api(receiver) === 'describe' ? 'describe' : null;
      if (VITEST_NAMES.has(name) && ts.isIdentifier(receiver)
        && importedName(checker.getSymbolAtLocation(receiver)) === '*') return name;
    }
    if (ts.isCallExpression(node)) {
      const factory = member(node.expression);
      if (factory?.name === 'runIf' || factory?.name === 'skipIf') return api(factory.receiver);
    }
    return null;
  };

  return (node) => {
    node = ungroup(node);
    if (api(node)) return true;
    // each/for return a registrar, not another chainable test API.
    const factory = ts.isCallExpression(node) ? member(node.expression) : ts.isTaggedTemplateExpression(node) ? member(node.tag) : null;
    return factory && VITEST_CASES.has(factory.name) && api(factory.receiver);
  };
}

export function testScenarios(path, text) {
  const ids = new Set();
  if (!isScenarioTest(path)) return ids;
  const inName = fileScenario(path.split('/').at(-1));
  if (inName) ids.add(inName);
  if (!text.includes('S-BTN-')) return ids;
  // Read literal test/suite titles, not comments, fixtures, or expected values.
  const ts = createRequire(import.meta.url)('typescript');
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const isRegistrar = vitestRegistrar(ts, source);
  const walk = (node) => {
    if (ts.isCallExpression(node)) {
      const { expression: callee, arguments: [title] } = node;
      if (title && (ts.isStringLiteral(title) || ts.isNoSubstitutionTemplateLiteral(title)) && isRegistrar(callee)) {
        for (const id of title.text.match(/\bS-BTN-\d+\b/g) ?? []) ids.add(id);
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(source);
  return ids;
}

/** The rule heading, including the older bold-label form. Labels for rules defined by a
 * canonical heading elsewhere are citations, not second definitions. */
export function ruleHeading(line) {
  const rule = RULE.exec(line);
  if (rule) {
    const close = rule[2].indexOf('**');
    return { ids: rule[1].split(' / '), title: /^ \(([^)]*)/.exec(rule[2])?.[1] ?? '', rest: close === -1 ? '' : rule[2].slice(close + 2) };
  }
  const label = LABEL.exec(line);
  if (label) return { ids: [label[2]], title: label[1], rest: label[3], label: true };
  return null;
}

export function ruleDefinitions(spec) {
  const headings = new Map();
  spec.split('\n').forEach((line, i) => {
    const h = ruleHeading(line);
    if (h) headings.set(i, h);
  });
  const canonical = new Set([...headings.values()].filter((h) => !h.label).flatMap((h) => h.ids));
  for (const [i, h] of headings) if (h.label && canonical.has(h.ids[0])) headings.delete(i);
  return headings;
}

export const definedIds = (spec) => new Set([...ruleDefinitions(spec).values()].flatMap((h) => h.ids));

/** A scenario or gate names itself in the first cell. Outer pipes are optional. */
export function verificationRow(line) {
  const cells = line.trim().split(/(?<!\\)\|/);
  if (cells[0] === '') cells.shift();
  if (cells.at(-1) === '') cells.pop();
  if (cells.length < 2) return null;
  const name = /^([SG]-BTN-\d+)\b(.*)$/.exec(cells[0].trim());
  return name && { id: name[1], title: name[2].trim(), rules: citedIds(cells.at(-1)) };
}

function scenarioRules(spec) {
  const scenarios = new Map();
  const lines = spec.split('\n');
  let inVerification = false;
  let inScenarios = false;
  let inTable = false;
  let fence;
  for (const [i, line] of lines.entries()) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
      continue;
    }
    const heading = /^ {0,3}(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (marker || heading) {
      if (marker) fence = marker[1];
      else {
        const [, level, title] = heading;
        if (level.length <= 2) inVerification = level === '##' && /^15\.\s/.test(title);
        inScenarios = inVerification && level === '###' && title === 'Scenarios';
      }
      inTable = false;
      continue;
    }
    if (!inScenarios) continue;
    // Section 15 has two Scenario tables separated by prose. Require a real header
    // and separator for each; a row after the table is not a definition.
    if (/^\|\s*Scenario\s*\|/.test(line) && /^\|(?:\s*:?-+:?\s*\|){3}\s*$/.test(lines[i + 1] ?? '')) {
      inTable = true;
    } else if (inTable) {
      const row = verificationRow(line);
      if (row?.id.startsWith('S-')) scenarios.set(row.id, row.rules);
      else if (!line.startsWith('|')) inTable = false;
    }
  }
  return scenarios;
}

export const scenarioIds = (spec) => new Set(scenarioRules(spec).keys());

/** The joined spec with the table generated from `root`'s scenario files under §15 (B-608). */
export const specWithScenarios = (root, spec) => withScenarioTable(spec, readScenarioFiles(root).scenarios);

const gitAt = (root, args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 24, stdio: ['ignore', 'pipe', 'pipe'] });

export function codeTexts(root) {
  // Stage new evidence files before generating; read working-tree edits to tracked files.
  const paths = gitAt(root, ['ls-files', '-z', '--cached', '--', 'src', 'test', 'model', 'cli', 'scripts']).split('\0');
  return [...new Set(paths)].sort()
    .filter((path) => /\.(?:[cm]?[jt]sx?|qnt|sql|md)$/.test(path) && lstatSync(join(root, path), { throwIfNoEntry: false })?.isFile())
    .map((path) => [path, readFileSync(join(root, path), 'utf8')]);
}

/** Status tokens alone, shared with the filing check (no code or scenario scan). */
export function ruleStatuses(spec) {
  const rules = new Map();
  const problems = [];
  for (const { ids, rest } of ruleDefinitions(spec).values()) {
    const tokens = [...rest.matchAll(/`status:[^`]*`/g)].map((m) => TOKEN.exec(m[0]));
    if (tokens.length !== ids.length || tokens.some((m) => !m)) {
      problems.push(`${ids.join(' / ')} needs one valid status token per rule`);
    }
    ids.forEach((id, i) => {
      if (rules.has(id)) problems.push(`${id} is defined more than once`);
      const [, status, tickets = ''] = tokens[i] ?? [];
      rules.set(id, { status, tickets: tickets.trim().split(/ +/).filter(Boolean) });
    });
  }
  return { rules, problems };
}

export function ruleLedger(spec, code) {
  const { rules: statuses, problems } = ruleStatuses(spec);
  const rules = new Map([...statuses].map(([id, status]) => [id, { ...status, sources: [], tests: [] }]));
  const scenarios = scenarioRules(spec);
  const covered = new Set();
  for (const [path, text] of code) {
    if (isScenarioTest(path)) {
      const cited = citedIds(text);
      let scenarioTest = false;
      for (const id of testScenarios(path, text)) {
        if (!scenarios.has(id)) continue;
        scenarioTest = true;
        covered.add(id);
        for (const rule of scenarios.get(id)) cited.add(rule);
      }
      if (scenarioTest) for (const id of cited) rules.get(id)?.tests.push(path);
    } else if (SOURCE.test(path) && !TEST_FILE.test(path)) {
      for (const id of citedIds(text)) rules.get(id)?.sources.push(path);
    }
  }
  return { rules, scenarios, covered, problems };
}

/** Read the old format only from the base during the B-413 cutover. */
function legacyPendingIds(raw) {
  const entries = JSON.parse(raw);
  const bad = () => new Error(`${LEGACY_PENDING}: expected a JSON array of unique scenario ids, each a string or { "id", "ticket" }`);
  if (!Array.isArray(entries)) throw bad();
  const pending = new Map();
  for (const entry of entries) {
    const tagged = entry !== null && typeof entry === 'object' && !Array.isArray(entry);
    const id = tagged ? entry.id : entry;
    if (typeof id !== 'string' || !SCENARIO_ID.test(id) || pending.has(id)) throw bad();
    if (tagged && (typeof entry.ticket !== 'string' || Object.keys(entry).some((k) => k !== 'id' && k !== 'ticket'))) throw bad();
    pending.set(id, tagged ? entry.ticket : null);
  }
  return pending;
}

/** One regular file per pending scenario: the id is its name, the value its ticket or null. */
export function readPending(root) {
  if (lstatSync(join(root, LEGACY_PENDING), { throwIfNoEntry: false })) {
    throw new Error(`${LEGACY_PENDING} was replaced by ${PENDING}/; move any changes there`);
  }
  const dir = join(root, PENDING);
  const entry = lstatSync(dir, { throwIfNoEntry: false });
  if (!entry) return new Map(); // Git does not keep an empty directory.
  if (!entry.isDirectory()) throw new Error(`${PENDING}: expected a directory`);
  const pending = new Map();
  for (const file of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const match = PENDING_FILE.exec(file.name);
    const path = `${PENDING}/${file.name}`;
    if (!match || !file.isFile()) throw new Error(`${path}: expected a regular S-BTN-<n>.json file`);
    let ticket;
    try { ticket = JSON.parse(readFileSync(join(root, path), 'utf8')); }
    catch (e) { throw new Error(`${path}: ${e.message}`); }
    if (ticket !== null && (typeof ticket !== 'string' || !PENDING_TICKET_ID.test(ticket))) {
      throw new Error(`${path}: expected null or a JSON ticket id string (B-<n>)`);
    }
    pending.set(match[1], ticket);
  }
  return pending;
}

/** Read the base's committed entries, not the working tree. With neither format at the
 * base (before first landing or after the last removal), derive gaps from committed tests. */
export function basePending(root, base, verificationPath) {
  const git = (...args) => gitAt(root, args);
  const tree = git('ls-tree', '-r', '--name-only', '-z', base, '--', PENDING, LEGACY_PENDING).split('\0').filter(Boolean);
  if (tree.includes(LEGACY_PENDING)) return new Set(legacyPendingIds(git('show', `${base}:${LEGACY_PENDING}`)).keys());
  if (tree.length) return new Set(tree.map((path) => {
    const match = PENDING_FILE.exec(path.slice(PENDING.length + 1));
    if (!path.startsWith(`${PENDING}/`) || !match) throw new Error(`${base}:${path}: invalid pending scenario path`);
    return match[1];
  }));
  const scenarios = scenarioIds(git('show', `${base}:${verificationPath}`));
  // B-608: a base whose scenarios are files names them by file.
  for (const path of git('ls-tree', '-r', '--name-only', '-z', base, '--', SCENARIOS_DIR).split('\0')) {
    const id = /^spec\/scenarios\/(S-BTN-\d+)\.md$/.exec(path)?.[1];
    if (id) scenarios.add(id);
  }
  for (const path of git('ls-tree', '-r', '--name-only', '-z', base, '--', 'test').split('\0').filter(isScenarioTest)) {
    for (const id of testScenarios(path, git('show', `${base}:${path}`))) scenarios.delete(id);
  }
  return scenarios;
}

export function isMainPush(env = process.env) {
  return env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'push' && env.GITHUB_REF === 'refs/heads/main';
}

/** On Actions pushes to main, origin/main already points at the new tree. Fetch only the
 * previous tip if the depth-one checkout lacks it. PRs use the workflow's fetched base. */
export function pendingBaseRef(root, env = process.env) {
  if (!isMainPush(env)) return 'origin/main';
  const { before } = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  if (typeof before !== 'string' || !/^[a-f0-9]{40}$/.test(before) || /^0+$/.test(before)) {
    throw new Error('main push event has no valid previous commit');
  }
  try {
    gitAt(root, ['cat-file', '-e', `${before}^{commit}`]);
  } catch {
    gitAt(root, ['fetch', '--no-tags', '--depth=1', 'origin', before]);
  }
  return before;
}

/** `pending` is readPending's map (a Set of bare ids also works); `baseline` the default
 * branch's ids. An entry not in the baseline must name a ticket in `open` (openTickets). */
export function ledgerProblems(ledger, archived, pending, baseline, open = new Set()) {
  const { rules, scenarios, covered, problems } = ledger;
  const out = [...problems];
  for (const [id, rule] of rules) {
    if (rule.status === 'built' && !rule.sources.length) out.push(`${id} is built but no source file cites it`);
    if (rule.status === 'specified' && rule.tickets.length && rule.tickets.every((ticket) => archived.has(ticket))) {
      out.push(`${id} is specified but all its tickets are archived: ${rule.tickets.join(', ')}`);
    }
  }
  for (const id of scenarios.keys()) {
    if (!covered.has(id) && !pending.has(id)) out.push(`${id} has neither a test nor a pending entry`);
  }
  const tickets = pending instanceof Map ? pending : new Map([...pending].map((id) => [id, null]));
  for (const [id, ticket] of tickets) {
    if (!baseline.has(id)) {
      if (ticket === null) out.push(`${id} adds to the pending list without a ticket; its file must name the open ticket that builds it`);
      else if (!open.has(ticket)) out.push(`${id} adds to the pending list naming ${ticket}, which is not an open ticket in tickets/`);
    }
    if (!scenarios.has(id) || covered.has(id)) out.push(`${id} no longer needs a pending entry; remove it`);
  }
  return out;
}

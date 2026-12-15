#!/usr/bin/env node
// B-277: compare method/path shapes and table names (not contracts or columns).
// scripts/check-api-exceptions.json lists each discrepancy against the ticket that resolves it
// (`"POST /v1/widgets": "B-338"`). The lists are exact, and only shrink against the default
// branch, except that a new entry may name an open ticket that builds it (BATON_SPEC §90).
// Every exception needs an open owner, including entries inherited from the default branch.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { LOCAL_LOADERS } from './bundle.mjs';
import { exceptionProblems, growthProblem, openTickets, priorExceptions, TICKET_ID } from './lib/check-exceptions.mjs';
import { legacyRoutes, readMethods, routeKey, servedRoutes, writeDispatches } from './lib/core-routes.mjs';
import { parseMarkdown } from './lib/markdown.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const read = (path) => readFileSync(resolve(ROOT, path), 'utf8');

/** §90 excludes deferred tickets from the API inventory, but not from R-BTN-30's pending scenarios. */
export function openApiTickets(root) {
  return openTickets(root, ['deferred']);
}

async function load(entry) {
  const out = await build({ entryPoints: [resolve(ROOT, entry)], bundle: true, format: 'esm', platform: 'node', loader: LOCAL_LOADERS, write: false });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
}

export function specifiedRoutes(text) {
  return new Set(firstCells(text, 'Route').flatMap((cell) => {
    const parts = cell.children;
    if (!parts.length || parts.length % 2 === 0 || !parts.every((part, i) =>
      i % 2 === 0 ? part.type === 'inlineCode' : part.type === 'text' && /^\s*,\s*$/.test(part.value))) return [];
    const [first, ...aliases] = parts.filter((part) => part.type === 'inlineCode').map((part) => part.value);
    const route = /^(\w+(?:\/\w+)*)\s+(\/v1\/\S+)$/.exec(first);
    if (!route) return [];
    const [, methods, path] = route;
    const paths = [path, ...aliases.map((alias) => {
      if (!alias.startsWith('…/')) throw new Error(`unsupported route alias: ${alias}`);
      return path.slice(0, path.lastIndexOf('/')) + alias.slice(1);
    })];
    return methods.split('/').flatMap((method) => paths.map((path) => routeKey(method, path)));
  }));
}

function cellText(node) {
  if (node.type === 'text' || node.type === 'inlineCode') return node.value;
  return (node.children ?? []).map(cellText).join('');
}

function firstCells(text, column) {
  const cells = [];
  function visit(node) {
    if (node.type === 'table') {
      const [header, ...rows] = node.children;
      if (cellText(header.children[0]) === column) {
        for (const row of rows) if (row.children[0]) cells.push(row.children[0]);
      }
    } else for (const child of node.children ?? []) visit(child);
  }
  visit(parseMarkdown(text));
  return cells;
}

export function specifiedTables(text) {
  const tables = new Set();
  for (const { children: [name, ...rest] } of firstCells(text, 'Table')) {
    if (!rest.length && name?.type === 'inlineCode' && /^\w+$/.test(name.value)) tables.add(name.value);
  }
  return tables;
}

export function migratedTables(migrations) {
  const db = new DatabaseSync(':memory:');
  try {
    // The backfills move data, not schema. Apply the registered SQL in its actual order.
    for (const { sql } of migrations) db.exec(sql);
    return new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT GLOB 'sqlite_*'").all().map(({ name }) => name));
  } finally {
    db.close();
  }
}

function inventoryProblems(label, differences, exceptions, prior, open) {
  const problems = exceptionProblems(label, differences, exceptions);
  for (const [entry, ticket] of Object.entries(exceptions)) {
    if (typeof ticket !== 'string' || !TICKET_ID.test(ticket)) continue; // Already reported.
    const why = growthProblem(ticket, open);
    if (why) problems.push(`${label}: exception ${entry}; ${why}`);
    else if (prior && Object.hasOwn(prior, entry) && prior[entry] !== ticket && open.has(prior[entry])) {
      problems.push(`${label}: changed ticket for exception ${entry}`);
    }
  }
  return problems;
}

export function comparisonProblems(label, specified, built, exceptions, prior, open = new Set()) {
  const only = (left, right) => [...left].filter((entry) => !right.has(entry));
  return [
    ...inventoryProblems(`${label} specified but not built`, only(specified, built), exceptions.specifiedOnly, prior?.specifiedOnly, open),
    ...inventoryProblems(`${label} built but not specified`, only(built, specified), exceptions.builtOnly, prior?.builtOnly, open),
  ];
}

export function registeredReadRoutes(actions, reads, methods) {
  const implemented = new Set(reads.map(({ action }) => action));
  return actions.filter(({ id, http }) => implemented.has(id) && http.method === 'GET')
    .flatMap(({ http: { path } }) => methods.map((method) => routeKey(method, path)));
}

/** The registered routes `dispatches` (src/core/routes' `writeDispatches`) serve: each branch
 *  only the routes of its action it is confined to, never a route another branch handles. */
export function registeredWriteRoutes(actions, dispatches) {
  const byId = new Map(actions.map((action) => [action.id, action]));
  return [...dispatches].flatMap((dispatch) => {
    const action = byId.get(dispatch.id);
    if (action?.http.method !== 'POST') throw new Error(`no registered POST route for write handler ${dispatch.id}`);
    return servedRoutes(action, dispatch);
  });
}
/** Routes src/core/front.ts serves without the core (R-BTN-113, B-459). */
const FRONT_ROUTES = [{ path: '/v1/leg-join/keys', methods: ['GET', 'HEAD'] }];

export async function checkApiInventory() {
  const [{ ACTIONS }, { READS }, { MIGRATIONS }] = await Promise.all([
    load('src/core/actions.ts'), load('src/core/reads/index.ts'), load('src/migrations/index.ts'),
  ]);
  // B-272: the dispatchers moved out of baton.ts into src/core/routes/; each file is read alone.
  const routeFiles = ['src/core/baton.ts', ...readdirSync(resolve(ROOT, 'src/core/routes')).filter((f) => f.endsWith('.ts')).sort().map((f) => `src/core/routes/${f}`)];
  const routes = new Set(routeFiles.flatMap((path) => [...legacyRoutes(read(path))]));
  for (const route of registeredReadRoutes(ACTIONS, READS, readMethods(read('src/core/reads/index.ts')))) routes.add(route);
  // Routes the worker front answers itself, never forwarding to the core (B-459's public
  // leg-join keys): listed here, and each must still be served by src/core/front.ts.
  const front = read('src/core/front.ts');
  for (const { path, methods } of FRONT_ROUTES) {
    if (!front.includes(`pathname === '${path}'`)) throw new Error(`check:api: src/core/front.ts no longer serves ${path}; update FRONT_ROUTES`);
    for (const method of methods) routes.add(routeKey(method, path));
  }
  for (const route of registeredWriteRoutes(ACTIONS, routeFiles.flatMap((path) => writeDispatches(read(path))))) routes.add(route);
  const tables = migratedTables(MIGRATIONS);
  const specRoutes = specifiedRoutes(read('spec/BATON_SPEC/14-api.md'));
  const specTables = specifiedTables(read('spec/BATON_SPEC/13-data-model.md'));
  const file = 'scripts/check-api-exceptions.json';
  const exceptions = JSON.parse(read(file));
  const prior = priorExceptions(ROOT, file);
  const open = openApiTickets(ROOT);
  const problems = [
    ...comparisonProblems('route', specRoutes, routes, exceptions.routes, prior.routes, open),
    ...comparisonProblems('table', specTables, tables, exceptions.tables, prior.tables, open),
  ];
  for (const problem of problems) console.error(`check:api: ${problem}`);
  if (problems.length) return 1;
  console.log(`check:api OK — ${routes.size} core routes and ${tables.size} migrated tables compared with §14 and §13`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await checkApiInventory();

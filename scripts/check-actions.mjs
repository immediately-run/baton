#!/usr/bin/env node
// check-actions.mjs — `npm run check:actions` (B-204; BATON_SPEC §11.3 R-BTN-129): the action
// table of src/core/actions.ts against src/core/screens.ts and the registered dispatchers. Fails when a
// `ui.view` names no screen, when a `view` stands on an entry whose callers list no session,
// when an id breaks the grammar or is listed twice; lists, never failing, every screen no
// control names. The rules themselves are `checkActions` in src/core/actions.ts — one
// function, which the unit test drives with failing fixtures; this is its command line.
// `--json <file>` checks a table read from a file instead (the test's fixtures).
import { build } from 'esbuild';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LOCAL_LOADERS } from './bundle.mjs';
import { declaredRoutes, legacyRoutes, routeKey, servedRoutes, writeDispatches } from './lib/core-routes.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function load(file) {
  const out = await build({ entryPoints: [resolve(root, file)], bundle: true, format: 'esm', platform: 'node', loader: LOCAL_LOADERS, write: false, logLevel: 'silent' });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
}

/** Reads by id; writes route by route (B-25). Each registered write's declared routes are
 *  served by exactly one branch: a registry-driven one confined to them (`writes`, from
 *  `writeDispatches`) or a path guard (`guarded`, from `legacyRoutes`). Aliases one branch
 *  serves share its evidence; a route another branch handles fails when that branch is gone. */
export function checkDispatch(table, readIds, writes, guarded = new Set()) {
  const byId = new Map(table.map((action) => [action.id, action]));
  const kindOf = (action) => action.http.method === 'GET' ? 'read' : 'write';
  const seen = new Set();
  const served = new Map();
  const errors = [];
  for (const id of readIds) {
    if (byId.get(id) === undefined || kindOf(byId.get(id)) !== 'read') errors.push(`${id}: read handler has no matching action`);
    if (seen.has(id)) errors.push(`${id}: multiple handlers`);
    seen.add(id);
  }
  for (const dispatch of writes) {
    const action = byId.get(dispatch.id);
    if (action === undefined) {
      errors.push(`${dispatch.id}: route handler has no matching action`);
      continue;
    }
    const routes = servedRoutes(action, dispatch);
    if (!routes.length) errors.push(`${dispatch.id}: a handler serves none of its routes`);
    const mine = served.get(dispatch.id) ?? new Set();
    for (const route of routes) {
      if (seen.has(dispatch.id) || mine.has(route) || guarded.has(route)) errors.push(`${dispatch.id}: multiple handlers for ${route}`);
      mine.add(route);
    }
    served.set(dispatch.id, mine);
  }
  for (const action of table) {
    if (kindOf(action) === 'read' && seen.has(action.id)) continue;
    const mine = served.get(action.id) ?? new Set();
    const routes = [...new Set(declaredRoutes(action).map(({ method, path }) => routeKey(method, path)))];
    const missing = routes.filter((route) => !mine.has(route) && (kindOf(action) === 'read' || !guarded.has(route)));
    if (missing.length === routes.length) errors.push(`${action.id}: action has no handler`);
    else for (const route of missing) errors.push(`${action.id}: ${route} has no handler`);
  }
  return errors;
}

export function checkDispatchSources(table, readIds, sources) {
  const guarded = new Set(sources.flatMap((source) => [...legacyRoutes(source)]));
  // A literal route must not take over a registered action or introduce an action on a
  // migrated surface. The plain-git roster service has a separate credential verifier.
  const errors = [...guarded].flatMap((route) => {
    if (route === 'POST /v1/sync/roster') return [];
    const surface = / \/v1\/(owner|admin|session|sync)\//.exec(route)?.[1];
    return surface ? [`${route}: ${surface} route must dispatch through the registry`] : [];
  });
  return [...errors, ...checkDispatch(table, readIds, sources.flatMap(writeDispatches), guarded)];
}

export async function run(argv = process.argv.slice(2), log = console.log) {
  const actions = await load('src/core/actions.ts');
  const { SCREENS } = await load('src/core/screens.ts');
  const at = argv.indexOf('--json');
  const table = at >= 0 ? JSON.parse(readFileSync(resolve(argv[at + 1]), 'utf8')) : actions.ACTIONS;
  const { errors, uncontrolled } = actions.checkActions(table, SCREENS.map((s) => s.id));
  if (at < 0) {
    const { READS } = await load('src/core/reads/index.ts');
    const sources = readdirSync(resolve(root, 'src/core/routes')).filter((f) => f.endsWith('.ts'))
      .map((f) => readFileSync(resolve(root, 'src/core/routes', f), 'utf8'));
    const readIds = READS.map((r) => r.action);
    // The Access-only bootstrap probe still has a legacy GET guard, not a read-table handler.
    const probe = table.find((a) => a.id === 'ui.session');
    if (probe && sources.some((source) => legacyRoutes(source).has(routeKey(probe.http.method, probe.http.path)))) readIds.push(probe.id);
    errors.push(...checkDispatchSources(table, readIds, sources));
  }
  for (const e of errors) log(`check:actions: ${e}`);
  log(`check:actions: ${table.length} actions, ${table.filter((a) => a.ui).length} with a view; ${errors.length} error${errors.length === 1 ? '' : 's'}`);
  if (uncontrolled.length) log(`check:actions: screens with no control (${uncontrolled.length}): ${uncontrolled.join(', ')}`);
  return errors.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(await run());

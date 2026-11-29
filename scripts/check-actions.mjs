#!/usr/bin/env node
// check-actions.mjs — `npm run check:actions` (B-204; BATON_SPEC §11.3 R-BTN-129): the action
// table of src/shared/actions.mjs against src/core/screens.ts and the registered dispatchers. Fails when a
// `ui.view` names no screen, when a `view` stands on an entry whose callers list no session,
// when an id breaks the grammar or is listed twice; lists, never failing, every screen no
// control names. The rules themselves are `checkActions` in src/core/actions.ts — one
// function, which the unit test drives with failing fixtures; this is its command line.
// `--json <file>` checks a table read from a file instead (the test's fixtures).
import { build } from 'esbuild';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ACTIONS } from '../src/shared/actions.mjs';
import { LOCAL_LOADERS } from './bundle.mjs';
import { legacyRoutes, routeKey, writeActionIds } from './lib/core-routes.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function load(file) {
  const out = await build({ entryPoints: [resolve(root, file)], bundle: true, format: 'esm', platform: 'node', loader: LOCAL_LOADERS, write: false, logLevel: 'silent' });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
}

/** Only the dispatchers already driven by the registry; legacy paths are not inventoried here. */
export function checkDispatch(table, readIds, writeIds) {
  const expected = new Map(table.map(({ id, http }) => [id, http.method === 'GET' ? 'read' : 'write']));
  const seen = new Set();
  const errors = [];
  for (const [kind, ids] of [['read', readIds], ['write', writeIds]]) {
    for (const id of ids) {
      if (expected.get(id) !== kind) errors.push(`${id}: ${kind} handler has no matching action`);
      if (seen.has(id)) errors.push(`${id}: multiple handlers`);
      seen.add(id);
    }
  }
  for (const id of expected.keys()) if (!seen.has(id)) errors.push(`${id}: action has no handler`);
  return errors;
}

export function checkDispatchSources(table, readIds, sources) {
  return checkDispatch(table, readIds, sources.flatMap(writeActionIds));
}

export async function run(argv = process.argv.slice(2), log = console.log) {
  const actions = await load('src/core/actions.ts');
  const { SCREENS } = await load('src/core/screens.ts');
  const at = argv.indexOf('--json');
  const table = at >= 0 ? JSON.parse(readFileSync(resolve(argv[at + 1]), 'utf8')) : ACTIONS;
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

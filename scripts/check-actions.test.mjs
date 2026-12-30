import assert from 'node:assert/strict';
import { test } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { ACTIONS } from '../src/core/actions';
import { READS } from '../src/core/reads/index';
import { checkDispatch, checkDispatchSources } from './check-actions.mjs';
import { writeDispatches } from './lib/core-routes.mjs';

const ROUTES = new URL('../src/core/routes/', import.meta.url);
const routeSources = () => Object.fromEntries([...readdirSync(ROUTES).filter((f) => f.endsWith('.ts')).sort(), '../front.ts']
  .map((f) => [f, readFileSync(new URL(f, ROUTES), 'utf8')]));
const readIds = READS.map((r) => r.action);

function checkSources(sources) {
  const { '../front.ts': front, ...core } = sources;
  return checkDispatchSources(ACTIONS, readIds, Object.values(core), writeDispatches(front));
}

test('checks registered handlers and entries in both directions', () => {
  const table = [
    { id: 'repo.board', http: { method: 'GET', path: '/v1/repositories/{repository}/board' } },
    { id: 'admin.freeze', http: { method: 'POST', path: '/v1/admin/freeze' } },
  ];
  const freeze = { id: 'admin.freeze', prefixes: ['/v1/admin/'] };
  assert.deepEqual(checkDispatch(table, ['repo.board'], [freeze]), []);
  assert.deepEqual(checkDispatch(table, ['repo.board', 'repo.board', 'repo.extra'], []), [
    'repo.board: multiple handlers',
    'repo.extra: read handler has no matching action',
    'admin.freeze: action has no handler',
  ]);
  assert.deepEqual(checkDispatch(table, ['repo.board', 'admin.freeze'], []), [
    'admin.freeze: read handler has no matching action',
    'admin.freeze: action has no handler',
  ]);
  // A branch confined to another surface is no evidence for this route.
  assert.deepEqual(checkDispatch(table, ['repo.board'], [{ id: 'admin.freeze', prefixes: ['/v1/ui/'] }]), [
    'admin.freeze: a handler serves none of its routes',
    'admin.freeze: action has no handler',
  ]);
});

test('the source inventory preserves duplicate write handlers within and across files', () => {
  const source = `function adminRoute() {
  if (action?.id === 'admin.freeze') {
    return freeze();
  }
  if (action?.id === 'admin.key.revoke') {
    return revoke();
  }
}`;
  const branch = "  if (action?.id === 'admin.freeze') {";
  assert.ok(source.includes(branch));
  const table = [
    { id: 'admin.freeze', http: { method: 'POST', path: '/v1/admin/freeze' } },
    { id: 'admin.key.revoke', http: { method: 'POST', path: '/v1/admin/keys/{key}/revoke' } },
  ];
  assert.deepEqual(checkDispatchSources(table, [], [source]), []);
  const duplicate = source.replace(branch, `${branch.slice(0, -1)}return freeze();\n${branch}`);
  const expected = ['admin.freeze: multiple handlers for POST /v1/admin/freeze'];
  assert.deepEqual(checkDispatchSources(table, [], [duplicate]), expected);
  assert.deepEqual(checkDispatchSources(table, [], [source, source]), [...expected, 'admin.key.revoke: multiple handlers for POST /v1/admin/keys/{}/revoke']);
});

test('B-25: removing the signed owner resolve fails although the dashboard resolve remains', () => {
  const sources = routeSources();
  assert.deepEqual(checkSources(sources), []);
  // ownerRoute's signed `ticket.resolve` is its own branch; operatorRoute's serves the dashboard.
  const owner = sources['owner.ts'];
  const withoutOwner = owner.replace(/^ {2}if \(action\?\.id === 'ticket\.resolve'\) \{\n(?:.*\n)*? {2}\}\n/m, '');
  assert.notEqual(withoutOwner, owner);
  assert.ok(sources['operator.ts'].includes("if (action.id === 'ticket.resolve' && url.pathname.startsWith('/v1/ui/'))"));
  assert.deepEqual(checkSources({ ...sources, 'owner.ts': withoutOwner }), [
    'ticket.resolve: POST /v1/owner/{}/tickets/{}/resolve has no handler',
  ]);
  // A dashboard branch not confined to its route claims the signed one too: two handlers.
  const unconfined = sources['operator.ts'].replace(" && url.pathname.startsWith('/v1/ui/')", '');
  assert.deepEqual(checkSources({ ...sources, 'operator.ts': unconfined }), [
    'ticket.resolve: multiple handlers for POST /v1/owner/{}/tickets/{}/resolve',
  ]);
  // Removing the dashboard branch fails the same way from the other side.
  const withoutDashboard = sources['operator.ts'].replace(/^ {2}if \(action\.id === 'ticket\.resolve' && [^\n]*\{\n(?:.*\n)*? {2}\}\n/m, '');
  assert.notEqual(withoutDashboard, sources['operator.ts']);
  assert.deepEqual(checkSources({ ...sources, 'operator.ts': withoutDashboard }), [
    'ticket.resolve: POST /v1/ui/conditions/{}/resolve has no handler',
  ]);
});

test('S-BTN-100: deleting a converted dispatch fails the inventory', () => {
  const sources = routeSources();
  for (const [file, ids] of [
    ['index.ts', ['admin.repo.purge', 'runner.register']],
    ['public.ts', ['session.login', 'sequence.next']],
    ['runner.ts', ['probe.readings.post']],
    ['../front.ts', ['leg.join-keys']],
    ['admin.ts', writeDispatches(sources['admin.ts']).map(({ id }) => id)],
    ['session.ts', writeDispatches(sources['session.ts']).map(({ id }) => id)],
    ['sync.ts', writeDispatches(sources['sync.ts']).map(({ id }) => id)],
    ['owner.ts', writeDispatches(sources['owner.ts']).filter(({ prefixes }) => prefixes.includes('/v1/owner/'))
      .map(({ id }) => id).filter((id) => id !== 'ticket.resolve')],
  ]) {
    for (const id of ids) {
      const branch = `if (action?.id === '${id}')`;
      assert.ok(sources[file].includes(branch));
      const modified = { ...sources, [file]: sources[file].replace(branch, 'if (false)') };
      assert.deepEqual(checkSources(modified), [`${id}: action has no handler`]);
    }
  }
  const owner = sources['owner.ts'];
  const human = "if (action?.id === 'human-key.add' || action?.id === 'human-key.revoke')";
  assert.ok(owner.includes(human));
  assert.deepEqual(checkSources({ ...sources, 'owner.ts': owner.replace(human, 'if (false)') }), [
    'human-key.add: action has no handler', 'human-key.revoke: action has no handler',
  ]);
});

test('S-BTN-100: a literal dispatch on a migrated surface cannot bypass the registry', () => {
  const source = `function ownerRoute() {
    if (m === 'POST' && rest === 'surprise') return run();
  }`;
  const admin = `function adminRoute() {
    if (m === 'GET' && p === '/v1/admin/surprise') return run();
  }`;
  const session = `function sessionRoute() {
    if (req.method === 'POST' && url.pathname === '/v1/session/surprise') return run();
  }`;
  const sync = `function syncRoute() {
    if (req.method === 'GET' && url.pathname === '/v1/sync/surprise') return run();
  }`;
  assert.deepEqual(checkDispatchSources([], [], [source, admin, session, sync]), [
    'POST /v1/owner/{}/surprise: owner route must dispatch through the registry',
    'GET /v1/admin/surprise: admin route must dispatch through the registry',
    'POST /v1/session/surprise: session route must dispatch through the registry',
    'GET /v1/sync/surprise: sync route must dispatch through the registry',
  ]);
});

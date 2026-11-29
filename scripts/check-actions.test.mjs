import assert from 'node:assert/strict';
import { test } from 'vitest';
import { readFileSync } from 'node:fs';
import { checkDispatch, checkDispatchSources } from './check-actions.mjs';

test('checks registered handlers and entries in both directions', () => {
  const table = [
    { id: 'repo.board', http: { method: 'GET' } },
    { id: 'admin.freeze', http: { method: 'POST' } },
  ];
  assert.deepEqual(checkDispatch(table, ['repo.board'], ['admin.freeze']), []);
  assert.deepEqual(checkDispatch(table, ['repo.board', 'repo.board', 'repo.extra'], []), [
    'repo.board: multiple handlers',
    'repo.extra: read handler has no matching action',
    'admin.freeze: action has no handler',
  ]);
  assert.deepEqual(checkDispatch(table, ['repo.board', 'admin.freeze'], []), [
    'admin.freeze: read handler has no matching action',
  ]);
});

test('the source inventory preserves duplicate write handlers within and across files', () => {
  const source = readFileSync(new URL('../src/core/routes/admin.ts', import.meta.url), 'utf8');
  const branch = "  if (action?.id === 'admin.freeze') {";
  assert.ok(source.includes(branch));
  const table = ['admin.freeze', 'admin.key.revoke'].map((id) => ({ id, http: { method: 'POST' } }));
  assert.deepEqual(checkDispatchSources(table, [], [source]), []);
  const duplicate = source.replace(branch, `${branch.slice(0, -1)}return freeze();\n${branch}`);
  const expected = ['admin.freeze: multiple handlers'];
  assert.deepEqual(checkDispatchSources(table, [], [duplicate]), expected);
  assert.deepEqual(checkDispatchSources(table, [], [source, source]), [...expected, 'admin.key.revoke: multiple handlers']);
});

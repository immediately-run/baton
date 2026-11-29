import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkDispatch } from './check-actions.mjs';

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

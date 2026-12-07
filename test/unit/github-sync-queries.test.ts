/// <reference types="vite/client" />
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  GITHUB_SYNC_BATCH, GITHUB_SYNC_QUERIES, PR_COMMENTS, PR_DETAIL, checkVariables, detailVariables, queryById,
} from '../../src/shared/githubSyncQueries.mjs';
import { graphqlEndpoint } from '../../src/defaults/forges/github-facts';
import source from '../../src/shared/githubSyncQueries.mjs?raw';

// B-517: the sync's GraphQL documents are fixed shared source, each with the SHA-256 of its text
// as its id, so a forge gate can admit them by id and nothing else of /graphql.
it('gives every shared GraphQL document the SHA-256 of its text as its id, and defines no mutation', () => {
  expect(GITHUB_SYNC_QUERIES.map((q) => q.name)).toEqual(['BatonPrDetail', 'BatonPrComments']);
  for (const q of GITHUB_SYNC_QUERIES) {
    expect(q.id).toBe(createHash('sha256').update(q.document, 'utf8').digest('hex'));
    expect(q.document.startsWith(`query ${q.name}(`)).toBe(true);
    expect(q.document).not.toMatch(/\bmutation\b|\bsubscription\b/);
    expect(queryById(q.id)).toBe(q);
    // Every declared variable appears in the document, and the document uses no other.
    const used = new Set([...q.document.matchAll(/\$(\w+)/g)].map((m) => m[1]));
    expect([...used].sort()).toEqual(Object.keys(q.variables).sort());
  }
  expect(queryById('0'.repeat(64))).toBeNull();
});

it('keeps the documents literal: the source holds each one verbatim, built by no code', () => {
  for (const q of GITHUB_SYNC_QUERIES) {
    expect(source).toContain(`id: '${q.id}'`);
    expect(source).toContain(`document: \`${q.document}\``);
  }
});

it('fills the detail slots for 1 to 25 PRs, skipping the unused ones, and bounds every variable', () => {
  const two = detailVariables('immediately-run', 'baton', [7, 9]);
  expect([two.n0, two.i0, two.n1, two.i1, two.n2, two.i2, two[`n${GITHUB_SYNC_BATCH - 1}`]]).toEqual([7, true, 9, true, 9, false, 9]);
  expect(() => detailVariables('immediately-run', 'baton', [])).toThrow(/1 to 25/);
  expect(() => detailVariables('immediately-run', 'baton', [...Array(26).keys()].map((n) => n + 1))).toThrow(/1 to 25/);
  expect(() => detailVariables('bad owner', 'baton', [1])).toThrow(/owner/);
  expect(() => detailVariables('o', 'x"} mutation {', [1])).toThrow(/name/);
  expect(() => detailVariables('o', 'r', [0])).toThrow(/n0/);
  expect(() => detailVariables('o', 'r', [2 ** 31])).toThrow(/n0/);
  const ok = { owner: 'o', name: 'r.git-x_y', number: 3, after: 'Y3Vyc29yOnYyOpHOAAs=' };
  expect(checkVariables(PR_COMMENTS, ok)).toBe(ok);
  expect(() => checkVariables(PR_COMMENTS, { ...ok, extra: 1 })).toThrow(/unexpected variable extra/);
  expect(() => checkVariables(PR_COMMENTS, { ...ok, after: 'a'.repeat(201) })).toThrow(/after/);
  expect(() => checkVariables(PR_DETAIL, { owner: 'o', name: 'r' })).toThrow(/n0/);
});

it('finds GraphQL beside REST: api.github.com and a GitHub Enterprise Server host', () => {
  expect(graphqlEndpoint('https://api.github.com')).toBe('https://api.github.com/graphql');
  expect(graphqlEndpoint('https://ghe.example/api/v3')).toBe('https://ghe.example/api/graphql');
  expect(graphqlEndpoint('http://127.0.0.1:9/gate/')).toBe('http://127.0.0.1:9/gate/graphql');
});

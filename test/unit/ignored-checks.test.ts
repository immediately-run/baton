import { describe, expect, it, vi } from 'vitest';
import { countedChecks, ignoredChecks } from '../../src/defaults/ignored-checks';
import { forgeClient, forgeReader } from '../../src/defaults/forges';
import type { ForgeRepo } from '../../src/defaults/forges/types';

describe('S-BTN-473: ignored_checks', () => {
  it('is empty when absent and an exact set of names otherwise', () => {
    expect([...ignoredChecks({})]).toEqual([]);
    expect([...ignoredChecks({ ignored_checks: ['review-gate', 'review-gate', 'ci / gate'] })]).toEqual(['review-gate', 'ci / gate']);
  });

  it.each([null, 'review-gate', {}, [1], [''], [' '], [' review-gate'], ['a\nb'], ['a', null]].map((v) => [v]))('refuses %j', (ignored_checks) => {
    expect(() => ignoredChecks({ ignored_checks })).toThrow('ignored_checks must be an array of check names');
  });

  it('keeps a check without a name', () => {
    expect(countedChecks([{ name: 'a' }, {}, { name: 'b' }], new Set(['a', 'undefined']), (c: { name?: string }) => c.name)).toEqual([{}, { name: 'b' }]);
  });

  const oid = 'a'.repeat(40);
  it.each([
    { forge: 'github', host: 'github.com', body: { check_runs: [{ name: 'gate', conclusion: null }, { name: 'test', conclusion: 'success' }] } },
    { forge: 'gitlab', host: 'gitlab.com', body: [{ name: 'gate', status: 'pending' }, { name: 'test', status: 'success' }] },
    { forge: 'gitea', host: 'tea.example', body: { statuses: [{ context: 'gate', status: 'pending' }, { context: 'test', status: 'success' }] } },
  ] as const)('reads the names $forge gives its checks', async ({ forge, host, body }) => {
    const repo: ForgeRepo = { forge, path: 'o/r', webBase: `https://${host}/o/r` };
    const token = { GITHUB_TOKEN: 'x', GITLAB_TOKEN: 'x', GITEA_TOKEN: 'x' };
    const fetchImpl = vi.fn(async () => Response.json(body));
    const ignored = new Set(['gate']);
    expect(await forgeClient(repo, { env: token, fetchImpl }).headChecks(oid)).toEqual([null, 'success']);
    expect(await forgeClient(repo, { env: token, fetchImpl, ignoredChecks: ignored }).headChecks(oid)).toEqual(['success']);
    const sync = forgeReader({ log: () => {}, owns: () => true, pushers: [], ignoredChecks: ignored });
    expect(await sync(repo, { env: token, fetchImpl }).headChecks(oid)).toEqual(['success']);
  });
});

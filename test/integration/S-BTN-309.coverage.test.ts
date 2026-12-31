import { expect, it } from 'vitest';
import { COOPERATIVE } from '../../src/core/policy';
import { mappedCoverageScope, readMappedCoverage } from '../../src/defaults/pr-coverage';
import { compareCoverage, COVERAGE_TYPE, type CoverageObservation } from '../../src/shared/coverage';
import { githubFake } from '../githubFake';
import { cutover, Git, keyCall, rows, setAdminKeys, setClock, SSH_KEYS } from '../helpers';
import { makeKey } from '../lib/sshKeys';

it('S-BTN-309 admits only bounded, current coverage for the exact ticket scope', async () => {
  let time = Date.parse('2026-12-01T10:00:00Z');
  await setClock(time);
  const owner = await makeKey('ssh-ed25519', 'owner');
  const admin = await makeKey('ssh-ed25519', 'admin');
  const service = SSH_KEYS['vm-ed'];
  await setAdminKeys(admin);
  expect(await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).toMatchObject({ status: 200 });
  await cutover();
  const home = 'immediately-run/docs';
  const sibling = 'immediately-run/library';
  const ask = { ticket: { id: 'docs:T-1' }, repositories: [sibling],
    forge_home: { path: home, forge: 'github' as const, webBase: `https://github.com/${home}` } };
  const git = new Git().add('T-1', { repos: [sibling] });
  expect(await git.post()).toMatchObject({ status: 200 });
  const policy = (base_version: number, sources: string[]) => keyCall(owner, '/v1/owner/docs/policy', { base_version,
    policy: { ...COOPERATIVE, attestations: { ...COOPERATIVE.attestations, ...(sources.length ? { [COVERAGE_TYPE]: sources } : {}) } } }, 'PUT');
  const scope = mappedCoverageScope(ask);
  const path = '/v1/repositories/docs/attestations';
  const read = `${path}?type=${COVERAGE_TYPE}&live=1&subject=T-1&mapping_revision=${scope.mapping_revision}`;
  const get = async () => {
    const r = await keyCall(owner, read);
    expect(r.status).toBe(200);
    return r.json.coverage as CoverageObservation | null;
  };
  const sha = 'a'.repeat(40);
  const makePr = (state: 'open' | 'closed', number: number, repoId = 1) => ({ number, state,
    ...(state === 'closed' ? { merged_at: '2026-12-01T09:00:00Z', merge_commit_sha: sha } : {}),
    head: { ref: 'claude/T-1-fixture', sha, repo: { id: repoId } }, base: { ref: 'main', repo: { id: 1 } } });
  const list = `/repos/${sibling}/pulls?state=all`;
  const page2 = `${list}&page=2`;
  const routes: Record<string, unknown> = {
    [`/repos/${home}`]: { default_branch: 'main' }, [`/repos/${home}/pulls?state=all`]: [makePr('closed', 1)],
    [`/repos/${sibling}`]: { default_branch: 'main' }, [list]: [[makePr('closed', 2)], page2], [page2]: [makePr('open', 3, 99)],
  };
  const fetchImpl = ((input, init) => githubFake(routes)(String(input), { method: init?.method })) as typeof fetch;
  const observe = (mapping = ask) => readMappedCoverage(mapping, { env: { GH_TOKEN: 'fixture' }, fetchImpl }, time, String(time));
  const first = await observe();
  expect(await keyCall(service, path, first)).toMatchObject({ status: 403 });
  const admitted = await policy(1, [`service:${service.fingerprint}`]);
  expect(admitted.status, JSON.stringify(admitted.json)).toBe(200);
  expect(await keyCall(owner, path, first)).toMatchObject({ status: 403 });
  expect(await keyCall(service, path, { ...first, value: { ...first.value, repositories: [home], covered: [home] } })).toMatchObject({ status: 400 });
  expect(await keyCall(service, path, first)).toMatchObject({ status: 200 });
  const before = await get();
  expect(before).toEqual({ ...first.value, result: 'merged', ticket: ask.ticket.id, source: service.fingerprint, lapses_at: first.lapses_at });
  expect(await keyCall(owner, `${read}&digest=${first.value.digest}`)).toMatchObject({ status: 400 });

  routes[page2] = [makePr('open', 3)];
  await setClock(++time);
  const open = await observe();
  expect(await keyCall(service, path, open)).toMatchObject({ status: 200 });
  expect(compareCoverage(scope, before, await get(), time)).toBe('changed');
  expect(await get()).toMatchObject({ result: 'open' });
  const remap = mappedCoverageScope({ ...ask, branchPatterns: ['work/{ticket}-*'] });
  expect(await keyCall(owner, read.replace(scope.mapping_revision, remap.mapping_revision))).toMatchObject({ status: 200, json: { coverage: null } });
  expect(await keyCall(service, path, { ...first, nonce: 'late' })).toMatchObject({ status: 409 });

  delete routes[page2];
  await setClock(++time);
  const partial = await observe();
  expect(partial.value).toMatchObject({ result: 'unknown', covered: [home] });
  expect(await keyCall(service, path, partial)).toMatchObject({ status: 200 });
  expect(await get()).toBeNull();
  routes[page2] = [];
  await setClock(++time);
  const fresh = await observe();
  expect(await keyCall(service, path, fresh)).toMatchObject({ status: 200 });
  expect(compareCoverage(scope, before, await get(), time)).toBe('same');
  await setClock(fresh.lapses_at);
  expect(await get()).toBeNull();
  time = fresh.lapses_at + 1;
  await setClock(time);
  expect(await keyCall(service, path, await observe())).toMatchObject({ status: 200 });
  expect(await get()).toMatchObject({ result: 'merged' });
  expect(await policy(2, [])).toMatchObject({ status: 200 });
  expect(await get()).toBeNull();
  expect(await keyCall(service, path, await observe())).toMatchObject({ status: 403 });
  const stored = await rows<{ value_json: string }>('SELECT value_json FROM attestations WHERE ticket_id = ? AND type = ? ORDER BY id', ask.ticket.id, COVERAGE_TYPE);
  expect(stored).toHaveLength(5);
  expect(JSON.parse(stored[0].value_json)).toEqual(first.value);
});

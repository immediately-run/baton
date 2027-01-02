import { expect, it } from 'vitest';
import { COOPERATIVE } from '../../src/core/policy';
import { unmetAttestations, validRequirement } from '../../src/core/attestationRequirements';
import { mappedCoverageScope, readMappedCoverage } from '../../src/defaults/pr-coverage';
import { compareCoverage, COVERAGE_TYPE, type CoverageObservation } from '../../src/shared/coverage';
import { githubFake } from '../githubFake';
import { Git, keyCall, rows, setAdminKeys, setClock, SSH_KEYS, syncToken, withCore } from '../helpers';
import { makeKey } from '../lib/sshKeys';

it('S-BTN-309 admits only bounded, current coverage for the exact ticket scope', async () => {
  let time = Date.parse('2026-12-01T10:00:00Z');
  await setClock(time);
  const owner = await makeKey('ssh-ed25519', 'owner');
  const admin = await makeKey('ssh-ed25519', 'admin');
  const service = SSH_KEYS['vm-ed'];
  await setAdminKeys(admin);
  expect(await keyCall(admin, '/v1/admin/repositories', { id: 'baton', owner_keys_add: [owner.publicKey], forge_repo_id: '10' })).toMatchObject({ status: 200 });
  const home = 'immediately-run/baton';
  const sibling = 'acme/library';
  const entry = { path: sibling, forge: 'github' as const, host: 'github.com', repo_id: '7001', owner_id: '31', web_base: `https://github.com/${sibling}` };
  const settings = (id?: string) => {
    const { path, forge, host, owner_id } = entry;
    return keyCall(owner, '/v1/owner/baton/settings', { code_repos: id ? [{ path, forge, host, owner_id, repo_id: id }] : [] }, 'PUT');
  };
  expect(await settings('7001')).toMatchObject({ status: 200 });
  const ask = { ticket: { id: 'baton:T-1' }, repositories: [sibling],
    forge_home: { path: home, forge: 'github' as const, webBase: `https://github.com/${home}`, forge_repo_id: '10' }, forge_repositories: [entry] };
  const token = await syncToken({ repository: home, job_workflow_ref: `${home}/.github/workflows/baton-sync.yml@refs/heads/main` });
  const git = new Git(token).add('T-1', { repos: [sibling] });
  expect(await git.post()).toMatchObject({ status: 200 });
  const policy = (base_version: number, sources: string[]) => keyCall(owner, '/v1/owner/baton/policy', { base_version,
    policy: { ...COOPERATIVE, attestations: { ...COOPERATIVE.attestations, ...(sources.length ? { [COVERAGE_TYPE]: sources } : {}) } } }, 'PUT');
  const scope = mappedCoverageScope(ask);
  const path = '/v1/repositories/baton/attestations';
  const read = `${path}?type=${COVERAGE_TYPE}&live=1&subject=T-1&mapping_revision=${scope.mapping_revision}`;
  const get = async (mapping = scope) => {
    const r = await keyCall(owner, read.replace(scope.mapping_revision, mapping.mapping_revision));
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
    [`/repos/${home}`]: { default_branch: 'main', id: 10 }, [`/repos/${home}/pulls?state=all`]: [makePr('closed', 1)],
    [`/repos/${sibling}`]: { default_branch: 'main', id: 7001, owner: { id: 31 } }, [list]: [[makePr('closed', 2)], page2], [page2]: [makePr('open', 3, 99)],
  };
  const fetchImpl = ((input, init) => githubFake(routes)(String(input), { method: init?.method })) as typeof fetch;
  const observe = (mapping = ask) => readMappedCoverage(mapping, { env: { GH_TOKEN: 'fixture' }, fetchImpl }, time, String(time));
  const first = await observe();
  expect(await keyCall(service, path, first)).toMatchObject({ status: 403 });
  const admitted = await policy(1, [`service:${service.fingerprint}`]);
  expect(admitted.status, JSON.stringify(admitted.json)).toBe(200);
  expect(await keyCall(owner, path, first)).toMatchObject({ status: 403 });
  expect(await keyCall(service, path, { ...first, value: { ...first.value, covered: [0] } })).toMatchObject({ status: 400 });
  expect(await keyCall(service, path, first)).toMatchObject({ status: 200 });
  const before = await get();
  expect(before).toEqual({ ...first.value, repositories: scope.repositories, covered: scope.repositories,
    result: 'merged', ticket: ask.ticket.id, source: service.fingerprint, lapses_at: first.lapses_at });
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
  expect(partial.value).toMatchObject({ result: 'unknown', known_open: false, covered: [1] });
  expect(await keyCall(service, path, partial)).toMatchObject({ status: 200 });
  expect(await get()).toBeNull();
  const requirement = { type: COVERAGE_TYPE, subject: 'work' } as const;
  for (const trusted of [false, true]) expect(validRequirement(requirement, trusted)).toBe(false);
  const blocks = () => withCore((core) => unmetAttestations(core.store, [requirement], { subject: partial.subject,
    leg: 'implement', now: time, policy: { [COVERAGE_TYPE]: [`service:${service.fingerprint}`] }, inputs: () => ({}) }));
  expect(await blocks()).toEqual([]);

  const homeList = `/repos/${home}/pulls?state=all`;
  routes[homeList] = [makePr('closed', 1), makePr('open', 4)];
  await setClock(++time);
  expect(await keyCall(service, path, await observe())).toMatchObject({ status: 200 });
  expect(await get()).toMatchObject({ result: 'unknown', known_open: true, covered: [home], source: service.fingerprint });
  expect(compareCoverage(scope, before, await get(), time)).toBe('unknown');
  expect(await blocks()).toEqual([]);

  routes[homeList] = [makePr('closed', 1)];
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
  expect(await settings()).toMatchObject({ status: 200 });
  expect(await get()).toBeNull();
  await setClock(++time);
  const homeOnly = { ...ask, repositories: [], forge_repositories: [] };
  const reduced = await observe(homeOnly);
  expect(reduced.value).toMatchObject({ result: 'merged', covered: [0] });
  expect(await keyCall(service, path, reduced)).toMatchObject({ status: 400 });
  expect(await get(mappedCoverageScope(homeOnly))).toBeNull();
  expect(await settings('7002')).toMatchObject({ status: 200 });
  expect(await get()).toBeNull(); // Same path, old query, no board sync.
  expect(await keyCall(service, path, await observe())).toMatchObject({ status: 400 });
  const updated = { ...ask, forge_repositories: [{ ...entry, repo_id: '7002' }] };
  routes[`/repos/${sibling}`] = { default_branch: 'main', id: 7002, owner: { id: 31 } };
  await setClock(++time);
  expect(await keyCall(service, path, await observe(updated))).toMatchObject({ status: 200 });
  expect(await get(mappedCoverageScope(updated))).toMatchObject({ result: 'merged' });
  expect(await get()).toBeNull();

  routes[`/repos/${home}`] = { default_branch: 'main', id: 99 };
  await setClock(++time);
  const replacement = await observe(updated);
  expect(replacement.value).toMatchObject({ result: 'unknown', known_open: false, covered: [0] });
  expect(await keyCall(service, path, replacement)).toMatchObject({ status: 200 });
  expect(await get(mappedCoverageScope(updated))).toBeNull();
  routes[`/repos/${home}`] = { default_branch: 'main', id: 10 };
  await setClock(++time);
  expect(await keyCall(service, path, await observe(updated))).toMatchObject({ status: 200 });
  const current = await get(mappedCoverageScope(updated));
  expect(current).toMatchObject({ result: 'merged' });
  expect(await policy(2, [])).toMatchObject({ status: 200 });
  expect(await get(mappedCoverageScope(updated))).toBeNull();
  await setClock(current!.lapses_at);
  time = current!.lapses_at;
  expect(await blocks()).toEqual([]); // The expired record cannot block a leg either.
  expect(await keyCall(service, path, await observe(updated))).toMatchObject({ status: 403 });
  const stored = await rows<{ value_json: string }>('SELECT value_json FROM attestations WHERE ticket_id = ? AND type = ? ORDER BY id', ask.ticket.id, COVERAGE_TYPE);
  expect(stored).toHaveLength(9);
  expect(JSON.parse(stored[0].value_json)).toEqual(first.value);
});

it('S-BTN-309 posts coverage for the full home-plus-64 repository scope within the work-record limit', async () => {
  const time = Date.parse('2026-12-01T10:00:00Z');
  await setClock(time);
  const owner = await makeKey('ssh-ed25519', 'owner');
  const admin = await makeKey('ssh-ed25519', 'admin');
  const service = SSH_KEYS['vm-ed'];
  await setAdminKeys(admin);
  expect(await keyCall(admin, '/v1/admin/repositories', { id: 'baton', owner_keys_add: [owner.publicKey] })).toMatchObject({ status: 200 });
  const home = 'immediately-run/baton';
  const repositories = Array.from({ length: 64 }, (_, i) => `immediately-run/mapped-repository-number-${i}`);
  const token = await syncToken({ repository: home, job_workflow_ref: `${home}/.github/workflows/baton-sync.yml@refs/heads/main` });
  expect(await new Git(token).add('T-1', { repos: repositories }).post()).toMatchObject({ status: 200 });
  expect(await keyCall(owner, '/v1/owner/baton/policy', { base_version: 1,
    policy: { ...COOPERATIVE, attestations: { ...COOPERATIVE.attestations, [COVERAGE_TYPE]: [`service:${service.fingerprint}`] } },
  }, 'PUT')).toMatchObject({ status: 200 });
  const ask = { ticket: { id: 'baton:T-1' }, repositories, forge_home: { path: home, forge: 'github' as const, webBase: `https://github.com/${home}` } };
  const pull = { state: 'closed', number: 1, merged_at: '2026-12-01T09:00:00Z', merge_commit_sha: 'a'.repeat(40),
    head: { ref: 'claude/T-1-fixture', sha: 'a'.repeat(40), repo: { id: 1 } }, base: { ref: 'main', repo: { id: 1 } } };
  const fake = githubFake(Object.fromEntries([home, ...repositories].flatMap((repo) => [
    [`/repos/${repo}`, { default_branch: 'main' }], [`/repos/${repo}/pulls?state=all`, [pull]],
  ])));
  const fetchImpl = ((input, init) => fake(String(input), { method: init?.method })) as typeof fetch;
  const reading = await readMappedCoverage(ask, { env: { GH_TOKEN: 'fixture' }, fetchImpl }, time, 'max');
  expect(reading.value).toMatchObject({ result: 'merged', covered: Array.from({ length: 65 }, (_, i) => i) });
  const path = '/v1/repositories/baton/attestations';
  expect(await keyCall(service, path, reading)).toMatchObject({ status: 200 });
  const live = await keyCall(owner, `${path}?type=${COVERAGE_TYPE}&live=1&subject=T-1&mapping_revision=${reading.value.mapping_revision}`);
  expect(live).toMatchObject({ status: 200, json: { coverage: { result: 'merged', covered: [home, ...repositories].sort() } } });
});

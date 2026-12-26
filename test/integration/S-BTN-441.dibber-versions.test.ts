import { beforeEach, describe, expect, it } from 'vitest';
import { DIBBER_VERSION, compareVersions, dibberClientVersionOf } from '../../src/shared/versions.mjs';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';
import { Git, ORIGIN, claimItem, course, cutover, keyCall, rawCall, register, requestId, rows, seedRepositoryOwner, setAdminKeys, setClock, withCore } from '../helpers';
import { makeKey, signedRequest, type TestKey } from '../lib/sshKeys';

const now = Date.parse('2026-12-15T12:00:00Z');
const header = 'Dibber-Client-Versions';
const versions = `min=0.1.0, recommended=${DIBBER_VERSION}`;
const source = (dibber: unknown) => ({ source: { kind: 'markdown', dibber } });
let admin: TestKey;
let owner: TestKey;

beforeEach(async () => {
  await setClock(now);
  admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'owner');
  await setAdminKeys(admin);
  await seedRepositoryOwner({ repository_id: 'docs', public_key: owner.publicKey, fingerprint: owner.fingerprint, added_by: `admin:${admin.fingerprint}`, added_at: now });
});

function raw(path: string, client = 'baton/0.1.4') {
  return rawCall(new Request(ORIGIN + path, { headers: { 'Baton-Client': client } }));
}

async function signed(key: TestKey, path: string, method: string, body?: unknown, dibber?: string) {
  return rawCall(await signedRequest(key, ORIGIN + path, {
    created: now / 1000, method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Baton-Client': 'baton/0.1.4', ...(dibber === undefined ? {} : { 'Dibber-Client': dibber }) },
  }));
}

async function notices() {
  const { json } = await keyCall(admin, '/v1/repositories/docs/conditions?open=1');
  return json.conditions.filter((c: { type: string }) => c.type === 'baton.dibber');
}

const setRecommended = (version: unknown) => keyCall(admin, '/v1/admin/settings', { recommended_dibber: version }, 'PUT');

describe('S-BTN-441 Dibber floor at filing', () => {
  it('states Dibber versions in core and on front refusals and learns the raised recommendation', async () => {
    const direct = await withCore(async (core) => (await core.fetch(new Request(ORIGIN + '/v1/no-such-route'))).headers.get(header));
    expect(direct).toBe(versions);
    for (const [client, status] of [['baton/0.1.3', 426], ['baton/0.1.4', 401]] as const) {
      const res = await raw('/v1/sync/head', client);
      expect([res.status, res.headers.get(header)]).toEqual([status, versions]);
    }
    expect((await raw('/')).headers.get(header)).toBeNull();
    for (const invalid of ['0.0.1', `${DIBBER_VERSION}-rc.1`, '1.0.0+build', null]) {
      expect((await setRecommended(invalid)).json.code).toBe('invalid-params');
    }
    expect((await setRecommended('1.0.0')).status).toBe(200);
    const author = await signed(admin, '/v1/admin/settings', 'GET');
    expect(author.headers.get(header)).toBe('min=0.1.0, recommended=1.0.0');
    expect(await author.json()).toMatchObject({ recommended_dibber: '1.0.0' });
    expect((await raw('/v1/sync/head')).headers.get(header)).toBe('min=0.1.0, recommended=1.0.0');
    expect((await raw('/v1/sync/head', 'baton/0.1.3')).headers.get(header)).toBe('min=0.1.0, recommended=1.0.0');
  });

  it('refuses old Dibber only on authorized ticket takes, without recording or taking a number', async () => {
    const take = (key: TestKey, kind: string, dibber?: string) => signed(key, `/v1/repositories/docs/sequences/${kind}/next`, 'POST', undefined, dibber);
    const stranger = await makeKey('ssh-ed25519', 'stranger');
    expect((await take(stranger, 'ticket-b', 'dibber/0.0.1')).status).toBe(401);
    const before = await rows("SELECT seq FROM events WHERE kind = 'sequence'");
    for (const [value, dibber] of [['dibber/0.0.1', '0.0.1'], ['dibber/0.1.0-rc.1', '0.1.0-rc.1'], ['dibber/00.1.0', '0.0.0'], [`dibber/1.0.0-${'a'.repeat(80)}`, '0.0.0']]) {
      const res = await take(admin, 'ticket-b', value);
      expect([res.status, res.headers.get(header)]).toEqual([426, versions]);
      expect(await res.json()).toMatchObject({ code: 'dibber-too-old', dibber, min: '0.1.0', recommended: DIBBER_VERSION });
    }
    expect(await rows("SELECT seq FROM events WHERE kind = 'sequence'")).toEqual(before);
    expect(await rows('SELECT * FROM sequences')).toEqual([]);
    expect(await (await take(admin, 'ticket-b')).json()).toMatchObject({ number: 1 });
    expect(await (await take(admin, 'ticket-b', 'dibber/0.1.0')).json()).toMatchObject({ number: 2 });
    expect(await (await take(admin, 'rule', 'dibber/0.0.1')).json()).toMatchObject({ number: 1 });
    expect((await signed(admin, '/v1/repositories/docs/tickets', 'GET', undefined, 'dibber/0.0.1')).status).toBe(200);
  });

  it('parses the longest version exactly and orders large numeric prereleases', () => {
    const max = `999999999.999999999.999999999-${'a'.repeat(32)}`;
    expect(dibberClientVersionOf(`dibber/${max}`)).toBe(max);
    expect(compareVersions('0.8.0-rc.1', '0.8.0')).toBe(-1);
    expect(compareVersions('0.8.0-10000000000000000001', '0.8.0-10000000000000000002')).toBe(-1);
  });
});

describe('S-BTN-442 the arena Dibber notice', () => {
  it('reports absent or stale pins and maintains a single notice across posts and settings changes', async () => {
    const git = new Git();
    const stale = async () => (await keyCall(admin, '/v1/admin/tenant')).json.diagnostics.stale_dibber;
    expect(await stale()).toContainEqual(expect.objectContaining({ repository: 'docs', pin: null }));
    expect((await git.post(source({ reads: '1.0' }))).status).toBe(200);
    expect(await notices()).toEqual([]);
    expect(await stale()).toContainEqual(expect.objectContaining({ repository: 'docs', pin: null }));
    expect((await git.refresh(source({ pin: DIBBER_VERSION, spec: '1.1', reads: '1.0' }))).status).toBe(200);
    expect(await stale()).not.toContainEqual(expect.objectContaining({ repository: 'docs' }));
    const minor = await notices();
    expect(minor).toMatchObject([{ ticket_id: null, disposition: 'notify', detail: { spec: '1.1', reads: '1.0', gate: false } }]);
    expect((await git.post({ source: { kind: 'markdown' } })).status).toBe(200);
    expect(await notices()).toEqual(minor);
    expect((await git.refresh(source({ pin: DIBBER_VERSION, spec: '1.0', reads: '1.0' }))).status).toBe(200);
    expect(await notices()).toEqual([]);
    expect((await setRecommended('1.0.0')).status).toBe(200);
    expect(await notices()).toMatchObject([{ detail: { pin: DIBBER_VERSION, recommended: '1.0.0', gate: false } }]);
    expect(await stale()).toContainEqual(expect.objectContaining({ repository: 'docs', pin: DIBBER_VERSION }));
    expect((await git.post(source({ pin: '1.0.0', reads: '1.0' }))).status).toBe(200);
    expect(await notices()).toEqual([]);
    expect(await stale()).not.toContainEqual(expect.objectContaining({ repository: 'docs' }));
  });

  it('rejects invalid bounded declarations without replacing the last accepted one', async () => {
    const git = new Git();
    expect((await git.post(source({ reads: '1.0' }))).status).toBe(200);
    for (const invalid of [{}, null, { reads: '01.0' }, { reads: '1.0', other: 'x' }, { reads: '1.0', pin: '1.0.0-01' },
      { reads: '1.0', pin: '1000000000.0.0' }, { reads: '1.0', pin: `1.0.0-${'x'.repeat(33)}` }, { reads: '1.0', spec: '1.1000000000' }]) {
      expect(await git.post(source(invalid))).toMatchObject({ status: 400, code: 'invalid-params' });
    }
    expect(await rows("SELECT source_dibber FROM board_head WHERE repository_id = 'docs'")).toEqual([{ source_dibber: '{"reads":"1.0"}' }]);
  });
});

describe('S-BTN-445 a pin below min', () => {
  it('refuses new runner and session claims, leaves held claims alone and lifts on an accepted pin at min', async () => {
    const git = new Git().add('T-1').add('T-2').add('T-3');
    git.registry = [course(3, 3, { course: { ...roadmapPr, legs: { ...roadmapPr.legs, implement: { ...roadmapPr.legs.implement, sessions: 'allow' } } } })];
    const session = (ticket_id: string) => keyCall(owner, '/v1/session/claims', { ticket_id, request_id: requestId() });
    expect((await git.post()).status).toBe(200);
    await cutover();
    const held = await session('docs:T-1');
    expect(held.status).toBe(200);
    const { secret } = await register();
    expect((await git.post(source({ pin: '0.0.1', reads: '1.0' }))).status).toBe(200);
    const refuse = { code: 'not-eligible', rule: 'dibber', rule_code: 'dibber-pin' };
    for (const claimed of [await claimItem('vm-a', secret, { ticket_id: 'docs:T-2' }), await claimItem('vm-a', secret), await session('docs:T-2')]) {
      expect(claimed).toMatchObject({ status: 409, json: refuse });
    }
    const ready = await keyCall(admin, '/v1/repositories/docs/tickets?state=ready');
    expect(ready.json.tickets).toContainEqual(expect.objectContaining({ ticket_id: 'docs:T-2', eligible_runners: [], failed_rule: 'dibber-pin' }));
    expect(await notices()).toMatchObject([{ detail: { pin: '0.0.1', min: '0.1.0', gate: true } }]);
    expect(await rows('SELECT ticket_id, status FROM claims')).toEqual([{ ticket_id: 'docs:T-1', status: 'active' }]);
    expect(await rows("SELECT id FROM conditions WHERE type = 'baton.dibber' AND ticket_id IS NOT NULL")).toEqual([]);
    expect((await keyCall(owner, `/v1/session/claims/${held.json.claim_id}/advance`, { leg: 'implement' })).status).toBe(200);
    expect((await git.refresh()).status).toBe(200);
    expect((await claimItem('vm-a', secret, { ticket_id: 'docs:T-2' })).json).toMatchObject(refuse);
    expect((await git.refresh(source({ pin: '0.1.0', reads: '1.0' }))).status).toBe(200);
    expect(await notices()).toMatchObject([{ detail: { pin: '0.1.0', gate: false } }]);
    expect((await claimItem('vm-a', secret, { ticket_id: 'docs:T-2' })).status).toBe(200);
    expect((await git.refresh(source({ reads: '1.0' }))).status).toBe(200);
    expect((await session('docs:T-3')).status).toBe(200);
  });
});

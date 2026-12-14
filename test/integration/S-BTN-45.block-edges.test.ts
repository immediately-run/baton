// S-BTN-45: leg-scoped decisions and repository scope; readings still keep their own validation and state.
import { describe, it, expect, beforeEach } from 'vitest';
import { Git, cutover, keyCall, placed, rows, setAdminKeys, setClock, syncCall, syncToken, tick } from '../helpers';
import { makeKey, type TestKey } from '../lib/sshKeys';
import { grantedRunner, signed, SCHEMA } from '../lib/fleet';

const T0 = Date.parse('2026-10-16T12:00:00Z');
const MIN = 60_000;
const DS = 'llm:deepseek-v4-flash';
const GLM = 'llm:glm-5';
const GO = 'opencode-go:go_plus';
const CAPS = ['agent-venue'];

let admin: TestKey;
let owner: TestKey;
let opsOwner: TestKey;
let probe: TestKey;
let git: Git;

const blocksOf = async (local: string) => (await signed(owner, `/v1/repositories/docs/tickets/${local}/blocks`)).json;
const stateOf = async (instance: string) => (await rows<{ state: string }>('SELECT state FROM instance_states WHERE instance = ?', instance))[0]?.state;

beforeEach(async () => {
  await setClock(T0);
  admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'docs-owner');
  opsOwner = await makeKey('ssh-ed25519', 'ops-owner');
  probe = await makeKey('ssh-ed25519', 'probe');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'ops', github: 'immediately-run/ops', default_branch: 'main',
    sync_workflow: '.github/workflows/baton-sync.yml', owner_keys: [opsOwner.publicKey] })).status).toBe(200);
  for (const name of [DS, GLM]) expect((await keyCall(admin, '/v1/admin/resources', { name, scope: 'account', detail_schema: SCHEMA })).status).toBe(200);
  expect((await keyCall(admin, '/v1/admin/instances', { name: GO, serves: [DS, GLM], repositories: ['docs'] })).status).toBe(200);
  expect((await keyCall(admin, '/v1/admin/probes', { public_key: probe.publicKey, label: 'quota probe' })).status).toBe(200);
  git = new Git().add('D');
  expect((await git.post()).status).toBe(200);
  await cutover(T0);
});

describe('S-BTN-45 the edges of blocks', () => {
  it('refuses a schema outside the subset, and an instance serving resources of two schemas', async () => {
    expect((await keyCall(admin, '/v1/admin/resources', { name: 'disk:fileserver-1', scope: 'service', detail_schema: { $ref: '#/x' } })).json).toMatchObject({ code: 'invalid-params' });
    expect((await keyCall(admin, '/v1/admin/resources', { name: 'llm:other', scope: 'account', detail_schema: { type: 'object' } })).status).toBe(200);
    expect((await keyCall(admin, '/v1/admin/instances', { name: 'acct:two', serves: [DS, 'llm:other'], repositories: ['docs'] })).json).toMatchObject({ code: 'invalid-params' });
    // A resource registered again with another scope is a conflict; the same one is idempotent.
    expect((await keyCall(admin, '/v1/admin/resources', { name: DS, scope: 'service', detail_schema: SCHEMA })).json).toMatchObject({ code: 'conflict' });
    expect((await keyCall(admin, '/v1/admin/resources', { name: DS, scope: 'account', detail_schema: SCHEMA })).status).toBe(200);
  });

  it('isolates repositories, refuses bad detail, lapses at until, and orders the readings', async () => {
    // A runner granted only on ops reports on go_plus, which lists docs alone: refused. Its
    // heartbeat sends the retired `uses` (B-168): read as absent, logged `deprecated-field`, and
    // never a refused name — the heartbeat succeeds.
    const opsRunner = await grantedRunner(opsOwner, 'ops', 'opsw', CAPS, [GO]);
    const hb = await opsRunner.beat({ uses: ['Not A Name', GO] });
    expect(hb.status).toBe(200);
    expect(hb.json.refused_uses).toBeUndefined();
    expect(await rows<{ field: string }>(`SELECT json_extract(detail_json, '$.field') AS field FROM events WHERE kind = 'deprecated-field'`)).toEqual([{ field: 'heartbeat.uses' }]);
    expect((await opsRunner.call('/v1/runner/readings', { readings: [{ instance: GO, available: false }] })).json.refused).toEqual([{ instance: GO, code: 'forbidden' }]);

    // W1 reports go_plus unavailable until +20 min.
    const w1 = await grantedRunner(owner, 'docs', 'w1', CAPS, [GO]);
    const posted = await w1.call('/v1/runner/readings', { readings: [
      { instance: GO, available: false, until: T0 + 20 * MIN, valid_for_s: 24 * 3600 },
      { instance: GO, kind: 'measure', detail: { used: -1 } },
    ] });
    expect(posted.json.refused).toEqual([{ instance: GO, code: 'invalid-params', message: expect.stringMatching(/at least 0/) }]);
    // The second reading a minute is refused for the same runner and instance (the measure the
    // first post carried was stored beside the state — one a minute per kind — and rides its 31
    // days through the block below, R-BTN-101).
    expect((await w1.call('/v1/runner/readings', { readings: [{ instance: GO, available: true }] })).json.refused).toEqual([{ instance: GO, code: 'rate-limited' }]);

    // At +20 min the reading lapses at its `until`, not after 24 h.
    await setClock(T0 + 20 * MIN);
    await w1.beat();
    await tick();
    expect(await stateOf(GO)).toBe('unknown');

    // An administrator's reading is one more instrument's (R-BTN-76, B-168): no precedence — the
    // latest in force sets the state. A probe posts go_plus unavailable for 30 minutes; the
    // administrator's available, a minute later and for an hour, sets it back, and the probe's
    // posting again is the latest of all.
    await setClock(T0 + 21 * MIN);
    await w1.beat();
    expect((await signed(probe, '/v1/probe/readings', { body: { readings: [{ instance: GO, available: false, valid_for_s: 30 * 60 }] } })).json).toMatchObject({ ok: true, refused: [] });
    expect(await stateOf(GO)).toBe('unavailable');
    await setClock(T0 + 22 * MIN);
    expect((await keyCall(admin, '/v1/admin/readings', { readings: [{ instance: GO, available: true, valid_for_s: 3600 }] })).json).toMatchObject({ ok: true, refused: [] });
    expect(await stateOf(GO)).toBe('available');
    // A reading still carrying `nonce` and `signature` — its retired signature, R-BTN-181 — is
    // stored without them, each logged `deprecated-field` once for the administrator.
    await setClock(T0 + 23 * MIN);
    expect((await keyCall(admin, '/v1/admin/readings', { readings: [{ instance: GO, available: false, valid_for_s: 3600, nonce: 'abcdef12', signature: 'c2lnbmF0dXJl' }] })).json).toMatchObject({ ok: true, refused: [] });
    expect(await stateOf(GO)).toBe('unavailable');
    expect(await rows<{ field: string }>(`SELECT json_extract(detail_json, '$.field') AS field FROM events WHERE kind = 'deprecated-field' AND json_extract(detail_json, '$.field') LIKE 'reading.%' ORDER BY seq`)).toEqual([{ field: 'reading.nonce' }, { field: 'reading.signature' }]);
    // At +97 min every reading is over — the probe's half-hour, and both of the administrator's
    // hours (the one posted with the retired signature had no `until`: in force for its hour, then
    // gone): go_plus is unknown. Each beat is a
    // minute of the runner's lease — the reading fixed since 12:23, past the one-a-minute rule —
    // so it stays live until the first tick that drops the last reading adsorbs its lapse.
    for (let t = T0 + 24 * MIN; t <= T0 + 97 * MIN; t += MIN) {
      await setClock(t);
      await w1.beat();
    }
    await tick();
    expect(await stateOf(GO)).toBe('unknown');
    expect(await rows(`SELECT DISTINCT instance FROM instance_readings`)).toEqual([]);

  }, 30_000);

  it('a leg decision refuses the advance into the leg, not the claim; a bad leg puts it on the whole ticket and a bad url is dropped', async () => {
    git.add('G', {}, placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['fix', 'ready'], ['merge', 'waiting', 'ci']], {
      decisions: [{ id: 'G-merge', leg: 'merge', asks: 'owner' }] }));
    git.add('H', {}, placed('filed', [], [['implement', 'ready']], { decisions: [{ id: 'H-1', leg: 'adjudicate', asks: 'owner', url: 'javascript:alert(1)' }] }));
    expect((await git.postWithHistory(['G'])).status).toBe(200);
    // G's queued leg, fix, is free: G is not blocked.
    expect(await blocksOf('G')).toMatchObject({ blocked: false, blocks: [{ kind: 'decision', ref: 'G-merge', leg: 'merge' }] });
    expect(await blocksOf('H')).toMatchObject({ blocked: true, blocks: [{ kind: 'decision', ref: 'H-1' }] });
    expect((await blocksOf('H')).blocks[0].leg).toBeUndefined();
    expect(await rows('SELECT url FROM ticket_decisions WHERE ticket_id = ?', 'docs:H')).toEqual([{ url: null }]);

    const w = await grantedRunner(owner, 'docs', 'wg', CAPS);
    const claim = await w.call('/v1/runner/claim', { request_id: 'req-claim-g', ticket_id: 'docs:G' });
    expect(claim.json).toMatchObject({ ticket_id: 'docs:G', legs: ['fix'] });
    const id = claim.json.claim_id as number;
    expect((await w.call(`/v1/runner/claims/${id}/advance`, { leg: 'fix' })).status).toBe(200);
    expect((await w.call(`/v1/runner/claims/${id}/advance`, { leg: 'review', reached: 'fixed' })).status).toBe(200);
    expect((await w.call(`/v1/runner/claims/${id}/advance`, { leg: 'merge', reached: 'reviewed' })).json).toMatchObject({ code: 'blocked', rule: 1, rule_code: 'blocked' });
  });

  it('another repository’s sync cannot write docs’ blocks, and a key granted on no listed repository asks nothing', async () => {
    const ops = await syncToken({ repository: 'immediately-run/ops', job_workflow_ref: 'immediately-run/ops/.github/workflows/baton-sync.yml@refs/heads/main' });
    expect((await syncCall('/v1/sync/board', new Git(ops).add('X', { blocked_by: ['D'] }).body('a'.repeat(40), null), ops)).status).toBe(200);
    expect(await rows(`SELECT ticket_id, ref FROM ticket_blocks WHERE kind = 'ticket'`)).toEqual([{ ticket_id: 'ops:X', ref: 'ops:D' }]);
    const opsRunner = await grantedRunner(opsOwner, 'ops', 'opsq', CAPS);
    expect((await opsRunner.call('/v1/repositories/docs/tickets/D/blocks', undefined, 'GET')).json).toMatchObject({ code: 'forbidden' });
    expect((await opsRunner.call('/v1/repositories/ops/tickets/X/blocks', undefined, 'GET')).json).toMatchObject({ blocked: true });
  });
});

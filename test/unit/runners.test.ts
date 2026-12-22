// R3-1211 — runners (BATON_SPEC §5, §6.8, §6.9, §9, §10.1–10.4, §11): G-BTN-5, -13, -17, -23,
// -24, messages, mode and shadow reports.
import { describe, it, expect, inject, beforeEach } from 'vitest';
import { env } from 'cloudflare:test';
import { runnerAuth } from '../lib/runnerAuth';
import { RunnerApi } from '../../src/core/runnerApi';
import {
  beat, call, hbBody, keyCall, ORIGIN, ownerCall, payload, register, rows, seedClaim, setAdminKeys, setClock,
  sha256, syncCall, runnerCall, tick, withCore, stateView, releaseAllSeededClaims, releaseSeededClaim,
  setCredentialHostname, setRunnerReaped, setTranscriptRepositoriesForAll, seedTicketRow, seedClaimLeg,
} from '../helpers';
import { makeKey, signedRequest } from '../lib/sshKeys';
import { call as hostCall } from '#host';

const board = inject('board');
const T0 = Date.parse('2026-10-13T12:00:00Z');
const code = async (res: Response) => ((await res.json()) as { code: string }).code;
const owner = (path: string, body: unknown) =>
  ownerCall(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify(body) });

beforeEach(async () => {
  await setClock(T0);
  // Reference data: the fixture board's providers (zai, opencode_go_plus) and catalog.
  await syncCall('/v1/sync/board', payload(board.shas.A, null, board.states.A));
});

describe('G-BTN-5: identity — the secret, the hostname and the capability allow-list', () => {
  it('rejects malformed harness names before registering a runner (B-284, S-BTN-41)', async () => {
    const secret_hash = await sha256('harness-name-test');
    for (const harness of ['', '-agent', 'agent\n', '<agent>', 'a'.repeat(65), 123]) {
      const res = await runnerCall('/v1/runner/heartbeat', { cred: 'vm-a', body: hbBody('vm-a', { harness, secret_hash }) });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'invalid-params', message: expect.stringContaining('harness') });
    }
    expect(await rows('SELECT id FROM runners')).toEqual([]);
    const harness = 'a'.repeat(64);
    const res = await runnerCall('/v1/runner/heartbeat', { cred: 'vm-a', body: hbBody('vm-a', { harness, secret_hash }) });
    expect(res.status).toBe(200);
    expect(await rows('SELECT harness FROM runners')).toEqual([{ harness }]);
  });

  it('a first heartbeat registers; later calls need the secret; a wrong one is session-taken', async () => {
    const { id, secret, first } = await register('vm-a');
    expect(first).toMatchObject({ runner_id: id, incarnation: 1, lease_timeout_s: 900, claim: null, mode: { docs: 'shadow' }, stale_courses: [] });
    // R-BTN-77: a runner whose arrival unblocks tickets is told so; nothing else is waiting for it.
    expect((first.messages as { kind: string }[]).filter((m: { kind: string }) => m.kind !== 'unblocked')).toEqual([]);
    expect((await beat('vm-a', secret)).status).toBe(200);
    const wrong = await beat('vm-a', 'not-the-secret');
    expect(wrong.status).toBe(409);
    expect(wrong.json.code).toBe('session-taken');
    // The server stores only the hash.
    const [w] = await rows<{ secret_hash: string }>('SELECT secret_hash FROM runners WHERE id = ?', id);
    expect(w.secret_hash).toBe(await sha256(secret));
    expect(JSON.stringify(first)).not.toContain(secret);
  });

  it('refuses another hostname, an unknown token and a revoked credential; a declaration outside the allow-list is recorded (B-104)', async () => {
    const other = await runnerCall('/v1/runner/heartbeat', { cred: 'vm-a', body: hbBody('vm-a', { hostname: 'vm-b', secret_hash: await sha256('x') }) });
    expect([other.status, await code(other)]).toEqual([403, 'forbidden']);
    // B-104 (R-BTN-174, §11.1's refusal deleted): a heartbeat's declaration is recorded as
    // declared — every holding rests on the runner's own statement — and what it is granted
    // bounds the holdings rule 4 reads (H = declared ∩ grant), never the declaration itself.
    const op = await runnerCall('/v1/runner/heartbeat', { cred: 'vm-a', body: hbBody('vm-a', { capabilities: ['human-operator'], secret_hash: await sha256('x') }) });
    expect(op.status).toBe(200);
    expect(await rows(`SELECT capability FROM runner_capabilities wc JOIN runners w ON w.id = wc.runner_id
                        WHERE w.credential_id = 'vm-a' ORDER BY capability`)).toContainEqual({ capability: 'human-operator' });
    const unknown = await call401('tok-nobody');
    expect(unknown).toBe(401);
  });

  // B-86: the answer names the capabilities a runner with no `--capabilities` declares.
  it('the heartbeat answer carries the grant: a bearer token its allow-list', async () => {
    // A bearer token is bound by no grant: the answer carries the reach it has always declared
    // within (R-BTN-58), `none` left out.
    const { first } = await register('vm-a');
    const held = (first as { grant: { capabilities: string[] } }).grant.capabilities;
    expect(held).toEqual(['agent-venue', 'authentication', 'capability:code-generation-llm', 'capability:review-llm', 'create-pr', 'dependency:claude-code', 'dependency:opencode-v2', 'drivable-browser', 'inference:codegen-implement', 'inference:review', 'key:anthropic', 'key:deepinfra', 'key:opencode-go', 'key:zai', 'llm-call', 'mcp-chrome']);
    expect(held).not.toContain('none');
  });

  it('the heartbeat answer carries the grant: a granted key the capabilities of its grants', async () => {
    const k = await makeKey('ssh-ed25519', 'b86-key');
    // An administrator lists itself (docs predates owners, so no owner grants there), and grants
    // the key — the role and a capability no role names, stored expanded as §4 keeps grants.
    const admin = await makeKey('ssh-ed25519', 'b86-admin');
    await setAdminKeys(admin);
    expect((await keyCall(admin, '/v1/admin/grants', { repository: 'docs', public_key: k.publicKey, hostname: 'k-host', capabilities: ['agent-venue', 'mcp-chrome'] })).status).toBe(200);
    const secret = 'secret-b86';
    const signed = async (over: Record<string, unknown>) => {
      const created = Math.floor((await withCore((c) => c.now())) / 1000);
      const body = JSON.stringify(hbBody('vm-a', { hostname: 'k-host', session_name: 'b86', secret_hash: await sha256(secret), ...over }));
      const res = await hostCall(await signedRequest(k, `${ORIGIN}/v1/runner/heartbeat`, { created, body }));
      return { status: res.status, json: (await res.json()) as Record<string, any> };
    };
    const answer = await signed({ capabilities: [] });
    expect(answer.status).toBe(200);
    // The role's four capabilities and mcp-chrome; `none` never.
    expect(answer.json.grant.capabilities).toEqual(['authentication', 'create-pr', 'drivable-browser', 'llm-call', 'mcp-chrome']);
    // And what it may declare (B-104: §11.1's refusal deleted): anything — the role among
    // them, and a holding the grant leaves out, recorded as declared and bounded by rule 4.
    expect((await signed({ capabilities: ['agent-venue'] })).status).toBe(200);
    expect((await signed({ capabilities: ['human-operator'] })).status).toBe(200);
  });

  it('R-BTN-32: test_harness is refused from every credential but the test one', async () => {
    const vm = await runnerCall('/v1/runner/heartbeat', { cred: 'vm-a', body: hbBody('vm-a', { test_harness: true, secret_hash: await sha256('x') }) });
    expect([vm.status, await code(vm)]).toEqual([403, 'forbidden']);
    expect((await runnerCall('/v1/runner/heartbeat', { cred: 'test', body: hbBody('test', { test_harness: true, secret_hash: await sha256('z') }) })).status).toBe(200);
  });

  it('stores capabilities expanded with what was declared, and clamps the lease', async () => {
    const { id } = await register('vm-a', { capabilities: ['agent-venue', 'mcp-chrome'], lease_timeout_s: 60 });
    expect(await rows('SELECT capability, declared FROM runner_capabilities WHERE runner_id = ? ORDER BY capability', id)).toEqual([
      { capability: 'authentication', declared: 'agent-venue' }, { capability: 'create-pr', declared: 'agent-venue' },
      { capability: 'drivable-browser', declared: 'agent-venue' }, { capability: 'llm-call', declared: 'agent-venue' },
      { capability: 'mcp-chrome', declared: 'mcp-chrome' }]);
    expect(await rows('SELECT lease_timeout_ms FROM runners WHERE id = ?', id)).toEqual([{ lease_timeout_ms: 900_000 }]);
    const { first } = await register('vm-b', { lease_timeout_s: 999_999 });
    expect(first.lease_timeout_s).toBe(86400);
  });

  it('§3 write budget: capability rows are rewritten only when the settings change', async () => {
    const { id, secret } = await register('vm-a');
    const before = await rows('SELECT rowid, capability FROM runner_capabilities WHERE runner_id = ? ORDER BY rowid', id);
    await beat('vm-a', secret);
    expect(await rows('SELECT rowid, capability FROM runner_capabilities WHERE runner_id = ? ORDER BY rowid', id)).toEqual(before);
    await beat('vm-a', secret, { capabilities: ['mcp-chrome'] });
    expect(await rows('SELECT capability FROM runner_capabilities WHERE runner_id = ?', id)).toEqual([{ capability: 'mcp-chrome' }]);
  });
});

async function call401(token: string) {
  const res = await (await import('../helpers')).call('/v1/runner/heartbeat', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' });
  return res.status;
}

describe('G-BTN-17: a retried first heartbeat, and re-keys', () => {
  it('S-BTN-454: discloses recovery identities only with the runner secret', async () => {
    const { id, secret } = await register('vm-a');
    const request_id = 'heartbeat-recovery-test';
    const claim = await seedClaim({ ticket_id: 'docs:R3-9001', runner_id: id, request_id, nonce: 'nonce',
      snapshot_sha: board.shas.A, claimed_at: T0, status: 'active', station: 'filed', leg: 'implement' });
    const run_id = 'r_01ARZ3NDEKTSV4RRFFQ69G5FAV';
    await seedClaimLeg({ claim_id: claim, seq: 1, run_id, leg: 'implement', from_station: 'filed', started_at: T0, started_observation: 0 });
    const retry = await runnerCall('/v1/runner/heartbeat', { body: hbBody('vm-a', { secret_hash: await sha256(secret) }) });
    expect(retry.status).toBe(200);
    const publicBeat = await retry.json() as { claim: Record<string, unknown>; claims: Record<string, unknown>[] };
    expect(publicBeat.claims).toEqual([publicBeat.claim]);
    expect(publicBeat.claim.id).toBe(claim);
    for (const field of ['request_id', 'run_id', 'seq']) expect(publicBeat.claim).not.toHaveProperty(field);
    const privateBeat = await beat('vm-a', secret);
    expect(privateBeat.status).toBe(200);
    expect(privateBeat.json.claims).toEqual([privateBeat.json.claim]);
    expect(privateBeat.json.claim).toMatchObject({ id: claim, request_id, run_id, seq: 1 });
  });

  it('a retried first heartbeat with the same hash is the same runner', async () => {
    const hash = await sha256('retry-secret');
    const a = await (await runnerCall('/v1/runner/heartbeat', { body: hbBody('vm-a', { secret_hash: hash }) })).json() as { runner_id: number };
    const b = await (await runnerCall('/v1/runner/heartbeat', { body: hbBody('vm-a', { secret_hash: hash }) })).json() as { runner_id: number };
    expect(b.runner_id).toBe(a.runner_id);
    expect(await rows('SELECT count(*) AS n FROM runners')).toEqual([{ n: 1 }]);
  });

  it('re-keys without a claim; refuses while holding one; a reaped runner must re-key', async () => {
    const { id, secret } = await register('vm-a');
    await seedClaim(id, 'docs:R3-9001');
    const refused = await runnerCall('/v1/runner/heartbeat', { body: hbBody('vm-a', { rekey: true, secret_hash: await sha256('new') }) });
    expect([refused.status, await code(refused)]).toEqual([409, 'session-taken']);
    await releaseAllSeededClaims(1);
    const ok = await (await runnerCall('/v1/runner/heartbeat', { body: hbBody('vm-a', { rekey: true, secret_hash: await sha256('new') }) })).json() as { incarnation: number };
    expect(ok.incarnation).toBe(2);
    expect((await runnerCall('/v1/runner/activities', { secret, body: { activities: [] } })).status).toBe(401); // the old secret is gone
    expect(await rows(`SELECT kind FROM events WHERE kind = 'rekeyed'`)).toHaveLength(1);
    // Reaped (R3-1212 sets this): every call is runner-reaped until a re-key.
    await setRunnerReaped(id, 5);
    expect((await beat('vm-a', 'new')).json.code).toBe('runner-reaped');
    const back = await (await runnerCall('/v1/runner/heartbeat', { body: hbBody('vm-a', { rekey: true, secret_hash: await sha256('newer') }) })).json() as { incarnation: number };
    expect(back.incarnation).toBe(3);
    expect(await rows('SELECT reaped_at FROM runners WHERE id = ?', id)).toEqual([{ reaped_at: null }]);
  });
});

describe('G-BTN-13: free text and identifiers are validated before any write', () => {
  it.each([
    ['a session name with a space', { session_name: 'my session' }],
    ['a label with markup', { transcripts: [], session_name: 's-1' }],
  ])('refuses %s', async (what, over) => {
    if (what.startsWith('a label')) {
      const { secret } = await register('vm-a');
      const res = await runnerCall('/v1/runner/activities', { secret, body: { activities: [{ id: 'a1', kind: 'orient', source: 'skill', started_at: T0, label: '<script>' }] } });
      expect(((await res.json()) as { refused: { code: string }[] }).refused[0].code).toBe('invalid-params');
      return;
    }
    const res = await runnerCall('/v1/runner/heartbeat', { body: hbBody('vm-a', { secret_hash: await sha256('x'), ...over }) });
    expect([res.status, await code(res)]).toEqual([400, 'invalid-params']);
    expect(await rows('SELECT count(*) AS n FROM runners')).toEqual([{ n: 0 }]);
  });

  it('an activity detail takes only its kind’s keys, a PR URL of the ticket’s repositories, and 2 KB at most', async () => {
    const { id, secret } = await register('vm-a');
    const claim = await seedClaim(id, 'docs:R3-9001');
    const post = (detail: unknown) => runnerCall('/v1/runner/activities', { secret, body: { activities: [{ id: `d${Math.random()}`, claim_id: claim, kind: 'open-pr', source: 'hook', started_at: T0, detail }] } });
    const refusedOf = async (res: Response) => ((await res.json()) as { refused: unknown[] }).refused.length;
    expect(await refusedOf(await post({ pr: 'https://github.com/immediately-run/docs/pull/4' }))).toBe(0);
    expect(await refusedOf(await post({ pr: 'https://evil.example/pull/4' }))).toBe(1);
    // R-BTN-92's link rule (R3-1262): only the ticket's home or its repos:, whole segments, its forge's PR path.
    for (const pr of ['https://github.com/immediately-run/docs-evil/pull/4', 'https://github.com/immediately-run/docs/pulls/4',
      'https://github.com:8443/immediately-run/docs/pull/4', 'https://x@github.com/immediately-run/docs/pull/4', 'https://github.com/immediately-run/docs/pull/4/../../x/pull/4']) {
      expect([pr, await refusedOf(await post({ pr }))]).toEqual([pr, 1]);
    }
    expect(await refusedOf(await post({ secret: 'x' }))).toBe(1);
    // A ticket's repos — owner/name or docs' short names under the home's owner (round 1, 1-A-8); the claim above,
    // whose ticket the board does not carry, took any registered repository's.
    await seedTicketRow({
      id: 'docs:R3-9777', repository_id: 'docs', local_id: 'R3-9777', path: 'p', title: 't', status: 'in-progress',
      node: 'ready', queue: 'ready-autonomous', tags: '[]', requires_clause: 'listed', depends_on: '[]',
      blocked_by: '[]', repos: '["baton","immediately-run/sandbox"]', snapshot_sha: 'a', row_hash: 'h',
    });
    await releaseSeededClaim(claim, 1); // one active claim per runner
    const withRepos = await seedClaim(id, 'docs:R3-9777', 1);
    const postOn = (claimId: number | null, pr: string) => runnerCall('/v1/runner/activities', { secret, body: { activities: [{ id: `e${Math.random()}`, claim_id: claimId, kind: 'open-pr', source: 'hook', started_at: T0, detail: { pr } }] } });
    expect(await refusedOf(await postOn(withRepos, 'https://github.com/immediately-run/baton/pull/1'))).toBe(0);
    expect(await refusedOf(await postOn(withRepos, 'https://github.com/immediately-run/sandbox/pull/2'))).toBe(0);
    expect(await refusedOf(await postOn(withRepos, 'https://github.com/someone/baton/pull/3'))).toBe(1);
    // An `orient` activity has no claim (round 2, 2-A-5): any registered repository's PR, and no other.
    const orient = (pr: string) => runnerCall('/v1/runner/activities', { secret, body: { activities: [{ id: `o${Math.random()}`, claim_id: null, kind: 'orient', source: 'hook', started_at: T0, detail: { pr } }] } });
    expect(await refusedOf(await orient('https://github.com/immediately-run/docs/pull/4'))).toBe(0);
    expect(await refusedOf(await orient('https://github.com/someone/docs/pull/4'))).toBe(1);
    expect(await refusedOf(await post({ note: 'x'.repeat(2100) }))).toBe(1);
  });
});

describe('G-BTN-23: transcript pointers', () => {
  it('takes only allow-listed repos and safe paths; links under a claim, waits without one; the dashboard builds the link', async () => {
    const { id, secret } = await register('vm-a');
    const t = (repo: string, path: string) => ({ transcripts: [{ repo, path }] });
    expect((await beat('vm-a', secret, t('immediately-run/claude-sessions', 'claude-code/2026-10-13-s.jsonl'))).status).toBe(200);
    expect(await rows('SELECT repo, path FROM pending_transcripts WHERE runner_id = ?', id)).toEqual([{ repo: 'immediately-run/claude-sessions', path: 'claude-code/2026-10-13-s.jsonl' }]);
    // A bad pointer is refused on its own; the heartbeat still counts (last_seen_at moves).
    for (const [i, bad] of [t('evil/repo', 'x.md'), t('immediately-run/claude-sessions', '../etc/passwd'), t('immediately-run/claude-sessions', 'a//b')].entries()) {
      await setClock(T0 + (i + 1) * 1000);
      const res = await beat('vm-a', secret, bad);
      expect([res.status, res.json.transcripts_refused?.[0]]).toEqual([200, expect.objectContaining({ index: 0, code: 'invalid-params' })]);
      expect(await rows('SELECT last_seen_at FROM runners WHERE id = ?', id)).toEqual([{ last_seen_at: T0 + (i + 1) * 1000 }]);
    }
    expect(await rows('SELECT count(*) AS n FROM pending_transcripts WHERE runner_id = ?', id)).toEqual([{ n: 1 }]);
    // An activity not received yet defers the link: the pointer is stored and linked later.
    const early = await beat('vm-a', secret, { transcripts: [{ repo: 'immediately-run/claude-sessions', path: 'sub/r.jsonl', role: 'subagent', activity_id: 'not-yet' }] });
    expect([early.json.transcripts_refused, early.json.transcripts_unlinked]).toEqual([undefined, [0]]);
    expect(await rows(`SELECT activity_id FROM pending_transcripts WHERE path = 'sub/r.jsonl'`)).toEqual([{ activity_id: null }]);
    // Once the activity arrives, the next report of the pointer links it.
    const act = await runnerCall('/v1/runner/activities', { secret, body: { activities: [{ id: 'not-yet', kind: 'orient', source: 'hook', started_at: T0 }] } });
    expect(((await act.json()) as { refused: unknown[] }).refused).toEqual([]);
    const later = await beat('vm-a', secret, { transcripts: [{ repo: 'immediately-run/claude-sessions', path: 'sub/r.jsonl', role: 'subagent', activity_id: 'not-yet' }] });
    expect(later.json.transcripts_unlinked).toBeUndefined();
    expect(await rows(`SELECT activity_id FROM pending_transcripts WHERE path = 'sub/r.jsonl'`)).toEqual([{ activity_id: 'not-yet' }]);
    const claim = await seedClaim(id, 'docs:R3-9001');
    await beat('vm-a', secret, t('immediately-run-worker/session-transcripts', 'vm-a/s.md'));
    expect(await rows('SELECT claim_id, path FROM transcripts WHERE runner_id = ?', id)).toEqual([{ claim_id: claim, path: 'vm-a/s.md' }]);
    const state = (await stateView()) as { runners: { id: number; transcript_url: string }[] };
    expect(state.runners.find((w) => w.id === id)!.transcript_url).toMatch(/^https:\/\/github\.com\/immediately-run(-worker)?\/[a-z-]+\/blob\/HEAD\//);
  });
});

describe('G-BTN-24: activities', () => {
  it('upserts by (runner, id), refuses another runner’s claim, parents a reviewer, and records a substitution', async () => {
    const a = await register('vm-a');
    const b = await register('vm-b');
    const claimA = await seedClaim(a.id, 'docs:R3-9001');
    const post = (secret: string, activities: unknown[]) => runnerCall('/v1/runner/activities', { cred: secret === a.secret ? 'vm-a' : 'vm-b', secret, body: { activities } }).then((r) => r.json() as Promise<{ refused: { id: string; code: string }[] }>);
    expect((await post(a.secret, [{ id: 'orient-1', claim_id: null, kind: 'orient', source: 'skill', started_at: T0 }])).refused).toEqual([]);
    expect((await post(a.secret, [{ id: 'x', claim_id: null, kind: 'implement', source: 'skill', started_at: T0 }])).refused[0].code).toBe('invalid-params');
    expect((await post(a.secret, [{ id: 'round', claim_id: claimA, kind: 'review-round', seq: 1, source: 'skill', started_at: T0 }])).refused).toEqual([]);
    expect((await post(a.secret, [{ id: 'rev', claim_id: claimA, kind: 'reviewer', source: 'hook', started_at: T0 + 1, label: 'review-pr-glm', detail: { agent: 'review-pr-glm', substituted_for: 'review-pr-deepseek' } }])).refused).toEqual([]);
    expect(await rows(`SELECT parent_id FROM activities WHERE id = 'rev'`)).toEqual([{ parent_id: 'round' }]);
    expect(await rows(`SELECT ticket_id, json_extract(detail_json, '$.substituted_for') AS f FROM events WHERE kind = 'reviewer-substituted'`)).toEqual([{ ticket_id: 'docs:R3-9001', f: 'review-pr-deepseek' }]);
    // A retry is an upsert; closing it sets the outcome.
    expect((await post(a.secret, [{ id: 'round', claim_id: claimA, kind: 'review-round', seq: 1, source: 'skill', started_at: T0, ended_at: T0 + 9, outcome: 'succeeded' }])).refused).toEqual([]);
    expect(await rows(`SELECT count(*) AS n, max(outcome) AS o FROM activities WHERE id = 'round'`)).toEqual([{ n: 1, o: 'succeeded' }]);
    // Runner B can neither report under A's claim nor touch A's row: its 'round' is its own.
    expect((await post(b.secret, [{ id: 'round', claim_id: claimA, kind: 'review-round', source: 'skill', started_at: T0 }])).refused[0].code).toBe('not-holder');
    expect(await rows(`SELECT runner_id FROM activities WHERE id = 'round'`)).toEqual([{ runner_id: a.id }]);
  });

  it('after a claim ends, only closing updates are accepted, and only for 10 minutes', async () => {
    const { id, secret } = await register('vm-a');
    const claim = await seedClaim(id, 'docs:R3-9001');
    const post = (activities: unknown[]) => runnerCall('/v1/runner/activities', { secret, body: { activities } }).then((r) => r.json() as Promise<{ refused: { code: string }[] }>);
    await post([{ id: 'push-1', claim_id: claim, kind: 'push', source: 'hook', started_at: T0 }, { id: 'push-2', claim_id: claim, kind: 'push', source: 'hook', started_at: T0 }]);
    await releaseAllSeededClaims(T0);
    await setClock(T0 + 5 * 60_000);
    expect((await post([{ id: 'push-1', claim_id: claim, kind: 'push', source: 'hook', started_at: T0, ended_at: T0 + 1, outcome: 'succeeded' }])).refused).toEqual([]);
    expect((await post([{ id: 'new', claim_id: claim, kind: 'push', source: 'hook', started_at: T0 }])).refused[0].code).toBe('claim-ended');
    await setClock(T0 + 11 * 60_000);
    expect((await post([{ id: 'push-2', claim_id: claim, kind: 'push', source: 'hook', started_at: T0, ended_at: T0 + 1, outcome: 'succeeded' }])).refused[0].code).toBe('claim-ended');
  });
});

describe('messages (§9)', () => {
  it('a status request is delivered in the heartbeat, re-sent until acknowledged, and its reply is stored', async () => {
    const { id, secret } = await register('vm-a');
    const sent = (await (await owner('/v1/ui/messages', { to_runner_id: id, kind: 'status_request' })).json()) as { id: number };
    const first = await beat('vm-a', secret);
    expect(first.json.messages.filter((m: { kind: string }) => m.kind !== 'unblocked')).toEqual([{ id: sent.id, kind: 'status_request', payload: null, sent_at: T0 }]);
    expect((await beat('vm-a', secret)).json.messages.filter((m: { kind: string }) => m.kind !== 'unblocked')).toHaveLength(1); // not acknowledged yet
    expect((await runnerCall(`/v1/runner/messages/${sent.id}/ack`, { secret, body: { reply: { text: 'implementing' } } })).status).toBe(200);
    expect((await beat('vm-a', secret)).json.messages.filter((m: { kind: string }) => m.kind !== 'unblocked')).toEqual([]);
    expect(await rows(`SELECT from_runner_id, json_extract(payload_json, '$.text') AS text FROM messages WHERE kind = 'status_report'`)).toEqual([{ from_runner_id: id, text: 'implementing' }]);
  });

  it('a release names an item and a §6.5 reason; anything else is refused', async () => {
    const { id } = await register('vm-a');
    const bad = await owner('/v1/ui/messages', { to_runner_id: id, kind: 'release', confirm: true, payload: { ticket_id: 'docs:R3-9001', reason: 'because' } });
    expect([bad.status, await code(bad)]).toEqual([400, 'invalid-params']);
    expect((await owner('/v1/ui/messages', { to_runner_id: id, kind: 'release', confirm: true, payload: { ticket_id: 'docs:R3-9001', reason: 'owner-cancel' } })).status).toBe(403);
  });

  it('the alarm expires a reaped runner’s open messages', async () => {
    const { id } = await register('vm-a');
    await owner('/v1/ui/messages', { to_runner_id: id, kind: 'status_request' });
    await setRunnerReaped(id, 1);
    await tick();
    expect(await rows(`SELECT status FROM messages WHERE kind = 'status_request'`)).toEqual([{ status: 'expired' }]);
  });
});

describe('mode and shadow reports (R-BTN-28, §13 step 2)', () => {
  it('reports shadow until cutover, then cut-over', async () => {
    const { secret } = await register('vm-a');
    expect(await (await runnerCall('/v1/runner/mode?repository=docs', { secret })).json()).toEqual({ mode: 'shadow' });
    await rows(`UPDATE repositories SET cutover_at = 123 WHERE id = 'docs'`);
    expect(await (await runnerCall('/v1/runner/mode?repository=docs', { secret })).json()).toEqual({ mode: 'cut-over', cutover_at: 123 });
  });

  it('records git claims as claim rows; a second holder is a shadow-conflict, never a second claim', async () => {
    const a = await register('vm-a');
    const b = await register('vm-b');
    const report = (cred: 'vm-a' | 'vm-b', secret: string, body: unknown) => runnerCall('/v1/runner/shadow-report', { cred, secret, body }).then((r) => r.json() as Promise<Record<string, unknown>>);
    expect(await report('vm-a', a.secret, { transition: 'claim', ticket_id: 'docs:R3-9001', status: 'in-progress', nonce: 'aaaaaa', at: T0 })).toMatchObject({ ok: true });
    expect(await report('vm-b', b.secret, { transition: 'claim', ticket_id: 'docs:R3-9001', status: 'in-progress', nonce: 'bbbbbb', at: T0 })).toMatchObject({ ok: true, conflict: `held-by-runner:${a.id}` });
    expect(await rows(`SELECT count(*) AS n FROM claims WHERE status = 'active'`)).toEqual([{ n: 1 }]);
    expect(await rows(`SELECT count(*) AS n FROM events WHERE kind = 'shadow-conflict'`)).toEqual([{ n: 1 }]);
    // A retried claim report (same nonce) is the same claim, not a conflict.
    expect(await report('vm-a', a.secret, { transition: 'claim', ticket_id: 'docs:R3-9001', status: 'in-progress', nonce: 'aaaaaa', at: T0 })).toEqual({ ok: true, claim_id: expect.any(Number) });
    expect(await rows(`SELECT count(*) AS n FROM events WHERE kind = 'shadow-conflict'`)).toEqual([{ n: 1 }]);
    // §6.5: in-review is an activity of the active claim; the claim lasts through the gate.
    expect(await report('vm-a', a.secret, { transition: 'set', ticket_id: 'docs:R3-9001', status: 'in-review', at: T0 + 5 })).toMatchObject({ ok: true });
    expect(await rows(`SELECT status FROM claims`)).toEqual([{ status: 'active' }]);
    const claimId = (await rows<{ id: number }>('SELECT id FROM claims'))[0].id;
    await setClock(T0 + 11 * 60_000);
    const round = await runnerCall('/v1/runner/activities', { cred: 'vm-a', secret: a.secret, body: { activities: [{ id: 'r1', claim_id: claimId, kind: 'review-round', source: 'skill', started_at: T0 + 10 }] } });
    expect(((await round.json()) as { refused: unknown[] }).refused).toEqual([]);
    expect(await report('vm-a', a.secret, { transition: 'set', ticket_id: 'docs:R3-9001', status: 'done', at: T0 + 9 })).toMatchObject({ ok: true });
    expect(await rows(`SELECT status, end_reason FROM claims`)).toEqual([{ status: 'released', end_reason: 'shadow:done' }]);
  });
});

describe('round-one review fixes (baton#4)', () => {
  it('R-BTN-14: once the secret has been presented, the body hash no longer authenticates', async () => {
    const hash = await sha256('s1');
    expect((await runnerCall('/v1/runner/heartbeat', { body: hbBody('vm-a', { secret_hash: hash }) })).status).toBe(200);
    expect((await beat('vm-a', 's1')).status).toBe(200);
    const replay = await runnerCall('/v1/runner/heartbeat', { body: hbBody('vm-a', { secret_hash: hash }) });
    expect([replay.status, await code(replay)]).toEqual([409, 'session-taken']);
  });

  it('R-BTN-14: a re-key with the same hash cannot bring a reaped runner back; a retried re-key is idempotent', async () => {
    const { id } = await register('vm-a');
    const rekey = (s: string) => runnerCall('/v1/runner/heartbeat', { body: hbBody('vm-a', { rekey: true, secret_hash: s }) });
    const h2 = await sha256('two');
    expect((await rekey(h2)).status).toBe(200);
    expect((await rekey(h2)).status).toBe(200); // a lost response, retried
    expect(await rows('SELECT incarnation FROM runners WHERE id = ?', id)).toEqual([{ incarnation: 2 }]);
    await setRunnerReaped(id, 5);
    const same = await rekey(h2);
    expect([same.status, await code(same)]).toEqual([400, 'invalid-params']);
    expect(await rows('SELECT reaped_at, incarnation FROM runners WHERE id = ?', id)).toEqual([{ reaped_at: 5, incarnation: 2 }]);
    // Once the new secret has been presented, repeating its hash as a re-key is no bearer token.
    await setRunnerReaped(id, null);
    expect((await beat('vm-a', 'two')).status).toBe(200);
    const replay = await rekey(h2);
    expect([replay.status, await code(replay)]).toEqual([409, 'session-taken']);
  });

  it('§3: credentials are mirrored once per change of the secrets, not on every call; a dropped hash or policy revokes', async () => {
    const { secret } = await register('vm-a');
    expect(await rows(`SELECT id FROM credentials WHERE revoked_at IS NOT NULL`)).toEqual([{ id: 'gone' }]);
    // Tamper with the mirror: an unchanged secret is not re-mirrored, so the tampered row stands.
    await setCredentialHostname('vm-a', 'elsewhere');
    expect((await beat('vm-a', secret)).json.code).toBe('forbidden');
    // A changed secret is mirrored: the hash removed revokes vm-a.
    await withCore((o) => {
      const hashes = JSON.parse(env.TOKEN_HASHES!);
      delete hashes['vm-a'];
      const api = runnerAuth({ store: o.store, config: { ...env, TOKEN_HASHES: JSON.stringify(hashes) }, now: () => o.now() });
      expect(() => api.credential('vm-a')).toThrow(/revoked/);
      expect(() => api.credential('vm-b')).not.toThrow();
    });
    expect(await rows(`SELECT hostname, revoked_at IS NOT NULL AS revoked FROM credentials WHERE id = 'vm-a'`)).toEqual([{ hostname: 'vm-a', revoked: 1 }]);
  });

  it('B-142: the model tables are gone — a heartbeat still carrying their fields is accepted with them ignored, and the owner suspension routes answer not-found', async () => {
    // Through the window (§6.3's readings are the replacement): a sidecar that still posts
    // `model_provider_id`, `billing`, `usage` and `rate_limits` keeps working; each field is
    // read nowhere, and no table it once fed exists. A heartbeat without them (the helpers'
    // default) is the same.
    const hour = T0 - (T0 % 3_600_000);
    const residue = {
      model_provider_id: 'zai', billing: { 'zai-coding-plan': 'zai', anthropic: 'anthropic' },
      usage: [{ provider_id: 'zai', model_id: 'glm-5.3', hour, usd_list: 1.5 }],
      rate_limits: [{ provider_id: 'zai', resets_at: T0 + 60_000 }],
    };
    const { id, secret, first } = await register('vm-a', residue);
    expect(first.runner_id).toBe(id);
    const hb = await beat('vm-a', secret, residue);
    expect(hb.status).toBe(200);
    expect(hb.json.suspensions).toBeUndefined();
    expect(await rows(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('model_providers', 'provider_models', 'peak_schedules', 'provider_suspensions', 'runner_providers', 'usage_reports', 'rate_limit_events')`)).toEqual([]);
    expect(await rows(`SELECT name FROM pragma_table_info('runners') WHERE name = 'model_provider_id'`)).toEqual([]);
    // The routes that once set and lifted a suspension are gone.
    const set = await owner('/v1/ui/suspensions', { provider_id: 'zai', mode: 'no-new-work' });
    expect([set.status, await code(set)]).toEqual([404, 'not-found']);
    const lift = await owner('/v1/ui/suspensions/1/lift', {});
    expect([lift.status, await code(lift)]).toEqual([404, 'not-found']);
  });

  it('a declared human-operator is the one literal row it declares (B-104: rule 6 retired, R-BTN-121 as amended)', async () => {
    const { id } = await register('mac', { capabilities: ['human-operator'] });
    // No expansion: the literal is declared as itself and rule 4 compares it as a string —
    // granted like any capability, met by declaring it, never a role that fulfils the four.
    expect(await rows(`SELECT capability FROM runner_capabilities WHERE runner_id = ? AND declared = 'human-operator' ORDER BY capability`, id))
      .toEqual([{ capability: 'human-operator' }]);
  });

  it('§6.8: the owners’ transcript_repos replaces the default allow-list; a board post’s is ignored (R-BTN-66, R3-1240)', async () => {
    const { secret } = await register('vm-a');
    // The setting is the owners' (`PUT /v1/owner/docs/settings`, S-BTN-39 drives the route), and the
    // allow-list is the union over every registered repository (§6.8): the deployment seed's baton
    // (R3-1266) names none, so its list is the default — set it too, or the default swallows the
    // refusal this test asserts.
    await setTranscriptRepositoriesForAll('["immediately-run/other-transcripts"]');
    await syncCall('/v1/sync/board', payload(board.shas.B, board.shas.A, board.states.B, { transcript_repos: ['immediately-run/claude-sessions'] }));
    expect((await beat('vm-a', secret, { transcripts: [{ repo: 'immediately-run/other-transcripts', path: 'a.md' }] })).json.transcripts_refused).toBeUndefined();
    expect((await beat('vm-a', secret, { transcripts: [{ repo: 'immediately-run/claude-sessions', path: 'a.md' }] })).json.transcripts_refused).toHaveLength(1);
  });

  it('§9: an ack reply is validated before the write; a malformed body acknowledges nothing; no body is a plain ack', async () => {
    const { id, secret } = await register('vm-a');
    const send = async () => ((await (await owner('/v1/ui/messages', { to_runner_id: id, kind: 'status_request' })).json()) as { id: number }).id;
    const m1 = await send();
    for (const body of [{ reply: { text: '' } }, { reply: { text: '<b>' } }, { reply: { text: 'x'.repeat(501) } }]) {
      const res = await runnerCall(`/v1/runner/messages/${m1}/ack`, { secret, body });
      expect([res.status, await code(res)]).toEqual([400, 'invalid-params']);
    }
    const raw = await call(`/v1/runner/messages/${m1}/ack`, { method: 'POST', headers: { Authorization: 'Bearer tok-vm-a', 'X-Runner-Secret': secret, 'Content-Type': 'application/json' }, body: '{not json' });
    expect(raw.status).toBe(400);
    expect(await rows('SELECT status FROM messages WHERE id = ?', m1)).toEqual([{ status: 'pending' }]);
    expect((await runnerCall(`/v1/runner/messages/${m1}/ack`, { secret, method: 'POST' })).status).toBe(200);
    expect(await rows('SELECT status FROM messages WHERE id = ?', m1)).toEqual([{ status: 'acknowledged' }]);
  });

  it('B-142: the dashboard state serves neither advisory view — no providers, no suspensions, no runner billing', async () => {
    await register('vm-a');
    const s = (await stateView()) as Record<string, unknown>;
    expect(s.providers).toBeUndefined();
    expect(s.suspensions).toBeUndefined();
    expect(s.runners).toEqual([expect.not.objectContaining({ providers: expect.anything(), model_provider_id: expect.anything() })]);
  });
});

describe('R-BTN-48: the courses a heartbeat declares', () => {
  const at = (n: number) => ({ repository: 'docs', course: 'roadmap-pr', version: n });
  it.each([
    ['65 courses', Array.from({ length: 65 }, (_, i) => ({ repository: 'docs', course: `c${i}`, version: 1 }))],
    ['one course twice', [at(3), at(4)]],
    ['a negative version', [at(-1)]],
    ['a version past the ceiling', [at(1_000_000_001)]],
    ['an entry that is not an object', ['docs:roadmap-pr']],
    ['a malformed repository', [{ repository: 'Docs', course: 'roadmap-pr', version: 1 }]],
    ['a malformed course', [{ repository: 'docs', course: 'Roadmap PR', version: 1 }]],
    ['courses that are not a list', { docs: 3 }],
  ])('refuses %s', async (_what, courses) => {
    const res = await runnerCall('/v1/runner/heartbeat', { body: hbBody('vm-a', { secret_hash: await sha256('s'), courses }) });
    expect([res.status, ((await res.json()) as { code: string }).code]).toEqual([400, 'invalid-params']);
  });

  it('a runner that declares no course is stale on every registered course, and Needs you lists it', async () => {
    const { id, first } = await register('vm-a', { courses: [] });
    expect(first.stale_courses).toEqual([{ repository: 'docs', arena: 'docs', course: 'roadmap-pr', version: null, min_runner_version: 3,
      class: 'incompatible', reason: 'stale-skills' }]);
    const state = (await stateView()) as { diagnostics: { stale_skills: { id: number; course_id: string | null }[] } };
    expect(state.diagnostics.stale_skills).toEqual([expect.objectContaining({ id, course_id: null })]);
  });
});

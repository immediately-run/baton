import { beforeEach, expect, it } from 'vitest';
import { restartForTenantAlarm, tick } from '#host';
import type { BatonCore } from '../../src/core/baton';
import { ARRIVAL_TYPE } from '../../src/core/attestations';
import { acceptPublicationArrival } from '../../src/core/publicationArrival';
import { PUBLICATION_RECOVERY_NOTICE, publicationNoticeRef } from '../../src/core/publicationNotices';
import { PublicationOperations, publicationDigest, type PublicationOperation } from '../../src/core/publicationOperations';
import { COOPERATIVE } from '../../src/core/policy';
import { CREATE_PR_COURSE } from '../../src/defaults/course-pr';
import { PublicationRecoveryDriver, readPublication, type PublicationReadback } from '../../src/defaults/publication-readback';
import { course, cutover, Git, keyCall, rows, setAdminKeys, setClock, SSH_KEYS, withCore } from '../helpers';
import { makeKey, type TestKey } from '../lib/sshKeys';

const NOW = 1_800_000_000_000;
const DEADLINE = NOW + 60_000;
const publisher = { actor: 'runner:publisher', arena: 'docs-incarnation', lineage: 'ticket-lineage' };
const reader = SSH_KEYS['vm-ed'];
const otherReader = SSH_KEYS['vm-p256'];
const sha = (digit: string) => digit.repeat(40);
const c = { forge: 'github', host: 'github.com', repository: '450', ref: 'refs/heads/main',
  base: sha('a'), head: sha('b'), commit: sha('c'), tree: sha('d') };
const candidate = { ...c, digest: publicationDigest(c) };
const binding = { turn: { kind: 'manual', id: 'window-1' }, reservation: 'seat', generation: 1,
  expires_at: DEADLINE + 3_000_000, policy_revision: 2, evidence_revision: 1, affected: [] };
const fact = { ticket: 'W', leg: 'merged-by-hand', reached: 'merged', ref: 'https://github.com/org/repo/pull/42' };
const recoveryPath = '/v1/repositories/docs/publication-recovery';
let owner: TestKey;

function api(core: BatonCore, coverage = true, writer = reader.fingerprint, arrival = fact) {
  return new PublicationOperations(core.store, () => core.now(), (_store, action, { actor, operation }) => {
    if (operation.arena !== publisher.arena || operation.lineage !== publisher.lineage) return false;
    if (action === 'observe') return [reader, otherReader].some(key => key.fingerprint === actor);
    if (action === 'resolve') return actor === owner.fingerprint;
    return actor === publisher.actor;
  }, {
    coverage: () => coverage ? { repository: 'docs', responder: owner.fingerprint, deadline: DEADLINE } : null,
    trackDeadline: deadline => core.trackPublicationDeadline(deadline),
    arrive: op => acceptPublicationArrival(core, op, writer, arrival),
  });
}

type Receipts = Awaited<ReturnType<PublicationReadback['receipts']>>;
function forge() {
  let tip = c.base;
  let contains = false;
  let parents: string[] = [c.base, c.head];
  let available = true;
  const receipts: Receipts[number][] = [];
  const source: PublicationReadback = {
    async history(target, commit) {
      expect(target).toEqual({ forge: c.forge, host: c.host, repository: c.repository, ref: c.ref });
      expect(commit).toBe(c.commit);
      if (!available) throw new Error('unavailable forge response');
      return { tip, contains, commit: contains ? { sha: c.commit, tree: c.tree, parents } : undefined };
    },
    async receipts() { return receipts; },
  };
  const identity = (id: string, n: string) => ({ arena: publisher.arena, lineage: publisher.lineage,
    operation_id: id, digest: candidate.digest, generation: binding.generation, reference: n.repeat(64) });
  return {
    source,
    push(id: string) {
      if (receipts.some(r => r.operation_id === id && (r.outcome === 'rejected' ||
        (r.outcome === 'cancelled-before-send' && r.publisher === publisher.actor)))) return false;
      receipts.push({ ...identity(id, '1'), outcome: 'accepted' });
      tip = c.commit;
      contains = true;
      throw new Error('accepted, reply lost');
    },
    advance() { tip = sha('e'); },
    wrongParents() { parents = [c.head, c.base]; },
    unavailable() { available = false; },
    reject(id: string) { receipts.push({ ...identity(id, '2'), outcome: 'rejected', fenced: true }); },
    cancel(id: string, actor: string) { receipts.push({ ...identity(id, '3'), outcome: 'cancelled-before-send', fenced: true, publisher: actor }); },
  };
}

beforeEach(async () => {
  await setClock(NOW);
  const admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'owner');
  await setAdminKeys(admin);
  expect(await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).toMatchObject({ status: 200 });
  const writers = [`service:${reader.fingerprint}`];
  expect(await keyCall(owner, '/v1/owner/docs/policy', { base_version: 1,
    policy: { ...COOPERATIVE, attestations: { ...COOPERATIVE.attestations, [ARRIVAL_TYPE]: writers } },
  }, 'PUT')).toMatchObject({ status: 200 });
  const git = new Git();
  git.registry = [course(1, 1, { course: CREATE_PR_COURSE })];
  expect(await git.add('W').post()).toMatchObject({ status: 200 });
  await cutover();
});

function driver(source: PublicationReadback, now = () => NOW, observer = reader.fingerprint, timeoutMs?: number) {
  return new PublicationRecoveryDriver(fn => withCore(core => fn(api(core), core)),
    publisher, observer, owner.fingerprint, source, now, timeoutMs);
}

async function dispatch(id = 'first', recovery = driver(forge().source)) {
  await withCore(core => api(core).prepare(publisher, id, candidate, binding));
  const result = await recovery.dispatch(id);
  expect(result.granted).toBe(true);
  return result.operation;
}

const resolve = (op: PublicationOperation, evidence: unknown, writer = reader.fingerprint, actor = owner.fingerprint) =>
  withCore(core => api(core).resolve({ ...publisher, actor }, writer, op.operation_id, op.revision, evidence));

it('settles a lost reply after the tip advances and offers one ordinary arrival across readers, replays and restart', async () => {
  const scripted = forge();
  const readOnly = driver(scripted.source, () => NOW, otherReader.fingerprint);
  const first = await dispatch('first', readOnly);
  expect(() => scripted.push(first.operation_id)).toThrow('reply lost');
  scripted.advance();
  expect(await keyCall(owner, '/v1/owner/docs/overrides/W', { hold: true })).toMatchObject({ status: 200 });
  const b = await readPublication(first, scripted.source, () => NOW);
  // The reader without service-arrival permission settles first; the authorized reader replays.
  const winner = await readOnly.replyLost(first.operation_id);
  const results = [winner, await resolve(first, b)];
  expect(results.map(r => [r.state, r.revision])).toEqual([['delivered', 3], ['delivered', 3]]);
  expect(await rows('SELECT reader FROM publication_observations')).toEqual([{ reader: otherReader.fingerprint }]);
  expect(await rows("SELECT station FROM ticket_stations WHERE ticket_id = 'docs:W'")).toEqual([{ station: 'filed' }]);
  expect(await keyCall(owner, '/v1/owner/docs/overrides/W', { hold: false })).toMatchObject({ status: 200 });
  await withCore(core => core.store.transaction(() => core.outsideWork.pending('docs')));
  // The next operation is still outstanding; its persisted deadline must re-arm on restart.
  await dispatch('second');
  const restarted = await restartForTenantAlarm(DEADLINE, store => {
    const restored = new PublicationOperations(store, () => DEADLINE, (_store, action) => action === 'resolve' || action === 'observe');
    expect(restored.resolve({ ...publisher, actor: owner.fingerprint }, otherReader.fingerprint, 'first', first.revision, b).revision).toBe(3);
    const settlement = store.exec("SELECT disposition, revision FROM publication_operations WHERE operation_id = 'first'").one();
    const arrivals = store.exec("SELECT COUNT(*) AS n FROM ticket_history WHERE kind = 'fact-arrival'").one();
    const observations = store.exec('SELECT COUNT(*) AS n FROM publication_observations').one();
    const notices = store.exec('SELECT COUNT(*) AS n FROM conditions WHERE type = ? AND outcome = ?', PUBLICATION_RECOVERY_NOTICE, 'open').one();
    return { settlement, arrivals, observations, notices };
  });
  const expected = { settlement: { disposition: 'delivered', revision: 3 }, arrivals: { n: 1 }, observations: { n: 1 } };
  expect(restarted.before).toEqual({ ...expected, notices: { n: 0 } });
  expect(restarted.after).toEqual({ ...expected, notices: { n: 1 } });
});

it('backs off unavailable history and in-flight sends, escalates without releasing, and redacts the owner view', async () => {
  const scripted = forge();
  scripted.unavailable();
  let op = await dispatch();
  await expect(resolve(op, await readPublication(op, scripted.source, () => NOW), 'unadmitted')).rejects.toThrow('not authorized');
  await expect(resolve(op, await readPublication(op, scripted.source, () => NOW), reader.fingerprint, publisher.actor)).rejects.toThrow('not authorized');
  expect((await resolve(op, await readPublication(op, scripted.source, () => NOW))).revision).toBe(2);
  let at = NOW;
  for (let checks = 1; checks <= 12; checks++) {
    at = op.next_check!;
    await setClock(at);
    // Recreate the reader for each poll: the pending operation and its retry budget are durable.
    const updated = (await driver(scripted.source, () => at).poll())!;
    expect(updated).toMatchObject({ state: 'outstanding', checks, next_check: checks === 12 ? null : at + Math.min(5_000 * 2 ** (checks - 1), 300_000) });
    op = updated;
    await tick();
  }
  expect(await rows('SELECT outcome FROM conditions WHERE type = ?', PUBLICATION_RECOVERY_NOTICE)).toEqual([{ outcome: 'open' }]);
  await withCore(core => expect(() => api(core).prepare(publisher, 'second', candidate, binding)).toThrow('overlapping'));
  const view = await keyCall(owner, recoveryPath, undefined, 'GET');
  expect(view).toMatchObject({ status: 200, json: { operations: [{ ref: publicationNoticeRef(op), state: 'outstanding', escalated: true, next_check: null,
    age_ms: at - NOW, last_observation: { at, result: 'history-unavailable' } }] } });
  expect(JSON.stringify(view.json)).not.toMatch(/ticket-lineage|refs\/heads|publisher|configuration|candidate|unavailable forge response/);
  expect((await keyCall(reader, recoveryPath, undefined, 'GET')).status).toBe(403);
});

it('does not spend a retry when the same attempt is rebound to a fresh revision', async () => {
  const scripted = forge();
  const op = await dispatch();
  await setClock(op.next_check!);
  const reading = await readPublication(op, scripted.source, () => op.next_check!);
  const updated = await resolve(op, reading);
  expect(updated.checks).toBe(1);
  await setClock(updated.next_check!);
  expect(await resolve(updated, reading, otherReader.fingerprint)).toEqual(updated);
  expect((await driver(scripted.source, () => updated.next_check!).poll())?.checks).toBe(2);
});

it('starts the reader afresh and picks up a due operation without a reply-loss report', async () => {
  const scripted = forge();
  const op = await dispatch('first', driver(scripted.source));
  expect(() => scripted.push(op.operation_id)).toThrow('reply lost');
  scripted.advance();
  await setClock(op.next_check!);
  const stop = new AbortController();
  const source: PublicationReadback = { ...scripted.source, history: (...args) => {
    stop.abort(); // Let startup finish its first check, then stop the reader.
    return scripted.source.history(...args);
  } };
  await driver(source, () => op.next_check!).run(stop.signal);
  expect(await rows('SELECT disposition, reply_lost FROM publication_operations')).toEqual([{ disposition: 'delivered', reply_lost: 0 }]);
  expect(await rows("SELECT COUNT(*) AS n FROM ticket_history WHERE kind = 'fact-arrival'")).toEqual([{ n: 1 }]);
});

it.each([false, true])('freezes on later receipt contradiction (negative read wins: %s)', async (negativeFirst) => {
  const op = await dispatch();
  const accepted = forge();
  expect(() => accepted.push(op.operation_id)).toThrow('reply lost');
  accepted.unavailable();
  const negative = forge();
  negative.reject(op.operation_id);
  const a = await readPublication(op, accepted.source, () => NOW);
  const b = await readPublication(op, negative.source, () => NOW);
  expect(a).toMatchObject({ result: 'history-unavailable', accepted_ref: '1'.repeat(64) });
  const first = await resolve(op, negativeFirst ? b : a);
  expect(first.state).toBe(negativeFirst ? 'rejected' : 'outstanding');
  // A new resolver instance only has durable facts, and the competing read carries a stale revision.
  expect(await resolve(op, negativeFirst ? a : b, otherReader.fingerprint)).toMatchObject({ state: 'frozen', escalated: 1 });
  await withCore(core => expect(() => api(core).prepare(publisher, 'second', candidate, binding)).toThrow('overlapping'));
});

it('keeps delivery blocked until a policy-admitted arrival writer is available', async () => {
  const scripted = forge();
  const op = await dispatch();
  expect(() => scripted.push(op.operation_id)).toThrow('reply lost');
  const reading = await readPublication(op, scripted.source, () => NOW);
  const pending = await withCore(core => api(core, true, otherReader.fingerprint)
    .resolve({ ...publisher, actor: owner.fingerprint }, otherReader.fingerprint, op.operation_id, op.revision, reading));
  expect(pending.state).toBe('outstanding');
  expect(await rows('SELECT result FROM publication_observations')).toEqual([{ result: 'arrival-unavailable' }]);
  expect((await driver(scripted.source, () => NOW, otherReader.fingerprint).replyLost(op.operation_id)).state).toBe('delivered');
  expect(await rows("SELECT COUNT(*) AS n FROM ticket_history WHERE kind = 'fact-arrival'")).toEqual([{ n: 1 }]);
});

it('retains exact delivery proof after fact validation refuses the handoff', async () => {
  const scripted = forge();
  const recovery = driver(scripted.source);
  const op = await dispatch('first', recovery);
  expect(() => scripted.push(op.operation_id)).toThrow('reply lost');
  await withCore(core => api(core).replyLost(publisher, op.operation_id));
  const reading = await readPublication(op, scripted.source, () => NOW);
  const pending = await withCore(core => api(core, true, reader.fingerprint, { ...fact, leg: 'invalid leg' })
    .resolve({ ...publisher, actor: owner.fingerprint }, otherReader.fingerprint, op.operation_id, op.revision, reading));
  expect(pending).toMatchObject({ state: 'outstanding', checks: 1 });
  expect(await rows('SELECT result, accepted_ref, exact_history FROM publication_observations')).toEqual([
    { result: 'arrival-unavailable', accepted_ref: '1'.repeat(64), exact_history: 1 },
  ]);
  expect(await rows('SELECT id FROM work_attestation_status WHERE type = ?', ARRIVAL_TYPE)).toEqual([]);
  const negative = forge();
  negative.reject(op.operation_id);
  expect(await resolve(pending, await readPublication(pending, negative.source, () => NOW))).toMatchObject({ state: 'frozen' });
  await withCore(core => expect(() => api(core).prepare(publisher, 'second', candidate, binding)).toThrow('overlapping'));
});

it('rediscovers the overdue receipt on the same core when dispatch arming is interrupted', async () => {
  const scripted = forge();
  const interrupted = new PublicationRecoveryDriver(fn => withCore(core => fn(api(core), {
    armPublicationDeadline: async () => { throw new Error('arming interrupted'); },
  })), publisher, reader.fingerprint, owner.fingerprint, scripted.source, () => NOW);
  await withCore(core => api(core).prepare(publisher, 'first', candidate, binding));
  await expect(interrupted.dispatch('first')).rejects.toThrow('arming interrupted');
  expect(await driver(scripted.source).dispatch('first')).toMatchObject({ granted: false, operation: { state: 'outstanding', deadline: DEADLINE } });
  expect(await rows('SELECT outcome FROM conditions WHERE type = ?', PUBLICATION_RECOVERY_NOTICE)).toEqual([]);
  await setClock(DEADLINE);
  await tick();
  await tick();
  expect(await rows('SELECT outcome FROM conditions WHERE type = ?', PUBLICATION_RECOVERY_NOTICE)).toEqual([{ outcome: 'open' }]);
  expect(await rows('SELECT disposition, escalated FROM publication_operations')).toEqual([{ disposition: null, escalated: 1 }]);
});

it.each(['history', 'receipts'] as const)('times out a stalled %s read and still retries and escalates', async (stalled) => {
  const scripted = forge();
  const signals: AbortSignal[] = [];
  const never = (signal: AbortSignal) => {
    signals.push(signal);
    return new Promise<never>(() => {});
  };
  const source: PublicationReadback = { ...scripted.source };
  if (stalled === 'history') source.history = (_target, _commit, signal) => never(signal);
  else source.receipts = (_identity, signal) => never(signal);
  const op = await dispatch('first', driver(source));
  let at = NOW;
  const first = await driver(source, () => at, reader.fingerprint, 20).replyLost(op.operation_id);
  expect(first).toMatchObject({ state: 'outstanding', checks: 1, next_check: NOW + 5_000 });
  at = first.next_check!;
  await setClock(at);
  expect(await driver(source, () => at, reader.fingerprint, 20).poll()).toMatchObject({ state: 'outstanding', checks: 2 });
  expect(signals.map(signal => signal.aborted)).toEqual([true, true]);
  await setClock(DEADLINE);
  await tick();
  expect(await rows('SELECT outcome FROM conditions WHERE type = ?', PUBLICATION_RECOVERY_NOTICE)).toEqual([{ outcome: 'open' }]);
  await withCore(core => expect(() => api(core).prepare(publisher, 'second', candidate, binding)).toThrow('overlapping'));
});

it('pages redacted recovery status when dispatch times tie', async () => {
  const refs = await withCore(core => core.store.transaction(() => Array.from({ length: 101 }, (_, i) => {
    const operation_id = `internal-${i}`;
    const ref = publicationNoticeRef({ ...publisher, operation_id });
    core.store.exec(`INSERT INTO publication_operations (arena, lineage, operation_id, resource, request_json,
      state, revision, prepared_at, changed_at, recovery_repository, recovery_ref, responder, deadline, dispatched_at)
      VALUES (?, ?, ?, ?, '{}', 'outstanding', 2, ?, ?, 'docs', ?, ?, ?, ?)`,
    publisher.arena, publisher.lineage, operation_id, `resource-${i}`, NOW, NOW, ref, owner.fingerprint, DEADLINE, NOW);
    return ref;
  })));
  refs.sort().reverse();
  const first = await keyCall(owner, recoveryPath);
  expect(first.status).toBe(200);
  expect(first.json.operations.map((op: { ref: string }) => op.ref)).toEqual(refs.slice(0, 100));
  const [position] = first.json.next_cursor.split('.');
  expect(JSON.parse(atob(position.replace(/-/g, '+').replace(/_/g, '/')))).toEqual([NOW, refs[99]]);
  const second = await keyCall(owner, `${recoveryPath}?cursor=${encodeURIComponent(first.json.next_cursor)}`);
  expect(second.status).toBe(200);
  expect(second.json.operations.map((op: { ref: string }) => op.ref)).toEqual(refs.slice(100));
  expect(second.json.next_cursor).toBeUndefined();
});

it.each(['wrong-parents', 'conflicting-receipts'])('freezes on %s and refuses another attempt on that target', async (problem) => {
  const scripted = forge();
  const op = await dispatch();
  expect(() => scripted.push(op.operation_id)).toThrow('reply lost');
  if (problem === 'wrong-parents') scripted.wrongParents(); else scripted.reject(op.operation_id);
  expect(await resolve(op, await readPublication(op, scripted.source, () => NOW))).toMatchObject({ state: 'frozen', escalated: 1 });
  await withCore(core => expect(() => api(core).prepare(publisher, 'second', candidate, binding)).toThrow('overlapping'));
  expect(await rows('SELECT outcome FROM conditions WHERE type = ?', PUBLICATION_RECOVERY_NOTICE)).toEqual([{ outcome: 'open' }]);
});

it.each(['rejection', 'sole-publisher cancellation'])('accepts fenced %s and never reuses dispatch permission', async (kind) => {
  const scripted = forge();
  await withCore(core => {
    api(core).prepare(publisher, 'first', candidate, binding);
    expect(() => api(core, false).dispatch(publisher, 'first')).toThrow('coverage');
  });
  const op = await dispatch();
  expect(await readPublication(op, scripted.source, () => NOW)).toMatchObject({ result: 'in-flight' });
  scripted.cancel('first', 'runner:stranger');
  expect(await readPublication(op, scripted.source, () => NOW)).toMatchObject({ result: 'in-flight' });
  if (kind === 'rejection') scripted.reject('first'); else scripted.cancel('first', publisher.actor);
  const observation = await readPublication(op, scripted.source, () => NOW);
  await expect(resolve(op, { ...observation, operation_id: 'other' })).rejects.toThrow('different scope');
  await expect(resolve(op, { ...observation, observed_at: NOW - 1 })).rejects.toThrow('not fresh');
  expect(await resolve(op, observation)).toMatchObject({ state: 'rejected' });
  expect(scripted.push('first')).toBe(false);
  await withCore(core => expect(api(core).dispatch(publisher, 'first').granted).toBe(false));
  expect((await dispatch('second')).revision).toBe(2);
});

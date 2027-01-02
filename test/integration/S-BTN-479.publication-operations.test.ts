import { expect, it } from 'vitest';
import { HOST, config, restartForTenantAlarm, withCore } from '#host';
import { PublicationOperations, publicationDigest } from '../../src/core/publicationOperations';
import { bindPublicationScope, publicationBlocker, requirePublicationClear } from '../../src/core/publicationGuard';
import { reserveExternal } from '../../src/core/execution';
import { advance, claimItem, cutover, endClaim, Git, grantRunnerConcurrency, register, rows, seedExhaustedRetryDelay, seedRetryPolicy, setClock, syncToken, tick } from '../helpers';
import type { Store } from '../../src/core/ports';
import { matchesPublicationAuthority, revokePublicationAuthority, seedPublicationAuthority, setPublicationAuthority } from '../lib/publicationAuthorityFixture';

const publisher = { actor: 'runner:publisher', arena: 'arena-1', lineage: 'ticket-1' };
const reader = { ...publisher, actor: 'owner:reader' };
const candidate = (ref = 'refs/heads/main', commit = 'c'.repeat(40)) => {
  const c = { forge: 'github', host: 'github.com', repository: '450', ref, base: 'a'.repeat(40),
    head: 'b'.repeat(40), commit, tree: 'd'.repeat(40) };
  return { ...c, digest: publicationDigest(c) };
};
const now = 1_800_000_000_000;
const binding = { turn: { kind: 'run', claim: 15, run: 'r_fixture' }, reservation: 'seat',
  generation: 1, expires_at: now + 100, policy_revision: 20, evidence_revision: 42, affected: ['child-1'] };

function seed(store: Store) {
  seedPublicationAuthority(store, publisher.actor, binding);
}

// S-BTN-507. The other caller's binding is supplied by the fixture, not inferred from a ticket ID.
it('S-BTN-507 guards every target and affected lineage after expiry without identifying the conflicting receipt', async () => {
  await withCore(({ store }) => {
    seed(store);
    const api = operations(store);
    const first = candidate();
    const other = candidate('refs/heads/other');
    api.prepare(publisher, 'sample', first, binding);
    api.prepare(publisher, 'unused', other, binding);
    api.cancel(reader, 'unused');
    const disjoint = { targets: [other], lineages: ['other-work'] };
    expect(store.transaction(() => publicationBlocker(store, disjoint))).toBeNull();
    expect(api.dispatch(publisher, 'sample').granted).toBe(true);
    revokePublicationAuthority(store, binding.reservation);
    expect(operations(store, () => binding.expires_at).cancel(reader, 'sample').state).toBe('outstanding');

    store.transaction(() => {
      expect(publicationBlocker(store, disjoint)).toBeNull();
      expect(publicationBlocker(store, { ...disjoint, targets: [other, first] })).toBe('publication-outstanding');
      expect(publicationBlocker(store, { ...disjoint, lineages: ['child-1'] })).toBe('publication-outstanding');
      expect(publicationBlocker(store, { targets: [], lineages: [publisher.lineage] })).toBe('publication-outstanding');
      expect(publicationBlocker(store, null)).toBe('publication-scope-unknown');
      expect(() => requirePublicationClear(store, null)).toThrow('publication scope is unknown');
      expect(() => requirePublicationClear(store, { ...disjoint, targets: [first] })).toThrow('an overlapping publication is outstanding');
      expect(() => publicationBlocker(store, { ...disjoint, targets: [{ ...first, ref: 'main' }] })).toThrow('must be a full Git ref');
    });
  });
});

it('S-BTN-507 does not interpret an unavailable publication index as a clear scope', () => {
  const unavailable = { exec: () => { throw new Error('publication index unavailable'); } };
  expect(() => requirePublicationClear(unavailable, { targets: [candidate()], lineages: ['another-ticket'] }))
    .toThrow('publication index unavailable');
});

function operations(store: Store, clock = () => now) {
  return new PublicationOperations(store, clock, (tx, action, { actor, operation, now }) => {
    if (action === 'read') return actor === reader.actor || actor === publisher.actor;
    if (action === 'cancel') return actor === reader.actor;
    return matchesPublicationAuthority(tx, actor, operation.request, now);
  });
}

it('gives two dispatchers one permission and keeps cancellation and expiry from undoing it', async () => {
  await withCore(({ store }) => {
    seed(store);
    operations(store).prepare(publisher, 'sample', candidate(), binding);
  });
  const replies = await Promise.all([1, 2].map(() => withCore(({ store }) => operations(store).dispatch(publisher, 'sample'))));
  expect(replies.filter(r => r.granted)).toHaveLength(1);
  expect(replies[0].operation).toEqual(replies[1].operation);
  await withCore(({ store }) => {
    revokePublicationAuthority(store, binding.reservation);
    const late = operations(store, () => binding.expires_at);
    expect(late.cancel(reader, 'sample')).toMatchObject({ state: 'outstanding', revision: 2 });
    expect(late.dispatch(reader, 'sample')).toMatchObject({ granted: false, operation: { state: 'outstanding', revision: 2 } });
  });
});

it('serializes cancellation, expiry and authority changes before dispatch; absent authority fails closed', async () => {
  await withCore(({ store }) => {
    seed(store);
    const api = operations(store);
    const closed = new PublicationOperations(store, () => now);
    expect(() => closed.prepare(publisher, 'missing', candidate(), binding)).toThrow('not authorized');
    for (const id of ['cancel', 'expire', 'revoke']) api.prepare(publisher, id, candidate(), binding);
    expect(() => closed.dispatch(publisher, 'revoke')).toThrow('not authorized');
    expect(() => api.dispatch(reader, 'revoke')).toThrow('actor changed');
    for (const changed of [{ generation: 2 }, { policy_revision: 21 }, { evidence_revision: 43 }]) {
      setPublicationAuthority(store, publisher.actor, { ...binding, ...changed });
      expect(() => api.dispatch(publisher, 'revoke')).toThrow('not authorized');
    }
    revokePublicationAuthority(store, binding.reservation);
    expect(() => api.dispatch(publisher, 'revoke')).toThrow('not authorized');
    expect(api.read(reader, 'revoke').revision).toBe(1);
    expect(api.cancel(reader, 'cancel')).toMatchObject({ state: 'cancelled', revision: 2 });
    expect(api.dispatch(publisher, 'cancel')).toMatchObject({ granted: false, operation: { state: 'cancelled', revision: 2 } });
    const expired = operations(store, () => binding.expires_at);
    expect(expired.dispatch(publisher, 'expire')).toMatchObject({ granted: false, operation: { state: 'cancelled', revision: 2 } });
    expect(api.cancel(reader, 'expire').revision).toBe(2);
  });
});

it('refuses to grant permission inside an enclosing transaction that could roll back', async () => {
  await withCore(({ store }) => {
    seed(store);
    const api = operations(store);
    api.prepare(publisher, 'nested', candidate(), binding);
    expect(() => store.transaction(() => {
      expect(() => api.dispatch(publisher, 'nested')).toThrow('outermost transaction');
      throw new Error('rolling back outer transaction');
    })).toThrow('rolling back outer transaction');
    expect(api.read(reader, 'nested')).toMatchObject({ state: 'prepared', revision: 1 });
    expect(api.dispatch(publisher, 'nested')).toMatchObject({ granted: true, operation: { state: 'outstanding', revision: 2 } });
    expect(api.dispatch(publisher, 'nested').granted).toBe(false);
  });
});

function dropped(store: Store, phase: 'before' | 'after'): Store {
  return { ...store, transaction<T>(fn: () => T, options?: { outermost?: boolean }): T {
    if (!options?.outermost) return store.transaction(fn, options);
    store.transaction(() => {
      fn();
      if (phase === 'before') throw new Error('dropped before commit');
    }, options);
    throw new Error('dropped after commit');
  } };
}

function loseReplies(store: Store) {
  seed(store);
  for (const phase of ['before', 'after'] as const) {
    const caller = { ...publisher, lineage: phase };
    const c = candidate(`refs/heads/${phase}`);
    operations(store).prepare(caller, 'same-id', c, { ...binding, affected: [] });
    expect(() => operations(dropped(store, phase)).dispatch(caller, 'same-id')).toThrow(`dropped ${phase} commit`);
  }
}

function replay(store: Store) {
  const api = operations(store);
  const b = { ...binding, affected: [] };
  const before = { ...publisher, lineage: 'before' };
  const after = { ...publisher, lineage: 'after' };
  expect(api.prepare(before, 'same-id', candidate('refs/heads/before'), b)).toMatchObject({ state: 'prepared', revision: 1 });
  const c = candidate('refs/heads/after');
  expect(api.prepare(after, 'same-id', c, b)).toMatchObject({ state: 'outstanding', revision: 2 });
  expect(api.read({ ...after, actor: reader.actor }, 'same-id').request.candidate).toEqual(c);
  expect(() => api.read({ ...after, actor: 'runner:other' }, 'same-id')).toThrow('not authorized');
  expect(() => api.prepare(after, 'same-id', candidate(c.ref, 'e'.repeat(40)), b)).toThrow('different inputs');
  expect(() => api.prepare(after, 'same-id', c, { ...b, generation: 2 })).toThrow('different inputs');
  expect(api.dispatch(after, 'same-id').granted).toBe(false);
  expect(api.dispatch(before, 'same-id').granted).toBe(true);
}

it('recovers a lost reply on the other side of a host restart without returning committed permission again', async () => {
  if (HOST === 'local') {
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { openStore } = await import('../../src/local/store');
    const { LocalHost } = await import('../../src/local/host');
    const dir = mkdtempSync(join(tmpdir(), 'baton-publication-'));
    try {
      for (const exercise of [loseReplies, replay]) {
        const { db, store } = openStore(join(dir, 'baton.db'));
        const host = new LocalHost({ store, config, alarm: 'manual' });
        try {
          await host.start();
          exercise(host.core.store);
        } finally {
          try { await host.stop(); } finally { db.close(); }
        }
      }
    } finally { rmSync(dir, { recursive: true }); }
  } else {
    await withCore(({ store }) => loseReplies(store));
    const restarted = await restartForTenantAlarm(now, store => store.exec('SELECT COUNT(*) AS n FROM publication_operations').one());
    expect(restarted.after).toEqual({ n: 2 });
    await withCore(({ store }) => replay(store));
  }
});

it('serializes competing preparations and dispatches across arenas without conflating arena or lineage IDs', async () => {
  await withCore(({ store }) => {
    seed(store);
    const api = operations(store);
    const otherArena = { ...publisher, arena: 'arena-2', lineage: 'ticket-2' };
    const reusedNumber = { ...publisher, lineage: 'ticket-3' };
    const b = { ...binding, affected: [] };
    api.prepare(publisher, 'same-id', candidate(), binding);
    api.prepare(otherArena, 'same-id', candidate(), b);
    expect(api.dispatch(publisher, 'same-id').granted).toBe(true);
    expect(() => api.dispatch(otherArena, 'same-id')).toThrow('overlapping publication');
    expect(() => api.prepare(otherArena, 'late', candidate(), b)).toThrow('overlapping publication');
    expect(() => api.prepare(otherArena, 'late', candidate('refs/heads/other'), binding)).toThrow('overlapping publication');
    const manual = { ...b, turn: { kind: 'manual', id: 'window-2' }, reservation: 'manual-seat' };
    setPublicationAuthority(store, publisher.actor, manual);
    api.prepare(reusedNumber, 'same-id', candidate('refs/heads/other'), manual);
    expect(api.dispatch(reusedNumber, 'same-id').granted).toBe(true);
  });
});

it('validates bounded identifiers and the exact candidate digest before touching SQL', () => {
  const noSql: Store = {
    exec: () => { throw new Error('unexpected SQL'); }, script: () => { throw new Error('unexpected SQL'); },
    transaction: () => { throw new Error('unexpected transaction'); },
  };
  const api = operations(noSql);
  expect(() => api.prepare(publisher, 'x'.repeat(129), candidate(), binding)).toThrow('operation_id');
  expect(() => api.prepare(publisher, 'bad', { ...candidate(), commit: 'e'.repeat(40) }, binding)).toThrow('candidate.digest');
  expect(() => api.prepare(publisher, 'bad', candidate('refs/heads//main'), binding)).toThrow('full Git ref');
  expect(() => api.prepare(publisher, 'bad', candidate(), { ...binding, affected: Array(65).fill('a') })).toThrow('at most 64');
  expect(() => api.prepare(publisher, 'bad', candidate(), { ...binding, actor: reader.actor })).toThrow('invalid fields');
});

const retryTicket = 'baton:PUB-RETRY';
const sameTarget = 'baton:PUB-SAME';
const otherTarget = 'baton:PUB-OTHER';

async function schedulerFixture() {
  await setClock(now);
  const docs = new Git().add('PUB-SENDER');
  const token = await syncToken({ repository: 'immediately-run/baton', job_workflow_ref: 'immediately-run/baton/.github/workflows/baton-sync.yml@refs/heads/main' });
  const git = new Git(token).add('PUB-RETRY').add('PUB-SAME').add('PUB-OTHER');
  expect((await docs.post()).status).toBe(200);
  expect((await git.post()).status).toBe(200);
  await cutover(1, 'docs');
  await cutover(1, 'baton');
  await seedRetryPolicy({ backoff: { first_s: 60, factor: 1, cap_s: 60 }, max_failed: 1 }, 'baton');
  await seedExhaustedRetryDelay(120, 'baton');
  const sender = await register('vm-a');
  const runner = await register('vm-b', { concurrency: 4, courses: [{ repository: 'baton', course: 'roadmap-pr', version: 3 }] });
  await grantRunnerConcurrency(runner.id, 4, 'baton');
  const claim = (ticket_id: string) => claimItem('vm-b', runner.secret, { ticket_id });
  const fail = async (id: number) => {
    expect(await endClaim('vm-b', runner.secret, id, { end_reason: 'released:cannot-finish:transient' })).toMatchObject({ status: 200 });
  };
  const first = await claim(retryTicket);
  expect(first).toMatchObject({ status: 200 });
  await fail(first.json.claim_id);
  expect((await git.refresh()).status).toBe(200);
  const publish = await claimItem('vm-a', sender.secret, { ticket_id: 'docs:PUB-SENDER' });
  expect(publish).toMatchObject({ status: 200 });
  const senderId = publish.json.claim_id;

  const receipt = { ...binding, turn: { ...binding.turn, claim: senderId }, affected: ['retry-lineage'] };
  await withCore(core => {
    for (const [id, ref, lineage] of [[sameTarget, 'refs/heads/main', 'different-lineage'],
      [retryTicket, 'refs/heads/retry', 'retry-lineage'], [otherTarget, 'refs/heads/other', 'unrelated'],
      ['docs:PUB-SENDER', 'refs/heads/main', publisher.lineage]]) {
      bindPublicationScope(core.store, 'ticket', id, { targets: [candidate(ref)], lineages: [lineage] });
    }
    seedPublicationAuthority(core.store, publisher.actor, receipt);
    const api = core.publications((store, action, ctx) => action === 'read' || action === 'cancel'
      || (action === 'settle' ? ctx.actor === reader.actor : matchesPublicationAuthority(store, ctx.actor, ctx.operation.request, ctx.now)));
    api.prepare(publisher, 'live', candidate(), receipt);
    // Both orders: a competing holder admitted first prevents dispatch; after it ends, the
    // receipt wins and its protection lasts beyond the publishing claim.
  });
  const dispatch = () => withCore(core => core.publications((store, _action, ctx) =>
    matchesPublicationAuthority(store, ctx.actor, ctx.operation.request, ctx.now)).dispatch(publisher, 'live'));
  const settle = () => withCore(core => core.publications((_store, action, ctx) => action === 'settle' && ctx.actor === reader.actor)
    .settle(reader, 'live', 2));
  return { claim, fail, senderId, sender, runner, dispatch, settle, git };
}

const retryState = () => rows(`SELECT hold, exhausted_retry_position AS position FROM ticket_overrides WHERE ticket_id = ?`, retryTicket);
const retryEvents = () => rows(`SELECT 1 FROM events WHERE ticket_id = ? AND kind = 'override' AND json_extract(detail_json, '$.reason') = 'exhausted-retry'`, retryTicket);

it('S-BTN-507 fences cross-arena admission, but not force-reap, fence clearance or unrelated work', async () => {
  const { claim, senderId, sender, dispatch, git } = await schedulerFixture();
  const competing = await claim(sameTarget);
  expect(competing).toMatchObject({ status: 200 });
  await expect(dispatch()).rejects.toThrow('overlapping writer');
  await withCore(core => core.store.transaction(() => {
    core.claims.forceReap('fixture', competing.json.claim_id, { confirm: true });
    core.claims.fenceClear('fixture', competing.json.claim_id, { confirm: true });
  }));
  expect((await git.refresh()).status).toBe(200);
  expect(await dispatch()).toMatchObject({ granted: true });
  expect(await advance('vm-a', sender.secret, senderId, { leg: 'implement' })).toMatchObject({ status: 409, json: { reason: 'publication-outstanding' } });
  await setClock(now + 120_000);

  await Promise.all([
    tick(),
    withCore(core => core.store.transaction(() => {
      core.claims.forceReap('fixture', senderId, { confirm: true });
      core.claims.fenceClear('fixture', senderId, { confirm: true });
      expect(core.sql('SELECT status, fence_pending FROM claims WHERE id = ?', senderId)).toEqual([{ status: 'reaped', fence_pending: 0 }]);
    })),
    withCore(core => {
      expect(() => core.store.transaction(() => core.claims.resolveCondition('owner:fixture', retryTicket, { restart: 'retry' }))).toThrow('overlapping publication');
    }),
    claim(sameTarget).then(result => expect(result).toMatchObject({ status: 409, json: { reason: 'publication-outstanding' } })),
  ]);
  expect(await retryEvents()).toHaveLength(0);
  expect(await retryState()).toMatchObject([{ hold: 1 }]);
  expect(await rows(`SELECT 1 FROM claim_legs WHERE claim_id = ?`, senderId)).toEqual([]);
  expect(await rows(`SELECT state FROM publication_operations`)).toEqual([{ state: 'outstanding' }]);
  await withCore(core => {
    expect(() => core.store.transaction(() => reserveExternal(core.store, core.now(), 'owner:fixture', sameTarget)))
      .toThrow('overlapping publication');
  });
  expect(await claim(otherTarget)).toMatchObject({ status: 200 });
});

it.each(['before', 'after', 'park', 'new-decision'] as const)('S-BTN-507 keeps the original retry age with settlement %s', async mode => {
  const { dispatch, settle, claim, fail, git } = await schedulerFixture();
  expect(await dispatch()).toMatchObject({ granted: true });
  if (mode === 'before') {
    await settle();
    expect(await retryEvents()).toHaveLength(0);
  }
  await setClock(now + 120_000);
  await tick();
  if (mode !== 'before') {
    expect(await retryEvents()).toHaveLength(0);
    expect(await retryState()).toMatchObject([{ hold: 1 }]);
    if (mode === 'park') await withCore(core => core.store.transaction(() =>
      core.claims.resolveCondition('owner:fixture', retryTicket, { restart: 'park' })));
    if (mode === 'new-decision') await withCore(core => core.store.transaction(() =>
      core.conditions.raiseCore('baton.contract', { ticket: retryTicket })));
    expect(await settle()).toMatchObject({ state: 'settled', revision: 3 });
    expect(await settle()).toMatchObject({ state: 'settled', revision: 3 });
  }
  if (mode === 'park' || mode === 'new-decision') {
    expect(await retryEvents()).toHaveLength(0);
    expect(await retryState()).toMatchObject([{ hold: 1 }]);
    return;
  }
  expect(await retryEvents()).toHaveLength(1);
  expect(await retryState()).toMatchObject([{ hold: 0 }]);
  const retried = await claim(retryTicket);
  expect(retried).toMatchObject({ status: 200 });
  await fail(retried.json.claim_id);
  expect((await git.refresh()).status).toBe(200);
  await setClock(now + 240_000);
  await tick();
  expect(await retryEvents()).toHaveLength(1);
  expect(await retryState()).toMatchObject([{ hold: 1 }]);
});

it('S-BTN-507 consults a changed retry delay at settlement without restarting the hold age', async () => {
  const { dispatch, settle } = await schedulerFixture();
  expect(await dispatch()).toMatchObject({ granted: true });
  await setClock(now + 120_000);
  await tick();
  const held = await retryState();
  await seedExhaustedRetryDelay(180, 'baton');
  await settle();
  expect(await retryState()).toEqual(held);
  await setClock(now + 180_000);
  await tick();
  expect(await retryEvents()).toHaveLength(1);
});

it('S-BTN-507 refuses legacy writes at the database boundary until settlement', async () => {
  const { dispatch, settle } = await schedulerFixture();
  expect(await dispatch()).toMatchObject({ granted: true });
  const legacyRetry = (store: Store) => store.script("UPDATE ticket_overrides SET hold = 0 WHERE ticket_id = 'baton:PUB-RETRY'");
  await withCore(core => {
    expect(() => legacyRetry(core.store)).toThrow('publication writer upgrade required');
    expect(() => core.store.script(`INSERT INTO external_tickets (ticket_id, reservation_id, set_by, set_at)
      VALUES ('baton:PUB-SAME', 'stale', 'owner:fixture', 0)`)).toThrow('publication writer upgrade required');
    expect(core.sql('SELECT * FROM publication_writer')).toEqual([]);
  });
  expect(await settle()).toMatchObject({ state: 'settled' });
  await withCore(core => legacyRetry(core.store));
  expect(await retryState()).toMatchObject([{ hold: 0 }]);
});

import { expect, it } from 'vitest';
import { HOST, config, restartForTenantAlarm, withCore } from '#host';
import { PublicationOperations, publicationDigest } from '../../src/core/publicationOperations';
import { publicationBlocker, requirePublicationClear } from '../../src/core/publicationGuard';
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

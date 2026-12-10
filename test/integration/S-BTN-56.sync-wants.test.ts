// S-BTN-56 / G-BTN-83: pulls survive failed hints and a run cannot clear a mid-run want.
import { describe, expect, it } from 'vitest';
import { advance, armedAt, captureDispatches, claimItem, clearRepositoryDispatch, clearSyncWant, cutover, endClaim, register, restorePrePostedHeadBackfillIn, restorePreSyncBackstopIn, seedWebhookSync, Git, HOST, keyCall, mirrorCall, payload, placed, rows, setAdminKeys, setClock, syncCall, tick, webhookCall, withCore } from '../helpers';
import { makeKey } from '../lib/sshKeys';
import type { Ports } from '../../src/core/ports';
import { logEvent } from '../../src/core/db';
import { SYNC_STALE_MS } from '../../src/core/webhook';

const T0 = Date.parse('2026-12-01T12:00:00Z');
const wanted = async () => (await syncCall('/v1/sync/wanted')).json();
const observe = async () => ((await (await syncCall('/v1/sync/observation', {})).json()) as { observation: number }).observation;
const fence = () => rows('SELECT sync_wanted_at, sync_wanted_after FROM repositories WHERE id = ?', 'docs');
const board = (observation: number, sha: string, parent: string | null, force = false) =>
  syncCall('/v1/sync/board', payload(sha, parent, { items: [], ready: [] }, { observation, force }));
const ciWait = placed('pr-open', [['implement', 'pr-open']], [['review', 'waiting', 'ci']]);
const backstop = () => withCore((c) => c.webhooks.nextDue());
const push = { repository: { full_name: 'immediately-run/docs' }, pusher: { name: 'alice' }, head_commit: null };

describe(`S-BTN-56 sync wants (${HOST})`, () => {
  it('lets a poller confirm a pushed end on the same board head and shows the overdue wait until it does', async () => {
    await setClock(T0);
    await clearRepositoryDispatch('docs');
    const sent = await captureDispatches();
    const git = new Git().add('A', {}, placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
    const initial = await git.post();
    expect(initial.status).toBe(200);
    await cutover(T0);
    const runner = await register('vm-a');
    const claim = await claimItem('vm-a', runner.secret);
    expect(claim.status).toBe(200);
    const id = claim.json.claim_id;
    expect((await advance('vm-a', runner.secret, id, { leg: 'review' })).status).toBe(200);
    // Answer the earlier claim/advance want, so the end alone must open the next one.
    expect((await git.refresh({ observation: await observe() })).status).toBe(200);
    expect(await wanted()).toMatchObject({ wanted: false });
    const evidence = 'a'.repeat(40);
    const end = { end_reason: 'suspended:reviewed', reached: 'reviewed', next: 'fix', ended_at_sha: evidence };
    expect((await endClaim('vm-a', runner.secret, id, end)).status).toBe(200);
    expect(await wanted()).toEqual({ wanted: true, since: T0, head_sha: git.head });
    const admin = await makeKey('ssh-ed25519', 'board-reader');
    await setAdminKeys(admin);
    const overdue = async () => {
      const read = await keyCall(admin, '/v1/repositories/docs/board');
      expect(read.status).toBe(200);
      return read.json.overdue_ends;
    };
    await setClock(T0 + SYNC_STALE_MS - 1);
    expect(await overdue()).toBeUndefined();
    await setClock(T0 + SYNC_STALE_MS);
    expect(await overdue()).toEqual([{ ticket_id: 'docs:A', claim_id: id, end_reason: end.end_reason, ended_at: T0, age_s: 600 }]);

    const o = await (await syncCall('/v1/sync/observation', {})).json() as { observation: number; unconfirmed: unknown[] };
    expect(o.unconfirmed).toEqual([{ ticket: 'A', claim: id, evidence }]);
    git.place('A', placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['fix', 'ready']]));
    expect(await git.refresh({ observation: o.observation, attestations: [
      { type: 'std:git.evidence@1', ticket: 'A', ref: String(id), value: { claim: id, evidence, found: true } },
    ] })).toMatchObject({ status: 200, confirmed: 1 });
    expect(await wanted()).toEqual({ wanted: false, head_sha: git.head });
    expect(await overdue()).toBeUndefined();
    expect(sent).not.toContain('docs:sync');
  });

  it('sends a suspended CI wait without a webhook, keeping the deadline after failure', async () => {
    await setClock(T0);
    expect((await new Git().add('A', {}, ciWait).post()).status).toBe(200);
    const sent: string[] = [];
    await withCore((c) => { c.dispatcher = async (wf) => { sent.push(wf.repository); return false; }; });
    expect(await backstop()).toBe(T0 + SYNC_STALE_MS);
    await setClock(T0 + SYNC_STALE_MS - 1);
    await tick();
    expect(sent).toEqual([]);
    expect(await armedAt()).toBe(T0 + SYNC_STALE_MS);
    await setClock(T0 + SYNC_STALE_MS);
    await tick();
    expect(sent).toEqual(['docs']);
    expect(await rows('SELECT repository_id FROM webhook_syncs')).toEqual([]);
    expect(await backstop()).toBe(T0 + 2 * SYNC_STALE_MS);
    await setClock(T0 + 2 * SYNC_STALE_MS - 1);
    await tick();
    expect(sent).toEqual(['docs']);
    await setClock(T0 + 2 * SYNC_STALE_MS);
    await tick();
    expect(sent).toEqual(['docs', 'docs']);
  });

  it('defers the backstop on a same-head post, then stops when the wait clears', async () => {
    await setClock(T0);
    const sent = await captureDispatches();
    const git = new Git().add('A', {}, ciWait);
    expect((await git.post()).status).toBe(200);
    await setClock(T0 + SYNC_STALE_MS - 1);
    expect((await git.refresh()).status).toBe(200);
    await setClock(T0 + SYNC_STALE_MS);
    await tick();
    expect(sent).toEqual([]);
    expect(await backstop()).toBe(T0 + 2 * SYNC_STALE_MS - 1);
    git.place('A', placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
    expect((await git.refresh()).status).toBe(200);
    await setClock(T0 + 3 * SYNC_STALE_MS);
    await tick();
    expect(sent).toEqual([]);
    expect(await backstop()).toBeNull();
  });

  it.each([false, true])('clears an answered trailing hint without sending (enrolled: %s)', async (enrolled) => {
    await setClock(T0);
    const sent = await captureDispatches();
    const git = new Git().add('A', {}, ciWait);
    expect((await git.post()).status).toBe(200);
    expect((await syncCall('/v1/sync/want', {})).status).toBe(200);
    if (enrolled) await seedWebhookSync({ repository_id: 'docs', last_dispatch_at: T0 });
    await setClock(T0 + 10_000);
    expect((await syncCall('/v1/sync/want', {})).status).toBe(200);
    await setClock(T0 + 20_000);
    expect((await git.refresh()).status).toBe(200);
    expect(await wanted()).toMatchObject({ wanted: false });
    await setClock(T0 + 30_000);
    await tick();
    expect(sent).toEqual(['docs:sync']);
    expect(await rows('SELECT last_dispatch_at, trailing_at FROM webhook_dispatch WHERE repository_id = ?', 'docs'))
      .toEqual([{ last_dispatch_at: T0, trailing_at: null }]);

    const due = T0 + SYNC_STALE_MS + (enrolled ? 1 : 20_000);
    expect(await backstop()).toBe(due);
    await setClock(due - 1);
    await tick();
    expect(sent).toEqual(['docs:sync']);
    expect(await armedAt()).toBe(due);
    await setClock(due);
    await tick();
    expect(sent).toEqual(['docs:sync', 'docs:sync']);
  });

  it('sends a fresh webhook hint immediately after skipping an answered trailing hint', async () => {
    await setClock(T0);
    const sent = await captureDispatches();
    expect((await webhookCall('push', push, { id: 'initial' })).status).toBe(204);
    expect(sent).toEqual(['docs:sync']);
    await setClock(T0 + 1_000);
    expect((await webhookCall('push', push, { id: 'coalesced' })).status).toBe(204);
    expect(await withCore((c) => c.webhooks.nextTrailing())).toBe(T0 + 30_000);
    expect((await board(await observe(), 'a'.repeat(40), null)).status).toBe(200);
    expect(await wanted()).toMatchObject({ wanted: false });
    await setClock(T0 + 30_000);
    await tick();
    expect(sent).toEqual(['docs:sync']);
    expect(await rows('SELECT last_dispatch_at FROM webhook_syncs WHERE repository_id = ?', 'docs'))
      .toEqual([{ last_dispatch_at: T0 }]);
    await setClock(T0 + 30_001);
    expect((await webhookCall('push', push, { id: 'fresh' })).status).toBe(204);
    expect(sent).toEqual(['docs:sync', 'docs:sync']);
  });

  it.each([null, T0 - 120_001])('does not repair a missing or overdue alarm (%s) during a poll', async (initial) => {
    // Bind the tenant before simulating a lost alarm on an already-serving host.
    await setClock(T0 - 60_000);
    expect((await syncCall('/v1/sync/head')).status).toBe(200);
    await setClock(T0);
    const restore = await withCore((c) => {
      const { ports } = c as unknown as { ports: Ports };
      const previous = ports.scheduler;
      let alarm = initial;
      ports.scheduler = { get: async () => alarm, set: async (at) => { alarm = at; } };
      return () => { ports.scheduler = previous; };
    });
    try {
      expect(await wanted()).toEqual({ wanted: false, head_sha: null });
      expect(await armedAt()).toBe(initial);
      expect((await syncCall('/v1/sync/head')).status).toBe(200);
      expect(await armedAt()).toBe(T0 + 60_000);
    } finally {
      await withCore(restore);
    }
  });

  it('backs off conservatively after upgrade when a failed read replaced the refresh result', async () => {
    await setClock(T0);
    const sent = await captureDispatches();
    const git = new Git().add('A', {}, ciWait);
    expect((await git.post()).status).toBe(200);
    await setClock(T0 + 520_000);
    expect((await git.refresh()).status).toBe(200);
    const failedAt = T0 + 530_000;
    await setClock(failedAt);
    expect((await syncCall('/v1/sync/observation', { release: await observe(), failure: 'read-failed' })).status).toBe(200);
    await withCore((c) => {
      restorePreSyncBackstopIn(c.store);
      c.migrate();
    });
    expect(await backstop()).toBe(failedAt + SYNC_STALE_MS);
    await setClock(T0 + SYNC_STALE_MS);
    await tick();
    expect(sent).toEqual([]);
    await setClock(failedAt + SYNC_STALE_MS);
    await tick();
    expect(sent).toEqual(['docs:sync']);
  });

  it('arms an overdue backstop immediately on startup when no alarm survived', async () => {
    await setClock(T0);
    const sent = await captureDispatches();
    expect((await new Git().add('A', {}, ciWait).post()).status).toBe(200);
    const restartedAt = T0 + SYNC_STALE_MS + 1;
    await setClock(restartedAt);
    await withCore(async (c) => {
      const { ports } = c as unknown as { ports: Ports };
      const previous = ports.scheduler;
      let alarm: number | null = null;
      ports.scheduler = { get: async () => alarm, set: async (at) => { alarm = at; } };
      try {
        await c.start();
        expect(alarm).toBe(restartedAt);
        await c.alarm();
      } finally {
        ports.scheduler = previous;
      }
    });
    expect(sent).toEqual(['docs:sync']);
  });

  it('does not send for an idle target or a suspended ticket without a target', async () => {
    await setClock(T0);
    const sent = await captureDispatches();
    const git = new Git().add('A');
    expect((await git.post()).status).toBe(200);
    await setClock(T0 + SYNC_STALE_MS);
    await tick();
    expect(await backstop()).toBeNull();
    await clearRepositoryDispatch('docs');
    git.place('A', ciWait);
    expect((await git.refresh()).status).toBe(200);
    await setClock(T0 + 2 * SYNC_STALE_MS);
    await tick();
    expect(await backstop()).toBeNull();
    expect(sent).toEqual([]);
  });

  it('uses the shared dispatch stamp for an outstanding want without a webhook', async () => {
    await setClock(T0);
    const sent = await captureDispatches();
    expect((await new Git().post()).status).toBe(200);
    await setClock(T0 + 1_000);
    expect((await syncCall('/v1/sync/want', {})).status).toBe(200);
    expect(sent).toEqual(['docs:sync']);
    expect(await backstop()).toBe(T0 + 1_000 + SYNC_STALE_MS);
    await setClock(T0 + SYNC_STALE_MS);
    await tick();
    expect(sent).toHaveLength(1);
    await setClock(T0 + 1_000 + SYNC_STALE_MS);
    await tick();
    expect(sent).toEqual(['docs:sync', 'docs:sync']);
  });

  it('sends when an ended claim needs a newer snapshot, even after a failed read', async () => {
    await setClock(T0);
    const sent = await captureDispatches();
    const git = new Git().add('A');
    expect((await git.post()).status).toBe(200);
    await cutover(T0);
    const runner = await register('vm-a');
    const claim = await claimItem('vm-a', runner.secret);
    expect(claim.status).toBe(200);
    expect((await endClaim('vm-a', runner.secret, claim.json.claim_id, { end_reason: 'released:requested' })).status).toBe(200);
    // Isolate the claim fence from the want recorded by the end itself.
    await clearSyncWant('docs');
    expect(await wanted()).toMatchObject({ wanted: false });
    expect(await backstop()).toBe(T0 + SYNC_STALE_MS);
    sent.length = 0;
    await setClock(T0 + SYNC_STALE_MS - 1);
    expect((await syncCall('/v1/sync/observation', { release: await observe(), failure: 'read-failed' })).status).toBe(200);
    await setClock(T0 + SYNC_STALE_MS);
    await tick();
    expect(sent.filter((s) => s === 'docs:sync')).toEqual(['docs:sync']);
  });
  it('records before dispatch, retries a failure once, and preserves a want made mid-run', async () => {
    await setClock(T0);
    const calls: unknown[] = [];
    const work: Promise<unknown>[] = [];
    await withCore((c) => {
      const { ports } = c as unknown as { ports: Ports };
      ports.dispatch = {
        send: async () => { calls.push(c.syncWants.wanted('docs', 'sync')); return false; },
        defer: (p) => { work.push(p); },
      };
    });
    const a = 'a'.repeat(40);
    const b = 'b'.repeat(40);
    expect(await wanted()).toEqual({ wanted: false, head_sha: null });
    expect((await webhookCall('push', push, { id: 'want-first' })).status).toBe(204);
    await Promise.all(work.splice(0));
    expect(calls).toEqual(Array(2).fill({ wanted: true, since: T0, head_sha: null }));
    expect(await fence()).toEqual([{ sync_wanted_at: T0, sync_wanted_after: 0 }]);

    const n = await observe();
    await setClock(T0 + 1_000);
    expect((await webhookCall('push', push, { id: 'want-second' })).status).toBe(204);
    expect(calls).toHaveLength(2); // coalesced hint, but the want moves immediately
    expect(await fence()).toEqual([{ sync_wanted_at: T0, sync_wanted_after: n }]);
    expect((await board(n, a, null)).status).toBe(200);
    expect(await wanted()).toEqual({ wanted: true, since: T0, head_sha: a });
    const held = await board(await observe(), b, a, true);
    expect(held.status).toBe(409);
    expect(await wanted()).toEqual({ wanted: false, head_sha: b });
    expect(await (await syncCall('/v1/sync/head')).json()).toMatchObject({ sha: a });
  });

  it('backfills the newest legacy held post by observation, not by wall time or accepted head', async () => {
    await setClock(T0);
    const a = 'a'.repeat(40);
    const b = 'b'.repeat(40);
    const d = 'd'.repeat(40);
    expect((await board(await observe(), a, null)).status).toBe(200);
    expect((await board(await observe(), d, a, true)).status).toBe(409);
    expect((await board(await observe(), b, a, true)).status).toBe(409);
    await withCore((c) => {
      restorePrePostedHeadBackfillIn(c.store, 'docs');
      c.migrate();
    });
    expect(await wanted()).toEqual({ wanted: false, head_sha: b });
  });

  it('answers mirror polling without acknowledging and reports overdue wants and missing secrets', async () => {
    await setClock(T0);
    await withCore((c) => {
      c.store.transaction(() => {
        logEvent(c.store, T0 - 10, 'blocked', 'baton', {}, null, null, 'docs');
        logEvent(c.store, T0, 'claimed', 'baton', {}, null, null, 'docs');
      });
    });
    expect((await mirrorCall('/v1/sync/want', {})).status).toBe(403);
    expect((await syncCall('/v1/sync/want', {})).status).toBe(200);
    const before = await rows('SELECT mirror_acked_seq AS cursor FROM repositories WHERE id = ?', 'docs');
    const usage = () => rows("SELECT value FROM baton_settings WHERE key = 'usage'");
    const beforeUsage = await usage();
    expect(await (await mirrorCall('/v1/sync/wanted')).json()).toEqual({ wanted: true, since: T0, head_sha: null });
    expect(await rows('SELECT mirror_acked_seq AS cursor FROM repositories WHERE id = ?', 'docs')).toEqual(before);
    expect(await usage()).toEqual(beforeUsage);
    await setClock(T0 + 30 * 60_000 + 1);
    const listings = await withCore((c) => c.syncNeedsYou(c.now(), 'docs'));
    expect(listings).toMatchObject({ sync_late: [{ kind: 'baton.sync-late' }], mirror_late: [{ kind: 'baton.mirror-late' }],
      forge_secret_missing: [{ kind: 'baton.forge-secret-missing', use: 'dispatch' }] });
    await mirrorCall('/v1/sync/events?after=10000');
    expect(await (await mirrorCall('/v1/sync/wanted')).json()).toEqual({ wanted: false, head_sha: null });
  });

  it('shares one window across webhooks, sync and owner requests; sends one trailing hint', async () => {
    await setClock(T0);
    const admin = await makeKey('ssh-ed25519', 'admin');
    const owner = await makeKey('ssh-ed25519', 'owner');
    await setAdminKeys(admin);
    expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
    const sent = await captureDispatches();
    expect((await webhookCall('push', push)).status).toBe(204);
    await setClock(T0 + 1_000);
    expect((await syncCall('/v1/sync/want', {})).status).toBe(200);
    expect((await keyCall(owner, '/v1/owner/docs/sync-want', {})).status).toBe(200);
    await setClock(T0 + 29_999);
    await tick();
    expect(sent).toEqual(['docs:sync']);
    await setClock(T0 + 30_000);
    await tick();
    expect(sent).toEqual(['docs:sync', 'docs:sync']);
    await tick();
    expect(sent).toHaveLength(2);
  });

  it('wakes a targetless GitHub home and a plain home that registered the source, without enrolling either in the backstop', async () => {
    await setClock(T0);
    const admin = await makeKey('ssh-ed25519', 'admin');
    const owner = await makeKey('ssh-ed25519', 'owner');
    const sync = await makeKey('ssh-ed25519', 'sync');
    await setAdminKeys(admin);
    expect((await keyCall(admin, '/v1/admin/repositories', {
      id: 'plain', forge: 'git', github: 'team/plain', remote: 'ssh://git@git.example/team/plain.git', default_branch: 'main',
      owner_keys: [owner.publicKey], sync_keys: [{ public_key: sync.publicKey, role: 'sync' }],
    })).status).toBe(200);
    expect((await keyCall(owner, '/v1/owner/plain/settings', { code_repos: [
      { path: 'immediately-run/docs', forge: 'github', host: 'github.com', repo_id: '42', owner_id: '1' },
    ] }, 'PUT')).status).toBe(200);
    await clearRepositoryDispatch('docs');
    const sent = await captureDispatches();
    const push = { repository: { id: 42, full_name: 'immediately-run/docs' }, pusher: { name: 'alice' }, head_commit: null };
    expect((await webhookCall('push', push)).status).toBe(204);
    expect(await wanted()).toMatchObject({ wanted: true });
    expect((await keyCall(sync, '/v1/sync/wanted')).json).toMatchObject({ wanted: true });
    expect(await rows('SELECT repository_id FROM webhook_syncs')).toEqual([]);
    expect((await board(await observe(), 'a'.repeat(40), null)).status).toBe(200);
    // A stamp from before the target was removed must not re-wake the repository.
    await seedWebhookSync({ repository_id: 'docs', last_dispatch_at: T0 });
    await setClock(T0 + 10 * 60_000 + 1);
    await tick();
    expect(await wanted()).toMatchObject({ wanted: false });
    expect(sent).toEqual([]);
  });

  it('records an unblocking even with no push target or trigger', async () => {
    await setClock(T0);
    await clearRepositoryDispatch('docs');
    const git = new Git().add('B', {}, placed('filed', [], [['implement', 'ready']]))
      .add('A', { blocked_by: ['B'] }, placed('filed', [], [['implement', 'ready']]));
    expect((await git.post()).status).toBe(200);
    expect(await wanted()).toMatchObject({ wanted: false });
    git.close('B', 'done');
    git.tickets.get('A')!.blocked_by = [];
    expect((await git.post()).status).toBe(200);
    expect(await rows("SELECT kind FROM events WHERE ticket_id = 'docs:A' AND kind = 'unblocked'")).toEqual([{ kind: 'unblocked' }]);
    expect(await wanted()).toMatchObject({ wanted: true });
  });

  it('lets a repository owner record a want on a plain git registration', async () => {
    await setClock(T0);
    const admin = await makeKey('ssh-ed25519', 'admin');
    const owner = await makeKey('ssh-ed25519', 'owner');
    const sync = await makeKey('ssh-ed25519', 'sync');
    await setAdminKeys(admin);
    expect((await keyCall(admin, '/v1/admin/repositories', {
      id: 'plain', forge: 'git', github: 'team/plain', remote: 'ssh://git@git.example/team/plain.git', default_branch: 'main',
      owner_keys: [owner.publicKey], sync_keys: [{ public_key: sync.publicKey, role: 'sync' }],
    })).status).toBe(200);
    expect((await keyCall(owner, '/v1/owner/docs/sync-want', {})).status).toBe(403);
    expect((await keyCall(owner, '/v1/owner/plain/sync-want', {})).status).toBe(200);
    expect((await keyCall(sync, '/v1/sync/wanted')).json).toEqual({ wanted: true, since: T0, head_sha: null });
  });
});

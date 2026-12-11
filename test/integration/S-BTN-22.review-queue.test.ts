// S-BTN-22 review queue bound (BATON_SPEC §15, R-BTN-45, §6.6's default order; R3-1232): eight
// tickets wait for review, none with room. No core rule bounds the queue — that rule retired with
// the rewrite; the bound is `roadmap-pr`'s ranking code in docs, and core counts `max_queue`
// (R-BTN-79). Core's half: the default order applies — expedite, then resume before start
// (`to_end`), rank, age, id — nothing is flagged, and a runner that claims against the order is
// accepted without recording an override. Runs on both hosts.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { adminSession, claimItem, cutover, Git, hbBody, HOST, ORIGIN, placed, register, rows, sessionCall, setClock, runnerCall, keyCall, setAdminKeys, sha256, syncToken, seedPosition } from '../helpers';
import { call as hostCall } from '#host';
import { send } from '../../src/client/send.mjs';

import { grantedRunner } from '../lib/fleet';
import { grantedRunner as multiRepoRunner, signed } from '../lib/runnerFleet';
import { makeKey } from '../lib/sshKeys';
import { main, plan, printTicketOrder } from '../../cli/baton.mjs';

const T0 = Date.parse('2026-10-16T12:00:00Z');
let git: Git;

beforeEach(async () => {
  await setClock(T0);
  git = new Git();
  // Eight tickets wait for review (not ready: no seat has room); three are ready to start; one
  // is reviewed with merge ready; one fixed with review ready.
  for (let i = 1; i <= 8; i++) git.add(`R-${i}`, { rank: i }, placed('pr-open', [['implement', 'pr-open']], [['review', 'waiting', 'review-seats']]));
  for (let i = 1; i <= 3; i++) git.add(`F-${i}`, { rank: 20 + i });
  git.add('M-1', { rank: 40 }, placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['merge', 'ready']]));
  git.add('X-1', { rank: 30 }, placed('fixed', [['implement', 'pr-open'], ['review', 'reviewed'], ['fix', 'fixed']], [['review', 'ready']]));
  await git.post();
  await cutover();
  for (let i = 1; i <= 8; i++) await seedPosition(`docs:R-${i}`, placed('pr-open', [['implement', 'pr-open']], [['review', 'waiting', 'review-seats']]));
  await seedPosition('docs:M-1', placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['merge', 'ready']]));
  await seedPosition('docs:X-1', placed('fixed', [['implement', 'pr-open'], ['review', 'reviewed'], ['fix', 'fixed']], [['review', 'ready']]));
  expect(await git.refresh()).toMatchObject({ status: 200 });
});

describe('S-BTN-22 review queue bound', () => {
  it('core’s default order, nothing flagged; a claim against it is accepted without an override', async () => {
    const w = await register('vm-a');
    const res = await runnerCall('/v1/runner/recommendations?limit=50', { secret: w.secret });
    const recs = ((await res.json()) as { recommendations: { ticket_id: string; station: string; legs: string[]; flags: string[]; score: unknown }[] }).recommendations;
    // Resume before start: one leg to an end (M-1 at reviewed), then two (X-1 at fixed), then the
    // filed tickets by rank; the waiting reviews are not offered at all.
    expect(recs.map((r) => [r.ticket_id, r.station, r.legs])).toEqual([
      ['docs:M-1', 'reviewed', ['merge']], ['docs:X-1', 'fixed', ['review']],
      ['docs:F-1', 'filed', ['implement']], ['docs:F-2', 'filed', ['implement']], ['docs:F-3', 'filed', ['implement']]]);
    expect(recs.every((r) => r.flags.length === 0 && !('score' in r))).toBe(true);
    // ?limit= applies after the merge.
    const two = (await (await runnerCall('/v1/runner/recommendations?limit=2', { secret: w.secret })).json()) as { recommendations: unknown[] };
    expect(two.recommendations).toHaveLength(2);
    expect((await runnerCall('/v1/runner/recommendations?limit=0', { secret: w.secret })).status).toBe(400);
    // A runner that starts a new ticket anyway is accepted, without a recorded override.
    const c = await claimItem('vm-a', w.secret, { ticket_id: 'docs:F-3' });
    expect(c.status).toBe(200);
    expect(await rows(`SELECT 1 FROM events WHERE kind = 'advice-overridden' AND claim_id = ?`, c.json.claim_id))
      .toEqual([]);
  });

  it('prints the served offer order and keys, and exposes the same runner positions on the board and tickets', async () => {
    const admin = await makeKey('ssh-ed25519', 'admin');
    const owner = await makeKey('ssh-ed25519', 'owner');
    await setAdminKeys(admin);
    expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
    git.add('F-NO-RANK', { rank: null });
    git.add('F-INELIGIBLE', { rank: 0, requires: ['never-declared'] });
    await git.post();
    const runner = await grantedRunner(owner, 'docs', 'ordered', ['agent-venue']);
    const endpoint = '/v1/runner/recommendations?all=1';
    const expected = (await runner.call(endpoint, undefined, 'GET')).json.recommendations;
    const ids = ['docs:M-1', 'docs:X-1', 'docs:F-1', 'docs:F-2', 'docs:F-3', 'docs:F-NO-RANK'];
    expect(expected.map((r: { ticket_id: string }) => r.ticket_id)).toEqual(ids);
    const lines: string[] = [];
    expect(await printTicketOrder(plan('tickets', ['order', '--ready']), ({ path }: { path: string }) => runner.call(path, undefined, 'GET'), (line: string) => { lines.push(line); return true; })).toBe(0);
    expect(lines.slice(1).map((line) => line.split('\t')[0])).toEqual(ids);
    expect(lines[1].split('\t')).toEqual(['docs:M-1', '1', 'false', '1', '40', String(T0), 'roadmap-pr', '100', '1', 'ready']);
    expect(lines.at(-1)?.split('\t')[4]).toBe('-');

    const board = (await runner.call('/v1/repositories/docs/board', undefined, 'GET')).json.ready;
    const tickets = (await runner.call('/v1/repositories/docs/tickets?state=ready', undefined, 'GET')).json.tickets;
    for (const [i, id] of ids.entries()) {
      expect(board[i]).toMatchObject({ id, rank: expected[i].order.rank, ready_position: i + 1 });
      expect(tickets[i]).toMatchObject({ ticket_id: id, rank: expected[i].order.rank, ready_position: i + 1 });
    }
    expect(tickets.find((r: { ticket_id: string }) => r.ticket_id === 'docs:F-INELIGIBLE')).toBeUndefined();
    expect(board.find((r: { id: string }) => r.id === 'docs:F-INELIGIBLE')).toMatchObject({ ready_position: null });

    // Another runner can take the rank-zero ticket, so the repository queue includes it.
    await grantedRunner(owner, 'docs', 'other', ['agent-venue', 'never-declared']);
    const cookie = await adminSession(admin);
    const get = async (route: string) => (await (await sessionCall(cookie, `/v1/repositories/docs/${route}`)).json()) as {
      tickets: { ticket_id: string; ready_position: number | null }[];
      ready: { id: string; posted_position: number; ready_position?: number | null }[];
      holders: { ticket_id: string; rank: number | null }[];
    };
    const queued = await get('tickets?state=ready');
    expect(queued.tickets.find((r) => r.ticket_id === 'docs:F-1')?.ready_position).toBe(4);
    const selected = await get(`tickets?state=ready&offer_runner=${runner.id}`);
    expect(selected.tickets.filter((r: { ready_position: number | null }) => r.ready_position != null).map((r: { ticket_id: string }) => r.ticket_id)).toEqual(ids);
    expect(selected.tickets.find((r) => r.ticket_id === 'docs:F-INELIGIBLE')?.ready_position).toBeNull();
    const selectedBoard = await get(`board?offer_runner=${runner.id}`);
    expect(selectedBoard.ready.slice(0, ids.length).map((r: { id: string }) => r.id)).toEqual(ids);
    expect((await runner.call(`/v1/repositories/docs/board?offer_runner=${runner.id}`, undefined, 'GET')).status).toBe(403);
    expect(await (await sessionCall(cookie, '/v1/repositories/docs/tickets?offer_runner=99999')).json()).toMatchObject({ offer_view: 'unavailable' });

    const claimed = await runner.call('/v1/runner/claim', { ticket_id: 'docs:M-1', request_id: 'ranked-holder' });
    expect(claimed.status).toBe(200);
    const fallback = await get('board');
    expect(fallback.holders).toContainEqual(expect.objectContaining({ ticket_id: 'docs:M-1', rank: 40 }));
    expect(fallback.ready[0]).toMatchObject({ id: 'docs:M-1', posted_position: 1 });
    expect(fallback.ready.find((r) => r.id === 'docs:X-1')).toMatchObject({ posted_position: 2 });
    expect((await get('tickets?state=ready')).tickets[0]).toMatchObject({ ticket_id: 'docs:X-1', ready_position: 1 });
  });

  it('keeps fleet-wide positions for administrators and revalidates polling on reorder and expiry', async () => {
    await setClock(T0 + 1_000);
    const admin = await makeKey('ssh-ed25519', 'admin');
    const owner = await makeKey('ssh-ed25519', 'owner');
    await setAdminKeys(admin);
    expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
    const workflow = '.github/workflows/baton-sync.yml';
    expect((await keyCall(admin, '/v1/admin/repositories', { id: 'ops', github: 'immediately-run/ops', default_branch: 'main', sync_workflow: workflow, owner_keys: [owner.publicKey], weight: 200 })).status).toBe(200);
    const ops = new Git(await syncToken({ repository: 'immediately-run/ops', job_workflow_ref: `immediately-run/ops/${workflow}@refs/heads/main` }));
    expect((await ops.add('O-1', { rank: 1 }).post()).status).toBe(200);
    await cutover(T0, 'ops');
    const runner = await multiRepoRunner('fleet-order', 'fleet-host', [
      { repository: 'docs', owner }, { repository: 'ops', owner },
    ], { courses: ['docs', 'ops'].map((repository) => ({ repository, course: 'roadmap-pr', version: 3 })) });
    const cookie = await adminSession(admin);
    const expected = (await signed(runner.key, '/v1/runner/recommendations?all=1', undefined, runner.secret)).json.recommendations;
    expect(expected.slice(0, 2).map((r: { ticket_id: string }) => r.ticket_id)).toEqual(['ops:O-1', 'docs:M-1']);
    const poll = (route: string, tag?: string) => sessionCall(cookie, `/v1/repositories/docs/${route}`, { headers: tag ? { 'If-None-Match': tag } : {} });
    const routes = [`board?offer_runner=${runner.id}`, `tickets?state=ready&offer_runner=${runner.id}`];
    for (const route of routes) {
      const res = await poll(route);
      const tag = res.headers.get('ETag');
      expect(tag).toBeTruthy();
      const answer = await res.json() as { offer_view: string; ready?: unknown[]; tickets?: unknown[] };
      expect(answer.offer_view).toBe('fleet');
      expect((answer.ready ?? answer.tickets)?.[0]).toMatchObject({ [answer.ready ? 'id' : 'ticket_id']: 'docs:M-1', ready_position: 2 });
      expect((await poll(route, tag!)).status).toBe(304);
    }
    const beforeReorder = (await poll(routes[1])).headers.get('ETag')!;
    expect((await ops.close('O-1', 'withdrawn').post()).status).toBe(200);
    const reordered = await poll(routes[1], beforeReorder);
    expect(reordered.status).toBe(200);
    expect(((await reordered.json()) as { tickets: unknown[] }).tickets[0]).toMatchObject({ ticket_id: 'docs:M-1', ready_position: 1 });

    // Stay in the same coarse ETag bucket across the expiry, with no scheduling write.
    await setClock(T0 + 900_999);
    const beforeExpiry = (await poll(routes[1])).headers.get('ETag')!;
    await setClock(T0 + 901_000);
    const expired = await poll(routes[1], beforeExpiry);
    expect(expired.status).toBe(200);
    const fallback = await poll('tickets?state=ready');
    expect(await expired.json()).toMatchObject({ ...await fallback.json() as object, offer_view: 'unavailable' });
  });

  it.skipIf(HOST !== 'local')('runs the CLI with a signed credential and state file, refusing invalid proof', async () => {
    const [{ execFileSync }, { mkdtempSync, readFileSync, rmSync, writeFileSync }, { join }, { tmpdir }] = await Promise.all([
      import('node:child_process'), import('node:fs'), import('node:path'), import('node:os'),
    ]);
    const dir = mkdtempSync(join(tmpdir(), 'baton-order-cli-'));
    // Only replace the transport: main still parses the state file, signs with ssh-keygen
    // and sends the actual request to the local host under test.
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => hostCall(new Request(url, init)));
    const url = ORIGIN;
    try {
      await setClock(Date.now());
      const admin = await makeKey('ssh-ed25519', 'admin');
      const owner = await makeKey('ssh-ed25519', 'owner');
      await setAdminKeys(admin);
      expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
      const key = join(dir, 'key');
      execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key]);
      expect((await keyCall(owner, '/v1/owner/docs/grants', { public_key: readFileSync(`${key}.pub`, 'utf8').trim(), hostname: hbBody('vm-a').hostname, capabilities: ['agent-venue'] })).status).toBe(200);
      const secret = 'test-order-cli-secret';
      expect((await send(url, { method: 'POST', path: '/v1/runner/heartbeat', body: hbBody('vm-a', { secret_hash: await sha256(secret) }) }, key)).status).toBe(200);
      const expected = await send(url, { method: 'GET', path: '/v1/runner/recommendations?all=1', runnerSecret: secret }, key);
      expect(expected.status).toBe(200);
      const recs = (expected.json as { recommendations: { ticket_id: string; order: { position: number; rank: number } }[] }).recommendations;
      expect(recs.length).toBeGreaterThan(0);
      const state = join(dir, 'runner.json');
      writeFileSync(state, JSON.stringify({ secret }), { mode: 0o600 });
      const run = () => main(['tickets', 'order', '--ready', '--runner-state', state, '--url', url, '-i', key]);
      const out: string[] = [];
      const err: string[] = [];
      const stdout = vi.spyOn(process.stdout, 'write').mockImplementation((line) => { out.push(String(line)); return true; });
      const stderr = vi.spyOn(process.stderr, 'write').mockImplementation((line) => { err.push(String(line)); return true; });
      try {
        expect(await run()).toBe(0);
        expect(out.join('').trim().split('\n').slice(1).map((line) => {
          const [id, position, , , rank] = line.split('\t');
          return [id, Number(position), Number(rank)];
        })).toEqual(recs.map((r) => [r.ticket_id, r.order.position, r.order.rank]));
        out.length = 0;
        writeFileSync(state, JSON.stringify({ secret: 'incorrect-test-secret' }));
        expect(await run()).toBe(1);
        expect(out).toEqual([]);
        expect(err.join('')).toContain('secret');
      } finally {
        stdout.mockRestore();
        stderr.mockRestore();
      }
    } finally {
      vi.unstubAllGlobals();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('age breaks a tie of station and rank: the leg ready longest first, then the id', async () => {
    git.add('A-2', { rank: 50 });
    git.add('A-1', { rank: 50 });
    await git.post();
    await setClock(T0 + 60_000);
    git.add('A-0', { rank: 50 });
    await git.post();
    const w = await register('vm-a');
    const recs = ((await (await runnerCall('/v1/runner/recommendations?limit=50', { secret: w.secret })).json()) as { recommendations: { ticket_id: string }[] }).recommendations;
    expect(recs.map((r) => r.ticket_id).slice(-3)).toEqual(['docs:A-1', 'docs:A-2', 'docs:A-0']);
  });
});

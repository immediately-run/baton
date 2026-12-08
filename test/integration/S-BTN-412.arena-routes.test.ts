// S-BTN-412 an arena's API names (BATON_SPEC §3.1 R-BTN-371, §14 *Arena routes*, §15; B-358
// stage 2): every `/v1/repositories[/…]` read in the action registry, called by the same caller
// under `/v1/arenas[/…]`, answers the same status, body and ETag — for an owner, a stranger, an
// administrator, an administrator's session and no key; a signed write sent to the `/v1/arenas`
// path verifies over that path and is served, and refused alike to a stranger; every response
// object with `repository` also names `arena`; a served old-prefix request records one
// `deprecated_fields` sighting for its arena that day — no event, so its ETag stands — and a
// new-prefix or refused one records none. Runs on both hosts.
import { describe, it, expect, beforeEach, inject } from 'vitest';
import { call as hostCall } from '#host';
import { adminSession, call, cutover, keyCall, ORIGIN, payload, rows, sessionCall, setAdminKeys, setClock, syncCall, withCore } from '../helpers';
import { makeKey, signedRequest, type TestKey } from '../lib/sshKeys';
import { ACTIONS } from '../../src/core/actions';
import { routedPath, withArena } from '../../src/core/arenaRoutes';

const board = inject('board');
const T0 = Date.parse('2026-12-08T12:00:00Z');
let admin: TestKey;
let owner: TestKey;
let stranger: TestKey;
let ticket: string;

beforeEach(async () => {
  await setClock(T0);
  admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'owner');
  stranger = await makeKey('ssh-ed25519', 'stranger');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'ops', github: 'immediately-run/ops', forge: 'github', remote: 'ssh://git@github.com/immediately-run/ops', default_branch: 'main', sync_workflow: '.github/workflows/baton-sync.yml', sync_keys: [], owner_keys: [stranger.publicKey] })).status).toBe(200);
  await syncCall('/v1/sync/board', payload(board.shas.A, null, board.states.A));
  await cutover(1, 'docs');
  ticket = (await rows<{ id: string }>("SELECT id FROM tickets WHERE repository_id = 'docs' ORDER BY id LIMIT 1"))[0].id;
});

/** Every GET of the registry under the old prefix, its `{param}`s filled for `docs`. */
function reads(): string[] {
  const fill: Record<string, string> = { repository: 'docs', ticket, leg: 'implement', course: 'create-pr', runner: 'no-such-runner', condition: '1' };
  return ACTIONS.filter((a) => a.http?.method === 'GET' && a.http.path.startsWith('/v1/repositories'))
    .map((a) => a.http!.path.replace(/\{(\w+)\}/g, (_, p: string) => fill[p] ?? p));
}

const arenaPath = (path: string) => path.replace(/^\/v1\/repositories/, '/v1/arenas');

type Answer = { status: number; etag: string | null; body: string };
async function answer(res: Response): Promise<Answer> {
  return { status: res.status, etag: res.headers.get('ETag'), body: await res.text() };
}

/** One read by each caller, as a function of the path it is sent to. */
async function callers(): Promise<Record<string, (path: string) => Promise<Answer>>> {
  const signed = (key: TestKey) => async (path: string) => {
    const created = Math.floor((await withCore((c) => c.now())) / 1000);
    return answer(await hostCall(await signedRequest(key, ORIGIN + path, { created })));
  };
  const cookie = await adminSession(admin);
  return {
    owner: signed(owner),
    stranger: signed(stranger),
    administrator: signed(admin),
    session: async (path) => answer(await sessionCall(cookie, path)),
    'no key': async (path) => answer(await call(path)),
  };
}

describe('S-BTN-412 an arena\'s API names', () => {
  it('routes /v1/arenas as /v1/repositories, and only that prefix', () => {
    expect(routedPath('/v1/arenas')).toBe('/v1/repositories');
    expect(routedPath('/v1/arenas/docs/board')).toBe('/v1/repositories/docs/board');
    expect(routedPath('/v1/arenasx/docs')).toBe('/v1/arenasx/docs');
    expect(routedPath('/v1/owner/docs/arenas/x')).toBe('/v1/owner/docs/arenas/x');
    expect(routedPath('/v1/repositories/docs')).toBe('/v1/repositories/docs');
  });

  it('answers every registry read alike under both prefixes, for every caller', async () => {
    const paths = reads();
    expect(paths.length).toBeGreaterThan(15);
    const by = await callers();
    for (const path of paths) {
      for (const [who, read] of Object.entries(by)) {
        // The new name first: the old one's deprecation event is written after its answer, and
        // an event moves the versions ETags are built over (R-BTN-196).
        const neu = await read(arenaPath(path));
        const old = await read(path);
        expect({ who, path, ...neu }).toEqual({ who, path, ...old });
      }
    }
    // The owner reads its arena's board by either name; the stranger is refused by either.
    expect((await by.owner('/v1/arenas/docs/board')).status).toBe(200);
    expect((await by.stranger('/v1/arenas/docs/board')).status).toBe(403);
  });

  it('verifies a signed write over the /v1/arenas path it was sent to, and refuses a stranger alike', async () => {
    const taken = await keyCall(owner, '/v1/arenas/docs/sequences/scenario/next', {}, 'POST');
    expect(taken.status).toBe(200);
    const again = await keyCall(owner, '/v1/repositories/docs/sequences/scenario/next', {}, 'POST');
    expect(again.status).toBe(200);
    expect(again.json.number).toBe(taken.json.number + 1);
    const refusedNew = await keyCall(stranger, '/v1/arenas/docs/sequences/scenario/next', {}, 'POST');
    const refusedOld = await keyCall(stranger, '/v1/repositories/docs/sequences/scenario/next', {}, 'POST');
    expect(refusedNew).toEqual(refusedOld);
    expect(refusedNew.status).toBe(403);
    // A signature over one path does not serve the other.
    const created = Math.floor((await withCore((c) => c.now())) / 1000);
    const signedOld = await signedRequest(owner, `${ORIGIN}/v1/repositories/docs/board`, { created });
    const moved = new Request(`${ORIGIN}/v1/arenas/docs/board`, { headers: signedOld.headers });
    expect((await hostCall(moved)).status).toBe(401);
  });

  it('names every repository field arena as well, the same value', async () => {
    const list = await keyCall(admin, '/v1/arenas');
    expect(list.status).toBe(200);
    const board = await keyCall(owner, '/v1/arenas/docs/board');
    expect(board.json.repository.id).toBe('docs');
    expect(board.json.arena).toEqual(board.json.repository);
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) return v.forEach(walk);
      if (v && typeof v === 'object') {
        const o = v as Record<string, unknown>;
        if ('repository' in o) expect(o.arena).toEqual(o.repository);
        Object.values(o).forEach(walk);
      }
    };
    walk(list.json);
    walk(board.json);
    // An object that already names its arena keeps it; arrays and scalars pass as they are.
    expect(JSON.parse(JSON.stringify({ repository: 'a', arena: 'b', xs: [{ repository: 'c' }] }, withArena)))
      .toEqual({ repository: 'a', arena: 'b', xs: [{ repository: 'c', arena: 'c' }] });
    // A schema's `properties` names inputs, not an arena: it gains none.
    expect(JSON.parse(JSON.stringify({ input: { properties: { repository: { type: 'string' } } } }, withArena)))
      .toEqual({ input: { properties: { repository: { type: 'string' } } } });
  });

  it('records the old prefix once a day per arena, for a served request only, and logs no event', async () => {
    const seen = () => rows<{ actor: string; day: number }>(
      "SELECT actor, day FROM deprecated_fields WHERE field = 'route.repositories' ORDER BY day, actor");
    const events = () => rows("SELECT 1 FROM events WHERE kind = 'deprecated-field'");
    const day = Math.floor(T0 / 86_400_000);
    expect((await keyCall(owner, '/v1/arenas/docs/board')).status).toBe(200);
    expect(await seen()).toEqual([]);
    expect((await keyCall(stranger, '/v1/repositories/docs/board')).status).toBe(403);
    expect(await seen()).toEqual([]);
    expect((await keyCall(owner, '/v1/repositories/docs/board')).status).toBe(200);
    expect((await keyCall(owner, '/v1/repositories/docs/stats')).status).toBe(200);
    expect(await seen()).toEqual([{ actor: 'api:docs', day }]);
    expect((await keyCall(admin, '/v1/repositories')).status).toBe(200);
    expect(await seen()).toEqual([{ actor: 'api:docs', day }, { actor: 'api:registry', day }]);
    await setClock(T0 + 86_400_000);
    expect((await keyCall(owner, '/v1/repositories/docs/board')).status).toBe(200);
    expect(await seen()).toEqual([{ actor: 'api:docs', day }, { actor: 'api:registry', day }, { actor: 'api:docs', day: day + 1 }]);
    expect(await events()).toEqual([]);
  });

  it('keeps a read by the old prefix a read: its ETag stands across the sighting', async () => {
    const created = Math.floor((await withCore((c) => c.now())) / 1000);
    const first = await hostCall(await signedRequest(owner, `${ORIGIN}/v1/repositories/docs/board`, { created }));
    expect(first.status).toBe(200);
    const etag = first.headers.get('ETag')!;
    const again = await hostCall(await signedRequest(owner, `${ORIGIN}/v1/repositories/docs/board`, { created, headers: { 'If-None-Match': etag } }));
    expect(again.status).toBe(304);
  });
});

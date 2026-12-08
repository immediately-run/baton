// S-BTN-412 an arena's API names (BATON_SPEC §3.1 R-BTN-371, §11.3 R-BTN-197, §14 *Arena names*,
// §15; B-358's one cut): every route of the action registry is served under its `/v1/arenas`,
// `/v1/admin/arenas` or `/v1/ui/arenas` path, and the same path under the old prefix answers
// `not-found`, signed or not, with nothing recorded; no response names an arena `repository`,
// `repository_id`, `repositories` or `other_repositories`; no action id or scope says `repo`;
// and the code's `min` is the release that drops the old names. Runs on both hosts.
import { describe, it, expect, beforeEach, inject } from 'vitest';
import { call as hostCall } from '#host';
import { adminSession, call, cutover, keyCall, ORIGIN, payload, rows, sessionCall, setAdminKeys, setClock, syncCall, withCore } from '../helpers';
import { makeKey, signedRequest, type TestKey } from '../lib/sshKeys';
import { ACTIONS } from '../../src/core/actions';
import { arenaNames, MIN_CLIENT, RECOMMENDED_CLIENT } from '../../src/core/http';
import pkg from '../../package.json';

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
  expect((await keyCall(admin, '/v1/admin/arenas', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  expect((await keyCall(admin, '/v1/admin/arenas', { id: 'ops', github: 'immediately-run/ops', forge: 'github', remote: 'ssh://git@github.com/immediately-run/ops', default_branch: 'main', sync_workflow: '.github/workflows/baton-sync.yml', sync_keys: [], owner_keys: [stranger.publicKey] })).status).toBe(200);
  await syncCall('/v1/sync/board', payload(board.shas.A, null, board.states.A));
  await cutover(1, 'docs');
  ticket = (await rows<{ id: string }>("SELECT id FROM tickets WHERE repository_id = 'docs' ORDER BY id LIMIT 1"))[0].id;
});

const OLD_NAMES = ['repository', 'repository_id', 'repositories', 'other_repositories'];

/** Every GET of the registry under the arena prefixes, its `{param}`s filled for `docs`. */
function reads(): string[] {
  const fill: Record<string, string> = { arena: 'docs', ticket, leg: 'implement', course: 'create-pr', runner: 'no-such-runner', condition: '1' };
  return ACTIONS.filter((a) => a.http?.method === 'GET' && /^\/v1\/(arenas|admin\/arenas|owner)\b/.test(a.http.path))
    .map((a) => a.http!.path.replace(/\{(\w+)\}/g, (_, p: string) => fill[p] ?? p));
}

const oldPath = (path: string) => path.replace(/^\/v1\/(admin\/|ui\/)?arenas/, '/v1/$1repositories');

/** Every key of a JSON value, at any depth. */
function keys(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => keys(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.add(k); keys(x, out); }
  return out;
}

async function signed(key: TestKey, path: string) {
  const created = Math.floor((await withCore((c) => c.now())) / 1000);
  return hostCall(await signedRequest(key, ORIGIN + path, { created }));
}

describe('S-BTN-412 an arena\'s API names', () => {
  it('names no action id or scope repo, and no path under the old prefixes', () => {
    for (const a of ACTIONS) {
      expect(a.id).not.toMatch(/(^|\.)repo\./);
      for (const c of a.callers) expect(c.scope).not.toBe('repository');
      if (a.http) expect(a.http.path).not.toMatch(/repositories|\{repository\}/);
      if (a.input) expect(Object.keys((a.input as { properties?: object }).properties ?? {})).not.toContain('repository');
    }
    expect(ACTIONS.map((a) => a.id)).toEqual(expect.arrayContaining(['arena.list', 'arena.board', 'admin.arena.list']));
  });

  it('answers every arena read under its new path, and not-found under the old one, for every caller', async () => {
    const paths = reads();
    expect(paths.length).toBeGreaterThan(15);
    const cookie = await adminSession(admin);
    const before = await rows('SELECT COUNT(*) AS n FROM deprecated_fields');
    for (const path of paths) {
      const old = oldPath(path);
      if (old === path) continue;
      for (const res of [await signed(owner, old), await signed(admin, old), await sessionCall(cookie, old), await call(old)]) {
        expect({ path: old, status: res.status }).toEqual({ path: old, status: 404 });
        expect(await res.json()).toMatchObject({ ok: false, code: 'not-found' });
      }
    }
    expect(await rows('SELECT COUNT(*) AS n FROM deprecated_fields')).toEqual(before);
    expect((await signed(owner, '/v1/arenas/docs/board')).status).toBe(200);
    expect((await signed(stranger, '/v1/arenas/docs/board')).status).toBe(403);
  });

  it('refuses a signed write sent to the old path as not-found, and serves it under the new one', async () => {
    expect((await keyCall(owner, '/v1/repositories/docs/sequences/scenario/next', {}, 'POST')).status).toBe(404);
    const taken = await keyCall(owner, '/v1/arenas/docs/sequences/scenario/next', {}, 'POST');
    expect(taken.status).toBe(200);
    expect((await keyCall(admin, '/v1/admin/repositories', { id: 'gone', owner_keys_add: [owner.publicKey] })).status).toBe(404);
  });

  it('names an arena arena in every response: no repository, repository_id or repositories key', async () => {
    const cookie = await adminSession(admin);
    const bodies: unknown[] = [];
    for (const path of reads()) {
      for (const res of [await signed(owner, path), await signed(admin, path), await sessionCall(cookie, path)]) {
        if (res.status === 200) bodies.push(await res.json());
      }
    }
    bodies.push((await keyCall(admin, '/v1/admin/state')).json);
    expect(bodies.length).toBeGreaterThan(20);
    for (const b of bodies) for (const k of OLD_NAMES) expect(keys(b).has(k)).toBe(false);
    const list = await keyCall(admin, '/v1/arenas');
    expect(list.json.arenas.map((r: { id: string }) => r.id)).toEqual(expect.arrayContaining(['docs', 'ops']));
    const one = await keyCall(owner, '/v1/arenas/docs/board');
    expect(one.json.arena.id).toBe('docs');
  });

  it('renames only the arena keys, and never inside opaque data', () => {
    expect(arenaNames({ repository: 'a', repository_id: 'b', repositories: [{ repository: 'c' }], other_repositories: ['d'] }))
      .toEqual({ arena: 'a', arena_id: 'b', arenas: [{ arena: 'c' }], other_arenas: ['d'] });
    const opaque = { value: { repository: 'x' }, subject: { repository: 'y' }, sections: { repositories: [] }, schema: { properties: { repository: {} } } };
    expect(arenaNames(opaque)).toEqual(opaque);
  });

  it('serves min at the release that dropped the old names', () => {
    expect(MIN_CLIENT).toBe(pkg.version);
    expect(RECOMMENDED_CLIENT).toBe(pkg.version);
  });
});

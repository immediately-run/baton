// B-169, the security review's corrections built (BATON_SPEC §15 S-BTN-42 and
// S-BTN-124; R-BTN-73, R-BTN-16): a delivery of 26,214,401 bytes is `too-large`
// before any digest, on `/v1/github/webhook` and on `/v1/forges/{repository}/notify`, under a
// forged signature too (the size is judged first), while 26,214,400 is read and judged by its
// signature. Credential-authorized responses are not cacheable. The masking
// pattern is B-169's one definition (B-170 built R-BTN-144's engine on it), checked in
// test/unit/mask.test.ts. Runs on both hosts.
import { describe, it, expect, beforeEach } from 'vitest';
import { call as hostCall } from '#host';
import { adminSession, keyCall, ORIGIN, rows, setAdminKeys, setClock, sessionCall, withCore } from '../helpers';
import { makeKey, signedRequest, type TestKey } from '../lib/sshKeys';
import { MAX_DELIVERY } from '../../src/core/webhook';

const T0 = Date.parse('2026-10-30T12:00:00Z');
let admin: TestKey;
let owner: TestKey;

/** A signed call by an arbitrary key, with a body as given (`undefined`: none). */
async function as(key: TestKey, path: string, body?: unknown, method?: string) {
  const created = Math.floor((await withCore((c) => c.now())) / 1000);
  const res = await hostCall(await signedRequest(key, ORIGIN + path, { created, method, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: res.status, headers: res.headers, json: (await res.json()) as Record<string, any> };
}

beforeEach(async () => {
  await setClock(T0);
  admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'owner');
  await setAdminKeys(admin);
  { const reg = await keyCall(admin, '/v1/admin/repositories', { id: 'ops', github: 'immediately-run/ops', forge: 'github', remote: 'ssh://git@github.com/immediately-run/ops', default_branch: 'main', sync_workflow: '.github/workflows/baton-sync.yml', sync_keys: [], owner_keys: [owner.publicKey] }); expect(reg.status).toBe(200); }
});

describe('B-169 the security review’s corrections', () => {
  it('a 26,214,401-byte delivery is too-large on its Content-Length or once that many bytes are read, on both routes', async () => {
    const body = (n: number) => 'x'.repeat(n);
    const chunks = (text: string): ReadableStream<Uint8Array> => {
      const bytes = new TextEncoder().encode(text);
      let at = 0;
      return new ReadableStream({
        pull(controller) {
          if (at >= bytes.length) return controller.close();
          // 1 MiB at a time, so the cap is crossed while the body is being read.
          controller.enqueue(bytes.slice(at, (at += 1 << 20)));
        },
      });
    };
    const post = (path: string, init: RequestInit) => hostCall(new Request(ORIGIN + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + '0'.repeat(64), 'X-GitHub-Event': 'push' }, ...init }));
    for (const path of ['/v1/github/webhook', '/v1/forges/ops/notify']) {
      // The Content-Length's half: the header alone refuses it, before a byte is read.
      const over = await post(path, { headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + '0'.repeat(64), 'X-GitHub-Event': 'push', 'Content-Length': String(MAX_DELIVERY + 1) }, body: 'x' });
      expect([path, 'length', over.status, (await over.json() as Record<string, unknown>).code]).toEqual([path, 'length', 413, 'too-large']);
      // The chunked half: no Content-Length, and the cap is judged as the stream is read.
      const streamed = await post(path, { body: chunks(body(MAX_DELIVERY + 1)), duplex: 'half' } as RequestInit);
      expect([path, 'chunked', streamed.status, (await streamed.json() as Record<string, unknown>).code]).toEqual([path, 'chunked', 413, 'too-large']);
    }
    // A body under the cap is read whole and then judged by its signature — never by size.
    const under = await post('/v1/github/webhook', { body: body(MAX_DELIVERY) });
    expect([under.status, (await under.json() as Record<string, unknown>).code]).toEqual([401, 'unauthenticated']);
  });

  it('S-BTN-68: refuses the retired checks setting without applying a sibling setting', async () => {
    const stored = () => rows('SELECT scope_policy FROM repositories WHERE id = ?', 'ops');
    const before = await stored();
    const out = await as(owner, '/v1/owner/ops/settings', { scope_policy: 'hold', checks: {} }, 'PUT');
    expect([out.status, out.json.code]).toEqual([400, 'invalid-params']);
    expect(out.json.message).toContain('checks');
    expect(await stored()).toEqual(before);
  });

  it('S-BTN-68: migration 0174 removes the stored settings without changing policy history or guarantees', async () => {
    const policy = async () => (await as(owner, '/v1/repositories/ops/policy')).json;
    const history = () => rows('SELECT * FROM repository_policies WHERE repository_id = ?', 'ops');
    const before = await policy();
    expect(before.guarantees).toBeDefined();
    const versions = await history();
    expect(versions).not.toHaveLength(0);

    await withCore((c) => {
      const { store } = c;
      store.exec('DELETE FROM _baton_migrations WHERE id = 174');
      store.exec("ALTER TABLE repositories ADD COLUMN checks TEXT NOT NULL DEFAULT '{}'");
      store.exec('ALTER TABLE instance_settings ADD COLUMN check_app_id TEXT');
      store.exec("UPDATE repositories SET checks = ?, scope_policy = 'hold' WHERE id = 'ops'", '{"check":{"conclusions":{"passed":"success","failed":"failure"}}}');
      store.exec('UPDATE instance_settings SET check_app_id = ?, link_hosts = ?, session_hosts = ? WHERE id = 1', '12345', '["links.example"]', '[]');
      c.migrate();
    });

    expect(await rows("SELECT name FROM pragma_table_info('repositories') WHERE name = 'checks'")).toEqual([]);
    expect(await rows("SELECT name FROM pragma_table_info('instance_settings') WHERE name = 'check_app_id'")).toEqual([]);
    expect(await rows("SELECT scope_policy FROM repositories WHERE id = 'ops'")).toEqual([{ scope_policy: 'hold' }]);
    const settings = await as(admin, '/v1/admin/settings');
    expect(settings.json).toEqual({ link_hosts: ['links.example'], session_hosts: [], recommended_client: expect.any(String) });
    expect(await policy()).toEqual(before);
    expect(await history()).toEqual(versions);
  });

  it('S-BTN-124: a session signs in and reads with Cache-Control: no-store, as other credentials do; public pages do not', async () => {
    // A dashboard session's read (S-BTN-124), and the sign-in that hands out the cookie.
    const cookie = await adminSession(admin);
    const state = await sessionCall(cookie, '/v1/repositories');
    expect([state.status, state.headers.get('Cache-Control')]).toEqual([200, 'no-store']);
    // A bearer that is no credential is refused by the core, and that refusal is the request's
    // answer: the header is the route's, on whatever it answers (R-BTN-16).
    const anonymous = await hostCall(new Request(ORIGIN + '/v1/owner/ops/grants', { headers: { Authorization: 'Bearer bak_not_a_key' } }));
    expect([anonymous.status, anonymous.headers.get('Cache-Control')]).toEqual([401, 'no-store']);
    const signedIn = await hostCall(new Request(`${ORIGIN}/v1/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ token: (await keyCall(admin, '/v1/admin/login-links', {})).json.url.split('#')[1] }) }));
    expect([signedIn.status, signedIn.headers.get('Set-Cookie')?.startsWith('__Host-baton_session='), signedIn.headers.get('Cache-Control')]).toEqual([200, true, 'no-store']);
    // A signed owner read, its refusal, and the delivery route. A repository-naming route answers
    // `not-found` for an id that is not registered — retired or never there (R-BTN-47, B-173) —
    // so the owner route's refusal for `nope` is that one; the header this pins is unchanged.
    const read = await as(owner, '/v1/owner/ops/grants');
    expect([read.status, read.headers.get('Cache-Control')]).toEqual([200, 'no-store']);
    const refused = await as(owner, '/v1/owner/nope/grants');
    // B-192: a repository the caller cannot read — an unregistered one too — is `forbidden`.
    expect([refused.status, refused.headers.get('Cache-Control')]).toEqual([403, 'no-store']);
    const delivery = await hostCall(new Request(ORIGIN + '/v1/github/webhook', { method: 'POST', headers: { 'X-Hub-Signature-256': 'sha256=' + '0'.repeat(64) }, body: '{}' }));
    expect([delivery.status, delivery.headers.get('Cache-Control')]).toEqual([401, 'no-store']);
    // A public asset holds no data, and is served by the public branch, not the withheld one: the
    // header it carries is the asset's own (`serve`'), and no principal is asked for (a 200 and
    // no cookie, where an unauthorized `/v1/ui` read is a 401).
    const page = await hostCall(new Request(ORIGIN + '/dashboard/app.js'));
    expect([page.status, page.headers.get('Cache-Control'), page.headers.get('Set-Cookie')]).toEqual([200, 'no-store', null]);
    const anonymousUi = await sessionCall('', '/v1/ui/session');
    expect([anonymousUi.status, anonymousUi.headers.get('Cache-Control')]).toEqual([401, 'no-store']);
    // A path no route answers is public, and its refusal carries no header of a route's.
    const nowhere = await hostCall(new Request(ORIGIN + '/nothing'));
    expect([nowhere.status, nowhere.headers.get('Cache-Control')]).toEqual([404, null]);
  });
});

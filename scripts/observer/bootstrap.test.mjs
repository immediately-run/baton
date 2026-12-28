import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { expect, it, vi } from 'vitest';
import { bootstrap, observerConfig } from './bootstrap.mjs';

const env = { CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_API_TOKEN: 'fixture' };
const baton = { id: 'baton' };
const observer = { id: 'baton-private-recovery' };
const answer = result => Response.json({ success: true, result });

it('S-BTN-289: refuses missing credentials, unknown accounts and existing observers before deploy', async () => {
  const deploy = vi.fn();
  const get = vi.fn();
  await expect(bootstrap({}, get, deploy)).rejects.toThrow('private-recovery');
  expect(get).not.toHaveBeenCalled();
  await expect(bootstrap(env, () => new Response('private', { status: 403 }), deploy)).rejects.toThrow('HTTP 403');
  await expect(bootstrap(env, () => answer([]), deploy)).rejects.toThrow('hosting Baton');
  await expect(bootstrap(env, () => answer([baton, observer]), deploy)).rejects.toThrow('already exists');
  expect(deploy).not.toHaveBeenCalled();
});

it('S-BTN-289: verifies private URLs, journal and disabled inference after deployment', async () => {
  const bindings = [
    { name: 'CREDITS_ONLY_CONFIRMED', type: 'plain_text', text: 'no' },
    { name: 'JOURNAL', type: 'durable_object_namespace', class_name: 'Journal' },
  ];
  for (const [enabled, previews_enabled, values] of [
    [false, false, bindings], [true, false, bindings], [false, true, bindings],
    [false, false, bindings.slice(1)], [false, false, bindings.slice(0, 1)],
  ]) {
    const get = vi.fn().mockResolvedValueOnce(answer([baton]))
      .mockResolvedValueOnce(answer({ enabled, previews_enabled })).mockResolvedValueOnce(answer({ bindings: values }));
    const deploy = vi.fn();
    const result = bootstrap(env, get, deploy);
    if (!enabled && !previews_enabled && values.length === 2) await expect(result).resolves.toBeUndefined();
    else await expect(result).rejects.toThrow('Check observer');
    expect(deploy).toHaveBeenCalledTimes(1);
    expect(get.mock.calls.map(([url]) => new URL(url).pathname.split('/scripts')[1]))
      .toEqual(['', '/baton-private-recovery/subdomain', '/baton-private-recovery/settings']);
  }
});

it('S-BTN-289: the bundled Worker records snapshots through a private binding but cannot infer with a key alone', async () => {
  const c = observerConfig();
  const dir = mkdtempSync(join(tmpdir(), 'observer-bundle-'));
  const outbound = vi.fn(() => new Response(null, { status: 503 }));
  let mf;
  try {
    execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'deploy', '--dry-run',
      '--config', 'scripts/observer/wrangler.toml', '--outdir', dir],
    { env: { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, WRANGLER_SEND_METRICS: 'false' }, stdio: 'pipe' });
    const now = Date.now();
    mf = new Miniflare(convertV4MiniflareOptions({ workers: [
      { name: 'caller', modules: true, compatibilityDate: c.compatibility_date,
        serviceBindings: { OBSERVER: c.name },
        script: 'export default { fetch(request, env) { return env.OBSERVER.fetch(request); } }' },
      { name: c.name, modules: true, compatibilityDate: c.compatibility_date, compatibilityFlags: c.compatibility_flags,
        script: readFileSync(join(dir, 'worker.js'), 'utf8'), outboundService: outbound,
        durableObjects: { JOURNAL: { className: 'Journal', useSQLite: true } },
        bindings: { ...c.vars, OPENAI_PROJECT: 'proj_test', OPENAI_API_KEY: 'fixture',
          CREDIT_START_MS: String(now - 60000), CREDIT_END_MS: String(now + 60000) } },
    ] }));
    const incident = { course: 'change', leg: 'review', depth: 31, limit: 15, occurrence: 1, raised: 100,
      reraised: 0, stalled: 1, stalled_hosts: 1, groups: [] };
    const post = data => mf.dispatchFetch('https://observer.internal/diagnose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repository: 'baton', ...data }),
    });
    expect((await post({ packets: [incident], truncated: false })).status).toBe(204);
    expect((await post({ incident })).status).toBe(503);
    expect((await post({ repository: 'other', incident })).status).toBe(403);
    expect(outbound).not.toHaveBeenCalled();
  } finally {
    await mf?.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);

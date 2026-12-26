import { expect, it } from 'vitest';
import { deployCode } from './deploy-code.mjs';

const env = { CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_API_TOKEN: 'fixture' };
const old = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const next = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const other = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

function fixture(mode, fault) {
  const bindings = [
    { type: 'durable_object_namespace', name: 'JOURNAL', class_name: 'Journal', namespace_id: 'journal' },
    { type: 'plain_text', name: 'RECOVERY_REPOSITORY', text: 'baton' },
    { type: 'plain_text', name: 'CREDITS_ONLY_CONFIRMED', text: mode === 'off' ? 'no' : 'yes' },
    ...(mode === 'off' ? [] : [
      { type: 'plain_text', name: 'OBSERVER_MODE', text: mode },
      { type: 'plain_text', name: 'OPENAI_PROJECT', text: 'proj_private' },
      { type: 'plain_text', name: 'CREDIT_END_MS', text: '1234567890' },
      { type: 'secret_text', name: 'OPENAI_API_KEY' },
    ]),
  ];
  const runtime = { compatibility_date: '2026-09-01', compatibility_flags: ['nodejs_compat'] };
  const writes = [];
  let active = old;
  const answer = result => Response.json({ success: true, result });
  const send = async (url, opts) => {
    expect(new URL(url).origin).toBe('https://api.cloudflare.com');
    expect(opts.redirect).toBe('error');
    if (url.endsWith('/scripts')) return answer([{ id: 'baton' }, { id: 'baton-private-recovery' }]);
    const path = url.split('/scripts/baton-private-recovery/')[1];
    if (opts.method === 'POST') {
      writes.push(path);
      if (path === 'versions?bindings_inherit=strict') {
        expect(JSON.parse(opts.body.get('metadata'))).toEqual({ main_module: 'worker.js', ...runtime,
          bindings: [...bindings].sort((a, b) => a.name.localeCompare(b.name)).map(({ name }) => ({ name, type: 'inherit' })) });
        expect(await opts.body.get('worker.js').text()).toBe('bundle');
        if (fault === 'concurrent') active = other;
        return answer({ id: next });
      }
      expect(path).toBe('deployments');
      expect(JSON.parse(opts.body)).toEqual({ strategy: 'percentage', versions: [{ version_id: next, percentage: 100 }] });
      if (fault !== 'readback') active = next;
      return answer({ id: 'deployment' });
    }
    if (path === 'settings') return answer({ bindings });
    if (path === 'subdomain') return answer({ enabled: fault === 'public', previews_enabled: false });
    if (path === 'deployments') return answer({ deployments: [{ versions: [{ version_id: active, percentage: fault === 'split' ? 50 : 100 }] }] });
    if (path === 'versions') return answer({ items: [{ id: fault === 'staged' ? other : old }] });
    if (path === `versions/${old}`) return answer({ resources: { bindings, script_runtime: runtime } });
    expect(path).toBe(`versions/${next}`);
    const staged = structuredClone(bindings);
    if (fault === 'journal') staged[0].namespace_id = 'another';
    if (fault === 'credits') staged[5].text = '1234567891';
    if (fault === 'secret') staged.pop();
    return answer({ resources: { bindings: staged.reverse(), script_runtime: runtime } });
  };
  return { writes, run: () => deployCode(env, send, 'bundle') };
}

it.each(['off', 'live'])('S-BTN-289: releases code with existing %s enrollment and no inference', async mode => {
  const f = fixture(mode);
  await expect(f.run()).resolves.toBe(next);
  expect(f.writes).toEqual(['versions?bindings_inherit=strict', 'deployments']);
});

it('S-BTN-289: refuses unsafe releases and verifies deployment readback', async () => {
  for (const fault of ['public', 'split', 'staged', 'probe', 'journal', 'credits', 'secret', 'concurrent', 'readback']) {
    const f = fixture(fault === 'probe' ? 'probe' : 'live', fault);
    await expect(f.run()).rejects.toThrow();
    expect(f.writes.includes('deployments')).toBe(fault === 'readback');
    if (['public', 'split', 'staged', 'probe'].includes(fault)) expect(f.writes).toEqual([]);
  }
});

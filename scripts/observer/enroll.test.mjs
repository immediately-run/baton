import { expect, it, vi } from 'vitest';
import { inspect } from './inspect.mjs';
import { enroll } from './enroll.mjs';

const env = { CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_API_TOKEN: 'fixture' };
const start = Date.UTC(2026, 11, 1, 12);
const input = { OPENAI_PROJECT: 'proj_fixture', CREDITS_ONLY_CONFIRMED: 'true', CREDIT_EXPIRY: '2027-01-31T12:00:00.000Z' };
const ports = () => ({ clock: () => start, check: vi.fn(), publish: vi.fn(), test: vi.fn() });

it('S-BTN-289: checks encrypted key metadata without using the key or writing anything', async () => {
  for (const type of ['secret_text', 'plain_text', null]) {
    const get = vi.fn(async url => {
      if (url.endsWith('/workers/subdomain')) return Response.json({ success: true, result: { subdomain: 'fixture' } });
      const result = url.endsWith('/scripts') ? [{ id: 'baton' }, { id: 'baton-private-recovery' }]
        : url.endsWith('/subdomain') ? { enabled: false, previews_enabled: false }
        : { bindings: [{ name: 'CREDITS_ONLY_CONFIRMED', type: 'plain_text', text: 'no' },
          { name: 'RECOVERY_REPOSITORY', type: 'plain_text', text: 'baton' },
          { name: 'JOURNAL', type: 'durable_object_namespace', class_name: 'Journal' },
          ...(type ? [{ name: 'OPENAI_API_KEY', type, text: 'sensitive' }] : [])] };
      return Response.json({ success: true, result });
    });
    if (type === 'secret_text') {
      await expect(inspect(env, get)).resolves.toBeUndefined();
      const missing = (url, opts) => url.endsWith('/workers/subdomain')
        ? Response.json({ success: true, result: {} }) : get(url, opts);
      await expect(inspect(env, missing)).rejects.toThrow('existing account');
    }
    else await expect(inspect(env, get)).rejects.toThrow('missing or is not an encrypted Worker secret');
    expect(get).toHaveBeenCalledTimes(type === 'secret_text' ? 7 : 3);
    for (const [url, options] of get.mock.calls) {
      expect(new URL(url).origin).toBe('https://api.cloudflare.com');
      expect(options).toMatchObject({ method: 'GET', redirect: 'error' });
    }
  }
});

it('S-BTN-289: a valid test must precede activation and the credit cutoff cannot exceed 31 days', async () => {
  const calls = [];
  await enroll(input, { clock: () => start, check: settings => calls.push(settings?.OBSERVER_MODE ?? 'disabled'),
    publish: settings => {
      expect(settings.CREDIT_END_MS).toBe(String(start + 31 * 86400000));
      calls.push('publish-' + settings.OBSERVER_MODE);
    }, test: id => { expect(id).toBe(start); calls.push('tested'); } });
  expect(calls).toEqual(['disabled', 'publish-probe', 'probe', 'tested', 'publish-live', 'live']);
});

it('S-BTN-289: refuses incomplete setup, failed preflight and unconfirmed billing before deployment', async () => {
  const actions = ports();
  for (const extra of [{ OPENAI_PROJECT: 'wrong' }, { CREDIT_EXPIRY: '2027' },
    { CREDIT_EXPIRY: new Date(start).toISOString() }, { CREDITS_ONLY_CONFIRMED: 'false' }]) {
    await expect(enroll({ ...input, ...extra }, actions)).rejects.toThrow('Require a project');
  }
  actions.check.mockRejectedValueOnce(new Error('no key'));
  await expect(enroll(input, actions)).rejects.toThrow('no key');
  expect(actions.publish).not.toHaveBeenCalled();
  expect(actions.test).not.toHaveBeenCalled();
});

it('S-BTN-289: refused probes and failed live readbacks restore disabled settings', async () => {
  for (const failure of ['test', 'live']) {
    const actions = ports();
    if (failure === 'test') actions.test.mockRejectedValueOnce(new Error('refused'));
    else actions.check.mockImplementation(settings => { if (settings?.OBSERVER_MODE === 'live') throw new Error('refused'); });
    await expect(enroll(input, actions)).rejects.toThrow('refused');
    expect(actions.publish.mock.calls.map(([settings]) => settings.OBSERVER_MODE ?? 'off'))
      .toEqual(failure === 'test' ? ['probe', 'off'] : ['probe', 'live', 'off']);
    expect(actions.check).toHaveBeenLastCalledWith();
  }
});

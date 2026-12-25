// Run directly with Node, without installation, deployment code or OpenAI access.
import { pathToFileURL } from 'node:url';

export const observerName = 'baton-private-recovery';

export async function observerMetadata(env, get) {
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  if (!/^[a-f0-9]{32}$/i.test(account ?? '') || !env.CLOUDFLARE_API_TOKEN?.trim()) {
    throw new Error('Set OBSERVER_CLOUDFLARE_ACCOUNT_ID and OBSERVER_CLOUDFLARE_API_TOKEN in the private-recovery environment');
  }
  // Inspect only Worker metadata. Never print an API response or pass a token on argv.
  const read = async path => {
    const response = await get(`https://api.cloudflare.com/client/v4/accounts/${account}/workers${path}`, {
      method: 'GET', redirect: 'error', headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` }, signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`Cloudflare metadata read failed (HTTP ${response.status})`);
    const data = await response.json().catch(() => null);
    if (!data?.success || !data.result) throw new Error('Cloudflare metadata unavailable');
    return data.result;
  };
  const scripts = await read('/scripts');
  if (!Array.isArray(scripts) || !scripts.some(s => s?.id === 'baton')) throw new Error('Expected the account hosting Baton');
  return {
    exists: scripts.some(s => s?.id === observerName),
    verify: settings => verifySettings(path => read('/scripts' + path), settings),
    // Wrangler can otherwise register a new account subdomain when opening a remote session.
    async requireProxyHost() {
      const accountHost = await read('/subdomain');
      if (typeof accountHost.subdomain !== 'string' || !accountHost.subdomain.trim()) {
        throw new Error('Remote binding requires an existing account workers.dev subdomain');
      }
    },
  };
}

async function verifySettings(read, settings = { CREDITS_ONLY_CONFIRMED: 'no' }) {
  const urls = await read(`/${observerName}/subdomain`);
  const { bindings } = await read(`/${observerName}/settings`);
  if (!Array.isArray(bindings) || urls.enabled !== false || urls.previews_enabled !== false ||
      Object.entries(settings).some(([name, value]) => !bindings.some(b => b.name === name && b.type === 'plain_text' && b.text === value)) ||
      !bindings.some(b => b.name === 'JOURNAL' && b.type === 'durable_object_namespace' && b.class_name === 'Journal')) {
    throw new Error('Check observer URL settings, journal and expected enrollment settings');
  }
  return {
    key: bindings.some(b => b.name === 'OPENAI_API_KEY' && b.type === 'secret_text'),
    baton: bindings.some(b => b.name === 'RECOVERY_REPOSITORY' && b.type === 'plain_text' && b.text === 'baton'),
  };
}

export async function inspect(env, get, settings) {
  const { exists, verify, requireProxyHost } = await observerMetadata(env, get);
  if (!exists) throw new Error('Private observer is missing');
  const { key, baton } = await verify(settings);
  if (!baton) throw new Error('Expected the Baton arena');
  if (!key) throw new Error('OPENAI_API_KEY is missing or is not an encrypted Worker secret');
  if (!settings || settings.OBSERVER_MODE === 'probe') await requireProxyHost();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await inspect(process.env, fetch);
  console.log('Verified encrypted OPENAI_API_KEY binding, disabled inference, Baton arena, journal and disabled workers.dev and preview URLs. OpenAI authentication has not been tested.');
}

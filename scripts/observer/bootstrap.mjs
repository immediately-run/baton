// One-time, main-only install. No key management, public routes or Baton binding.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { experimental_readRawConfig as readConfig } from 'wrangler';

const config = 'scripts/observer/wrangler.toml';
const name = 'baton-private-recovery';

export function observerConfig() {
  const { rawConfig: c, redirected } = readConfig({ config });
  if (redirected || c.name !== name || c.main !== 'worker.mjs' || c.workers_dev !== false ||
      c.preview_urls !== false || !Array.isArray(c.routes) || c.routes.length || c.route !== undefined ||
      c.vars?.CREDITS_ONLY_CONFIRMED !== 'no' || c.vars.RECOVERY_REPOSITORY !== 'baton' ||
      Object.keys(c.vars).length !== 2 || c.services || c.triggers || c.build) {
    throw new Error('Expected the private, unbound Baton observer with inference disabled');
  }
  return c;
}

export async function bootstrap(env, get, deploy) {
  observerConfig();
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  if (!/^[a-f0-9]{32}$/i.test(account ?? '') || !env.CLOUDFLARE_API_TOKEN?.trim()) {
    throw new Error('Set OBSERVER_CLOUDFLARE_ACCOUNT_ID and OBSERVER_CLOUDFLARE_API_TOKEN in the private-recovery environment');
  }
  // Inspect only Worker metadata. Never print an API response or pass a token on argv.
  const read = async path => {
    const response = await get(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts${path}`, {
      redirect: 'error', headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` }, signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`Cloudflare metadata read failed (HTTP ${response.status})`);
    const data = await response.json();
    if (!data.success || !data.result) throw new Error('Cloudflare metadata unavailable');
    return data.result;
  };
  const scripts = await read('');
  if (!scripts.some(s => s.id === 'baton')) throw new Error('Expected the account hosting Baton');
  if (scripts.some(s => s.id === name)) throw new Error('Observer already exists. Refusing to replace it.');
  await deploy();
  const urls = await read(`/${name}/subdomain`);
  const { bindings } = await read(`/${name}/settings`);
  if (urls.enabled !== false || urls.previews_enabled !== false ||
      !bindings.some(b => b.name === 'CREDITS_ONLY_CONFIRMED' && b.type === 'plain_text' && b.text === 'no') ||
      !bindings.some(b => b.name === 'JOURNAL' && b.type === 'durable_object_namespace' && b.class_name === 'Journal')) {
    throw new Error('Check observer URL settings, journal and disabled inference before provisioning any key');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await bootstrap(process.env, fetch, () => {
    execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'deploy', '--config', config,
      '--var', 'CREDITS_ONLY_CONFIRMED:no'], { stdio: 'inherit' });
  });
  console.log('Verified private observer with inference disabled.');
}

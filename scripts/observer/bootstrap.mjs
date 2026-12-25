// One-time, main-only install. No key management, public routes or Baton binding.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { experimental_readRawConfig as readConfig } from 'wrangler';
import { observerMetadata, observerName } from './inspect.mjs';

const config = 'scripts/observer/wrangler.toml';

export function observerConfig() {
  const { rawConfig: c, redirected } = readConfig({ config });
  if (redirected || c.name !== observerName || c.main !== 'worker.mjs' || c.workers_dev !== false ||
      c.preview_urls !== false || !Array.isArray(c.routes) || c.routes.length || c.route !== undefined ||
      c.vars?.CREDITS_ONLY_CONFIRMED !== 'no' || c.vars.RECOVERY_REPOSITORY !== 'baton' ||
      Object.keys(c.vars).length !== 2 || c.services || c.triggers || c.build) {
    throw new Error('Expected the private, unbound Baton observer with inference disabled');
  }
  return c;
}

export async function bootstrap(env, get, deploy) {
  observerConfig();
  const { exists, verify } = await observerMetadata(env, get);
  if (exists) throw new Error('Observer already exists. Refusing to replace it.');
  await deploy();
  await verify();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await bootstrap(process.env, fetch, () => {
    execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'deploy', '--config', config,
      '--var', 'CREDITS_ONLY_CONFIRMED:no'], { stdio: 'inherit' });
  });
  console.log('Verified private observer with inference disabled.');
}

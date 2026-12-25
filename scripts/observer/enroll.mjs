// The deployment token stays in the protected job. The model key stays on the Worker.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { getPlatformProxy } from 'wrangler';
import { observerConfig } from './bootstrap.mjs';
import { inspect, observerMetadata } from './inspect.mjs';

function deploy(settings) {
  observerConfig();
  const vars = Object.entries(settings).flatMap(([key, value]) => ['--var', `${key}:${value}`]);
  execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'deploy',
    '--config', 'scripts/observer/wrangler.toml', ...vars], { stdio: 'inherit' });
}

async function probe(start) {
  // Wrangler provides an authenticated temporary remote binding. No public endpoint.
  const proxy = await getPlatformProxy({ configPath: 'scripts/observer/probe.toml', persist: false });
  try {
    const response = await proxy.env.OBSERVER.fetch('https://observer.internal/diagnose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repository: 'baton', probe: start }),
      redirect: 'manual', signal: AbortSignal.timeout(30000),
    });
    await response.body?.cancel();
    const status = response.headers.get('X-Provider-Status');
    if (response.status === 502 && ['400', '401', '403', '404', '429'].includes(status)) {
      throw new Error(`OpenAI refused the synthetic request (HTTP ${status})`);
    }
    if (response.status !== 204) throw new Error(`Private probe failed (HTTP ${response.status})`);
  } finally {
    await proxy.dispose();
  }
}

export async function enroll(input, { check, publish, test, clock }) {
  const start = clock();
  const expires = Date.parse(input.CREDIT_EXPIRY);
  if (!/^proj_[A-Za-z0-9_-]+$/.test(input.OPENAI_PROJECT ?? '') || input.CREDITS_ONLY_CONFIRMED !== 'true' ||
      !Number.isSafeInteger(expires) || new Date(expires).toISOString() !== input.CREDIT_EXPIRY ||
      expires <= start + 600000) throw new Error('Require a project, verified credits-only billing and a future UTC expiry');
  const settings = { OPENAI_PROJECT: input.OPENAI_PROJECT, CREDITS_ONLY_CONFIRMED: 'yes',
    CREDIT_START_MS: String(start), CREDIT_END_MS: String(Math.min(expires, start + 31 * 86400000)) };
  await check();
  try {
    const trial = { ...settings, OBSERVER_MODE: 'probe' };
    await publish(trial);
    await check(trial);
    await test(start);
    if (clock() >= start + 600000) throw new Error('Probe expired');
    const live = { ...settings, OBSERVER_MODE: 'live' };
    await publish(live);
    await check(live);
  } catch (error) {
    await publish({ CREDITS_ONLY_CONFIRMED: 'no' });
    await check();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const check = settings => inspect(process.env, fetch, settings);
  if (process.env.ACTION === 'disable') {
    const { exists, verify } = await observerMetadata(process.env, fetch);
    if (!exists) throw new Error('Private observer is missing');
    await deploy({ CREDITS_ONLY_CONFIRMED: 'no' });
    await verify();
    console.log('Verified inference disabled.');
  } else if (process.env.ACTION === 'verify-and-enable') {
    // Keep even the non-secret project id out of the Actions step's printed environment.
    const { inputs } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    await enroll({ ...process.env, OPENAI_PROJECT: inputs.project }, { check, publish: deploy, test: probe, clock: Date.now });
    console.log('Synthetic response validated. Verified private observer in live mode.');
  } else throw new Error('Unknown action');
}

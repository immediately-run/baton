// Fixed aggregate example. Exercise Baton's adapter and the deployed manual
// path without reading a ticket or creating a warning in the live repository.
import { pathToFileURL } from 'node:url';
import { recoveryObserver } from '../../src/shell/recoveryObserver.ts';
import { InvestigationFailure } from '../../src/core/investigationFailure.ts';
import { inspect, observerMetadata } from './inspect.mjs';

export async function verifyManual(binding) {
  const observer = recoveryObserver('baton', (body, signal) =>
    binding.fetch('https://observer.internal/diagnose', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal, redirect: 'manual',
    }));
  const result = await observer.diagnose({
    course: 'observer-probe', leg: 'review', occurrence: 1, reraised: 0, raised: 1,
    depth: 13, limit: 8, closed: true, active: 0, stalled: 0, stalled_hosts: 0,
    groups: [{ reason: 'non-retryable:blocked', count: 13, oldest: 1, sampled: 13,
      decisions: 13, other_leg: 0, distinct_details: 1 }],
    findings: [{ count: 13, decisions: 13, remedy: 'conflict', other_leg: false,
      runners: 3, changed: 0, reheld: 0, matches: 13, reports: 13 }],
  }, 'priority');
  if (result?.trigger !== 'manual' || result.focus !== 'priority' || result.priority?.[0] !== 0) {
    throw new Error('Expected a ranked manual assessment');
  }
}

async function live() {
  await inspect(process.env, fetch, { OBSERVER_MODE: 'live', CREDITS_ONLY_CONFIRMED: 'yes' });
  await (await observerMetadata(process.env, fetch)).requireProxyHost();
  const { getPlatformProxy } = await import('wrangler');
  const proxy = await getPlatformProxy({ configPath: 'scripts/observer/probe.toml', persist: false });
  try {
    await verifyManual(proxy.env.OBSERVER);
  } finally {
    await proxy.dispose();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await live();
    console.log('Verified a ranked manual assessment for one synthetic held group through the private observer.');
  } catch (error) {
    console.error(error instanceof InvestigationFailure ? error.message : 'Manual verification failed. Check the binding and enrollment.');
    process.exitCode = 1;
  }
}

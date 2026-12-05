// setup.ts — every test starts from an empty Baton, on whichever host the project runs. The local
// host first writes the test's run as a trace (R3-1244: test/.traces/, which
// scripts/check-traces.mjs replays through the formal model); the Cloudflare host records none.
import { afterEach, expect, inject } from 'vitest';
import { reset, writeTrace } from '#host';

if (typeof process !== 'undefined') {
  const log = inject('protocolLog');
  if (log) process.env.BATON_TEST_PROTOCOL_LOG = log;
}

afterEach(async () => {
  const { testPath, currentTestName } = expect.getState();
  await writeTrace(testPath ?? '', currentTestName ?? '');
  await reset();
});

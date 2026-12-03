// Run with node --test scripts/drill-compromise-self-test.mjs after building the UI.
// The real local drill waits for the release alarm; keep this out of the fast suite.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

test('S-BTN-9: the local drill fails when the fleet end is refused', () => {
  const dir = mkdtempSync(join(tmpdir(), 'baton-drill-test-'));
  try {
    const preload = join(dir, 'refuse-end.mjs');
    // Send a signed end for a nonexistent claim to the scratch server, not a fake exit code.
    writeFileSync(preload, `
      if (process.argv[1]?.endsWith('/worker.mjs') && process.argv[4] === 'end') {
        process.argv[5] = 'nonexistent';
      }
    `);
    const result = spawnSync('bash', [fileURLToPath(new URL('./drill-compromise.sh', import.meta.url)),
      '--local-only', '--port', process.env.DRILL_TEST_PORT ?? '18792'], {
      encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` },
    });
    if (result.error) throw result.error;
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.match(result.stderr, /fleet end failed: \{"status":4\d\d,/);
    assert.doesNotMatch(result.stdout, /drill: PASS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

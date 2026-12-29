// The PR checkout is shallow until the ticket view, which runs after Vitest.
// Fetch only missing pins. Don't move refs, change the checkout's depth, or
// leave a shallow boundary in the history pushed to S-BTN-110's bare remote.
import { execFileSync, spawnSync } from 'node:child_process';
import { incidentLauncher, legacyCourse } from '../test/lib/historicalPins.mjs';

const pins = [legacyCourse, incidentLauncher];
const missing = () => pins.filter(pin =>
  spawnSync('git', ['cat-file', '-e', `${pin}^{commit}`], { timeout: 10_000 }).status !== 0);

const needed = missing();
if (needed.length) {
  if (process.env.GITHUB_ACTIONS === 'true') {
    execFileSync('git', ['fetch', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules',
      '--refmap=', 'origin', ...needed], { timeout: 90_000, stdio: 'inherit' });
  }
  const absent = missing();
  if (absent.length) throw new Error(`Missing test history. Run: git fetch --no-tags origin ${absent.join(' ')}`);
}

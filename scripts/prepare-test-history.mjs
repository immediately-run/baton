// The PR checkout is shallow until the ticket view, which runs after Vitest.
// Fetch only missing pins. Don't move refs, change the checkout's depth, or
// leave a shallow boundary in the history pushed to S-BTN-110's bare remote.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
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

// S-BTN-110 pushes the legacy pin to an empty repository. A previous depth-limited
// fetch can leave the pin present but its ancestry cut. Git reports each cut as
// a root, so only reject boundaries reachable from this pin, not the shallow PR tip.
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', timeout: 10_000 }).trim();
if (git('rev-parse', '--is-shallow-repository') === 'true') {
  const cuts = new Set(readFileSync(git('rev-parse', '--git-path', 'shallow'), 'utf8').trim().split('\n'));
  const roots = git('rev-list', '--max-parents=0', legacyCourse).split('\n');
  if (roots.some(sha => cuts.has(sha))) {
    throw new Error(`Incomplete S-BTN-110 history for ${legacyCourse}. Use a full clone or run: git fetch --unshallow origin`);
  }
}

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { BATON_SETTINGS_PATH, DIBBER_PACKAGE, dibberPin, readDibberConfig } from '../src/defaults/dibber-pin.mjs';
import { DIBBER_VERSION } from '../src/shared/versions.mjs';

try {
  const config = readDibberConfig(process.cwd());
  const settings = config?.dibber === undefined ? JSON.parse(readFileSync(BATON_SETTINGS_PATH, 'utf8')) : {};
  const version = dibberPin(config, settings) ?? DIBBER_VERSION;
  const run = spawnSync('npx', ['--yes', '--ignore-scripts', `${DIBBER_PACKAGE}@${version}`, 'check'], { stdio: 'inherit' });
  if (run.error) throw run.error;
  process.exitCode = run.status ?? 1;
} catch (e) {
  console.error(`check:dibber: ${e.message}`);
  process.exitCode = 1;
}

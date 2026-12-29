import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

const [major, minor] = process.versions.node.split('.').map(Number);
// SQLite file URI support landed in Node 23.10 and was backported to 22.15.
const supportsSqliteFileUri = major >= 24 || (major === 23 && minor >= 10) || (major === 22 && minor >= 15);

// Baton itself supports older Node releases; keep running the standalone suite on CI's current Node 22.
test.skipIf(!supportsSqliteFileUri)('S-BTN-468: private mailbox store', () => {
  const suite = fileURLToPath(new URL('../test/integration/S-BTN-468.mailbox-store.test.mjs', import.meta.url));
  execFileSync(process.execPath, ['--test', suite], { stdio: 'inherit', timeout: 20_000 });
});

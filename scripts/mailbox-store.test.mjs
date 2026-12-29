import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

// Run the dependency-free suite under both repository gates without changing its runner.
test('S-BTN-468: private mailbox store', () => {
  const suite = fileURLToPath(new URL('../test/integration/S-BTN-468.mailbox-store.test.mjs', import.meta.url));
  execFileSync(process.execPath, ['--test', suite], { stdio: 'inherit', timeout: 20_000 });
});

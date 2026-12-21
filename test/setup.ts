// Every test starts from an empty Baton, on whichever host the project runs.
import { afterEach, inject } from 'vitest';
import { reset } from '#host';

if (typeof process !== 'undefined') {
  // The runner masks every secret-named variable of its environment (R-BTN-144 class 7:
  // `namesASecret` in src/runner/mask.ts), and the tests assert its logs byte for byte. A host's
  // own token whose value begins like a log's last bytes is masked there too, as a stream's held
  // tail is (S-BTN-119): a leg sandbox's token starting `c` turned S-BTN-449's
  // `close diagnostic` into `close diagnosti***` on bering. No test reads a host's credential,
  // so each file starts without them; a test that wants one sets its own.
  for (const name of Object.keys(process.env)) {
    if (name === 'PGPASSWORD' || /_(KEY|TOKEN|SECRET|PASSWORD|PAT)$/.test(name)) delete process.env[name];
  }
  const log = inject('protocolLog');
  if (log) process.env.BATON_TEST_PROTOCOL_LOG = log;
}

afterEach(() => reset());

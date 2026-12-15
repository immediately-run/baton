// Every test starts from an empty Baton, on whichever host the project runs.
import { afterEach, inject } from 'vitest';
import { reset } from '#host';

if (typeof process !== 'undefined') {
  const log = inject('protocolLog');
  if (log) process.env.BATON_TEST_PROTOCOL_LOG = log;
}

afterEach(() => reset());

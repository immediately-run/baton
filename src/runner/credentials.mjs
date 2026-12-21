export const RUNNER_CREDENTIAL_NAMES = /** @type {const} */ (['BATON_KEY', 'BATON_KEY_FILE', 'BATON_TOKEN']);

/** Capture runner auth in-process before starting any children, including the checkout builder. */
export function takeRunnerCredentials() {
  /** @type {NodeJS.ProcessEnv} */
  const credentials = {};
  for (const name of RUNNER_CREDENTIAL_NAMES) {
    credentials[name] = process.env[name];
    delete process.env[name];
  }
  return credentials;
}

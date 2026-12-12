export interface RunnerProtocol {
  leg_kinds: readonly string[];
  output_schemas: readonly string[];
}

export const RUNNER_LEG_KIND = 'runner';

/** Fixed rollout baseline for old heartbeats. Adding a standard schema must not expand it. */
export const LEGACY_RUNNER_PROTOCOL: RunnerProtocol = {
  leg_kinds: [RUNNER_LEG_KIND],
  output_schemas: [
    'std:git.commit@1', 'std:git.file@1', 'std:forge.change@1', 'std:forge.comment@1',
    'std:forge.check@1', 'std:object@1', 'std:url@1', 'std:effect@1', 'std:decision@1',
    'std:review-question@1', 'std:ticket-dependency@1', 'std:host-flaky@1', 'std:api-capacity@1',
  ],
};

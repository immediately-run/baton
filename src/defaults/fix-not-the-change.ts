import { LegError } from '../runner/legClient.mjs';
import { isHttpsPointer } from '../core/validate';
import type { Output } from '../core/validate';
import type { ClaimAnswer } from '../shared/runner-wire';

export const FIX_NOT_THE_CHANGE = 'fix-not-the-change';
export const FIX_NOT_THE_CHANGE_SCHEMA = 'std:fix-not-the-change@1';

export class RetestAlreadyUsed extends LegError {
  constructor(message: string) { super('error.blocked', message); }
}

export function notTheChangeValue(outputs: readonly Output[] | undefined) {
  return outputs?.find((o) => o.name === FIX_NOT_THE_CHANGE && o.schema === FIX_NOT_THE_CHANGE_SCHEMA)?.value as
    { head: string; base: string; red_tree: string; evidence: string } | undefined;
}

/** Called only on an unchanged remote head, before the ordinary no-push checks. */
export function notTheChangeOutput(line: string, candidate: { head: string; base: string; tree: string } | undefined,
  previous: ClaimAnswer['previous_attempts']) {
  if (!/^not-the-change(?:\s|$)/.test(line)) return;
  if (!candidate) throw new LegError('error.contract-output', 'not-the-change requires a fix of the recorded red home tree');
  const [, head, base, evidence] = /^not-the-change\s+(\S+)\s+(\S+)\s+(\S+)$/.exec(line) ?? [];
  if (head !== candidate.head || base !== candidate.base) {
    throw new LegError('error.contract-output', `not-the-change must name prepared head ${candidate.head} and base ${candidate.base}`);
  }
  if (!isHttpsPointer(evidence) || evidence.length > 256 || !URL.canParse(evidence)) {
    throw new LegError('error.contract-output', 'not-the-change needs an HTTPS evidence URL of at most 256 characters');
  }
  const retests = (previous ?? []).flatMap((attempt) => attempt.legs.flatMap((run) => {
    const accepted = run.leg === 'fix' && run.outcome === 'finished' && run.reached === 'fixed' && notTheChangeValue(run.outputs);
    return accepted ? [accepted.red_tree] : [];
  }));
  if (retests.includes(candidate.tree)) {
    const count = `${retests.length} accepted no-push retest${retests.length === 1 ? '' : 's'}`;
    throw new RetestAlreadyUsed(`${count}. Baton already retested red tree ${candidate.tree} after a not-the-change end; fix the failure or ask the owner to resolve the hold`);
  }
  return { name: FIX_NOT_THE_CHANGE, schema: FIX_NOT_THE_CHANGE_SCHEMA, value: { head, base, red_tree: candidate.tree, evidence } };
}

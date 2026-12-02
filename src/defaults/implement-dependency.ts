import { goOnLabel, isImplementDependencyDecision } from '../core/decisionTypes';
import { checkImplementDependency, IMPLEMENT_DEPENDENCY_SCHEMA, TICKET_ID, type Output } from '../core/validate';
import { LegError } from '../runner/legClient.mjs';
import type { PostedDecisionAnswer } from '../shared/runner-wire';

const VERDICT = /^dependency\s+(\S+) (.+)$/;

export function implementDependencyOutput(line: string, answers: readonly PostedDecisionAnswer[]): Output | null {
  if (!/^dependency(?:\s|$)/.test(line)) return null;
  try {
    const match = VERDICT.exec(line);
    if (!match) throw new Error('expected dependency <local ticket id> <one line of evidence>');
    const [, ticket, evidence] = match;
    if (TICKET_ID.test(ticket)) throw new Error(`report qualified ticket ${ticket} in prose; the dependency verdict only accepts local ticket ids`);
    const value = checkImplementDependency({ ticket, evidence });
    if (answers.some((a) => isImplementDependencyDecision(a.decision) && a.answer === 'go-on' && a.label === goOnLabel(ticket))) {
      throw new Error(`the owner already answered go on without ${ticket}`);
    }
    return { name: 'implement-dependency', schema: IMPLEMENT_DEPENDENCY_SCHEMA, value };
  } catch (e) {
    throw new LegError('error.contract-output', (e as Error).message);
  }
}

export function implementDependencyAnswers(answers: readonly PostedDecisionAnswer[]) {
  return answers.filter((a) => isImplementDependencyDecision(a.decision) && a.answer === 'go-on')
    .map(({ decision, label, answered_by }) => ({ decision, option: label, answered_by }));
}

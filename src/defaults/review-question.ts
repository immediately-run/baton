import { questionOutput, matchesReviewQuestion } from './protocol-access';
// B-437: only completed review runs and authenticated decision answers drive this wait.
import { createHash } from 'node:crypto';
import type { PostedDecision } from '../core/board';
import { checkReviewQuestion, type Output, type ReviewQuestion } from '../core/validate';
import { LegError } from '../runner/legClient.mjs';
import type { PostedDecisionAnswer, ClaimAnswer } from '../shared/runner-wire';

const NAME = 'review-question';
const RECORD = 'Owner-Question: ';
const ID = /^review-question-\d+$/;
const FIX_ID = /^fix-question-(\d+)$/;
export const FIX_START = 'fix-start';
export { FIX_START_SCHEMA } from './protocol-access';
export const blockingCount = (text: string): number | undefined => {
  const lines = text.split('\n').flatMap((line) => /^Blocking findings: ([1-9]\d{0,8})\r?$/.exec(line)?.[1] ?? []);
  return lines.length === 1 ? Number(lines[0]) : undefined;
};
export const reviewQuestionId = (round: number) => `${NAME}-${round}`;
const keyOf = ({ finding, question }: ReviewQuestion) => createHash('sha256')
  .update(JSON.stringify([finding, question])).digest('hex').slice(0, 22);

function wasAnswered(question: ReviewQuestion, answers: readonly PostedDecisionAnswer[]) {
  const key = keyOf(question);
  return answers.some((a) => ID.test(a.decision) && a.answer.endsWith(`-${key}`));
}

/** The last-line answer stays a word; the preceding record is data, never a command. */
export function reviewQuestionOutput(stdout: string, answers: readonly PostedDecisionAnswer[], required = true): Output | null {
  const records = stdout.split('\n').filter((s) => s.startsWith(RECORD));
  if (!required && records.length === 0) return null;
  try {
    if (records.length !== 1 || records[0].length > 4096) throw new Error('expected one bounded Owner-Question JSON line');
    const raw: unknown = JSON.parse(records[0].slice(RECORD.length));
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('expected an Owner-Question object');
    const { ordinary_blockers, ...question } = raw as Record<string, unknown>;
    if (typeof ordinary_blockers !== 'number' || !Number.isSafeInteger(ordinary_blockers) || ordinary_blockers < 0) {
      throw new Error('ordinary_blockers must be a nonnegative integer');
    }
    if (ordinary_blockers > 0) return null;
    const value = checkReviewQuestion(question);
    return wasAnswered(value, answers) ? null : questionOutput(value);
  } catch (e) {
    throw new LegError('error.contract-output', (e as Error).message);
  }
}

export function recordedQuestion(outputs: readonly Output[] | undefined): ReviewQuestion | null {
  const found = outputs?.find((o) => o.name === NAME && matchesReviewQuestion(o) && Object.hasOwn(o, 'value'));
  return found ? checkReviewQuestion(found.value) : null;
}

export function reviewQuestionDecision(round: number, question: ReviewQuestion, url: string | null): PostedDecision {
  const key = keyOf(question);
  return {
    id: reviewQuestionId(round), leg: 'fix', asks: 'owner', question: question.question, ...(url ? { url } : {}),
    options: question.options.map((label, n) => ({ id: `option-${n + 1}-${key}`, label, ...(n === question.recommended ? { recommended: true } : {}) })),
  };
}

export function fixQuestionDecision(round: number, blockers: number | undefined, url: string | null, spent: boolean): PostedDecision {
  return {
    id: `fix-question-${round}`, leg: 'fix', asks: 'owner', ...(url ? { url } : {}),
    question: blockers == null ? 'The fix changed nothing. Blocking finding count unavailable; see the PR.'
      : `The fix changed nothing. ${blockers} blocking ${blockers === 1 ? 'finding remains' : 'findings remain'} open.`,
    options: [
      { id: 'fix', label: 'fix', recommended: true },
      { id: 'review', label: 'review', ...(spent ? { grants: { leg: 'review', runs: 1 } } : {}) },
      { id: 'park', label: 'park', hold: 'parked' },
    ],
  };
}

export function noPushFixAnswer(answers: readonly PostedDecisionAnswer[], previous: ClaimAnswer['previous_attempts']) {
  const attempt = previous?.find((a) => a.legs.some((l) => l.outcome === 'finished'));
  const last = attempt?.legs.findLast((l) => l.outcome === 'finished');
  if (last?.leg !== 'fix' || attempt?.end_reason !== 'suspended:fixed' || attempt.ended_at == null) return null;
  const ended = attempt.ended_at;
  const answer = answers.filter((a) => FIX_ID.test(a.decision) && (a.answered_at ?? -Infinity) >= ended)
    .sort((a, b) => b.answered_at! - a.answered_at! || Number(FIX_ID.exec(b.decision)?.[1]) - Number(FIX_ID.exec(a.decision)?.[1]))[0];
  return answer?.answer === 'fix' && answer.answered_by ? { decision: answer.decision, option: 'fix', answered_by: answer.answered_by } : null;
}

/** An owner answer starts a fresh fix claim. Do not feed stale answers into later fixes. */
export function reviewFixAnswer(answers: readonly PostedDecisionAnswer[], previous: ClaimAnswer['previous_attempts']) {
  const review = previous?.find((attempt) => attempt.legs.some((l) => l.outcome === 'finished'
    && (l.leg === 'review' || (l.leg === 'fix' && l.from === 'reviewed'))));
  const last = review?.legs.findLast((l) => l.outcome === 'finished' && (l.leg === 'review' || l.leg === 'fix'));
  if (last?.leg !== 'review' || review?.end_reason !== 'suspended:reviewed' || review.ended_at == null) return null;
  const ended = review.ended_at;
  const answer = answers.filter((a) => ID.test(a.decision) && (a.answered_at ?? -Infinity) >= ended)
    .sort((a, b) => b.answered_at! - a.answered_at! || Number(b.decision.slice(NAME.length + 1)) - Number(a.decision.slice(NAME.length + 1)))[0];
  return answer?.label && answer.answered_by ? { decision: answer.decision, option: answer.label, answered_by: answer.answered_by } : null;
}

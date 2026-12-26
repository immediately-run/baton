import { questionOutput, matchesReviewQuestion } from './protocol-access';
// B-437: only completed review runs and authenticated decision answers drive this wait.
import { createHash } from 'node:crypto';
import type { PostedDecision } from '../core/board';
import { PR_URL } from '../core/forges';
import { checkLegNeeds, checkReviewQuestion, type Output, type ReviewQuestion } from '../core/validate';
import { LegError } from '../runner/legClient.mjs';
import type { PostedDecisionAnswer, ClaimAnswer } from '../shared/runner-wire';
import { namedPr, type RegisteredTargets } from './forges/targets';
import type { ReviewedHead } from './review-scope';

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
  const value = reviewQuestionRecord(stdout, answers, required);
  return value ? questionOutput(value) : null;
}

export function reviewQuestionRecord(stdout: string, answers: readonly PostedDecisionAnswer[], required: boolean): ReviewQuestion | null {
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
    return wasAnswered(value, answers) ? null : value;
  } catch (e) {
    throw new LegError('error.contract-output', (e as Error).message);
  }
}

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const headsKey = (heads: readonly ReviewedHead[]) => digest(JSON.stringify(heads.map(({ pr, head }) => `${pr}@${head}`).sort()));
const REVIEW_NEED = /^Review question [a-f0-9]{22}: /;

export function metReviewNeeds(met: ClaimAnswer['met_person_needs']) {
  return met?.filter((n) => n.posted_by?.leg === 'review' && REVIEW_NEED.test(n.text)) ?? [];
}

/** Use the question and finding as the identity, not its round, PR head or option order. */
export function reviewNeedWait(question: ReviewQuestion, from: string, heads: readonly ReviewedHead[], count: number | undefined,
  met: ClaimAnswer['met_person_needs'], pr?: string | null, targets: RegisteredTargets = {}) {
  const prefix = `Review question ${keyOf(question)}: `;
  if (metReviewNeeds(met).some((n) => n.text.startsWith(prefix))) return null;
  let manifestPr: string | undefined;
  if (pr != null) {
    const named = namedPr(targets, pr);
    manifestPr = named ? heads.find((h) => {
      const live = namedPr(targets, h.pr);
      return live?.number === named.number && live.repo.forge === named.repo.forge
        && live.repo.webBase.toLowerCase() === named.repo.webBase.toLowerCase();
    })?.pr : undefined;
    if (!manifestPr) throw new LegError('error.contract-output', 'the owner-only verdict must name a PR from the live review heads');
  }
  const prompt = question.question.replace(/[\u0000-\u001f\u007f-\u009f<>{}]/g, ' ').trim();
  const textWith = (suffix: string) => {
    const bound = 128 - prefix.length - suffix.length;
    return prefix + (prompt.length > bound ? `${prompt.slice(0, bound - 3).replace(/[\uD800-\uDBFF]$/, '')}...` : prompt || 'See the PR finding.') + suffix;
  };
  // Baton rejects duplicate kind/text entries even when the acknowledgement is unrelated.
  const taken = new Set(met?.map((n) => n.text));
  let text = textWith('');
  for (let i = 2; taken.has(text); i++) text = textWith(` (${i})`);
  return { suspend: true as const, reached: from, next: 'review', needs: checkLegNeeds([{ kind: 'person', text }]),
    ...(heads.length ? { detail: `review-wait ${headsKey(heads)} ${count ?? 0}${manifestPr ? ` ${digest(manifestPr)}` : ''}` } : {}) };
}

/** Resume the interrupted review only on the same live PR heads, using an admitted acknowledgement
 * of the need posted by that run. Otherwise take a fresh verdict without re-asking met needs. */
export function resumedReview(from: string | undefined, heads: readonly ReviewedHead[], previous: ClaimAnswer['previous_attempts'],
  met: ClaimAnswer['met_person_needs']): { count?: number; pr?: string } | null {
  const prior = previous?.[0];
  if (!from || !heads.length || prior?.end_reason !== `suspended:${from}`) return null;
  const run = prior.legs.at(-1);
  if (!run?.run_id || run.leg !== 'review' || run.from !== from || run.outcome !== 'abandoned'
    || !metReviewNeeds(met).some((n) => n.posted_by?.run_id === run.run_id)) return null;
  const detail = /^review-wait ([a-f0-9]{64}) (\d{1,9})(?: ([a-f0-9]{64}))?$/.exec(prior.detail ?? '');
  if (detail?.[1] !== headsKey(heads)) return null;
  // Resolve the target from the verified live set, without storing a potentially long URL.
  const pr = detail[3] && heads.find((h) => PR_URL.test(h.pr) && digest(h.pr) === detail[3])?.pr;
  if (detail[3] && !pr) return null;
  return { count: Number(detail[2]) || undefined, ...(pr ? { pr } : {}) };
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

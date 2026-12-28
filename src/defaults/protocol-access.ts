export { FIX_START_SCHEMA } from '../shared/std.mjs';
import { appendFileSync } from 'node:fs';
import type { Output } from '../core/validate';
import type { ResolvedInput } from '../core/contracts';
import { DEPENDENCY_OUTPUT } from '../core/decisionTypes';
import { DECISION_TYPE_NAME, FIX_START_SCHEMA, HEAD_QUESTION_SCHEMA, HOST_FLAKY_SCHEMA, MERGE_CONFLICT_SCHEMA, OWNER_QUESTION_SCHEMA, REVIEW_QUESTION_SCHEMA, TICKET_DEPENDENCY_SCHEMA } from '../shared/std.mjs';
import { stdSchema } from '../shared/std.mjs';
import { validate } from '../shared/schema.mjs';
import type { CourseSettings } from './repo-source';
import { legProtocolIds } from './protocol-needs';
import type { CloseCtx } from './pr-close';
import type { ClaimAnswer, PostedDecisionAnswer } from '../shared/runner-wire';
import type { HostFlaky } from './host-flaky';


type StdOutput = typeof REVIEW_QUESTION_SCHEMA | typeof TICKET_DEPENDENCY_SCHEMA | typeof FIX_START_SCHEMA | typeof HOST_FLAKY_SCHEMA | typeof HEAD_QUESTION_SCHEMA | typeof OWNER_QUESTION_SCHEMA | typeof MERGE_CONFLICT_SCHEMA;
export const matchesReviewQuestion = (output: Output): boolean => output.schema === REVIEW_QUESTION_SCHEMA;

// The entry point receives the whole wire context (also handed off unchanged to overrides).
// Standard code gets the accessor view; only server pass-through data is available directly.
export interface LegWireCtx extends CloseCtx {
  ticket: CloseCtx['ticket'] & { file?: string | null; version?: string };
  claim?: CloseCtx['claim'] & { station?: string; offered_leg?: string };
  decision_answers?: PostedDecisionAnswer[];
  person_answer?: ClaimAnswer['person_answer'];
  previous_attempts?: ClaimAnswer['previous_attempts'];
  forge_pushers?: ClaimAnswer['forge_pushers'];
  snapshot?: { sha?: string; path?: { leg: string; reached?: string; evidence?: string | null }[] };
  /** B-583: the runner's fixed course pin; the course graph, settings, instructions and overrides read there. */
  course_sha?: string;
  course?: string;
  inputs?: ResolvedInput[];
  has_decide?: boolean;
  source_course_settings?: CourseSettings;
  signed_control?: { overrides?: string; agent_command?: string; course?: string };
  signal?: AbortSignal;
  deadline_at?: number;
  runner_host?: string;
  run?: number;
  passes?: number;
  can_interact?: boolean;
  reads_only?: boolean;
  review_store?: string;
  review_head?: string;
  agent_activity?: { command?: unknown; paths?: unknown[] };
  replay?: { against?: string };
  sourced_course?: boolean;
  fetched_course?: { id?: string; blobs: Record<string, string> };
  instructions?: string;
  displaced?: string;
  evidence?: unknown;
  graph?: { legs?: Map<string, { maxRuns?: number; reconciles?: Record<string, string | null>; outputs?: Record<string, { schema: string }> }> |
    Record<string, { max_runs?: number; reconciles?: { to: Record<string, string | null> }; outputs?: Record<string, { schema: string }> }> };
}

function used(leg: string, id: string): void {
  const [course, name] = leg.split('/');
  if (process.env.BATON_TEST_PROTOCOL_LOG) appendFileSync(process.env.BATON_TEST_PROTOCOL_LOG, `${JSON.stringify([leg, id])}\n`);
  if (legProtocolIds(course, name).includes(id)) return;
  const message = `baton: ${leg} uses undeclared protocol entry ${id}`;
  if (process.env.VITEST === 'true') throw new Error(message);
  process.stderr.write(`${message}\n`);
}

type ContextKey = 'checkout' | 'ticket' | 'leg' | 'run_id' | 'snapshot' | 'signed_control' | 'signal' | 'run' | 'passes'
  | 'can_interact' | 'reads_only' | 'review_head' | 'review_store' | 'agent_activity' | 'replay' | 'sourced_course' | 'instructions'
  | 'deadline_at' | 'runner_host' | 'inputs' | 'has_decide' | 'source_course_settings' | 'course_sha' | 'fetched_course' | 'graph';
export function protocolCtx<K extends ContextKey>(leg: string, name: K, ctx: LegWireCtx, optional?: 'fallback'): LegWireCtx[K];
export function protocolCtx(leg: string, name: 'claim.station' | 'claim.nonce' | 'claim.offered_leg', ctx: LegWireCtx): string | undefined;
export function protocolCtx(leg: string, name: ContextKey | 'claim.station' | 'claim.nonce' | 'claim.offered_leg', ctx: LegWireCtx, optional?: 'fallback') {
  used(leg, `${optional ? '?' : ''}ctx:${name}@1`);
  if (name === 'claim.station') return ctx.claim?.station;
  if (name === 'claim.nonce') return ctx.claim?.nonce;
  if (name === 'claim.offered_leg') return ctx.claim?.offered_leg;
  return ctx[name];
}

export function protocolOutput(leg: string, id: StdOutput, name: string, value: unknown): Output {
  used(leg, id);
  const [fault] = validate(value, id, stdSchema);
  if (fault) throw new Error(`${name} fails ${id}: ${fault.path || '/'} ${fault.message}`);
  return { name, schema: id, value };
}

export const questionOutput = (value: unknown) => protocolOutput('create-pr/review', REVIEW_QUESTION_SCHEMA, 'review-question', value);
export const dependencyOutput = (value: unknown) => protocolOutput('create-pr/implement', TICKET_DEPENDENCY_SCHEMA, DEPENDENCY_OUTPUT, value);
export const fixStartOutput = (name: string, value: unknown) => protocolOutput('create-pr/fix', FIX_START_SCHEMA, name, value);
export const hostFlakyOutput = (value: HostFlaky) => protocolOutput('create-pr/run-tests', HOST_FLAKY_SCHEMA, 'host-flaky', value);

export const ownerQuestionOutput = (leg: string, name: string, question: string) => protocolOutput(leg, OWNER_QUESTION_SCHEMA, name, { question });
export const gateQuestionOutput = (leg: string, value: unknown) => protocolOutput(leg, HEAD_QUESTION_SCHEMA, 'gate-question', value);
export const validGateQuestion = (value: unknown) => validate(value, HEAD_QUESTION_SCHEMA, stdSchema).length === 0;
export const mergeConflictOutput = (name: string, value: unknown) => protocolOutput('create-pr/merge', MERGE_CONFLICT_SCHEMA, name, value);
export const declaresMergeConflict = (output?: { schema: string }) => output?.schema === MERGE_CONFLICT_SCHEMA;

export function standardCtx(leg: string, ctx: LegWireCtx) {
  // Lazy access records the paths the leg actually took, not every field it could read.
  return {
    get workdir() { return protocolCtx(leg, 'checkout', ctx); },
    get item() { return protocolCtx(leg, 'ticket', ctx); },
    get station() { return protocolCtx(leg, 'claim.station', ctx); },
    get nonce() { return protocolCtx(leg, 'claim.nonce', ctx); },
    get offeredLeg() { return protocolCtx(leg, 'claim.offered_leg', ctx); },
    get legName() { return protocolCtx(leg, 'leg', ctx); },
    get runId() { return protocolCtx(leg, 'run_id', ctx, 'fallback'); },
    get pinnedSnapshot() { return protocolCtx(leg, 'snapshot', ctx); },
    get courseSha() { return protocolCtx(leg, 'course_sha', ctx, 'fallback'); },
    get signedControl() { return protocolCtx(leg, 'signed_control', ctx, 'fallback'); },
    get abortSignal() { return protocolCtx(leg, 'signal', ctx); },
    get deadlineAt() { return protocolCtx(leg, 'deadline_at', ctx, 'fallback'); },
    get runnerHost() { return protocolCtx(leg, 'runner_host', ctx, 'fallback'); },
    get runNumber() { return protocolCtx(leg, 'run', ctx); },
    get passCount() { return protocolCtx(leg, 'passes', ctx, 'fallback'); },
    get interactive() { return protocolCtx(leg, 'can_interact', ctx, 'fallback'); },
    get readOnly() { return protocolCtx(leg, 'reads_only', ctx, 'fallback'); },
    get reviewHead() { return protocolCtx(leg, 'review_head', ctx, 'fallback'); },
    get reviewStore() { return protocolCtx(leg, 'review_store', ctx, 'fallback'); },
    get activity() { return protocolCtx(leg, 'agent_activity', ctx, 'fallback'); },
    get replayAgainst() { return protocolCtx(leg, 'replay', ctx, 'fallback')?.against; },
    get isReplay() { return protocolCtx(leg, 'replay', ctx, 'fallback') != null; },
    get hasDecisionLeg() { return protocolCtx(leg, 'has_decide', ctx, 'fallback'); },
    get sourceCourseSettings() { return protocolCtx(leg, 'source_course_settings', ctx, 'fallback'); },
    decisionInput() {
      used(leg, DECISION_TYPE_NAME);
      return protocolCtx(leg, 'inputs', ctx, 'fallback')?.find((i) => i.name === 'answer' && i.from_leg === 'decide' && i.schema === DECISION_TYPE_NAME);
    },
    reviewQuestionInput() {
      used(leg, REVIEW_QUESTION_SCHEMA);
      return protocolCtx(leg, 'inputs', ctx, 'fallback')?.find((i) => i.name === 'review-question' && i.schema === REVIEW_QUESTION_SCHEMA);
    },
    get sourced() { return protocolCtx(leg, 'sourced_course', ctx); },
    get fetchedCourse() { return protocolCtx(leg, 'fetched_course', ctx, 'fallback'); },
    // B-428: the graph of a built-in source the runner synthesized, when no fetched tree carries one.
    get sourceGraph() { return protocolCtx(leg, 'graph', ctx, 'fallback'); },
    get instructionFile() { return protocolCtx(leg, 'instructions', ctx); },
    decision_answers: ctx.decision_answers, previous_attempts: ctx.previous_attempts,
    forge_pushers: ctx.forge_pushers,
    displaced: ctx.displaced, evidence: ctx.evidence,
    default_branch: ctx.default_branch, forge_home: ctx.forge_home, forge_repositories: ctx.forge_repositories,
  };
}

export type StandardCtx = ReturnType<typeof standardCtx>;

/** Adapt to the narrow inputs of the close and preservation helpers, not the whole wire. */
export function closeContext(ctx: StandardCtx): CloseCtx {
  return { checkout: ctx.workdir, ticket: ctx.item, leg: ctx.legName, run_id: ctx.runId, claim: { nonce: ctx.nonce },
    default_branch: ctx.default_branch, forge_home: ctx.forge_home, forge_repositories: ctx.forge_repositories };
}

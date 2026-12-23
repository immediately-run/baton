import type { PersistedClaim, RecoveryOperation } from './state';
import { CALL_TIMEOUT_MS } from './api';
import { isAdvanceAnswer, record } from './replies';
import type { BatonApi } from './api';
import type { BeatClaim } from '../shared/runner-wire';

/** Recovery never POSTs the original mutation to a potentially older server. */
export async function recoverReports(p: PersistedClaim, view: BeatClaim, api: Pick<BatonApi, 'receipt'>) {
  for (const [id, raise] of Object.entries(p.raises ?? {})) {
    if (raise.condition_id != null || raise.run_id !== p.run_id) continue;
    const answer = await api.receipt(p.id, 'conditions', id, raise.request);
    if (!Number.isSafeInteger(answer.condition_id) || answer.condition_id <= 0) throw new Error('invalid condition receipt');
    raise.condition_id = answer.condition_id;
  }
  const op = p.operation;
  if (op?.kind !== 'advance' || !op.run_id || op.run_id !== p.run_id || !op.sent_at) return;
  const answer = op.phase === 'answered' ? op.reply : await api.receipt(p.id, 'advance', op.id, op.request);
  if (!isAdvanceAnswer(answer) || !answer.station || answer.station !== op.request.reached || answer.station !== view.station) return;
  if (typeof op.request.leg === 'string') {
    if (!op.successor_script || !p.handle || !answer.next || !answer.run_id || !answer.seq ||
      answer.seq !== (p.seq ?? 0) + 1 || view.leg !== op.request.leg || view.seq !== answer.seq || view.run_id !== answer.run_id) return;
    p.kept = { script: op.successor_script, leg: op.request.leg, at: answer.station, next: answer.next,
      runId: answer.run_id, seq: answer.seq, run: answer.run ?? null, inputs: answer.inputs ?? [],
      since: op.sent_at, advance_at: op.sent_at, advice: answer.advice,
      evidence: typeof op.request.evidence === 'string' ? op.request.evidence : undefined };
    p.operation = p.exec_result = p.channel_result = p.hook_results = undefined;
  } else if (!view.run_id && !answer.run_id && p.hook_results?.run_id === p.run_id && p.hook_results.close) {
    p.arrival = { station: answer.station, run_id: op.run_id };
    p.operation = { ...op, phase: 'answered', reply: answer };
  }
}

const MAX_RECEIPT_BYTES = 128 * 1024;

/** Host lookup only. No reply is authority to dispatch a replacement call. */
export type ExecutorReceiptReader = (id: {
  operation_id: string; claim_id: number; run_id: string; session_id: string;
}, signal: AbortSignal, kind?: RecoveryOperation['kind']) => Promise<string | null>;

export function boundedResult(result: unknown): { result: unknown } | undefined {
  try {
    const text = JSON.stringify(result);
    if (text !== undefined && Buffer.byteLength(text) <= MAX_RECEIPT_BYTES) return { result: JSON.parse(text) };
  } catch { /* an unrepresentable result cannot be replayed */ }
}

export function validOperation(v: unknown): v is RecoveryOperation {
  return record(v) && typeof v.id === 'string' && /^[a-f0-9-]{36}$/.test(v.id)
    && ['start', 'exec', 'close', 'handoff', 'advance'].includes(String(v.kind))
    && (v.sent_at === undefined || Number.isSafeInteger(v.sent_at))
    && (v.successor_script === undefined || typeof v.successor_script === 'string')
    && (v.run_id === null || typeof v.run_id === 'string') && (v.session_id === undefined || typeof v.session_id === 'string')
    && record(v.request) && (v.phase === 'pending' || v.phase === 'answered');
}

export async function operationResult(p: PersistedClaim, read?: ExecutorReceiptReader): Promise<{ result: unknown } | undefined> {
  const op = p.operation;
  if (!op || !p.run_id || op.run_id !== p.run_id) return;
  if (op.phase === 'answered') return record(op.reply) && Object.hasOwn(op.reply, 'result') ? boundedResult(op.reply.result) : undefined;
  if (!read || !op.session_id || (p.handle && op.session_id !== p.handle.session_id)) return;
  const id = { operation_id: op.id, claim_id: p.id, run_id: p.run_id, session_id: op.session_id };
  const signal = AbortSignal.timeout(CALL_TIMEOUT_MS);
  try {
    const raw = await Promise.race([op.kind === 'exec' ? read(id, signal) : read(id, signal, op.kind), new Promise<null>((resolve) => {
      signal.addEventListener('abort', () => resolve(null), { once: true });
    })]);
    if (typeof raw !== 'string' || Buffer.byteLength(raw) > MAX_RECEIPT_BYTES) return;
    const receipt: unknown = JSON.parse(raw);
    if (!record(receipt) || receipt.kind !== op.kind || receipt.status !== 'completed'
      || !Object.entries(id).every(([k, v]) => receipt[k] === v) || !Object.hasOwn(receipt, 'result')) return;
    return boundedResult(receipt.result);
  } catch { /* no verified result */ }
}

/** No exec intent exists yet. An allocated session needs cleanup, never a new launch.
 * Only a matching host receipt can supply an uncommitted handle. */
export async function allocatedHandle(p: PersistedClaim, read?: ExecutorReceiptReader) {
  const op = p.operation;
  if (op?.kind !== 'start' || !op.session_id || !p.run_id || op.run_id !== p.run_id) return;
  const handle = p.handle ?? (await operationResult(p, read))?.result;
  if (record(handle) && handle.session_id === op.session_id) return handle;
}

export async function recoverSettlement(p: PersistedClaim, read?: ExecutorReceiptReader) {
  const op = p.operation;
  if (!op || !p.run_id || op.run_id !== p.run_id || p.kept) return;
  const channel = p.channel_result?.run_id === p.run_id ? boundedResult(p.channel_result.result) : undefined;
  if (op.kind === 'exec') {
    const completion = channel ?? await operationResult(p, read);
    if (completion) return { completion, operation: { ...op, phase: 'answered' as const, reply: completion } };
    return;
  }
  const completion = channel ?? (p.exec_result?.run_id === p.run_id ? boundedResult(p.exec_result.result) : undefined);
  if (!completion) return;
  if (op.kind === 'advance' && op.phase === 'answered' && p.arrival?.run_id === op.run_id &&
    p.hook_results?.run_id === op.run_id && p.hook_results.close) return { completion, operation: op, hooks: p.hook_results };
  if (op.kind !== 'close' && op.kind !== 'handoff') return;
  const previous: NonNullable<PersistedClaim['hook_results']> = p.hook_results?.run_id === p.run_id ? p.hook_results : { run_id: p.run_id };
  // Without a successful close checkpoint, re-entering settlement after handoff could
  // repeat a failed or indeterminate close. Do not infer the path that led here.
  if (op.kind === 'handoff' && !previous.close) return;
  const hook = previous[op.kind] ?? await operationResult(p, read);
  if (!hook || (hook.result !== null && typeof hook.result !== 'string')) return;
  const hooks = { ...previous, [op.kind]: { result: hook.result } };
  return { completion, operation: { ...op, phase: 'answered' as const, reply: hook }, hooks };
}

export async function recoveredResult(p: PersistedClaim, read?: ExecutorReceiptReader): Promise<{ result: unknown } | undefined> {
  return (await recoverSettlement(p, read))?.completion;
}

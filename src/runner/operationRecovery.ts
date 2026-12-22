import type { PersistedClaim, RecoveryOperation } from './state';
import { CALL_TIMEOUT_MS } from './api';
import { record } from './replies';

const MAX_RECEIPT_BYTES = 128 * 1024;

/** Host lookup only. No reply is authority to dispatch a replacement call. */
export type ExecutorReceiptReader = (id: {
  operation_id: string; claim_id: number; run_id: string; session_id: string;
}, signal: AbortSignal) => Promise<string | null>;

export function boundedResult(result: unknown): { result: unknown } | undefined {
  try {
    const text = JSON.stringify(result);
    if (text !== undefined && Buffer.byteLength(text) <= MAX_RECEIPT_BYTES) return { result: JSON.parse(text) };
  } catch { /* an unrepresentable result cannot be replayed */ }
}

export function validOperation(v: unknown): v is RecoveryOperation {
  return record(v) && typeof v.id === 'string' && /^[a-f0-9-]{36}$/.test(v.id)
    && ['start', 'exec', 'close', 'handoff', 'advance'].includes(String(v.kind))
    && (v.run_id === null || typeof v.run_id === 'string') && (v.session_id === undefined || typeof v.session_id === 'string')
    && record(v.request) && (v.phase === 'pending' || v.phase === 'answered');
}

async function operationResult(p: PersistedClaim, read?: ExecutorReceiptReader): Promise<{ result: unknown } | undefined> {
  const op = p.operation;
  if (!op || !p.run_id || op.run_id !== p.run_id) return;
  if (op.phase === 'answered') return record(op.reply) && Object.hasOwn(op.reply, 'result') ? boundedResult(op.reply.result) : undefined;
  if (!read || !op.session_id || (p.handle && op.session_id !== p.handle.session_id)) return;
  const id = { operation_id: op.id, claim_id: p.id, run_id: p.run_id, session_id: op.session_id };
  const signal = AbortSignal.timeout(CALL_TIMEOUT_MS);
  try {
    const raw = await Promise.race([read(id, signal), new Promise<null>((resolve) => {
      signal.addEventListener('abort', () => resolve(null), { once: true });
    })]);
    if (typeof raw !== 'string' || Buffer.byteLength(raw) > MAX_RECEIPT_BYTES) return;
    const receipt: unknown = JSON.parse(raw);
    if (!record(receipt) || receipt.kind !== op.kind || receipt.status !== 'completed'
      || !Object.entries(id).every(([k, v]) => receipt[k] === v) || !Object.hasOwn(receipt, 'result')) return;
    return boundedResult(receipt.result);
  } catch { /* no verified result */ }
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
  if (op.kind !== 'close' && op.kind !== 'handoff') return;
  const completion = channel ?? (p.exec_result?.run_id === p.run_id ? boundedResult(p.exec_result.result) : undefined);
  if (!completion) return;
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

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

export async function recoveredResult(p: PersistedClaim, read?: ExecutorReceiptReader): Promise<{ result: unknown } | undefined> {
  const op = p.operation;
  if (op?.kind !== 'exec' || !p.run_id || op.run_id !== p.run_id) return;
  if (p.channel_result?.run_id === p.run_id) return boundedResult(p.channel_result.result);
  if (op.phase === 'answered') return record(op.reply) && Object.hasOwn(op.reply, 'result') ? boundedResult(op.reply.result) : undefined;
  if (!read || !op.session_id || op.session_id !== p.handle?.session_id) return;
  const id = { operation_id: op.id, claim_id: p.id, run_id: p.run_id, session_id: op.session_id };
  const signal = AbortSignal.timeout(CALL_TIMEOUT_MS);
  try {
    const raw = await Promise.race([read(id, signal), new Promise<null>((resolve) => {
      signal.addEventListener('abort', () => resolve(null), { once: true });
    })]);
    if (typeof raw !== 'string' || Buffer.byteLength(raw) > MAX_RECEIPT_BYTES) return;
    const receipt: unknown = JSON.parse(raw);
    if (!record(receipt) || receipt.kind !== 'exec' || receipt.status !== 'completed'
      || !Object.entries(id).every(([k, v]) => receipt[k] === v) || !Object.hasOwn(receipt, 'result')) return;
    return boundedResult(receipt.result);
  } catch { /* no verified result */ }
}

// Host-only extension of executor API 2 (R-BTN-107, S-BTN-384).
import type { ExecOptions, ExecResult, Executor, StartOptions } from './executor';

export const RECOVERY_FORMAT = 1;

export type Ownership = { session_id: string; generation: number };
export type RecoveryHandle = { version: typeof RECOVERY_FORMAT; session_id: string; opaque: string };
export type SessionReceipt = Ownership & Pick<import('./executor').Handle, 'link' | 'join'> &
  { handle: RecoveryHandle; state: 'active' | 'kept' | 'cleanup' };

export type CallReceipt = Ownership & { call_id: string } & (
  | { state: 'running' | 'acknowledged' }
  | { state: 'completed'; result: ExecResult }
);

/** A session-wide cursor, starting at zero before the first event. No setup replay. */
export type RecoveryEvent = Ownership & { cursor: number } & (
  | { kind: 'stdout' | 'stderr' | 'channel'; call_id: string; text: string }
  | { kind: 'lost'; at: number; reason: string }
);

export interface RecoverableExecutor {
  offer: { capability: 'live-replacement'; formats: readonly number[] };
  /** Replay the exact original request by session id; never allocate a second session. */
  allocate(owner: Ownership, options: Omit<StartOptions, 'onEvent'>): Promise<SessionReceipt>;
  /** Null means provably absent, not a timeout or unknown outcome. */
  lookup(owner: Ownership): Promise<SessionReceipt | null>;
  /** Replay the exact original request by call id; never launch a second command. */
  dispatch(owner: Ownership, handle: RecoveryHandle, callId: string, command: {
    argv: string[]; options: Omit<ExecOptions, 'onStderr'>;
  }): Promise<CallReceipt>;
  call(owner: Ownership, handle: RecoveryHandle, callId: string): Promise<CallReceipt | null>;
  /** Sequence starts at one per call. An exact replay does not deliver again. */
  input(owner: Ownership, handle: RecoveryHandle, callId: string, sequence: number, text: string): Promise<void>;
  /** Return the next event strictly after cursor, or null if caught up. */
  next(owner: Ownership, handle: RecoveryHandle, cursor: number): Promise<RecoveryEvent | null>;
  /** Only after the runner commits the result and next phase. Exact replay is harmless. */
  acknowledge(owner: Ownership, handle: RecoveryHandle, callId: string): Promise<void>;
}

export function negotiateRecovery(executor: Pick<Executor, 'api' | 'source' | 'recovery'>,
  formats: readonly number[] = [RECOVERY_FORMAT]): typeof RECOVERY_FORMAT | null {
  const recovery = executor.recovery;
  const offer = recovery?.offer;
  return executor.api === 2 && executor.source !== 'builtin' && offer?.capability === 'live-replacement' &&
    Array.isArray(offer.formats) && offer.formats.length <= 16 && offer.formats.every(positive) &&
    formats.includes(RECOVERY_FORMAT) && offer.formats.includes(RECOVERY_FORMAT) &&
    (['allocate', 'lookup', 'dispatch', 'call', 'input', 'next', 'acknowledge'] as const)
      .every((name) => typeof recovery?.[name] === 'function') ? RECOVERY_FORMAT : null;
}

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const recoveryId = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 128 && /^[A-Za-z0-9._:-]+$/.test(value);
export const recoveryCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const positive = (value: unknown): value is number => recoveryCount(value) && value > 0;
const textWithin = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.length <= limit && Buffer.byteLength(value) <= limit;
export const recoveryText = (value: unknown): value is string => textWithin(value, 64 * 1024);

export function matchesOwnership(value: unknown, expected: Ownership): boolean {
  return record(value) && recoveryId(value.session_id) && value.session_id === expected.session_id &&
    positive(value.generation) && value.generation === expected.generation;
}

export function validRecoveryHandle(value: unknown, sessionId: string): value is RecoveryHandle {
  return record(value) && value.version === RECOVERY_FORMAT && recoveryId(value.session_id) &&
    value.session_id === sessionId && textWithin(value.opaque, 4096) && value.opaque.length > 0;
}

export function validSessionReceipt(value: unknown, owner: Ownership): value is SessionReceipt {
  return record(value) && matchesOwnership(value, owner) && validRecoveryHandle(value.handle, owner.session_id) &&
    (value.state === 'active' || value.state === 'kept' || value.state === 'cleanup');
}

export function validCallReceipt(value: unknown, expected: Ownership, callId: string): value is CallReceipt {
  if (!record(value) || !matchesOwnership(value, expected) || !recoveryId(value.call_id) || value.call_id !== callId) return false;
  if (value.state === 'running' || value.state === 'acknowledged') return !('result' in value);
  const result = value.result;
  return value.state === 'completed' && record(result) &&
    (result.status === null || (recoveryCount(result.status) && result.status <= 255)) &&
    (result.authStatus === undefined || result.authStatus === 401 || result.authStatus === 403) &&
    textWithin(result.stdout, 1024 * 1024) && textWithin(result.stderr, 1024 * 1024);
}

/** Validate against the last committed cursor; a loss is terminal for the event stream. */
export function validRecoveryEvent(value: unknown, expected: Ownership, after: number,
  hasCall: (id: string) => boolean, lost = false): value is RecoveryEvent {
  if (lost || !record(value) || !matchesOwnership(value, expected) || !recoveryCount(after) ||
    !positive(value.cursor) || value.cursor !== after + 1) return false;
  if (value.kind === 'lost') return recoveryCount(value.at) && recoveryId(value.reason);
  return (value.kind === 'stdout' || value.kind === 'stderr' || value.kind === 'channel') &&
    recoveryId(value.call_id) && hasCall(value.call_id) && recoveryText(value.text);
}

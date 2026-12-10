import { errorResponse, type ErrorCode } from './http';
import { isRefusalReason, refusalEnvelope } from '../shared/refusals';

/** Stage 1: retain the legacy status and fields, including refusals before authentication. */
export function runnerErrorResponse(path: string, code: ErrorCode, message: string, extra: Record<string, unknown> = {}, now?: number): Response {
  if (!/^\/v1\/runner\/(?:claim|next|heartbeat|claims\/\d+\/(?:advance|end))$/.test(path)) return errorResponse(code, message, extra);
  return errorResponse(code, message, { ...extra, ...runnerRefusal(code, extra, now) });
}

/** Adapter for Stage 1 producers that still construct a legacy BatonError. */
export function runnerRefusal(code: ErrorCode, extra: Record<string, unknown> = {}, now?: number) {
  const legacy = extra.reason ?? extra.rule_code ?? (typeof extra.rule === 'string' ? extra.rule : code);
  const reason = legacy === 'not-granted' ? 'arena-not-granted'
    : legacy === 'output-invalid' && typeof extra.unsupported === 'string' ? 'missing-capability'
      : legacy === 'invalid-prerequisite' ? 'invalid-params'
        : isRefusalReason(legacy) ? legacy : isRefusalReason(code) ? code : 'conflict';
  const retryAt = typeof extra.retry_at === 'number' ? extra.retry_at : typeof extra.until === 'number' ? extra.until
    : now != null && typeof extra.retry_after_s === 'number' ? now + 1000 * extra.retry_after_s : undefined;
  return refusalEnvelope(reason, retryAt);
}

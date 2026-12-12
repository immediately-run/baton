// B-570 (S-BTN-253): a common API window; legacy input stays until R-BTN-197's cutover.
import { BatonError } from '../http';

export const WINDOW_DEFAULT_MS = 24 * 3_600_000;
export const WINDOW_MAX_MS = 7 * 86_400_000;

const SPAN = /^([1-9][0-9]{0,3})(h|d)$/;
const INSTANT = /^(\d{4})-(\d\d)-(\d\d)t(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/i;

function instantOf(raw: string): number {
  const match = INSTANT.exec(raw);
  if (!match) return NaN;
  const [, year, month, day] = match.map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1] ? Date.parse(raw) : NaN;
}

type WindowOptions = { lookback?: number; maxAge?: number; legacySince?: (raw: string, now: number) => number };

/** A bounded interval of UTC instants in milliseconds; the default duration ends at `until`. */
export function windowOf(rawSince: string | null | undefined, rawUntil: string | null | undefined, now: number, opts: WindowOptions = {}) {
  const until = rawUntil == null ? now : instantOf(rawUntil);
  if (!Number.isFinite(until) || until > now) throw new BatonError('invalid-params', 'until: must be an RFC 3339 instant not in the future');
  let since = rawSince == null ? until - (opts.lookback ?? WINDOW_DEFAULT_MS) : instantOf(rawSince);
  if (!Number.isFinite(since) && rawSince != null && rawUntil == null && opts.legacySince) since = opts.legacySince(rawSince, now);
  if (!Number.isFinite(since) || since > until) throw new BatonError('invalid-params', 'since: must be an RFC 3339 instant at or before until');
  if (opts.maxAge !== undefined && now - since > opts.maxAge) throw new BatonError('invalid-params', `since: at most ${opts.maxAge / 86_400_000} days back`);
  return { since, until };
}

/** The course and runner views' legacy span or JS date form. */
export function legacySpan(raw: string, now: number): number {
  const span = SPAN.exec(raw);
  if (span) return now - Number(span[1]) * (span[2] === 'h' ? 3_600_000 : 86_400_000);
  return raw === '' ? now - WINDOW_DEFAULT_MS : Date.parse(raw);
}

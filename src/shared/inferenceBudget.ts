// S-BTN-289. The two ceilings share every reservation. Keep counts in calls
// until the UI knows whether the question needs one call or two.
export type InferenceBudget = { state: 'disabled' } | {
  state: 'active';
  as_of: number;
  used_today: number;
  daily_limit: number;
  automatic_limit: number;
  resets_at: number;
  rolling: null | { days: number; used: number; limit: number; releases: number[] };
};

const day = 86_400_000;
const count = (n: unknown, max: number): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= max;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// Project only bounded public fields. A malformed or older reply cannot
// establish either exhaustion or availability.
export function inferenceBudget(value: unknown): InferenceBudget | null {
  if (!record(value)) return null;
  if (value.state === 'disabled') return { state: 'disabled' };
  const { as_of, used_today, daily_limit, automatic_limit, resets_at, rolling } = value;
  if (value.state !== 'active' || !count(as_of, 8e15) || !count(used_today, 100) ||
      !count(daily_limit, 100) || !count(automatic_limit, daily_limit) ||
      resets_at !== (Math.floor(as_of / day) + 1) * day) return null;
  const base = { state: 'active' as const, as_of, used_today, daily_limit, automatic_limit, resets_at };
  if (rolling === null) return { ...base, rolling: null };
  if (!record(rolling)) return null;
  const { days, used, limit, releases } = rolling;
  if (!count(days, 366) || !days || !count(limit, 100_000) || !count(used, limit) || used < used_today ||
      !Array.isArray(releases) || releases.length !== Math.min(2, used) ||
      !releases.every(at => count(at, as_of + days * day + 1) && at > as_of) ||
      releases[1] < releases[0]) return null;
  return { ...base, rolling: { days, used, limit, releases } };
}

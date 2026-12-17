export type RunnerPin = { cli: string; executor: string; course: string };
export type RunnerTarget = RunnerPin & { rollout: string };
export type RunnerPins = { repository: string; executor: string | null; courses: string[]; restarted?: string };
export type PinReply = { rollout: string; behind: (keyof RunnerPin)[]; restarted: boolean };

export type RunnerRollout = {
  status: 'current' | 'draining' | 'gone' | 'stuck' | 'unreported' | 'no target';
  pins: { cli: string | null; executor: string | null; courses: string[] };
  target: RunnerPin | null;
};

export const PIN_FIELDS = ['cli', 'executor', 'course'] as const;
export const commitPin = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{40}$/.test(v);
export const executorPin = (v: unknown): v is string => v === 'builtin' || typeof v === 'string' && /^sha256:[a-f0-9]{64}$/.test(v);
export const rolloutId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v);

export function reportedPins(profile: unknown, repository: string) {
  const p = profile as { cli?: { commit?: unknown }; runner_pins?: Partial<RunnerPins> } | null;
  const r = p?.runner_pins;
  const cli = commitPin(p?.cli?.commit) ? p.cli.commit : null;
  if (r?.repository !== repository) return { cli, executor: null, courses: [], supported: false, restarted: null };
  return {
    cli, executor: executorPin(r.executor) ? r.executor : null,
    courses: Array.isArray(r.courses) && r.courses.every(commitPin) ? r.courses : [],
    restarted: rolloutId(r.restarted) ? r.restarted : null, supported: true,
  };
}

export function behindTarget(pins: Pick<ReturnType<typeof reportedPins>, 'cli' | 'executor' | 'courses'>, target: RunnerPin): (keyof RunnerPin)[] {
  return PIN_FIELDS.filter((key) => key === 'course'
    ? !pins.courses.length || pins.courses.some((pin) => pin !== target.course)
    : pins[key] !== target[key]);
}

import { ATTEMPT_HOST_REPORT, type AttemptHostReport } from '../shared/attemptBudget';
import { runTestsBound } from './ticket-state';

/** The course accounts for its own phases; admission sees only the sum and the host work bound. */
export function attemptOverheadMs(phases: { setup: number; ci: number; handoff: number; cleanup: number }): number {
  const bounds = [phases.setup, phases.ci, phases.handoff, phases.cleanup];
  const total = bounds.reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(total) || bounds.some((ms) => !Number.isSafeInteger(ms) || ms < 0)) {
    throw new RangeError('attempt phases must be bounded in milliseconds');
  }
  return total;
}

/** The host supplies capacity and absolute executor expiries, not credentials or handles. */
export function attemptHostReport(repository: string, limits: Omit<AttemptHostReport, 'version' | 'work_ms'>,
  hostEnv: Record<string, string | undefined>, gateMs?: number) {
  const payload: AttemptHostReport = { ...limits, version: 1, work_ms: runTestsBound(hostEnv, gateMs).ms };
  return { repository, key: ATTEMPT_HOST_REPORT, payload };
}

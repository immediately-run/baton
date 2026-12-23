import { Controls } from '../../app/controls/Controls';
import type { Condition } from './types';

export const RESOLVE_VIEW = 'repository/conditions/{condition}';
export const RESOLVE_ACTION = 'ticket.resolve';

export function restartTargets(condition: Condition, repository: string) {
  if ((condition.outcome != null && condition.outcome !== 'open') || !condition.allowed?.includes(RESOLVE_ACTION)) return [];
  return Object.keys(condition.restarts ?? {}).map((restart) => ({ repository, condition: condition.condition_id, restart }));
}

export function RestartControls({ condition, repository }: { condition: Condition; repository: string }) {
  return restartTargets(condition, repository).map((target) => (
    <Controls key={target.restart} view={RESOLVE_VIEW} allowed={[RESOLVE_ACTION]}
      label="Restart" buttonLabel={`Apply ${target.restart}`} target={target} />
  ));
}

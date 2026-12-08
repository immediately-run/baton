import { Controls } from '../../app/controls/Controls';
import type { Condition } from './types';

export function RestartControls({ condition, repository }: { condition: Condition; repository: string }) {
  const allowed = condition.allowed ?? [];
  if (condition.outcome === 'closed' || !allowed.includes('ticket.resolve')) return null;
  return Object.keys(condition.restarts ?? {}).map((restart) => (
    <Controls key={restart} view="arena/conditions/{condition}" allowed={allowed}
      label="Restart" buttonLabel={`Apply ${restart}`} target={{ arena: repository, condition: condition.condition_id, restart }} />
  ));
}

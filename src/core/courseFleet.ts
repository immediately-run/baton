import type { Claims } from './claims';
import { uncounted } from './executorCaps';
import { grantAdmits, meetsCourseFloor } from './gates';
import { resolveLeg, type Graph, type Leg } from './graph';

type Fleet = ReturnType<Claims['courseFleet']>;
type CourseNeeds = { graph: Graph; executorTypes: Set<string>; floor: number };
export type StrandedLeg = { leg: string; missing: string[]; isolation?: string; min_runner_version?: number; course?: string };

/** Compare standing capability gates, not transient ticket state or occupied seats. */
export function strandedLegs(fleet: Fleet, before: CourseNeeds, after: CourseNeeds): StrandedLeg[] {
  const runners = ({ executorTypes, floor }: CourseNeeds) => fleet.filter((r) => meetsCourseFloor(r.version, floor)).map((r) => {
    const skip = uncounted(r.holdings, r.provided, executorTypes);
    return { isolation: r.isolation, missing: (leg: Leg) => leg.requires.filter((c) =>
      !r.holdings.has(c) || skip.has(c) || !grantAdmits(r.granted, c)) };
  });
  const old = runners(before);
  const next = runners(after);
  if (!old.length) return [];
  const fits = (leg: Leg, r: typeof old[number]) => !leg.isolation || leg.isolation === r.isolation;
  return [...before.graph.legs].flatMap(([name, leg]) => {
    if (leg.person || leg.arrives || !old.some((r) => fits(leg, r) && !r.missing(leg).length)) return [];
    const renamed = resolveLeg(after.graph, name);
    const updated = renamed && after.graph.legs.get(renamed);
    if (!updated || updated.person || updated.arrives || !updated.requires.length) return [];
    if (leg.requires.length === updated.requires.length && updated.requires.every((c) => leg.requires.includes(c) &&
      before.executorTypes.has(c.split(':')[0]) === after.executorTypes.has(c.split(':')[0]))) return [];
    const missing = next.filter((r) => fits(updated, r)).map((r) => r.missing(updated));
    if (!missing.length) return [{ leg: renamed, missing: [...updated.requires].sort(),
      ...(next.length ? { isolation: updated.isolation! } : { min_runner_version: after.floor }) }];
    if (missing.some((m) => !m.length)) return [];
    return [{ leg: renamed, missing: [...new Set(missing.flat())].sort() }];
  });
}

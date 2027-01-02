export const COVERAGE_TYPE = 'std:coverage@1';
export const COVERAGE_MAX_MS = 5 * 60_000;
export const COVERAGE_MAX_REPOS = 65; // The home plus the board's 64 ticket repositories.

export interface CoverageScope {
  ticket: string;
  mapping_revision: string;
  registration_revision: string;
  repositories: string[];
}

export interface CoverageValue {
  mapping_revision: string;
  registration_revision: string;
  // Indices into the sorted repository reach bound by registration_revision.
  covered: number[];
  known_open: boolean;
  result: 'merged' | 'open' | 'incomplete' | 'unknown';
  digest: string;
  observed_at: number;
}

export interface CoverageObservation extends Omit<CoverageValue, 'covered'> {
  ticket: string;
  repositories: string[];
  covered: string[];
  source: string;
  lapses_at: number;
}

export function coverageCoordinate(path: string, forge: string, webBase: string | null, repoId?: string | null, ownerId?: string | null) {
  return [path.toLowerCase(), forge, webBase === null ? null : new URL(webBase).origin, repoId ?? null, ownerId ?? null];
}

export function sameRepositories(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((r, i) => r === b[i]);
}

// Times and writer identity are not part of the facts. Admission is resolved by Baton,
// never by a viewer. The current observation must come from a fresh read of that record.
export function compareCoverage(scope: CoverageScope, before: CoverageObservation | null, current: CoverageObservation | null, now: number): 'same' | 'changed' | 'unknown' {
  if (!before || !current || [before, current].some((o) => o.ticket !== scope.ticket
    || o.mapping_revision !== scope.mapping_revision || o.registration_revision !== scope.registration_revision
    || !sameRepositories(o.repositories, scope.repositories)
    || !sameRepositories(o.covered, scope.repositories) || o.result === 'unknown'
    || o.observed_at > now || o.lapses_at <= now)) return 'unknown';
  return before.digest === current.digest && before.result === current.result ? 'same' : 'changed';
}

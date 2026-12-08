// screens.ts — the dashboard's one table of screens (BATON_SPEC §11.4): every path the front
// serves the shell at (B-193), the id the registry's `ui.view` names a screen by (R-BTN-129,
// §11.3) and B-204's check:actions reads, and the session role that may open it — the same table
// B-221's client router reads, so no second list exists anywhere.
// Pure data and two pure predicates: no import, nothing a host or a
// course owns. `/login` is not a screen — R-BTN-155's sign-in page, served by the front beside
// the tree — and neither is `/conditions/{id}`, B-195's redirect address.

/** Who may open a screen: any dashboard session — an owner's on the repositories its key still
 *  owns (R-BTN-155) — or an administrator's only, the tenant screens. */
export type ScreenRole = 'any' | 'administrator';

/** One screen of §11.4. `id` follows §11.3's grammar — `root`, `tenant/<segment>` or
 *  `arena/<segment>[/{param}]` — and `path` is its URL pattern, each `{param}` one
 *  id-shaped segment. */
export type Screen = { id: string; path: string; role: ScreenRole };

export const SCREENS: Screen[] = [
  { id: 'root', path: '/', role: 'any' },
  // The arena screens, under `/arenas/{arena}` — an owner's session reaches its
  // own arenas, an administrator's every one (R-BTN-155).
  { id: 'arena/board', path: '/arenas/{arena}/board', role: 'any' },
  { id: 'arena/tickets', path: '/arenas/{arena}/tickets', role: 'any' },
  { id: 'arena/tickets/{ticket}', path: '/arenas/{arena}/tickets/{ticket}', role: 'any' },
  { id: 'arena/goals', path: '/arenas/{arena}/goals', role: 'any' },
  { id: 'arena/courses', path: '/arenas/{arena}/courses', role: 'any' },
  { id: 'arena/courses/{course}', path: '/arenas/{arena}/courses/{course}', role: 'any' },
  { id: 'arena/conditions', path: '/arenas/{arena}/conditions', role: 'any' },
  { id: 'arena/conditions/{condition}', path: '/arenas/{arena}/conditions/{condition}', role: 'any' },
  { id: 'arena/runners', path: '/arenas/{arena}/runners', role: 'any' },
  { id: 'arena/runners/{runner}', path: '/arenas/{arena}/runners/{runner}', role: 'any' },
  { id: 'arena/grants', path: '/arenas/{arena}/grants', role: 'any' },
  { id: 'arena/owners', path: '/arenas/{arena}/owners', role: 'any' },
  { id: 'arena/tokens', path: '/arenas/{arena}/tokens', role: 'any' },
  { id: 'arena/mcp-keys', path: '/arenas/{arena}/mcp-keys', role: 'any' },
  { id: 'arena/sync-keys', path: '/arenas/{arena}/sync-keys', role: 'any' },
  { id: 'arena/policy', path: '/arenas/{arena}/policy', role: 'any' },
  { id: 'arena/settings', path: '/arenas/{arena}/settings', role: 'any' },
  { id: 'arena/bars', path: '/arenas/{arena}/bars', role: 'any' },
  { id: 'arena/consents', path: '/arenas/{arena}/consents', role: 'any' },
  { id: 'arena/attestations', path: '/arenas/{arena}/attestations', role: 'any' },
  { id: 'arena/sync', path: '/arenas/{arena}/sync', role: 'any' },
  // The tenant screens — an administrator's session only (§11.4).
  { id: 'tenant/arenas', path: '/arenas', role: 'administrator' },
  { id: 'tenant/instances', path: '/instances', role: 'administrator' },
  { id: 'tenant/resources', path: '/resources', role: 'administrator' },
  { id: 'tenant/capacities', path: '/capacities', role: 'administrator' },
  { id: 'tenant/settings', path: '/settings', role: 'administrator' },
  { id: 'tenant/state', path: '/state', role: 'administrator' },
  { id: 'tenant/sessions', path: '/sessions', role: 'administrator' },
];

/** One id-shaped segment, §12.3's identifier rule relaxed to cover every screen's parameters
 *  alike — a repository, a ticket's local id, a course, a condition, a runner. The front serves
 *  the shell for any id-shaped segment and looks nothing up; the screen's own reads decide
 *  whether the id exists (§11.4's "No such ticket"). */
export const ID_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** A screen's `path` as a served pattern: each `{param}` takes one id-shaped segment, every
 *  literal segment is itself. */
const patternOf = (screen: Screen) =>
  new RegExp(`^${screen.path.split('/').map((seg) => (seg.startsWith('{') ? ID_SEGMENT.source.slice(1, -1) : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/')}$`);

const SCREEN_PATTERNS = SCREENS.map(patternOf);

/** Does `pathname` name one of §11.4's screens, its parameters id-shaped segments? */
export function isScreenPath(pathname: string): boolean {
  return SCREEN_PATTERNS.some((p) => p.test(pathname));
}

// nav.ts — how the sidebar words and groups the screens of `src/core/screens.ts` (B-206 item 1):
// the entity tree of the project page, not the mockup's navigation. This is no second list of
// screens — the router reads `screens.ts` alone; a test holds every entry here to a screen
// there and every list-level screen there to an entry here. Labels are Baton's own words.

/** A sidebar entry's label, by screen id. A screen with a `{param}` of its own (one ticket, one
 *  runner) is reached from its list and has no entry. */
export const NAV_LABEL: Record<string, string> = {
  root: 'Arenas',
  'arena/board': 'Board',
  'arena/tickets': 'Tickets',
  'arena/goals': 'Goals',
  'arena/courses': 'Courses',
  'arena/conditions': 'Conditions',
  'arena/runners': 'Runners',
  'arena/grants': 'Grants',
  'arena/owners': 'Owners',
  'arena/tokens': 'Tokens',
  'arena/mcp-keys': 'MCP keys',
  'arena/sync-keys': 'Sync keys',
  'arena/policy': 'Policy',
  'arena/settings': 'Settings',
  'arena/bars': 'Bars',
  'arena/consents': 'Consents',
  'arena/attestations': 'Attestations',
  'arena/sync': 'Sync',
  'tenant/arenas': 'Registry',
  'tenant/instances': 'Instances',
  'tenant/resources': 'Resources',
  'tenant/capacities': 'Capacities',
  'tenant/settings': 'Instance settings',
  'tenant/state': 'State',
  'tenant/sessions': 'Sessions',
};

export interface NavGroup {
  /** The group's heading; none for the entries that stand alone. */
  label?: string;
  ids: string[];
}

/** One arena's screens, in the tree's order. */
export const ARENA_NAV: NavGroup[] = [
  { ids: ['arena/board', 'arena/tickets', 'arena/goals', 'arena/courses', 'arena/conditions', 'arena/runners'] },
  { label: 'Credentials', ids: ['arena/grants', 'arena/owners', 'arena/tokens', 'arena/mcp-keys', 'arena/sync-keys'] },
  { label: 'Governance', ids: ['arena/policy', 'arena/settings', 'arena/bars', 'arena/consents', 'arena/attestations'] },
  { ids: ['arena/sync'] },
];

/** The tenant screens — an administrator's session only (§11.4). */
export const TENANT_NAV: NavGroup = {
  label: 'Tenant',
  ids: ['tenant/arenas', 'tenant/instances', 'tenant/resources', 'tenant/capacities', 'tenant/settings', 'tenant/state', 'tenant/sessions'],
};

/** The sidebar entry a screen belongs under: itself, or — for one ticket, one runner — its list. */
export function navIdOf(screenId: string): string {
  return screenId.replace(/\/\{[^}]+\}$/, '');
}

/** A screen's words for the page's title and the top bar. */
export function titleOf(screenId: string): string {
  return NAV_LABEL[navIdOf(screenId)] ?? screenId;
}

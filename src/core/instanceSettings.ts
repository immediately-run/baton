// instanceSettings.ts — the administrators' instance settings (BATON_SPEC §13.1, §11.2 R-BTN-57;
// B-4): one row — `link_hosts`, `session_hosts` and `recommended_client` — behind `PUT
// /v1/admin/settings`, which an administrator's key alone signs. The session-host list is what
// R-BTN-113's link rule reads: a `session_url` whose host it does not name is dropped and logged,
// never a refused call. Until an administrator sets `session_hosts`, the deploy's
// BATON_SESSION_HOSTS stands (B-234's interim home of the same rule), whose default is claude.ai
// alone — so an upgrade changes no instance's allowlist.
import { BatonError, RECOMMENDED_CLIENT } from './http';
import { logEvent } from './db';
import { SESSION_HOSTS } from './links';
import { checkRecommendedClient, checkRecommendedDibber } from './validate';
import { DIBBER_VERSION, maxVersion } from '../shared/versions.mjs';
import type { Config, Store } from './ports';

/** Spec-silent bounds, recorded as the owner settings' are (admin.ts): hosts per list, and a
 *  host's own length (a DNS name's 253). */
export const HOSTS_MAX = 32;
const HOST_MAX = 253;
/** A hostname as a URL's `hostname` lowercases it: labels of letters, digits and hyphens, none
 *  starting or ending in a hyphen, dot-separated. A single label is a host (`localhost`). */
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const bad = (field: string, why: string): never => {
  throw new BatonError('invalid-params', `${field}: ${why}`);
};

/** A host list as `PUT /v1/admin/settings` takes it: null to clear the setting (its column's
 *  default stands again), or at most `HOSTS_MAX` hostnames, each named once — lowercased, as the
 *  link rule compares them. An empty list is allowed: for `session_hosts` it allows nothing,
 *  which is a safe direction, never a silent reset to the default. */
function checkHosts(v: unknown, field: string): string[] | null {
  if (v === null) return null;
  if (!Array.isArray(v) || v.length > HOSTS_MAX
    || !v.every((h) => typeof h === 'string' && h.length <= HOST_MAX && HOST.test((h as string).trim().toLowerCase()))) {
    bad(field, `must be null or a list of at most ${HOSTS_MAX} hostnames`);
  }
  const hosts = (v as string[]).map((h) => h.trim().toLowerCase());
  if (new Set(hosts).size !== hosts.length) bad(field, 'names a host twice');
  return hosts;
}

export function checkInstanceSettings(input: unknown) {
  if (!isObj(input)) return bad('body', 'must be a JSON object');
  for (const k of Object.keys(input)) if (!['link_hosts', 'session_hosts', 'recommended_client', 'recommended_dibber'].includes(k)) bad(`body.${k}`, 'unknown field');
  if (!Object.keys(input).length) bad('body', 'names at least one setting');
  const link = input.link_hosts === undefined ? undefined : checkHosts(input.link_hosts, 'link_hosts');
  const session = input.session_hosts === undefined ? undefined : checkHosts(input.session_hosts, 'session_hosts');
  const recommended = input.recommended_client === undefined ? undefined : checkRecommendedClient(input.recommended_client);
  const dibber = input.recommended_dibber === undefined ? undefined : checkRecommendedDibber(input.recommended_dibber);
  return { link, session, recommended, dibber };
}

type SettingsRow = { link_hosts: string; session_hosts: string | null; recommended_client: string | null; recommended_dibber: string | null };

export class InstanceSettings {
  constructor(private readonly c: { store: Store; now: () => number; config: Config }) {}

  private row(): SettingsRow | null {
    return this.c.store.exec<SettingsRow>(
      'SELECT link_hosts, session_hosts, recommended_client, recommended_dibber FROM instance_settings WHERE id = 1').toArray()[0] ?? null;
  }

  /** A host column's list: the row's when set, else the deploy's config (claude.ai alone by
   *  default) — the one fallback both reads share. */
  private hostsOf(raw: string | null): string[] {
    return raw == null ? SESSION_HOSTS.of(this.c.config) : JSON.parse(raw) as string[];
  }

  /** R-BTN-113's allowlist: the row's `session_hosts` where an administrator set one, else the
   *  deploy's BATON_SESSION_HOSTS (default claude.ai). */
  sessionHosts(): string[] {
    return this.hostsOf(this.row()?.session_hosts ?? null);
  }

  /** R-BTN-112's hosts, whose links a view may draw (§12.3's `link_hosts`; default empty).
   *  Older clears stored JSON null instead of the empty list. */
  linkHosts(raw = this.row()?.link_hosts ?? '[]'): string[] {
    return (JSON.parse(raw) as string[] | null) ?? [];
  }

  /** R-BTN-197 (B-254): the recommended client as this instance serves it — the code's
   *  `RECOMMENDED_CLIENT`, or an administrator's raise of it (`instance_settings`). Never below
   *  the code's: the write is validated at or above it (validate.ts), and the read takes the
   *  greater, so a downgrade of the code takes time to reach the field, never the wire. */
  recommendedClient(row = this.row()): string {
    return maxVersion(row?.recommended_client ?? RECOMMENDED_CLIENT, RECOMMENDED_CLIENT);
  }

  recommendedDibber(row = this.row()): string {
    return maxVersion(row?.recommended_dibber ?? DIBBER_VERSION, DIBBER_VERSION);
  }

  recommendations() {
    const row = this.row();
    return { client: this.recommendedClient(row), dibber: this.recommendedDibber(row) };
  }

  /** `PUT /v1/admin/settings` (§14, R-BTN-57): each given setting replaces its own whole; `null`
   *  clears it back to what stands without it. Each act is an `admin` event, as every
   *  administrator's is. */
  set(actor: string, body: unknown, dibberChanged: (version: string) => void): { ok: true } {
    const { link, session, recommended, dibber } = checkInstanceSettings(body);
    return this.c.store.transaction(() => {
      if (link !== undefined) this.c.store.exec('UPDATE instance_settings SET link_hosts = ? WHERE id = 1', JSON.stringify(link ?? []));
      if (session !== undefined) this.c.store.exec('UPDATE instance_settings SET session_hosts = ? WHERE id = 1', session === null ? null : JSON.stringify(session));
      if (recommended !== undefined) this.c.store.exec('UPDATE instance_settings SET recommended_client = ? WHERE id = 1', recommended);
      if (dibber !== undefined) {
        const previous = this.recommendedDibber();
        this.c.store.exec('UPDATE instance_settings SET recommended_dibber = ? WHERE id = 1', dibber);
        if (dibber !== previous) dibberChanged(dibber);
      }
      logEvent(this.c.store, this.c.now(), 'admin', actor, { act: 'instance-settings',
        ...(link !== undefined ? { link_hosts: link } : {}), ...(session !== undefined ? { session_hosts: session } : {}),
        ...(recommended !== undefined ? { recommended_client: recommended } : {}),
        ...(dibber !== undefined ? { recommended_dibber: dibber } : {}) }, null, null, null);
      return { ok: true };
    });
  }

  /** The state read's instance section (§11.4's tenant settings): the row's settings, the session
   *  hosts as they stand — the list the client's link gate checks against (§12.3) — and the
   *  recommended client as served (R-BTN-197). */
  view() {
    const r = this.row();
    return {
      link_hosts: this.linkHosts(r?.link_hosts ?? '[]'),
      session_hosts: this.hostsOf(r?.session_hosts ?? null),
      recommended_client: this.recommendedClient(r),
      recommended_dibber: this.recommendedDibber(r),
    };
  }
}

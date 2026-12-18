import { compareVersions, parseDibberFormatVersion } from '../shared/versions.mjs';
import type { Conditions } from './conditions';
import type { Store } from './ports';
import type { DibberSource } from './validate';

export const DIBBER_NOTICE = 'baton.dibber';

type ReadStore = Pick<Store, 'exec'>;
type Versions = { min: string; recommended: string };

export function dibberPinBelow(pin: string | null | undefined, floor: string): pin is string {
  return pin != null && compareVersions(pin, floor) < 0;
}

export function dibberSource(store: ReadStore, repository: string): DibberSource | null {
  const raw = store.exec<{ source_dibber: string | null }>(
    'SELECT source_dibber FROM board_head WHERE repository_id = ?', repository).toArray()[0]?.source_dibber;
  return raw == null ? null : JSON.parse(raw) as DibberSource;
}

function registeredSources(store: ReadStore) {
  return store.exec<{ repository: string; source_dibber: string | null }>(`SELECT r.id AS repository, h.source_dibber
    FROM repositories r LEFT JOIN board_head h ON h.repository_id = r.id WHERE r.retired_at IS NULL ORDER BY r.id`).toArray()
    .map(({ repository, source_dibber }) => ({ repository, source: source_dibber == null ? null : JSON.parse(source_dibber) as DibberSource }));
}

export function staleDibber(store: ReadStore, recommended: string) {
  return registeredSources(store).flatMap(({ repository, source }) => {
    const pin = source?.pin ?? null;
    return pin === null || dibberPinBelow(pin, recommended) ? [{ repository, pin, recommended }] : [];
  });
}

export function settleDibberNotice(conditions: Pick<Conditions, 'notifyCore' | 'closeCore'>, repository: string, source: DibberSource | null, versions: Versions) {
  const spec = parseDibberFormatVersion(source?.spec);
  const reads = parseDibberFormatVersion(source?.reads);
  const newerMinor = spec && reads && spec.major === reads.major && spec.minor > reads.minor;
  const gate = dibberPinBelow(source?.pin, versions.min);
  if (gate || dibberPinBelow(source?.pin, versions.recommended) || newerMinor) {
    conditions.notifyCore(repository, DIBBER_NOTICE, null, { ...source, ...versions, gate });
  } else {
    conditions.closeCore(repository, DIBBER_NOTICE, null);
  }
}

export function settleDibberNotices(store: ReadStore, conditions: Parameters<typeof settleDibberNotice>[0], versions: Versions) {
  for (const { repository, source } of registeredSources(store)) settleDibberNotice(conditions, repository, source, versions);
}

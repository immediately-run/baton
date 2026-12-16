import { mintRunId } from './db';
import { errorResponse, json, readJson } from './http';
import type { Store } from './ports';
import { checkOccurrence, checkRepositoryId } from './validate';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const HISTORY = 30 * DAY;
export const MAX_OCCURRENCE_BATCH = 100;
export const MAX_OCCURRENCE_BYTES = 64 * 1024;
export const OCCURRENCES_ROUTE = /^\/v1\/repositories\/([^/]+)\/occurrences$/;

export const occurrenceSchema = `
CREATE TABLE IF NOT EXISTS occurrence_ids (
  repository TEXT NOT NULL, reporter TEXT NOT NULL, id TEXT NOT NULL, received_at INTEGER NOT NULL,
  PRIMARY KEY (repository, reporter, id)
);
CREATE INDEX IF NOT EXISTS occurrence_expiry ON occurrence_ids (received_at);
CREATE TABLE IF NOT EXISTS occurrence_issues (
  repository TEXT NOT NULL, fingerprint TEXT NOT NULL, fields TEXT NOT NULL, opened_at INTEGER NOT NULL,
  PRIMARY KEY (repository, fingerprint)
);
CREATE INDEX IF NOT EXISTS occurrence_issue_rate ON occurrence_issues (repository, opened_at);
CREATE TABLE IF NOT EXISTS occurrence_atoms (
  repository TEXT NOT NULL, fingerprint TEXT NOT NULL, variant TEXT NOT NULL,
  first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, count INTEGER NOT NULL,
  PRIMARY KEY (repository, fingerprint, variant)
);
CREATE TABLE IF NOT EXISTS occurrence_buckets (
  repository TEXT NOT NULL, fingerprint TEXT NOT NULL, variant TEXT NOT NULL,
  width INTEGER NOT NULL, bucket INTEGER NOT NULL, count INTEGER NOT NULL, live INTEGER NOT NULL,
  PRIMARY KEY (repository, fingerprint, variant, width, bucket)
);
CREATE INDEX IF NOT EXISTS occurrence_bucket_expiry ON occurrence_buckets (width, bucket);
CREATE TABLE IF NOT EXISTS occurrence_pointers (
  repository TEXT NOT NULL, fingerprint TEXT NOT NULL, variant TEXT NOT NULL,
  id TEXT NOT NULL, at INTEGER NOT NULL, pointer TEXT NOT NULL,
  PRIMARY KEY (repository, fingerprint, variant, at, id)
);
CREATE TABLE IF NOT EXISTS occurrence_tickets (
  repository TEXT NOT NULL, fingerprint TEXT NOT NULL, variant TEXT NOT NULL, ticket TEXT NOT NULL,
  PRIMARY KEY (repository, fingerprint, variant, ticket)
);
CREATE TABLE IF NOT EXISTS occurrence_rate (
  repository TEXT NOT NULL, at INTEGER NOT NULL, entries INTEGER NOT NULL, PRIMARY KEY (repository, at)
);
CREATE INDEX IF NOT EXISTS occurrence_rate_time ON occurrence_rate (at);
CREATE TABLE IF NOT EXISTS occurrence_diagnostics (
  repository TEXT NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (repository, key)
);
CREATE TABLE IF NOT EXISTS occurrence_reporters (
  reporter TEXT PRIMARY KEY, attempts TEXT NOT NULL, refused INTEGER NOT NULL, blocked_until INTEGER NOT NULL
);`;

type Entry = ReturnType<typeof checkOccurrence>;
type Prepared = { entry: Entry; base: string; fingerprint: string; variant: string };

async function prepare(entry: Entry): Promise<Prepared> {
  const { status, detail_hash, normaliser, ...fields } = entry.fields;
  const base = JSON.stringify(fields);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(base)));
  const fingerprint = 'fp1:' + Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return { entry, base, fingerprint, variant: JSON.stringify([status, normaliser, detail_hash]) };
}

/** Counter storage, with no dependency on the coordinator or its claim transaction. */
export class Occurrences {
  constructor(private readonly store: Store, private readonly now: () => number) {}

  async post(repository: string, reporter: string, req: Request): Promise<Response> {
    checkRepositoryId(repository);
    const now = this.now();
    const retry = this.store.transaction(() => {
      const state = this.store.exec<{ attempts: string; blocked_until: number; refused: number }>(
        'SELECT attempts, blocked_until, refused FROM occurrence_reporters WHERE reporter = ?', reporter).toArray()[0];
      if (state && state.blocked_until > now) return state.blocked_until;
      const attempts = state ? (JSON.parse(state.attempts) as number[]).filter((at) => at > now - MINUTE) : [];
      const refusal = attempts.length >= 12;
      const refused = refusal ? (state?.refused ?? 0) + 1 : 0;
      const blocked = refused >= 3 ? now + HOUR : 0;
      if (!refusal) attempts.push(now);
      this.store.exec(`INSERT OR REPLACE INTO occurrence_reporters VALUES (?, ?, ?, ?)`, reporter, JSON.stringify(attempts), refused, blocked);
      return refusal ? blocked || attempts[0] + MINUTE : 0;
    });
    if (retry > now) {
      if (retry === now + HOUR) await this.ingest(repository, 'server', [{ at: now, host: 'baton', id: mintRunId(now).slice(2), record_path: 'invalid',
        fields: { source: 'alert', course: '', leg: '', end_reason: '', error_type: '', key: 'reporter:abusive' } }], true);
      return errorResponse('rate-limited', 'occurrence report budget exhausted', { retry_after_s: Math.ceil((retry - now) / 1000) });
    }
    const body = await readJson(req).catch(() => null);
    if (!Array.isArray(body) || body.length > MAX_OCCURRENCE_BATCH) return errorResponse('invalid-params', 'expected up to 100 occurrence entries');
    return json(await this.ingest(repository, reporter, body));
  }

  async ingest(repository: string, reporter: string, raw: readonly unknown[], trusted = false) {
    checkRepositoryId(repository);
    if (raw.length > MAX_OCCURRENCE_BATCH) throw new RangeError('occurrence batch exceeds 100 entries');
    const entries = await Promise.all(raw.map((entry) => prepare(checkOccurrence(entry, repository, trusted))));
    const diagnostics = await Promise.all(['report:invalid', 'limits:throttled', 'limits:overflow'].map(async (key) => {
      const report = checkOccurrence({ at: 0, host: 'baton', id: mintRunId(0).slice(2), record_path: 'invalid',
        fields: { source: 'alert', course: '', leg: '', end_reason: '', error_type: '', key } }, repository, true);
      return prepare(report);
    }));
    const now = this.now();
    return this.store.transaction(() => {
      const counts = this.store.exec<{ repo: number; tenant: number }>(`SELECT
        COALESCE(SUM(CASE WHEN repository = ? THEN entries ELSE 0 END), 0) AS repo,
        COALESCE(SUM(entries), 0) AS tenant FROM occurrence_rate WHERE at > ?`, repository, now - MINUTE).one();
      let accepted = 0;
      let throttled = 0;
      for (const report of entries) {
        const { entry } = report;
        // An invalid id cannot participate in idempotency; all valid ids are scoped to their writer.
        if (entry.id !== 'invalid') {
          const seen = this.store.exec(`INSERT OR IGNORE INTO occurrence_ids VALUES (?, ?, ?, ?) RETURNING id`,
            repository, reporter, entry.id, now).toArray();
          if (!seen.length) continue;
        }
        accepted++;
        const overRate = !trusted && (counts.repo + accepted > 600 || counts.tenant + accepted > 1200);
        if (overRate) throttled++;
        if (entry.invalid.length) this.diagnostic(repository, diagnostics[0], now);
        if (overRate) this.diagnostic(repository, diagnostics[1], now);
        if (!this.add(repository, report, now, !overRate && !trusted, trusted)) {
          this.add(repository, diagnostics[2], now, false, true, typeof entry.count === 'number' ? entry.count : 1);
        }
      }
      if (accepted && !trusted) this.store.exec(`INSERT INTO occurrence_rate VALUES (?, ?, ?)
        ON CONFLICT(repository, at) DO UPDATE SET entries = entries + excluded.entries`, repository, now, accepted);
      return { accepted, throttled };
    });
  }

  private diagnostic(repository: string, report: Prepared, now: number) {
    const changed = this.store.exec(`INSERT INTO occurrence_diagnostics VALUES (?, ?, ?)
      ON CONFLICT(repository, key) DO UPDATE SET at = excluded.at WHERE at <= excluded.at - ? RETURNING key`,
      repository, report.entry.fields.key, now, HOUR).toArray();
    if (changed.length) this.add(repository, report, now, false, true);
  }

  private add(repository: string, report: Prepared, now: number, keepPointer: boolean, trusted: boolean, overrideCount?: number): boolean {
    const { entry, fingerprint, base } = report;
    const issue = this.store.exec('SELECT 1 FROM occurrence_issues WHERE repository = ? AND fingerprint = ?', repository, fingerprint).toArray();
    if (!issue.length) {
      const opened = this.store.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM occurrence_issues
        WHERE repository = ? AND opened_at > ? AND json_extract(fields, '$.source') NOT IN ('alert', 'core')`, repository, now - HOUR).one().n;
      if (!trusted && opened >= 30) return false;
      this.store.exec('INSERT INTO occurrence_issues VALUES (?, ?, ?, ?)', repository, fingerprint, base, now);
    }
    let { variant } = report;
    const variants = this.store.exec<{ variant: string }>(`SELECT variant FROM occurrence_atoms
      WHERE repository = ? AND fingerprint = ?`, repository, fingerprint).toArray();
    if (variants.filter((row) => row.variant !== 'other').length >= 50 && !variants.some((row) => row.variant === variant)) variant = 'other';
    const key = [repository, fingerprint, variant] as const;
    const count = overrideCount ?? (typeof entry.count === 'number' ? entry.count : 1);
    const queued = entry.queued === true;
    const clamp = (at: Entry['at']) => typeof at === 'number' ? Math.min(now, Math.max(now - HISTORY, at)) : now;
    const last = queued ? clamp(entry.at) : now;
    const first = queued ? Math.min(last, clamp(entry.first)) : now;
    this.store.exec(`INSERT INTO occurrence_atoms VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(repository, fingerprint, variant) DO UPDATE SET count = count + excluded.count,
      first_seen = MIN(first_seen, excluded.first_seen), last_seen = MAX(last_seen, excluded.last_seen)`, ...key, first, last, count);
    for (const width of [MINUTE, HOUR]) {
      if (width === MINUTE && last <= now - DAY) continue;
      this.store.exec(`INSERT INTO occurrence_buckets VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(repository, fingerprint, variant, width, bucket) DO UPDATE SET
        count = count + excluded.count, live = live + excluded.live`, ...key, width, Math.floor(last / width) * width, count, queued ? 0 : count);
    }
    if (entry.ticket && entry.ticket !== 'invalid') this.store.exec(`INSERT OR IGNORE INTO occurrence_tickets
      SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM occurrence_tickets WHERE repository = ? AND fingerprint = ? AND variant = ?) < 50`,
    ...key, entry.ticket, ...key);
    if (keepPointer && entry.id !== 'invalid' && entry.record_path !== 'invalid') {
      const pointer = { host: entry.host, path: entry.record_path, durable: entry.durable, ticket: entry.ticket, run: entry.run };
      this.store.exec('INSERT OR IGNORE INTO occurrence_pointers VALUES (?, ?, ?, ?, ?, ?)', ...key, entry.id, last, JSON.stringify(pointer));
      this.store.exec(`DELETE FROM occurrence_pointers WHERE repository = ? AND fingerprint = ? AND variant = ? AND (at, id) IN (
        SELECT at, id FROM occurrence_pointers WHERE repository = ? AND fingerprint = ? AND variant = ?
        ORDER BY at, id LIMIT MAX(0, (SELECT COUNT(*) FROM occurrence_pointers
          WHERE repository = ? AND fingerprint = ? AND variant = ?) - 25) OFFSET 5)`, ...key, ...key, ...key);
    }
    return true;
  }

  trim() {
    const now = this.now();
    this.store.transaction(() => {
      this.store.exec('DELETE FROM occurrence_ids WHERE received_at < ?', now - HISTORY);
      this.store.exec('DELETE FROM occurrence_rate WHERE at <= ?', now - MINUTE);
      this.store.exec('DELETE FROM occurrence_buckets WHERE width = ? AND bucket < ?', MINUTE, now - DAY);
      this.store.exec('DELETE FROM occurrence_buckets WHERE width = ? AND bucket < ?', HOUR, now - HISTORY);
    });
  }

  list(repository: string) {
    checkRepositoryId(repository);
    const now = this.now();
    const issues = this.store.exec<{ fingerprint: string; fields: string; count: number; first_seen: number; last_seen: number }>(`
      SELECT i.fingerprint, i.fields, SUM(a.count) AS count, MIN(a.first_seen) AS first_seen, MAX(a.last_seen) AS last_seen
      FROM occurrence_issues i JOIN occurrence_atoms a USING (repository, fingerprint)
      WHERE i.repository = ? GROUP BY i.fingerprint ORDER BY last_seen DESC, i.fingerprint LIMIT 100`, repository).toArray();
    return issues.map(({ fields, fingerprint, ...issue }) => ({ ...issue, fingerprint, fields: JSON.parse(fields) as unknown,
      hourly: this.store.exec<{ bucket: number; count: number }>(`SELECT bucket, SUM(count) AS count FROM occurrence_buckets
        WHERE repository = ? AND fingerprint = ? AND width = ? AND bucket >= ? GROUP BY bucket ORDER BY bucket`,
      repository, fingerprint, HOUR, Math.floor(now / HOUR) * HOUR - 23 * HOUR).toArray(),
      variants: this.store.exec<{ variant: string; count: number; first_seen: number; last_seen: number }>(`SELECT variant, count, first_seen, last_seen
        FROM occurrence_atoms WHERE repository = ? AND fingerprint = ? ORDER BY count DESC`, repository, fingerprint).toArray().map((atom) => ({
        ...atom,
        pointer: this.store.exec<{ id: string; at: number; pointer: string }>(`SELECT id, at, pointer
          FROM occurrence_pointers WHERE repository = ? AND fingerprint = ? AND variant = ? ORDER BY at DESC, id DESC LIMIT 1`,
        repository, fingerprint, atom.variant).toArray().map(({ pointer, ...sample }) => ({ ...sample, record: JSON.parse(pointer) as unknown }))[0] ?? null,
        rates: this.store.exec<{ minute: number; hour: number; day: number }>(`SELECT
          COALESCE(SUM(CASE WHEN bucket >= ? THEN live ELSE 0 END), 0) AS minute,
          COALESCE(SUM(CASE WHEN bucket >= ? THEN live ELSE 0 END), 0) AS hour,
          COALESCE(SUM(live), 0) AS day FROM occurrence_buckets
          WHERE repository = ? AND fingerprint = ? AND variant = ? AND width = ? AND bucket >= ?`,
        Math.floor(now / MINUTE) * MINUTE, Math.floor((now - HOUR + MINUTE) / MINUTE) * MINUTE,
        repository, fingerprint, atom.variant, MINUTE, Math.floor((now - DAY + MINUTE) / MINUTE) * MINUTE).one(),
      })),
    }));
  }
}

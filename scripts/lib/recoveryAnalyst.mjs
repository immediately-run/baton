// S-BTN-289. Both hosts reserve attempts in the observer's private SQLite journal.
import { createHash } from 'node:crypto';
import { optionsFor, rankChecks, system } from './recoveryAdvice.mjs';
import { casebook } from './recoveryCases.mjs';

const validId = x => typeof x === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(x);
const short = x => typeof x === 'string' && x.trim() && x.length <= 500;
const count = x => Number.isSafeInteger(x) && x >= 0;
const fingerprint = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const only = (v, keys) => v && typeof v === 'object' && Object.keys(v).every(k => keys.includes(k));

const hour = 3_600_000;

function validSignals(s, depth, held, raised, now) {
  if (s === undefined) return true; // Older senders and queues without sustained pressure.
  return only(s, ['unavailable', 'saturated', 'intake', 'retry_waiting', 'no_drain', 'returns', 'finishes_before', 'finishes_after']) &&
    !Array.isArray(s) && Object.keys(s).length > 0 &&
    raised <= now - hour &&
    (s.no_drain === undefined && s.returns === undefined && s.finishes_before === undefined ||
      raised <= (Math.floor(now / hour) - 2) * hour) &&
    (s.no_drain === undefined || s.no_drain === true) &&
    (s.unavailable === undefined && s.saturated === undefined && s.intake === undefined ||
      count(s.unavailable) && s.unavailable > 0 && s.unavailable <= Math.min(4, depth - held) &&
      count(s.saturated) && s.saturated <= s.unavailable &&
      (s.intake === undefined || count(s.intake) && s.intake > 0 && s.intake + s.saturated <= s.unavailable)) &&
    (s.retry_waiting === undefined || count(s.retry_waiting) && s.retry_waiting >= 2 && s.retry_waiting <= Math.min(100, depth)) &&
    (s.returns === undefined || count(s.returns) && s.returns >= 2) &&
    (s.finishes_before === undefined && s.finishes_after === undefined ||
      count(s.finishes_before) && s.finishes_before >= 2 && count(s.finishes_after) && s.finishes_after * 2 <= s.finishes_before);
}

function validIncident(p, now) {
  return only(p, ['course', 'leg', 'occurrence', 'depth', 'limit', 'raised', 'reraised', 'stalled', 'stalled_hosts', 'groups', 'signals']) &&
    validId(p.course) && validId(p.leg) && count(p.occurrence) && p.occurrence > 0 &&
    [p.depth, p.limit, p.raised, p.reraised, p.stalled, p.stalled_hosts].every(count) && p.depth > p.limit && p.limit > 0 &&
    Array.isArray(p.groups) && p.groups.length <= 32 && p.groups.every(g =>
      only(g, ['reason', 'count', 'oldest', 'sampled', 'decisions', 'other_leg', 'distinct_details']) &&
      typeof g.reason === 'string' && /^(owner|parked|other|attempts-exhausted|non-retryable:[a-z-]{1,40})$/.test(g.reason) &&
      [g.count, g.oldest, g.sampled, g.decisions, g.other_leg, g.distinct_details].every(count)) &&
    validSignals(p.signals, p.depth, p.groups.reduce((n, g) => n + g.count, 0), p.raised, now);
}

export function analyst(db, config, infer, clock = Date.now) {
  const { repository, model, dailyLimit = 8, lessons = [] } = config;
  if (!validId(repository) || (model !== undefined && !short(model)) || !count(dailyLimit) || dailyLimit > 100 ||
      !Array.isArray(lessons) || lessons.length > 32 || new Set(lessons.map(l => l.id)).size !== lessons.length ||
      lessons.some(l => !validId(l.id) || l.id === 'queue' || !validId(l.course) ||
        !validId(l.leg) || !short(l.text) || !short(l.source) || !count(l.expires))) throw new Error('invalid recovery configuration');
  db.exec(`CREATE TABLE IF NOT EXISTS observation (
    repository TEXT PRIMARY KEY, received INTEGER NOT NULL, snapshot TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS investigations (
    digest TEXT PRIMARY KEY, created INTEGER NOT NULL, result TEXT
  ) STRICT`);
  const book = casebook(db, repository);
  return async request => {
    if (request?.repository !== repository) return null;
    const now = clock();
    if (Array.isArray(request.packets)) {
      const { packets, truncated } = request;
      if (typeof truncated !== 'boolean' || packets.length > 8 || !packets.every(p => validIncident(p, now))) return null;
      db.prepare('INSERT OR REPLACE INTO observation VALUES (?,?,?)').run(repository, now, JSON.stringify({ packets, truncated }));
      return { recorded: true };
    }
    const p = request.incident;
    if (!model || !validIncident(p, now)) return null;
    const active = at => [...lessons.filter(l => l.course === p.course && l.leg === p.leg && l.expires > at), ...book.matches(p, at)];
    const matches = active(now);
    if (matches.length > 5) return null;
    const options = optionsFor(p);
    if (!Object.keys(options).length) return null;
    const digest = fingerprint([repository, model, system, options, matches, p]);
    // Reserve the first attempt atomically before asking. An interrupted or
    // malformed reply cannot cause an automatic retry on the next alarm.
    const cached = db.prepare('SELECT result FROM investigations WHERE digest = ?').get(digest);
    if (cached) return cached.result ? JSON.parse(cached.result) : null;
    const today = Math.floor(now / 86_400_000) * 86_400_000;
    const window = config.budgetWindow;
    const reserved = db.prepare(`INSERT OR IGNORE INTO investigations(digest,created)
      SELECT ?,? WHERE (SELECT COUNT(*) FROM investigations WHERE created >= ?) < ?
        AND (? IS NULL OR (SELECT COUNT(*) FROM investigations WHERE created >= ?) < ?)`)
      .run(digest, now, today, dailyLimit, window?.limit ?? null, window?.start ?? null, window?.limit ?? null);
    if (!reserved.changes) return null;
    const reply = await rankChecks(model, p, matches, infer);
    if (!reply || fingerprint(matches) !== fingerprint(active(clock()))) return null;
    const result = {
      repository, incident: p, created: now, ...(matches.length ? { expires: Math.min(...matches.map(l => l.expires)) } : {}),
      ...reply,
    };
    db.prepare('UPDATE investigations SET result = ? WHERE digest = ?').run(JSON.stringify(result), digest);
    return result;
  };
}

// Readable from the host even when Baton and the model are both unreachable.
export function status(db, repository, now = Date.now()) {
  const row = db.prepare('SELECT received,snapshot FROM observation WHERE repository = ?').get(repository);
  if (!row) return { repository, stale: true, received: null };
  return { repository, stale: now < row.received || now - row.received >= 180_000,
    received: row.received, ...JSON.parse(row.snapshot) };
}

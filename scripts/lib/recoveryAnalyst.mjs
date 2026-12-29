// S-BTN-289. Both hosts reserve attempts in the observer's private SQLite journal.
import { createHash } from 'node:crypto';
import { investigate, optionsFor, planSystem, rankChecks, system } from './recoveryAdvice.mjs';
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

function validFinding(f) {
  const fields = ['count','decisions','runners','changed','reheld','matches','reports'];
  const history = ['retries','finished','held'];
  return only(f, ['remedy','other_leg','history', ...fields]) && typeof f.other_leg === 'boolean' &&
    (f.history === undefined || (only(f.history, history) && f.history.retries <= 100 &&
      history.every(k => count(f.history[k]) && f.history[k] <= f.history.retries))) &&
    ['gate','conflict','checks','changes','waiting','recurred','revision','environment','verify','contract','spec','capability','owner','inspect'].includes(f.remedy) &&
    f.count > 0 && fields.every(k => count(f[k]) && f[k] <= f.count);
}

function validIncident(p, now) {
  return only(p, ['course', 'leg', 'occurrence', 'depth', 'limit', 'raised', 'reraised', 'stalled', 'stalled_hosts', 'groups','findings','closed','active','trigger','watch','signals']) &&
    (p.findings === undefined ? p.trigger === undefined && p.closed === undefined && p.active === undefined :
      Array.isArray(p.findings) && p.findings.length <= 20 && p.findings.every(validFinding) &&
      typeof p.closed === 'boolean' && count(p.active) && [undefined,'stalled','retry','pattern','idle','progress'].includes(p.trigger)) &&
    validId(p.course) && validId(p.leg) && count(p.occurrence) &&
    (p.watch === true ? p.signals === undefined && p.occurrence === 0 && !!p.trigger && (!p.limit || p.depth <= p.limit)
      : p.watch === undefined && p.occurrence > 0 && p.depth > p.limit && p.limit > 0) &&
    [p.depth, p.limit, p.raised, p.reraised, p.stalled, p.stalled_hosts].every(count) &&
    Array.isArray(p.groups) && p.groups.length <= 32 && p.groups.every(g =>
      only(g, ['reason', 'count', 'oldest', 'sampled', 'decisions', 'other_leg', 'distinct_details']) &&
      typeof g.reason === 'string' && /^(owner|parked|other|attempts-exhausted|non-retryable:[a-z-]{1,40})$/.test(g.reason) &&
      [g.count, g.oldest, g.sampled, g.decisions, g.other_leg, g.distinct_details].every(count)) &&
    validSignals(p.signals, p.depth, p.groups.reduce((n, g) => n + g.count, 0), p.raised, now);
}

export function analyst(db, config, infer, clock = Date.now) {
  const { repository, model, dailyLimit = 8, automaticLimit = dailyLimit, lessons = [] } = config;
  if (!validId(repository) || (model !== undefined && !short(model)) || !count(dailyLimit) || dailyLimit > 100 ||
      !count(automaticLimit) || automaticLimit > dailyLimit ||
      !Array.isArray(lessons) || lessons.length > 32 || new Set(lessons.map(l => l.id)).size !== lessons.length ||
      lessons.some(l => !validId(l.id) || l.id === 'queue' || !validId(l.course) ||
        !validId(l.leg) || !short(l.text) || !short(l.source) || !count(l.expires))) throw new Error('invalid recovery configuration');
  db.exec(`CREATE TABLE IF NOT EXISTS observation (
    repository TEXT PRIMARY KEY, received INTEGER NOT NULL, snapshot TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS investigations (
    digest TEXT PRIMARY KEY, created INTEGER NOT NULL, result TEXT
  ) STRICT;
  CREATE INDEX IF NOT EXISTS investigations_created ON investigations(created);
  CREATE TABLE IF NOT EXISTS manual_investigations (
    scope TEXT PRIMARY KEY, requested INTEGER NOT NULL, evidence TEXT NOT NULL, focus TEXT NOT NULL
  ) STRICT`);
  const book = casebook(db, repository);
  // S-BTN-289. Count reserved slots, including in-flight and failed calls.
  // Never look up a result or run the investigation path for a budget read.
  function budget(now) {
    if (!model) return { state: 'disabled' };
    const day = 86_400_000;
    const today = Math.floor(now / day) * day;
    const used = start => db.prepare('SELECT COUNT(*) AS n FROM investigations WHERE created >= ?').get(start).n;
    const window = config.budgetWindow;
    let rolling = null;
    if (window) {
      // The reservation gate includes the lower bound. Capacity returns
      // one millisecond after a reservation reaches the window's age.
      const oldest = db.prepare('SELECT created FROM investigations WHERE created >= ? ORDER BY created LIMIT 2').all(window.start);
      const releases = oldest.map(row => row.created + window.duration + 1);
      rolling = { limit: window.limit, days: window.duration / day, used: used(window.start), releases };
    }
    return { state: 'active', as_of: now, used_today: used(today), daily_limit: dailyLimit,
      automatic_limit: automaticLimit, resets_at: today + day, rolling };
  }
  return async (request, report = () => {}) => {
    if (request?.repository !== repository) return null;
    if (request.capabilities === true && only(request, ['repository', 'capabilities'])) return { capabilities: true };
    const now = clock();
    if ('budget' in request) {
      return request.budget === true && only(request, ['repository', 'budget']) ? budget(now) : null;
    }
    if (Array.isArray(request.packets)) {
      const { packets, truncated } = request;
      if (typeof truncated !== 'boolean' || packets.length > 8 || !packets.every(p => validIncident(p, now))) return null;
      db.prepare('INSERT OR REPLACE INTO observation VALUES (?,?,?)').run(repository, now, JSON.stringify({ packets, truncated }));
      return { recorded: true };
    }
    const p = request.incident;
    // A refusal belongs to this request only. Never share state between concurrent calls.
    const refuse = (reason, amount) => {
      if (request.focus !== undefined) report(reason, amount);
      return null;
    };
    if (!model) return refuse('disabled');
    if (!validIncident(p, now)) return refuse('evidence');
    const active = at => [...lessons.filter(l => l.course === p.course && l.leg === p.leg && l.expires > at), ...book.matches(p, at)];
    const matches = active(now);
    if (matches.length > 5) return refuse('evidence');
    const modern = p.findings !== undefined;
    const deep = !!p.findings?.length;
    const options = deep ? null : optionsFor(p);
    if (!deep && !Object.keys(options).length) return refuse('unsupported');
    const identity = fingerprint([repository, model, deep ? planSystem : system, options, matches, p]);
    const scope = fingerprint([repository, p.course, p.leg, p.occurrence, p.reraised]);
    let manual = db.prepare('SELECT * FROM manual_investigations WHERE scope = ?').get(scope);
    if (request.focus !== undefined) {
      if (!modern || (!deep && request.focus !== 'priority') || !['priority','retry','recurrence','runner'].includes(request.focus)) return refuse('evidence');
      if (manual && now - manual.requested < 60_000) {
        return refuse('cooldown', Math.ceil((manual.requested + 60_000 - now) / 1000));
      }
      manual = { requested: now, evidence: identity, focus: request.focus };
    }
    if (manual?.evidence !== identity) manual = undefined;
    const digest = manual ? fingerprint([identity, manual.requested, manual.focus]) : identity;
    // Reserve the first attempt atomically before asking. An interrupted or
    // malformed reply cannot cause an automatic retry on the next alarm.
    const cached = db.prepare('SELECT result FROM investigations WHERE digest = ?').get(digest);
    if (cached) return cached.result ? JSON.parse(cached.result) : null;
    if (modern && !p.trigger && !p.signals && !manual) return null;
    const rank = `${digest}:rank`;
    const reserve = (key, at, required = 1) => {
      const today = Math.floor(at / 86_400_000) * 86_400_000;
      // All calls share one ledger. Automatic requests may start only in
      // the shared portion. A ranking slot already held in this UTC day
      // stays valid if a manual request meanwhile used the extra capacity.
      const rebooking = key === rank && now >= today && now < today + 86_400_000;
      const ceiling = request.focus !== undefined || rebooking ? dailyLimit : automaticLimit;
      const window = config.budgetWindow;
      const inserted = db.prepare(`INSERT OR IGNORE INTO investigations(digest,created)
      SELECT ?,? WHERE (SELECT COUNT(*) FROM investigations WHERE created >= ?) <= ?
        AND (? IS NULL OR (SELECT COUNT(*) FROM investigations WHERE created >= ?) <= ?)`)
        .run(key, at, today, ceiling - required, window?.limit ?? null,
          window?.start ?? null, window ? window.limit - required : null).changes;
      if (!inserted && request.focus !== undefined) {
        // Only explain a failed reservation. The atomic INSERT remains the authority.
        const remaining = (start, limit) => Math.max(0, limit - db.prepare(
          'SELECT COUNT(*) AS used FROM investigations WHERE created >= ?').get(start).used);
        const daily = remaining(today, dailyLimit);
        const rolling = window && remaining(window.start, window.limit);
        if (window && rolling < required) refuse('rolling', rolling);
        else if (daily < required) refuse('daily', daily);
      }
      return inserted;
    };
    // Both hosts serialize journal operations until the first await. Concurrent
    // investigations cannot consume every slot on their planning calls.
    if (!reserve(digest, now, deep ? 2 : 1) || (deep && !reserve(rank, now))) return null;
    if (request.focus) db.prepare('INSERT OR REPLACE INTO manual_investigations VALUES (?,?,?,?)').run(scope, now, identity, request.focus);
    let calls = 0;
    let interrupted = false;
    const bounded = async (name, messages) => {
      if (++calls > 2) return null;
      if (calls === 2) {
        const at = clock();
        if (fingerprint(matches) !== fingerprint(active(at))) return null;
        // Move the reservation to the actual call time, checking both caps
        // again if the planning call crossed a UTC day boundary.
        db.prepare('DELETE FROM investigations WHERE digest = ?').run(rank);
        if (!reserve(rank, at)) {
          interrupted = true;
          return null;
        }
      }
      try {
        return await infer(name, messages);
      } catch (error) {
        if (request.focus === undefined) throw error;
        interrupted = true;
        return refuse('provider');
      }
    };
    let reply;
    try {
      reply = deep ? await investigate(model, p, matches, manual?.focus, bounded) : await rankChecks(model, p, matches, bounded);
    } finally {
      if (deep && calls < 2) db.prepare('DELETE FROM investigations WHERE digest = ?').run(rank);
    }
    if (interrupted) return null;
    if (!reply) return refuse('no-answer');
    if (fingerprint(matches) !== fingerprint(active(clock()))) return refuse('evidence');
    const result = {
      repository, incident: p, created: now, ...(matches.length ? { expires: Math.min(...matches.map(l => l.expires)) } : {}),
      ...(manual ? { trigger: 'manual', focus: manual.focus } : {}),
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

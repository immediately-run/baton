// S-BTN-289. Local operational state and human publications are different files.
// The monitor only needs read access to published knowledge.
import { casebook } from '../lib/recoveryCases.mjs';
import { check, exact, rules, scopeKey, signals, validateCourse } from './signals.mjs';

function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = fn();
    db.exec('COMMIT');
    return value;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

function bind(db, scope, kind, create) {
  const key = scopeKey(scope);
  if (create) {
    // Do not enroll an existing observer, runner or other application database.
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
    check(!tables.length || tables.some(t => t.name === 'enrollment'));
    db.exec('CREATE TABLE IF NOT EXISTS enrollment (id INTEGER PRIMARY KEY CHECK(id=1), domain TEXT, kind TEXT) STRICT');
    db.prepare('INSERT OR IGNORE INTO enrollment VALUES(1,?,?)').run(key, kind);
  }
  const row = db.prepare('SELECT domain, kind FROM enrollment WHERE id=1').get();
  check(row?.domain === key && row.kind === kind);
}

// Local trust is the operator's publication permission. Free text is for that
// same audience only. No path from the monitor to record() or a model.
export function publisher(db, scope) {
  bind(db, scope, 'reviews', true);
  const book = casebook(db, scope.repository);
  db.exec(`CREATE TABLE IF NOT EXISTS applicability (
    id TEXT PRIMARY KEY, signal TEXT NOT NULL, symptoms TEXT NOT NULL, revision TEXT NOT NULL
  ) STRICT`);
  return {
    record(entry, now) {
      const { signal, symptoms, revision, ...review } = entry;
      check(review.course === scope.course && review.leg === scope.leg &&
        typeof signal === 'string' && Object.hasOwn(rules, signal) &&
        typeof symptoms === 'string' && symptoms.trim() && symptoms.length <= 400 && !/[\u0000-\u001f]/u.test(symptoms) &&
        typeof revision === 'string' && /^[a-zA-Z0-9._:-]{1,120}$/.test(revision));
      transaction(db, () => {
        book.record(review, now);
        db.prepare('INSERT INTO applicability VALUES (?,?,?,?)').run(review.id, signal, symptoms, revision);
      });
    },
    withdraw: book.withdraw,
  };
}

export function reviewHistory(db, scope) {
  bind(db, scope, 'reviews', false);
  return db.prepare(`SELECT c.entry, a.signal, a.symptoms, a.revision, w.withdrawn
    FROM reviewed_cases c JOIN applicability a ON a.id = c.id
    LEFT JOIN case_withdrawals w ON w.repository = c.repository AND w.id = c.id
    WHERE c.repository = ? AND c.course = ? AND c.leg = ? ORDER BY c.verified DESC, c.id`)
    .all(scope.repository, scope.course, scope.leg)
    .map(({ entry, ...facts }) => ({ ...JSON.parse(entry), ...facts }));
}

export function recall(db, scope) {
  bind(db, scope, 'reviews', false);
  // Apply the signal and validity constraints *before* limiting. Never
  // select only positive precedents or drop counterexamples to fit.
  const read = db.prepare(`SELECT c.entry, a.symptoms, a.revision
    FROM reviewed_cases c JOIN applicability a ON a.id = c.id
    WHERE c.repository = ? AND c.course = ? AND c.leg = ? AND a.signal = ?
      AND c.verified <= ? AND c.expires > ?
      AND NOT EXISTS (SELECT 1 FROM case_withdrawals w WHERE w.repository = c.repository AND w.id = c.id)
    ORDER BY c.verified DESC, c.id LIMIT 6`);
  return (signal, now) => {
    const rows = read.all(scope.repository, scope.course, scope.leg, signal, now, now);
    if (rows.length > 5) return { state: 'too-many', cases: [] };
    const cases = rows.map(({ entry, symptoms, revision }) => ({ ...JSON.parse(entry), signal, symptoms, revision }));
    const verdicts = new Set(cases.map(item => item.verdict));
    const state = verdicts.has('confirmed') && verdicts.has('disproved') ? 'mixed' : cases.length ? 'history' : 'none';
    return { state, cases };
  };
}

const freshness = { host: 45000, course: 180000 };
const interval = { host: 10000, course: 30000 };
const fresh = (source, at, now) => now >= at && now - at < freshness[source];
const empty = () => ({ streak: 0, occurrence: null, previous: null });

export function journal(db, scope, readOnly = false) {
  bind(db, scope, 'observations', !readOnly);
  if (!readOnly) db.exec(`CREATE TABLE IF NOT EXISTS samples (
    source TEXT PRIMARY KEY, at INTEGER NOT NULL, received INTEGER NOT NULL, sample TEXT NOT NULL, states TEXT NOT NULL,
    gaps INTEGER NOT NULL, last_gap INTEGER
  ) STRICT;
  CREATE TABLE IF NOT EXISTS course_outage (
    id INTEGER PRIMARY KEY CHECK(id=1), since INTEGER NOT NULL, latest INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS incidents (
    id INTEGER PRIMARY KEY AUTOINCREMENT, signal TEXT NOT NULL, opened INTEGER NOT NULL, cleared INTEGER, previous INTEGER
  ) STRICT`);
  const get = source => db.prepare('SELECT * FROM samples WHERE source=?').get(source);

  // A read-only report may still be opening a pre-live journal.
  function outage() {
    if (readOnly && !db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='course_outage'").get()) return;
    return db.prepare('SELECT since, latest FROM course_outage WHERE id=1').get();
  }

  function unavailable(packet, now) {
    exact(packet, ['scope', 'unavailable']);
    check(packet.unavailable === true && scopeKey(packet.scope) === scopeKey(scope));
    db.prepare(`INSERT INTO course_outage VALUES(1,?,?)
      ON CONFLICT(id) DO UPDATE SET latest=max(latest,excluded.latest)`).run(now, now);
  }

  function observe(source, sample, now, { streaming = false } = {}) {
    check(Object.hasOwn(freshness, source) && Number.isSafeInteger(sample.time) && sample.time > 0 && fresh(source, sample.time, now));
    if (source === 'course') validateCourse(scope, sample);
    const values = signals(source, sample);
    return transaction(db, () => {
      const old = get(source);
      if (old && sample.time === old.at && JSON.stringify(sample) === old.sample) return false;
      // A quick restart of the live reader can produce a valid but early
      // reading. Drop it without refreshing evidence or breaking the pipe.
      if (streaming && old && now >= old.received && sample.time > old.at && sample.time - old.at < interval[source]) return false;
      check(!old || (sample.time - old.at >= interval[source] && now >= old.received));
      const states = old ? JSON.parse(old.states) : {};
      const lost = source === 'course' ? outage() : undefined;
      if (lost !== undefined) {
        check(sample.time > lost.latest);
        db.exec('DELETE FROM course_outage');
      }
      const gap = lost !== undefined || (old && !fresh(source, old.at, now));
      for (const [signal, active] of Object.entries(values)) {
        const state = states[signal] ??= empty();
        // An unknown reading or a gap breaks the streak in both directions.
        // Neither one can resolve an existing incident.
        if (!old || gap || active === null) state.streak = 0;
        if (active === null) continue;
        state.streak = active ? Math.min(3, Math.max(0, state.streak) + 1) : Math.max(-2, Math.min(0, state.streak) - 1);
        if (state.streak >= rules[signal][1] && !state.occurrence) {
          state.occurrence = db.prepare('INSERT INTO incidents(signal,opened,previous) VALUES(?,?,?)')
            .run(signal, sample.time, state.previous).lastInsertRowid;
        } else if (state.streak <= -2 && state.occurrence) {
          db.prepare('UPDATE incidents SET cleared=? WHERE id=?').run(sample.time, state.occurrence);
          state.previous = state.occurrence;
          state.occurrence = null;
        }
      }
      db.prepare('INSERT OR REPLACE INTO samples VALUES(?,?,?,?,?,?,?)')
        .run(source, sample.time, now, JSON.stringify(sample), JSON.stringify(states),
          (old?.gaps ?? 0) + (gap ? 1 : 0), gap ? lost?.since ?? now : old?.last_gap ?? null);
      db.exec('DELETE FROM incidents WHERE cleared IS NOT NULL AND id NOT IN (SELECT id FROM incidents ORDER BY id DESC LIMIT 256)');
      return true;
    });
  }

  function snapshot(now, lookup) {
    const feeds = {}, alerts = [];
    for (const source of Object.keys(freshness)) {
      const row = get(source);
      const lost = source === 'course' ? outage() : undefined;
      const current = lost === undefined && row && fresh(source, row.at, now) && now >= row.received;
      const states = row ? JSON.parse(row.states) : {};
      const last = row ? JSON.parse(row.sample) : null;
      feeds[source] = { status: lost !== undefined ? 'unavailable' : current ? 'fresh' : row ? 'stale' : 'missing', received: row?.received ?? null,
        gaps: (row?.gaps ?? 0) + Number(lost !== undefined), lastGap: lost?.since ?? row?.last_gap ?? null, last };
      for (const [signal, [from, needed, next, uncertainty]] of Object.entries(rules)) {
        if (from !== source) continue;
        const { occurrence, streak, previous } = states[signal] ?? empty();
        const status = !current || !streak ? 'unknown' : streak < 0 ? occurrence ? 'clearing' : 'clear'
          : streak >= needed ? 'observed' : 'checking';
        if (status === 'clear') continue;
        const item = { signal, status, occurrence, previous };
        if (status === 'observed') {
          Object.assign(item, { next, uncertainty });
          try {
            item.precedents = lookup?.(signal, now) ?? { state: 'unavailable', cases: [] };
          } catch {
            item.precedents = { state: 'unavailable', cases: [] };
          }
        }
        alerts.push(item);
      }
    }
    return { scope, at: now, feeds, alerts, recent: db.prepare('SELECT * FROM incidents ORDER BY id DESC LIMIT 20').all() };
  }
  function digest(now, lookup) {
    db.exec('BEGIN');
    try { return snapshot(now, lookup); } finally { db.exec('COMMIT'); }
  }
  return { observe, unavailable, digest };
}

// Separate voluntary, unassisted baseline. No prompts, answers, reviewer names
// or free-text outcomes. Unmeasured effort stays out of the measured sum.
export function baseline(db, scope, readOnly = false) {
  bind(db, scope, 'baseline', !readOnly);
  if (!readOnly) db.exec(`CREATE TABLE IF NOT EXISTS interruptions (
    id TEXT PRIMARY KEY, class TEXT NOT NULL, seconds INTEGER, outcome TEXT NOT NULL, recorded INTEGER NOT NULL
  ) STRICT`);
  return {
    capture(input, now) {
      exact(input, ['id', 'class', 'seconds', 'outcome']);
      check(typeof input.id === 'string' && /^[a-z0-9-]{1,60}$/.test(input.id) &&
        ['fault', 'lookup', 'judgment', 'authorization', 'unknown'].includes(input.class) &&
        (input.seconds === null || (Number.isSafeInteger(input.seconds) && input.seconds >= 0)) &&
        ['resolved', 'reopened', 'unknown'].includes(input.outcome));
      db.prepare('INSERT INTO interruptions VALUES(?,?,?,?,?)').run(input.id, input.class, input.seconds, input.outcome, now);
    },
    report: () => db.prepare(`SELECT class, COUNT(*) AS total, COUNT(seconds) AS timed, SUM(seconds) AS seconds,
      SUM(outcome = 'reopened') AS reopened, SUM(outcome = 'unknown') AS unknown
      FROM interruptions GROUP BY class ORDER BY class`).all(),
  };
}

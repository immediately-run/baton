// S-BTN-289. Optional, isolated advisory process for a single repository.
// Run on a private loopback network, separate from runner sandboxes. This
// process has no Baton client, repository checkout or privileged operations.
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { optionsFor, rankChecks, system } from './lib/recoveryAdvice.mjs';
import { casebook } from './lib/recoveryCases.mjs';

const validId = x => typeof x === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(x);
const short = x => typeof x === 'string' && x.trim() && x.length <= 500;
const count = x => Number.isSafeInteger(x) && x >= 0;
const fingerprint = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const only = (v, keys) => v && typeof v === 'object' && Object.keys(v).every(k => keys.includes(k));

function validIncident(p) {
  return only(p, ['course', 'leg', 'occurrence', 'depth', 'limit', 'raised', 'reraised', 'stalled', 'stalled_hosts', 'groups']) &&
    validId(p.course) && validId(p.leg) && count(p.occurrence) && p.occurrence > 0 &&
    [p.depth, p.limit, p.raised, p.reraised, p.stalled, p.stalled_hosts].every(count) && p.depth > p.limit && p.limit > 0 &&
    Array.isArray(p.groups) && p.groups.length <= 32 && p.groups.every(g =>
      only(g, ['reason', 'count', 'oldest', 'sampled', 'decisions', 'other_leg', 'distinct_details']) &&
      typeof g.reason === 'string' && /^(owner|parked|other|attempts-exhausted|non-retryable:[a-z-]{1,40})$/.test(g.reason) &&
      [g.count, g.oldest, g.sampled, g.decisions, g.other_leg, g.distinct_details].every(count));
}

async function localModel(model, messages) {
  const res = await fetch('http://127.0.0.1:11434/v1/chat/completions', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages, temperature: 0, max_tokens: 400, response_format: { type: 'json_object' } }),
  });
  if (!res.ok) throw new Error('inference unavailable');
  let raw = '';
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    raw += decoder.decode(chunk, { stream: true });
    if (raw.length > 32_768) throw new Error('inference response too large');
  }
  const reply = JSON.parse(raw + decoder.decode());
  return JSON.parse(reply.choices[0].message.content);
}

export function analyst(db, config, infer = localModel, clock = Date.now) {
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
      if (typeof truncated !== 'boolean' || packets.length > 8 || !packets.every(validIncident)) return null;
      db.prepare('INSERT OR REPLACE INTO observation VALUES (?,?,?)').run(repository, now, JSON.stringify({ packets, truncated }));
      return { recorded: true };
    }
    const p = request.incident;
    if (!model || !validIncident(p)) return null;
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
    const reserved = db.prepare(`INSERT OR IGNORE INTO investigations(digest,created)
      SELECT ?,? WHERE (SELECT COUNT(*) FROM investigations WHERE created >= ?) < ?`).run(digest, now, today, dailyLimit);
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

export function observerServer(diagnose) {
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    if (req.method !== 'POST' || req.url !== '/diagnose' || req.headers.origin ||
        req.headers['content-type'] !== 'application/json') return res.writeHead(403).end();
    try {
      let raw = '';
      for await (const chunk of req.setEncoding('utf8')) {
        raw += chunk;
        if (raw.length > 65_536) return res.writeHead(413).end();
      }
      const result = await diagnose(JSON.parse(raw));
      if (result?.recorded) return res.writeHead(204).end();
      if (!result) return res.writeHead(422).end();
      res.end(JSON.stringify(result));
    } catch {
      res.writeHead(503).end();
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const [, , settings, journal, mode, argument] = process.argv;
  if (!settings || !journal || (mode && !['--status', '--record-review', '--withdraw', '--history'].includes(mode)) ||
      Boolean(argument) !== (mode === '--record-review' || mode === '--withdraw')) {
    throw new Error('usage: node scripts/recovery-observer.mjs settings.json journal.sqlite [--status | --history | --record-review file.json | --withdraw id]');
  }
  const config = JSON.parse(readFileSync(settings, 'utf8'));
  const db = new DatabaseSync(journal, { readOnly: mode === '--status' });
  if (mode && mode !== '--status') {
    const book = casebook(db, config.repository);
    if (mode === '--record-review') book.record(JSON.parse(readFileSync(argument, 'utf8')), Date.now());
    if (mode === '--withdraw') book.withdraw(argument, Date.now());
    if (mode === '--history') console.log(JSON.stringify(book.history()));
    db.close();
  } else if (mode === '--status') {
    console.log(JSON.stringify(status(db, config.repository)));
    db.close();
  } else {
    observerServer(analyst(db, config)).listen(8799, '127.0.0.1');
    let stale = false;
    setInterval(() => {
      const observation = status(db, config.repository);
      if (stale !== observation.stale) {
        stale = observation.stale;
        console.warn(JSON.stringify({ event: stale ? 'recovery-feed-stale' : 'recovery-feed-resumed', ...observation }));
      }
    }, 60_000).unref();
  }
}

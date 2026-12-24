// S-BTN-289. The private journal is the review boundary. Only an operator
// with filesystem access can publish or withdraw a case. No HTTP write API.
const slug = v => typeof v === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(v);
const excerpt = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 400 && !/[\u0000-\u001f]/u.test(v);
const fields = ['id', 'repository', 'course', 'leg', 'diagnosis', 'intervention', 'outcome',
  'source', 'outcomeSource', 'reviewer', 'verifiedAt', 'expires', 'verdict'];

export function casebook(db, repository) {
  if (!slug(repository)) throw new Error('invalid repository');
  db.exec(`CREATE TABLE IF NOT EXISTS reviewed_cases (
    repository TEXT NOT NULL, id TEXT NOT NULL, course TEXT NOT NULL, leg TEXT NOT NULL,
    verified INTEGER NOT NULL, expires INTEGER NOT NULL, entry TEXT NOT NULL,
    PRIMARY KEY (repository,id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS case_withdrawals (
    repository TEXT NOT NULL, id TEXT NOT NULL, withdrawn INTEGER NOT NULL, PRIMARY KEY (repository,id)
  ) STRICT`);
  const active = db.prepare(`SELECT entry FROM reviewed_cases c
    WHERE repository = ? AND course = ? AND leg = ? AND verified <= ? AND expires > ?
    AND NOT EXISTS (SELECT 1 FROM case_withdrawals w WHERE w.repository = c.repository AND w.id = c.id)
    ORDER BY verified DESC, id LIMIT 6`);
  return {
    record(item, now) {
      if (item?.repository !== repository || Object.keys(item).some(k => !fields.includes(k)) ||
          ![item.id, item.course, item.leg].every(slug) ||
          ![item.diagnosis, item.intervention, item.outcome, item.source, item.outcomeSource, item.reviewer].every(excerpt) ||
          item.source.length + item.outcomeSource.length > 450 ||
          !['confirmed', 'disproved', 'inconclusive'].includes(item.verdict) ||
          !Number.isSafeInteger(item.verifiedAt) || item.verifiedAt < 0 || item.verifiedAt > now ||
          !Number.isSafeInteger(item.expires) || item.expires <= now) throw new Error('invalid case or review scope');
      db.prepare('INSERT INTO reviewed_cases VALUES (?,?,?,?,?,?,?)')
        .run(repository, item.id, item.course, item.leg, item.verifiedAt, item.expires, JSON.stringify(item));
    },
    withdraw(id, now) {
      if (!slug(id) || !db.prepare(`INSERT OR IGNORE INTO case_withdrawals
        SELECT repository,id,? FROM reviewed_cases WHERE repository = ? AND id = ?`).run(now, repository, id).changes) {
        throw new Error('unknown or withdrawn case');
      }
    },
    history() {
      return db.prepare(`SELECT c.entry, w.withdrawn FROM reviewed_cases c
        LEFT JOIN case_withdrawals w ON w.repository = c.repository AND w.id = c.id
        WHERE c.repository = ? ORDER BY c.verified DESC, c.id`).all(repository)
        .map(row => ({ ...JSON.parse(row.entry), withdrawn: row.withdrawn }));
    },
    matches(p, now) {
      return active.all(repository, p.course, p.leg, now, now).map(row => JSON.parse(row.entry))
        .map(c => ({
          id: `case:${c.id}`, expires: c.expires, source: `${c.id}: ${c.source} / ${c.outcomeSource}`,
          text: { verdict: c.verdict, diagnosis: c.diagnosis, intervention: c.intervention, outcome: c.outcome },
        }));
    },
  };
}

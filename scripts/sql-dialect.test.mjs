// B-278: this source gate runs in npm test's Node project. The host adapters and historical
// migrations are included, rather than giving whole files an exemption for intentional SQL.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { dialectUses, excess, inventory, sourceUses } from './lib/sql-dialect.mjs';

const root = resolve(import.meta.dirname, '..');
const path = 'scripts/sql-dialect-allowlist.json';

/** Migration 0183's renames (B-358), as the SQL that names the tables reads them. */
const arenaTables = (text) => [['repository_owners', 'arena_owners'], ['repository_policies', 'arena_policies'], ['repositories', 'arenas']]
  .reduce((t, [from, to]) => t
    .replace(new RegExp(`\\b(FROM|JOIN|INTO|UPDATE|TABLE|EXISTS|REFERENCES)(\\s+)${from}\\b`, 'g'), `$1$2${to}`)
    .replace(new RegExp(`(?<=[ ,(])${from}\\.(id|mirror_acked_seq|retired_at|cutover_at)\\b`, 'g'), `${to}.$1`), text);

function baseAllowlist(cwd, env, file = path, allowed = {}) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 }).trim();
  const hasCommit = (ref) => {
    try { git('rev-parse', '--verify', `${ref}^{commit}`); return true; } catch { return false; }
  };
  let base = 'origin/main';
  if (env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'pull_request') {
    // Checkout is shallow in PR CI. Fetch the event's exact base, not the moving main tip.
    base = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')).pull_request?.base?.sha;
    if (!/^[0-9a-f]{40}$/.test(base ?? '')) throw new Error('Missing pull request base SHA');
    if (!hasCommit(base)) git('fetch', '--no-tags', '--depth=1', 'origin', base);
  } else if (!hasCommit(base)) return undefined;

  // Only a successful tree lookup proving the file is absent permits its first introduction.
  if (!git('ls-tree', base, '--', file)) return undefined;
  const baseline = JSON.parse(git('show', `${base}:${file}`));
  const increases = excess(allowed, baseline);
  // B-386's one-time transition: only the old scanner's base can seed new allowances,
  // and only from actual base source. Once main has the new scanner, the ceiling is strict.
  if (increases.length && git('ls-tree', base, '--', 'scripts/lib/sql-dialect.mjs').split(/\s+/)[2] === '444694b5a189a669fb8905d434fd87285ca1beaa') {
    for (const source of new Set(increases.map((key) => key.split(' | ')[0]))) {
      if (!git('ls-tree', base, '--', source)) continue;
      const counts = {};
      for (const { key } of sourceUses(source, git('show', `${base}:${source}`))) counts[key] = (counts[key] ?? 0) + 1;
      for (const key of increases) if (counts[key] !== undefined) baseline[key] = counts[key];
    }
  }
  // B-358's one-time transition: migration 0183 renamed three tables, and a statement that names
  // one is the base's statement renamed, not new debt. Only while the base lacks 0183, and only a
  // key the base's own source yields once its SQL names the new tables.
  const renamed = excess(allowed, baseline);
  if (renamed.length && !git('ls-tree', base, '--', 'src/migrations/0183_arena_tables.sql')) {
    for (const source of new Set(renamed.map((key) => key.split(' | ')[0]))) {
      if (!git('ls-tree', base, '--', source)) continue;
      const counts = {};
      for (const { key } of sourceUses(source, arenaTables(git('show', `${base}:${source}`)))) counts[key] = (counts[key] ?? 0) + 1;
      for (const key of renamed) if (counts[key] !== undefined) baseline[key] = Math.max(baseline[key] ?? 0, counts[key]);
    }
  }
  return baseline;
}

it('detects the eight SQLite constructs, including nested scalar MAX and quoted rowid', () => {
  expect(dialectUses(`insert /* x */ or ignore into t select
    LAST_INSERT_ROWID(), changes (), t."rowid", MAX(f(a,b), (SELECT 1)), a IS /* x */ ?, b COLLATE NOCASE;
    PRAGMA foreign_keys = ON`).uses).toEqual([
    'INSERT OR', 'last_insert_rowid()', 'changes()', 'rowid', 'scalar MAX', 'IS ?', 'COLLATE NOCASE', 'PRAGMA',
  ]);
});

it('ignores comments, SQL string values, and aggregate MAX', () => {
  expect(dialectUses(`-- PRAGMA and rowid
    SELECT 'x''rowid', MAX(COALESCE(a, b)) FROM t WHERE a IS NULL /* INSERT OR */`).uses).toEqual([]);
});

it('finds rowid aliases and legacy qualified quotes, not string values', () => {
  expect(sourceUses('src/core/example.ts', [
    '`SELECT t.\'_RoWiD_\', "t".\'rowid\', t./* comment */\'OID\', [oid], _rowid_ FROM t`;',
    '`SELECT \'rowid\', \'oid\', \'_rowid_\', \'t.\'\'rowid\'\'\', oid_value FROM t`;',
  ].join('\n')).map(({ key, line }) => [key.split(' | ')[1], line])).toEqual(Array(5).fill(['rowid', 1]));
});

it('distinguishes named bind parameters from rowid aliases', () => {
  expect(dialectUses('SELECT :oid, @oid, $oid, :rowid, @_rowid_, @changes, t.oid FROM t').uses).toEqual(['rowid']);
  expect(dialectUses('SELECT $name(oid), $name::oid(rowid), :name(_rowid_), @name(oid--rowid), t.oid FROM t').uses)
    .toEqual(['rowid']);
  expect(dialectUses('SELECT MAX($name(a,b)) FROM t').uses).toEqual([]);
});

it('checks quoted function and dialect names and parenthesized parameters in syntax positions', () => {
  expect(dialectUses(`SELECT "changes"(), [last_insert_rowid](), \`max\`(a, b),
    a IS ((?)), b COLLATE 'NOCASE'; PRAGMA 'foreign_keys'`).uses).toEqual([
    'changes()', 'last_insert_rowid()', 'scalar MAX', 'IS ?', 'COLLATE NOCASE', 'PRAGMA',
  ]);
  expect(dialectUses(`SELECT 'changes', 'max', 'PRAGMA' AS name, 'COLLATE', 'NOCASE', 'IS (?)', "max"(a)`).uses).toEqual([]);
});

it('finds debt in SQL constants, concatenated strings and template branches, not TS comments', () => {
  expect(sourceUses('src/core/example.ts', [
    '// "PRAGMA foreign_keys"',
    'const from = "SELECT changes" + "()";',
    'const q = `DELETE FROM ${from} ${old ? "WHERE rowid = ?" : ""}`;',
  ].join('\n')).map(({ key, line }) => [key.split(' | ')[1], line])).toEqual([
    ['changes()', 2], ['changes()', 3], ['rowid', 3], ['changes()', 3],
  ]);
});

it('detects constructs split across static template fragments and conditional branches', () => {
  const uses = sourceUses('src/core/example.ts', [
    'const q = `INSERT ${ignore ? "OR IGNORE" : ""} INTO t VALUES (1)`;',
    'const p = `SELECT ${old ? "chan" : "sum"}${old ? "ges" : ""}()`;',
    'const safe = `SELECT \'${debug ? "changes()" : "rowid"}\'`;',
  ].join('\n'));
  expect(uses.map(({ key, line }) => [key.split(' | ')[1], line])).toEqual([['INSERT OR', 1], ['changes()', 2]]);
});

it('resolves same-file const fragments at the interpolation site and respects shadowing', () => {
  const uses = sourceUses('src/core/example.ts', [
    'const conflict = "OR IGNORE";',
    'const alias = (conflict);',
    '{ const conflict = ""; const safe = `INSERT ${conflict} INTO t VALUES (1)`; }',
    'const q = `INSERT ${alias} INTO t VALUES (1)`;',
    'const safe = `SELECT \'${alias}\'`;',
  ].join('\n'));
  expect(uses.map(({ key, line }) => [key.split(' | ')[1], line])).toEqual([['INSERT OR', 4]]);
});

it('resolves const fragments through runtime-transparent TypeScript wrappers', () => {
  const uses = sourceUses('src/core/example.ts', [
    'const conflict = "OR IGNORE" as const;',
    'const alias = (<string>(conflict satisfies string))!;',
    'const q = `INSERT ${conflict} INTO t VALUES (1)`;',
    'const p = `INSERT ${alias} INTO t VALUES (1)`;',
    'const safe = `SELECT \'${alias}\'`;',
    'const dynamic = `INSERT ${input as string} INTO t VALUES (1)`;',
  ].join('\n'));
  expect(uses.map(({ key, line }) => [key.split(' | ')[1], line])).toEqual([
    ['INSERT OR', 3], ['INSERT OR', 4], ['unresolved SQL interpolation', 6],
  ]);
});

it('reports unresolved interpolations in transaction statements', () => {
  const uses = sourceUses('src/core/example.ts', [
    'store.exec(`BEGIN ${mode} TRANSACTION`);',
    'store.exec(`SAVEPOINT ${name}`);',
    'store.exec(`ROLLBACK TO ${name}`);',
    'store.exec(`RELEASE ${name}`);',
    'store.exec(`COMMIT TRANSACTION ${suffix}`);',
    'store.exec(`END TRANSACTION ${suffix}`);',
    'store.exec(`END ${keyword}`);',
    'store.exec(`/* done */ END ${keyword}; -- done`);',
    'const note = `with ${name} attached`;',
    'const label = `End ${name} of report`;',
  ].join('\n'));
  expect(uses.map(({ key, line }) => [key.split(' | ')[1], line])).toEqual(
    [1, 2, 3, 4, 5, 6, 7, 8].map((line) => ['unresolved SQL interpolation', line]),
  );
});

it('reports unresolved SQL interpolations, not opaque non-SQL templates', () => {
  const uses = sourceUses('src/core/example.ts', [
    'import { conflict } from "./fragments.js";',
    'const q = `/* write */ INSERT ${conflict} INTO t VALUES (1)`;',
    'const p = `SELECT * FROM ${tables()} WHERE id = ?`;',
    'function query(conflict: string) { return `INSERT ${conflict} INTO t VALUES (1)`; }',
    'let clause = ""; const r = `SELECT 1 ${clause}`;',
    'const cyclic = cyclic; const s = `SELECT ${cyclic}`;',
    'const note = `with ${conflict} attached`;',
    'const ok = `SELECT ${debug ? "1" : "2"}`;',
    'const partial = `INSERT ${debug ? "OR IGNORE" : conflict} INTO t VALUES (1)`;',
  ].join('\n'));
  expect(uses.map(({ key, line }) => [key.split(' | ')[1], line])).toEqual([
    ...[2, 3, 4, 5, 6].map((line) => ['unresolved SQL interpolation', line]),
    ['INSERT OR', 9], ['unresolved SQL interpolation', 9],
  ]);
  const changed = sourceUses('src/core/example.ts', 'const q = `INSERT ${other} INTO t VALUES (1)`;');
  expect(changed[0].key).not.toBe(uses[0].key);
});

it('does not transfer an allowance to another file or statement, or allow more copies', () => {
  const [a] = sourceUses('src/a.ts', 'const q = "SELECT rowid FROM a"');
  const [b] = sourceUses('src/b.ts', 'const q = "SELECT rowid FROM a"');
  const [c] = sourceUses('src/a.ts', 'const q = "SELECT rowid FROM b"');
  const allowed = { [a.key]: 1 };
  expect(excess({ [a.key]: 2, [b.key]: 1, [c.key]: 1 }, allowed)).toHaveLength(3);
  expect(excess({}, allowed)).toEqual([]);
});

it('caps SQL debt at the checked-in allowlist and requires unused entries to be removed', { timeout: 65_000 }, () => {
  const allowed = JSON.parse(readFileSync(resolve(root, path), 'utf8'));
  const { counts, locations } = inventory(root);
  expect(excess(counts, allowed).map((key) => `${locations[key].join(', ')}: ${key}`), 'new SQLite-only SQL').toEqual([]);
  expect(excess(allowed, counts), 'remove or lower unused allowances').toEqual([]);

  const baseline = baseAllowlist(root, process.env, path, allowed);
  if (baseline !== undefined) expect(excess(allowed, baseline), 'the allowlist may only shrink').toEqual([]);
});

it('requires the exact PR base even in a depth-one checkout', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'sql-dialect-base-'));
  const remote = resolve(dir, 'remote');
  const clone = resolve(dir, 'clone');
  const event = resolve(dir, 'event.json');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  const commit = (message) => git(remote, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--no-gpg-sign', '-qam', message, '--allow-empty');
  const baseline = (sha, allowed) => {
    writeFileSync(event, JSON.stringify({ pull_request: { base: { sha } } }));
    return baseAllowlist(clone, { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: event }, 'allow.json', allowed);
  };
  try {
    git(dir, 'init', '-qb', 'main', remote);
    commit('before allowlist');
    const before = git(remote, 'rev-parse', 'HEAD');
    writeFileSync(resolve(remote, 'allow.json'), '{"old":1}');
    git(remote, 'add', 'allow.json');
    commit('base allowlist');
    const base = git(remote, 'rev-parse', 'HEAD');
    writeFileSync(resolve(remote, 'allow.json'), '{"old":1,"new":1}');
    commit('new debt');
    git(dir, 'clone', '-q', '--depth=1', `file://${remote}`, clone);
    expect(() => git(clone, 'cat-file', '-e', base)).toThrow();
    const allowed = { old: 1, new: 1 };
    expect(excess(allowed, baseline(base, allowed))).toEqual(['new']);
    expect(baseline(before)).toBeUndefined();
    expect(() => baseline('f'.repeat(40))).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

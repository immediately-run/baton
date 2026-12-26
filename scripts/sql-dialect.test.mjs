// B-278: this source gate runs in npm test's Node project. The host adapters and historical
// migrations are included, rather than giving whole files an exemption for intentional SQL.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { checkBaseline } from './lib/checkBaseline.mjs';
import { dialectUses, excess, inventory, sourceUses } from './lib/sql-dialect.mjs';

const root = resolve(import.meta.dirname, '..');
const path = 'scripts/sql-dialect-allowlist.json';

function baseAllowlist(cwd, env, file = path, allowed = {}) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 }).trim();
  const base = checkBaseline(cwd, env, { pushParentFallback: true });
  if (base === undefined) return undefined;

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
  return baseline;
}

it('detects the eight SQLite constructs, including nested scalar MAX and quoted rowid', () => {
  expect(dialectUses(`insert /* x */ or ignore into t select
    LAST_INSERT_ROWID(), changes (), t."rowid", MAX(f(a,b), (SELECT 1)), a IS /* x */ ?, b COLLATE NOCASE;
    PRAGMA foreign_keys = ON`).uses).toEqual([
    'INSERT OR', 'last_insert_rowid()', 'changes()', 'rowid', 'scalar MAX', 'IS ?', 'COLLATE NOCASE', 'PRAGMA',
  ]);
});

it('allows a table rebuild\'s two pragmas in a migration, and no other pragma or place (B-328)', () => {
  const rebuild = 'PRAGMA defer_foreign_keys = ON;\nPRAGMA "legacy_alter_table" = ON;\nALTER TABLE t_0 RENAME TO t;\nPRAGMA defer_foreign_keys = OFF;';
  const kinds = (path, sql) => sourceUses(path, sql).map(({ key }) => key.split(' | ')[1]);
  expect(kinds('src/migrations/0999_rebuild.sql', rebuild)).toEqual([]);
  expect(kinds('src/migrations/0999_rebuild.sql', `${rebuild}\nPRAGMA foreign_keys = OFF;`)).toEqual(['PRAGMA']);
  expect(kinds('src/core/example.ts', 'const q = "PRAGMA defer_foreign_keys = ON"')).toEqual(['PRAGMA']);
  expect(kinds('src/migrations/nested/0999.sql', rebuild)).toEqual(['PRAGMA', 'PRAGMA', 'PRAGMA']);
  expect(dialectUses(rebuild).uses).toEqual(['PRAGMA', 'PRAGMA', 'PRAGMA']);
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

it('caps SQL debt at the checked-in allowlist and requires unused entries to be removed', { timeout: 130_000 }, () => {
  const allowed = JSON.parse(readFileSync(resolve(root, path), 'utf8'));
  const { counts, locations } = inventory(root);
  expect(excess(counts, allowed).map((key) => `${locations[key].join(', ')}: ${key}`), 'new SQLite-only SQL').toEqual([]);
  expect(excess(allowed, counts), 'remove or lower unused allowances').toEqual([]);

  const baseline = baseAllowlist(root, process.env, path, allowed);
  if (baseline !== undefined) expect(excess(allowed, baseline), 'the allowlist may only shrink').toEqual([]);
});

it.each([
  ['depth-one single-branch clone', '--depth=1', '--single-branch'],
  ['depth-one clone with both tips but no common ancestor yet', '--depth=1', '--no-single-branch'],
  ['offline depth-two clone with the fork available', '--depth=2', '--no-single-branch'],
])('checks inherited SQL allowances and rejects branch increases: %s', (_label, depth, scope) => {
  const dir = mkdtempSync(resolve(tmpdir(), 'sql-dialect-merge-base-'));
  const remote = resolve(dir, 'remote');
  const clone = resolve(dir, 'clone');
  const file = 'allow.json';
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  try {
    git(dir, 'init', '-qb', 'main', remote);
    git(remote, 'commit', '-qm', 'Initial commit', '--allow-empty');
    writeFileSync(resolve(remote, file), '{"old":2}');
    git(remote, 'add', file);
    git(remote, 'commit', '-qm', 'Original ceiling');
    git(remote, 'branch', 'topic');
    writeFileSync(resolve(remote, file), '{"old":1}');
    git(remote, 'commit', '-qam', 'Lower the ceiling on main');
    git(remote, 'switch', '-q', 'topic');
    git(remote, 'commit', '-qm', 'Unrelated branch change', '--allow-empty');
    git(dir, 'clone', '-q', depth, scope, '-b', 'topic', `file://${remote}`, clone);
    expect(git(clone, 'rev-parse', '--is-shallow-repository')).toBe('true');
    if (depth === '--depth=2') {
      expect(git(clone, 'merge-base', 'HEAD', 'origin/main')).toBe(git(remote, 'rev-parse', 'main^'));
      git(clone, 'remote', 'set-url', 'origin', `file://${resolve(dir, 'missing')}`);
    }

    const increases = () => {
      const allowed = JSON.parse(readFileSync(resolve(clone, file), 'utf8'));
      return excess(allowed, baseAllowlist(clone, {}, file, allowed));
    };
    expect(increases()).toEqual([]);
    writeFileSync(resolve(clone, file), '{"old":3}');
    git(clone, 'commit', '-qam', 'Raise the ceiling on the topic');
    expect(increases()).toEqual(['old']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('rejects a SQL allowance increase when shallow history hides the newer fork', () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'sql-dialect-shallow-fork-'));
  const remote = resolve(dir, 'remote');
  const clone = resolve(dir, 'clone');
  const file = 'allow.json';
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  const empty = (message) => git(remote, 'commit', '-qm', message, '--allow-empty');
  try {
    git(dir, 'init', '-qb', 'main', remote);
    writeFileSync(resolve(remote, file), '{"old":2}');
    git(remote, 'add', file);
    empty('Original ceiling');
    const older = git(remote, 'rev-parse', 'HEAD');
    writeFileSync(resolve(remote, file), '{"old":1}');
    git(remote, 'commit', '-qam', 'Lower the ceiling at the fork');
    const fork = git(remote, 'rev-parse', 'HEAD');
    git(remote, 'branch', 'topic');

    // Both side merges expose the older commit at depth three, while the
    // two longer first-parent paths to the actual fork are cut short.
    for (const branch of ['main', 'topic']) {
      git(remote, 'switch', '-qc', `${branch}-side`, older);
      empty(`${branch} side change`);
      git(remote, 'switch', '-q', branch);
      empty(`${branch} first change`);
      empty(`${branch} second change`);
      git(remote, 'merge', '-q', '--no-edit', `${branch}-side`);
      git(remote, 'branch', '-d', `${branch}-side`);
    }
    git(dir, 'clone', '-q', '--depth=3', '--no-single-branch', '-b', 'topic', `file://${remote}`, clone);
    expect(git(remote, 'merge-base', 'main', 'topic')).toBe(fork);
    expect(git(clone, 'merge-base', 'HEAD', 'origin/main')).toBe(older);

    writeFileSync(resolve(clone, file), '{"old":2}');
    git(clone, 'commit', '-qam', 'Raise the ceiling on the topic');
    const allowed = JSON.parse(readFileSync(resolve(clone, file), 'utf8'));
    expect(excess(allowed, baseAllowlist(clone, {}, file, allowed))).toEqual(['old']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each(['pull_request', 'push'])('requires the exact %s event base even in a depth-one checkout', (eventName) => {
  const dir = mkdtempSync(resolve(tmpdir(), 'sql-dialect-base-'));
  const remote = resolve(dir, 'remote');
  const clone = resolve(dir, 'clone');
  const event = resolve(dir, 'event.json');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  const commit = (message) => git(remote, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--no-gpg-sign', '-qam', message, '--allow-empty');
  const baseline = (sha, allowed) => {
    writeFileSync(event, JSON.stringify({ before: sha, pull_request: { base: { sha } } }));
    return baseAllowlist(clone, { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: eventName, GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_PATH: event }, 'allow.json', allowed);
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
    if (eventName === 'pull_request') expect(() => baseline('f'.repeat(40))).toThrow();
    else expect(baseline('f'.repeat(40))).toEqual({ old: 1 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each(['main', 'topic'])('pins a depth-one push to %s even after origin/main moves', (branch) => {
  const dir = mkdtempSync(resolve(tmpdir(), 'sql-dialect-push-'));
  const remote = resolve(dir, 'remote');
  const clone = resolve(dir, 'clone');
  const event = resolve(dir, 'event.json');
  const file = 'allow.json';
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  const commit = (message) => git(remote, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--no-gpg-sign', '-qam', message, '--allow-empty');
  const env = { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_REF: `refs/heads/${branch}`, GITHUB_EVENT_PATH: event };
  const baseline = (before) => {
    writeFileSync(event, JSON.stringify({ before, ref: env.GITHUB_REF }));
    return baseAllowlist(clone, env, file);
  };
  try {
    git(dir, 'init', '-qb', 'main', remote);
    writeFileSync(resolve(remote, file), '{"old":2}');
    git(remote, 'add', file);
    commit('Before the push');
    const before = git(remote, 'rev-parse', 'HEAD');
    writeFileSync(resolve(remote, file), '{"old":1}');
    commit('First commit of the push');
    const parent = git(remote, 'rev-parse', 'HEAD');
    commit('Last commit of the push');
    const pushed = git(remote, 'rev-parse', 'HEAD');
    writeFileSync(resolve(remote, file), '{}');
    commit('Main removes the allowance later');

    git(dir, 'clone', '-q', '--depth=1', `file://${remote}`, clone);
    git(clone, 'fetch', '-q', '--depth=1', 'origin', pushed);
    git(clone, 'switch', '-q', '--detach', pushed);
    expect(git(clone, 'rev-parse', '--is-shallow-repository')).toBe('true');
    expect(git(clone, 'show', `origin/main:${file}`)).toBe('{}');
    expect(() => git(clone, 'cat-file', '-e', before)).toThrow();
    expect(baseline(before)).toEqual({ old: 2 });
    expect(() => git(clone, 'cat-file', '-e', parent)).toThrow();
    expect(baseline('0'.repeat(40))).toEqual({ old: 1 });
    expect(baseline('not a SHA')).toEqual({ old: 1 });
    git(clone, 'switch', '-q', '--detach', before);
    expect(baseline(undefined)).toBeUndefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

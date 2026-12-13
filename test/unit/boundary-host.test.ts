// boundary-host.test.ts — R-BTN-55, G-BTN-56: a check, not a convention. Nothing under
// src/core/ names the Cloudflare platform — no `cloudflare:*` import, no Durable Object type,
// no `ctx` — so the same core runs on the local host; and the local host imports none of it.
import { describe, it, expect, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { GitRepo } from '../lib/gitRepo';
import { scenarioSource, scannerSample } from '../lib/scenarioSource';
import { ALLOWLIST, baseWriteBudget, budgetIncreases, type WriteBudget } from '../lib/scenarioSqlBudget';

const ROOT = resolve(import.meta.dirname, '../..');

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|mjs|js)$/.test(e.name) ? [join(dir, e.name)] : []));
}

/** `src` with comments removed, so prose about the platform does not count. */
const code = (p: string) => readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const PLATFORM = [
  /['"]cloudflare:[a-z]+['"]/,
  /\bctx\b/,
  /\bDurableObject[A-Za-z]*\b/,
  /\bSqlStorage[A-Za-z]*\b/,
  /\bExportedHandler\b/,
  /\bwaitUntil\s*\(/,
  /from\s+['"]\.\.?\/(\.\.\/)*(cloudflare|local)\b/,
];

const PUBLIC_TENANT_NAMES: Record<string, string[]> = {
  'actions.ts': ['admin.tenant', '/v1/admin/tenant'],
  'reads/tenant.ts': ['admin.tenant'],
  'reads/index.ts': ['./tenant'],
  'screens.ts': ['repositories', 'instances', 'resources', 'capacities', 'settings', 'state', 'sessions'].map((name) => `tenant/${name}`),
};

function namesTenantBoundary(name: string, text: string): boolean {
  const allowed = PUBLIC_TENANT_NAMES[name] ?? [];
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest);
  function visit(node: ts.Node): true | undefined {
    if (ts.isIdentifier(node) && /tenant|^idFromName$/i.test(node.text)) return true;
    if (ts.isStringLiteralLike(node) && !allowed.includes(node.text) && /tenant|^idFromName$|^\..*\/shell\//i.test(node.text)) return true;
    return ts.forEachChild(node, visit);
  }
  return visit(source) === true;
}

describe('the host boundary (R-BTN-55)', () => {
  it('the core may name public tenant screens and reads, but not the shell handshake (G-BTN-131)', () => {
    const core = join(ROOT, 'src/core');
    const hits = files(core).map((p) => relative(core, p)).filter((name) => namesTenantBoundary(name, readFileSync(join(core, name), 'utf8')));
    expect(hits).toEqual([]);
    expect(namesTenantBoundary('actions.ts', "const action = 'admin.tenant'; function run(tenant: string) {}")).toBe(true);
  });

  it('src/core/ imports nothing from Cloudflare or either host, and reads no ctx', () => {
    const hits = files(join(ROOT, 'src/core')).flatMap((p) => {
      const text = code(p);
      return PLATFORM.filter((re) => re.test(text)).map((re) => `${relative(ROOT, p)}: ${re}`);
    });
    expect(hits).toEqual([]);
  });

  it('src/local/ imports nothing from Cloudflare or src/cloudflare/', () => {
    const hits = files(join(ROOT, 'src/local')).filter((p) => /['"]cloudflare:|\/cloudflare\//.test(code(p))).map((p) => relative(ROOT, p));
    expect(hits).toEqual([]);
  });

  it('the scan sees a violation when there is one', () => {
    expect(PLATFORM.some((re) => re.test(code(join(ROOT, 'src/cloudflare/baton.ts'))))).toBe(true);
    for (const line of [`import { durableStore } from '../cloudflare/baton';`, `import { LocalHost } from '../local/host';`]) {
      expect([line, PLATFORM.some((re) => re.test(line))]).toEqual([line, true]);
    }
  });

  // §2b / R-BTN-74: the CLI's defaults are course code, exempt from the word scan (they may
  // name a `ctx` and read the forge), and core may not import them — Baton receives only results.
  it('src/defaults/ is exempt from the scan, and src/core/ imports none of it', () => {
    expect(files(join(ROOT, 'src/defaults')).length).toBeGreaterThan(0); // the exemption is real, not vacuous
    const imports = files(join(ROOT, 'src/core')).filter((p) => /from\s+['"]\.\.\/(\.\.\/)*defaults\b/.test(code(p))).map((p) => relative(ROOT, p));
    expect(imports).toEqual([]);
  });
});

describe('B-279: scenario fixture boundary', () => {
  const allowance = (): WriteBudget => JSON.parse(readFileSync(join(ROOT, ALLOWLIST), 'utf8'));

  it('only shrinks the SQL allowlist relative to the base revision', () => {
    expect(budgetIncreases(allowance(), baseWriteBudget(ROOT))).toEqual([]);
  }, 125_000); // A shallow CI checkout may need the base commit and the initial budget.

  it('recovers the base budget in a depth-one single-branch PR checkout', () => {
    const repo = new GitRepo('baton-sql-budget-', { origin: true });
    try {
      const base = { 'existing.test.ts': { 'update claims': 1 } };
      repo.write(ALLOWLIST, JSON.stringify(base));
      const baseSha = repo.commit('base budget', [ALLOWLIST]);
      repo.git('switch', '-qc', 'pr');
      repo.write(ALLOWLIST, '{}');
      repo.commit('shrink budget', [ALLOWLIST]);
      repo.git('push', '-q', 'origin', 'main', 'pr');
      const cwd = join(repo.root, 'shallow');
      const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
      repo.git('clone', '-q', '--depth=1', '--single-branch', '--branch=pr', pathToFileURL(repo.bare).href, cwd);
      expect(git('rev-parse', '--is-shallow-repository')).toBe('true');

      vi.stubEnv('GITHUB_EVENT_NAME', undefined);
      const recovery = ['fetch', 'origin', 'main:refs/remotes/origin/main'];
      expect(() => baseWriteBudget(cwd)).toThrow(`run git ${recovery.join(' ')}`);
      git(...recovery);
      expect(git('rev-parse', 'refs/remotes/origin/main')).toBe(baseSha);
      expect(baseWriteBudget(cwd)).toEqual(base);
      expect(budgetIncreases(JSON.parse(readFileSync(join(cwd, ALLOWLIST), 'utf8')), baseWriteBudget(cwd))).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
      repo.dispose();
    }
  });

  it('refuses a new file, new write, or higher count even if the working tree budgets it', () => {
    const update = 'update claims';
    // These are budget keys, not SQL source. Keep them out of the literal scan.
    const insert = ['insert', 'into claims'].join(' ');
    const remove = ['delete', 'from events'].join(' ');
    const base = { 'one.ts': { [update]: 1, [remove]: 2 } };
    expect(budgetIncreases({ 'one.ts': { [remove]: 1 } }, base)).toEqual([]);
    expect(budgetIncreases({ 'one.ts': { [update]: 2, [insert]: 1 }, 'two.ts': { [update]: 1 } }, base)).toEqual([
      'one.ts: update claims has allowance 2, base allows 1',
      `one.ts: ${insert} has allowance 1, base allows 0`,
      'two.ts: update claims has allowance 1, base allows 0',
    ]);
  });

  it('does not add raw SQL writes or per-scenario Repo/Home fixtures', () => {
    const testRoot = join(ROOT, 'test');
    // Historical schema tests, storage probes and legacy bulk seeds. Delete counts as writes
    // move to named helpers; do not add files, tables, verbs or occurrences to this list.
    const allowed = allowance();
    const violations: string[] = [];
    for (const dir of ['unit', 'integration']) for (const path of files(join(testRoot, dir))) {
      const file = relative(testRoot, path);
      const { writes, fixtures } = scenarioSource(file, readFileSync(path, 'utf8'));
      const remaining = { ...allowed[file] };
      for (const { key, line } of writes) {
        if ((remaining[key] ?? 0) <= 0) violations.push(`${file}:${line}: ${key} (use a named seeder)`);
        else remaining[key]--;
      }
      for (const line of fixtures) violations.push(`${file}:${line}: use GitRepo`);
      for (const [key, count] of Object.entries(remaining)) {
        if (count > 0) violations.push(`${file}: remove ${count} unused allowlist entries for ${key}`);
      }
      delete allowed[file];
    }
    for (const file of Object.keys(allowed)) violations.push(`${file}: remove unused allowlist entry`);
    expect(violations).toEqual([]);
  });

  it('recognizes multiline writes, CTE writes and fixture classes but not comments or regexes', () => {
    const { writes, fixtures } = scenarioSource('sample.ts', scannerSample);
    expect(writes.map(({ key }) => key)).toEqual([['insert', 'into claims'].join(' '), 'update <expression>', ['delete', 'from tickets'].join(' ')]);
    expect(fixtures).toEqual([7]);
  });

  it.each([
    ['concatenated literals', "rows('UPDATE t ' + 'SET n=1');"],
    ['constant template substitutions', 'rows(`${("UP" + "DATE")} t SET n=1`);'],
    ['a complete write in a constant substitution', 'rows(`${"UPDATE t SET n=1"}`);'],
    ['leading BOM', "rows('\\uFEFFUPDATE t SET n=1');"],
    ['BOM after a comment and SQLite whitespace', "rows('/* start */\\f\\uFEFFUPDATE\\tt SET n=1');"],
  ])('recognizes writes with %s exactly once', (_kind, source) => {
    expect(scenarioSource('sample.ts', `\n${source}`).writes).toEqual([{ key: 'update t', line: 2 }]);
  });

  it.each([
    ['rows(`${("UPDATE" as const)} t SET n=1`);', 't'],
    ['rows(`${<string>"UPDATE"} t SET n=1`);', 't'],
    ['rows(`${("UPDATE" satisfies string)!} t SET n=1`);', 't'],
    ['rows(`UPDATE t${1} SET n=1`);', 't1'],
    ['rows(`UPDATE t${0x10n} SET n=1`);', 't16'],
    ['rows(`UPDATE t${true} SET n=1`);', 'ttrue'],
    ['rows(`UPDATE t${null} SET n=1`);', 'tnull'],
  ])('folds template substitutions in %s and counts the write once', (source, table) => {
    expect(scenarioSource('sample.ts', source).writes).toEqual([{ key: `update ${table}`, line: 1 }]);
  });

  it.each([
    ['+0x10', '16'],
    ['-(0x10)', '-16'],
    ['-0', '0'],
    ['-value', '<expression>'],
    ['+(1 + 2)', '<expression>'],
    ['~1', '<expression>'],
  ])('counts a write with ${%s} once, using %s in the identifier', (expression, suffix) => {
    // Keep the sample SQL split so the outer source scan doesn't count the test itself.
    const source = ['rows(`UPDATE', ' "t${', expression, '}" SET n=1`);'].join('');
    expect(scenarioSource('sample.ts', source).writes).toEqual([{ key: `update "t${suffix}"`, line: 1 }]);
  });

  it('keeps a BOM inside an unquoted SQLite identifier', () => {
    const source = "rows('UPDATE t\\uFEFFable SET n=1');";
    expect(scenarioSource('sample.ts', source).writes).toEqual([{ key: 'update t\uFEFFable', line: 1 }]);
  });

  it('recognizes SQL comments between tokens and UPDATE aliases without counting UPSERT twice', () => {
    const source = [
      'rows(`UPDATE tickets AS t SET rank = 1`);',
      'rows(`UPDATE /* before table */ claims -- before alias\n AS "c" SET lease_until = 0`);',
      'rows(`UPDATE OR IGNORE main.tickets AS t NOT INDEXED SET rank = 1`);',
      'rows(`INSERT /* before INTO */ INTO events VALUES (1)`);',
      "rows(`INSERT INTO demo VALUES ('/* value */') ON CONFLICT DO UPDATE SET value = excluded.value`);",
      'rows(`SELECT 1 /* UPDATE tickets SET rank = 1 */`);',
    ].join('\n');
    expect(scenarioSource('sample.ts', source).writes.map(({ key }) => key)).toEqual([
      'update tickets', 'update claims', 'update or ignore main.tickets', ['insert', 'into events'].join(' '), ['insert', 'into demo'].join(' '),
    ]);
  });
});

const cliImports = (source: string, owner: string) => ts.preProcessFile(source, true, true).importedFiles
  .map((i) => i.fileName)
  .filter((i) => {
    if (!i.startsWith('.') && !isAbsolute(i)) return false;
    const target = relative(ROOT, resolve(owner, i));
    return target === 'cli' || target.startsWith('cli/');
  });

describe('the client boundary (B-280)', () => {
  it('no source file imports from cli/', () => {
    const hits = files(join(ROOT, 'src')).flatMap((p) =>
      cliImports(readFileSync(p, 'utf8'), resolve(p, '..')).map((i) => `${relative(ROOT, p)}: ${i}`));
    expect(hits).toEqual([]);
  });

  it('detects static, dynamic and re-exported CLI imports but not comments', () => {
    const source = `
      import { send } from '../../cli/baton.mjs';
      await import('../../cli/version.mjs');
      export { signHeaders } from '../../cli/sign.mjs';
      // import '../../cli/baton.mjs';
      import { send } from '../client/send.mjs';
    `;
    expect(cliImports(source, join(ROOT, 'src', 'defaults'))).toEqual([
      '../../cli/baton.mjs', '../../cli/version.mjs', '../../cli/sign.mjs',
    ]);
  });
});

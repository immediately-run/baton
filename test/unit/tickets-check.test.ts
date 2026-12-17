// tickets-check.test.ts — `baton tickets check` and its parts (B-111, BATON_SPEC R-BTN-74,
// §4.4): a repository's ticket source read as `baton repo sync` reads it, and what a sync would
// refuse found before it posts — the source's own throw (a duplicate id, an unknown `repos` name,
// an `order` that is not a number), the board post's validation (the core's `checkPayload`, a
// dependency cycle among them), a `depends_on` naming nothing here, and, for the markdown source
// behind `check.depends_line`, each body's `**Depends on:**` line against its `depends_on`. Node
// only, with real fixture repositories: an ejected `.baton/tickets.mjs` is imported by path.
import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bodyDependencies, checkPayload, dependsCycle } from '../../src/core/board';

import { checkTickets, checkTicketsMain, dependsLine } from '../../src/defaults/tickets-check';
import { sectionsExempt } from '../../src/defaults/tickets-rules';
import { filingWarnings } from '../../src/defaults/tickets-filing';
import { ruleStatuses } from '../../scripts/spec-ledger.mjs';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** A ticket file's text: frontmatter fields and a body. */
const ticket = (fm: string, body = ''): string => `---\ntitle: A ticket\n${fm}\n---\n\n${body}`;

/** A fixture repository: git, `.baton/baton.json`, and the ticket files given, `path → text`. */
function repo(files: Record<string, string>, settings: Record<string, unknown> = {}, { git = true } = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'baton-b111-'));
  dirs.push(dir);
  if (git) {
    execFileSync('git', ['init', '-q', '-b', 'main', dir], { stdio: 'ignore' });
    execFileSync('git', ['-C', dir, 'config', 'user.email', 't@t'], { stdio: 'ignore' });
    execFileSync('git', ['-C', dir, 'config', 'user.name', 't'], { stdio: 'ignore' });
  }
  mkdirSync(join(dir, '.baton'), { recursive: true });
  writeFileSync(join(dir, '.baton', 'baton.json'), JSON.stringify({ items: 'tickets', default_course: 'create-pr', repos: { docs: 'immediately-run/docs' }, ...settings }, null, 2));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  if (git) {
    execFileSync('git', ['-C', dir, 'add', '-A'], { stdio: 'ignore' });
    execFileSync('git', ['-C', dir, 'commit', '-qm', 'fixture'], { stdio: 'ignore' });
  }
  return dir;
}

/** A finding as the CLI prints it. */
const lines = (r: { findings: { path: string; message: string }[] }) => r.findings.map((f) => `${f.path}: ${f.message}`);

describe('checkTickets: a clean repository', () => {
  it('advises on proposal stubs cited by live tickets without making a finding', async () => {
    const dir = repo({
      'spec/BATON_SPEC/05-courses.md': [
        '- **R-BTN-124 (planning).** `status: specified B-13` Not built: see',
        '  [courses](../proposals/courses.md#planning).',
        '- **R-BTN-131 (standard courses).** `status: partly` The CLI ships them.',
        '  A separate option is in [the proposal](../proposals/courses.md).',
      ].join('\n'),
      'tickets/A-1.md': ticket('id: A-1', '**Spec:** R-BTN-131 and\nR-BTN-124\n\nText.'),
      'tickets/A-2.md': ticket('id: A-2', '**Spec:** R-BTN-131\n\nBody cites R-BTN-124.'),
      'tickets/A-3.md': ticket('id: A-3\nstatus: done', '**Spec:** R-BTN-124'),
    });
    const r = await checkTickets(dir);
    expect(r.findings).toEqual([]);
    expect(r.notes).toEqual(['tickets/A-1.md: R-BTN-124 is a proposal stub; see spec/proposals/courses.md']);
  });

  it('S-BTN-189: uses the Dibber store and leaves its Depends on line to Dibber', async () => {
    const dir = repo({
      'roadmap/A-1.md': ticket('id: A-1', '**Depends on:** A-2\n'),
      'roadmap/A-2.md': ticket('id: A-2'),
    });
    mkdirSync(join(dir, '.dibber'));
    writeFileSync(join(dir, '.dibber/config.json'), JSON.stringify({ store: 'roadmap', prefix: 'A' }));
    expect(await checkTickets(dir, {}, { depends_line: true })).toMatchObject({
      counts: { tickets: 2, closed: 0 }, findings: [],
    });
  });

  it('a set of tickets that depend on one another sanely has no findings', async () => {
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1'),
      'tickets/A-2.md': ticket('id: A-2\ndepends_on: [A-1]'),
      'tickets/A-3.md': ticket('id: A-3\nstatus: done'),
      'tickets/A-4.md': ticket('id: A-4\ndepends_on: [A-3]'), // a closed dependency is fine
      'tickets/README.md': 'not a ticket\n',
    });
    const r = await checkTickets(dir);
    expect(r.findings).toEqual([]);
    expect(r.counts).toEqual({ tickets: 3, closed: 1 });
  });
});

describe('checkTickets: dependencies', () => {
  it('S-BTN-189: finds a dependency present in Dibber but excluded by Baton’s reader', async () => {
    const dir = repo({
      '.dibber/config.json': JSON.stringify({ store: 'tickets', prefix: 'A' }),
      'tickets/A-1.mdx': ticket('id: A-1\nstatus: available\ndepends_on: [A-2]'),
      'tickets/nested/A-2.mdx': ticket('id: A-2\nstatus: available'),
    });
    copyFileSync(new URL('../../.baton/tickets.mjs', import.meta.url), join(dir, '.baton/tickets.mjs'));
    copyFileSync(new URL('../../package.json', import.meta.url), join(dir, 'package.json'));
    const dibber = spawnSync('npm', ['run', 'check:dibber'], { cwd: dir, encoding: 'utf8', timeout: 30_000 });
    expect(dibber.status, dibber.stdout + dibber.stderr).toBe(0);
    expect(dibber.stdout).toContain('2 tickets, no problems');
    expect(lines(await checkTickets(dir))).toEqual([
      'tickets/A-1.mdx: depends_on names A-2, which is neither live nor closed',
    ]);
  }, 35_000);

  it('S-BTN-189: finds a dependency on a ticket with a quoted YAML id omitted from the projection', async () => {
    const dir = repo({
      '.dibber/config.json': JSON.stringify({ store: 'tickets', prefix: 'A' }),
      'tickets/A-1.mdx': ticket('id: A-1\nstatus: available\ndepends_on: [A-2]'),
      'tickets/A-2.mdx': ticket('"id": A-2\nstatus: available'),
    });
    copyFileSync(new URL('../../package.json', import.meta.url), join(dir, 'package.json'));
    const dibber = spawnSync('npm', ['run', 'check:dibber'], { cwd: dir, encoding: 'utf8', timeout: 30_000 });
    expect(dibber.status, dibber.stdout + dibber.stderr).toBe(0);
    expect(dibber.stdout).toContain('2 tickets, no problems');
    expect(lines(await checkTickets(dir))).toEqual([
      'tickets/A-1.mdx: depends_on names A-2, which is neither live nor closed',
    ]);
  }, 65_000);

  it('S-BTN-189: leaves duplicate file IDs to Dibber without returning an ambiguous projection', async () => {
    const dir = repo({
      '.dibber/config.json': JSON.stringify({ store: 'tickets', prefix: 'A' }),
      'tickets/A-1.mdx': ticket('id: A-1\nstatus: available'),
      'tickets/archive/A-1.mdx': ticket('id: A-1\nstatus: done'),
    });
    copyFileSync(new URL('../../package.json', import.meta.url), join(dir, 'package.json'));
    const dibber = spawnSync('npm', ['run', 'check:dibber'], { cwd: dir, encoding: 'utf8', timeout: 30_000 });
    const output = dibber.stdout + dibber.stderr;
    expect(dibber.status, output).toBe(1);
    expect(output).toMatch(/R-DIB-4.*A-1.*already taken/);
    for (const own of [false, true]) {
      const source = join(dir, '.baton/tickets.mjs');
      if (own) copyFileSync(new URL('../../.baton/tickets.mjs', import.meta.url), source);
      const checked = await checkTickets(dir);
      expect(checked).toMatchObject({ findings: [], counts: { tickets: 0, closed: 0 } });
      expect(checked.notes).toEqual([expect.stringContaining('projection unavailable; run dibber check')]);
      if (own) {
        const { default: reader } = await import(source);
        await expect(reader.tickets({ root: dir, settings: { items: 'tickets' } })).rejects.toThrow(/id A-1 already appears/);
      }
    }
  }, 35_000);

  it('S-BTN-189: leaves duplicates to Dibber even when the readers see a different first file', async () => {
    const dir = repo({
      '.dibber/config.json': JSON.stringify({ store: 'tickets', prefix: 'A' }),
      'tickets/arc/A-1.md': ticket('id: A-1\nstatus: done'),
      'tickets/arc-2/A-1.md': ticket('id: A-1\nstatus: done'),
      'tickets/arc-3/A-1.md': ticket('id: A-1\nstatus: done'),
    });
    copyFileSync(new URL('../../package.json', import.meta.url), join(dir, 'package.json'));
    const dibber = spawnSync('npm', ['run', 'check:dibber'], { cwd: dir, encoding: 'utf8', timeout: 30_000 });
    const output = dibber.stdout + dibber.stderr;
    expect(dibber.status, output).toBe(1);
    expect(output).toMatch(/tickets\/arc-2\/A-1\.md.*R-DIB-4.*already taken by tickets\/arc\/A-1\.md/);
    expect(output).toMatch(/tickets\/arc-3\/A-1\.md.*R-DIB-4.*already taken by tickets\/arc\/A-1\.md/);
    const checked = await checkTickets(dir);
    expect(checked).toMatchObject({ findings: [], counts: { tickets: 0, closed: 0 } });
    expect(checked.notes).toEqual([expect.stringContaining('projection unavailable; run dibber check')]);
  }, 65_000);

  it('S-BTN-189: keeps a duplicate projection finding when Dibber treats one file as a page', async () => {
    const dir = repo({
      '.dibber/config.json': JSON.stringify({ store: 'tickets', prefix: 'A' }),
      'tickets/A-1.md': ticket('id: A-1\nstatus: available'),
      'tickets/archive/A-1.md': ticket('id: A-1\nstatus: done\n"page": doc'),
    });
    copyFileSync(new URL('../../package.json', import.meta.url), join(dir, 'package.json'));
    const dibber = spawnSync('npm', ['run', 'check:dibber'], { cwd: dir, encoding: 'utf8', timeout: 30_000 });
    expect(dibber.status, dibber.stdout + dibber.stderr).toBe(0);
    expect(dibber.stdout).toContain('1 ticket, no problems');
    expect(lines(await checkTickets(dir))).toEqual([
      'tickets: archive/A-1.md: id A-1 already appears in A-1.md',
    ]);
  }, 65_000);

  it('S-BTN-189: Dibber checks the store graph; Baton checks qualified ids and leg waits', async () => {
    const dir = repo({
      'roadmap/A-1.md': ticket('id: A-1\nstatus: available\ndepends_on: [A-99, local:A-98]\nwaits_for: [A-97]'),
      'roadmap/A-2.md': ticket('id: A-2\nstatus: available\ndepends_on: [A-3]'),
      'roadmap/A-3.md': ticket('id: A-3\nstatus: available\ndepends_on: [A-2]'),
      'roadmap/A-4.md': ticket('id: A-4\nstatus: available\ndepends_on: [local:A-5]'),
      'roadmap/A-5.md': ticket('id: A-5\nstatus: available\ndepends_on: [A-4]'),
    }, { repos: { local: 'owner/home' } });
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://github.com/owner/home.git']);
    mkdirSync(join(dir, '.dibber'));
    writeFileSync(join(dir, '.dibber/config.json'), JSON.stringify({ store: 'roadmap', prefix: 'A' }));
    copyFileSync(new URL('../../package.json', import.meta.url), join(dir, 'package.json'));
    const dibber = spawnSync('npm', ['run', 'check:dibber'], { cwd: dir, encoding: 'utf8', timeout: 30_000 });
    const output = dibber.stdout + dibber.stderr;
    expect(dibber.status, output).toBe(1);
    expect(output).toMatch(/R-DIB-8.*depends_on.*A-99/);
    expect(output).toMatch(/R-DIB-8.*dependencies form a cycle: A-2/);
    expect(output).not.toMatch(/R-DIB-8.*(?:A-98|A-97|cycle: A-4)/);
    expect(lines(await checkTickets(dir))).toEqual([
      'roadmap/A-4.md: a dependency cycle: A-4 → A-5 → A-4',
      'roadmap/A-1.md: depends_on names local:A-98, which is neither live nor closed',
      'roadmap/A-1.md: waits_for names A-97, which is neither live nor closed',
    ]);
  }, 35_000);

  it('S-BTN-189: the required npm ticket check rejects a ticket that only Dibber finds invalid', async () => {
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1\nstatus: available\nunrecognised: true'),
      'tickets/item.schema.json': JSON.stringify({ type: 'object', properties: { id: {}, title: {}, status: {} }, additionalProperties: false }),
    });
    mkdirSync(join(dir, '.dibber'));
    writeFileSync(join(dir, '.dibber/config.json'), JSON.stringify({ store: 'tickets', prefix: 'A' }));
    copyFileSync(new URL('../../package.json', import.meta.url), join(dir, 'package.json'));
    symlinkSync(fileURLToPath(new URL('../../cli', import.meta.url)), join(dir, 'cli'), 'dir');
    symlinkSync(fileURLToPath(new URL('../../scripts', import.meta.url)), join(dir, 'scripts'), 'dir');
    expect(lines(await checkTickets(dir))).toEqual([]);
    const check = () => spawnSync('npm', ['run', 'check:tickets'], { cwd: dir, encoding: 'utf8', timeout: 30_000 });
    const invalid = check();
    expect(invalid.status, invalid.stdout + invalid.stderr).toBe(1);
    expect(invalid.stdout + invalid.stderr).toMatch(/R-DIB-3.*unrecognised/);
    writeFileSync(join(dir, 'tickets/A-1.md'), ticket('id: A-1\nstatus: available'));
    const valid = check();
    expect(valid.status, valid.stdout + valid.stderr).toBe(0);
  }, 65_000);

  it('S-BTN-189: checks a custom projection using its own store even if Dibber is configured', async () => {
    const dir = repo({
      '.dibber/config.json': JSON.stringify({ store: 'dibber-tickets', prefix: 'A' }),
      '.baton/tickets.mjs': `export default { tickets({settings}) {
        if (settings.items !== 'roadmap') throw new Error('unexpected store: ' + settings.items);
        return { tickets: [{id: 'A-1', title: 'Custom ticket', course_id: 'create-pr', requires: [], operator_only: false, expedite: false, repos: [], depends_on: ['A-99'], blocked_by: [], path: 'roadmap/A-1.md'}], closed: [] };
      } };`,
    }, { items: 'roadmap' });
    expect(lines(await checkTickets(dir))).toEqual(['roadmap/A-1.md: depends_on names A-99, which is neither live nor closed']);
  });

  it('a cycle is reported once, as its path', async () => {
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1\ndepends_on: [A-2]'),
      'tickets/A-2.md': ticket('id: A-2\ndepends_on: [A-1]'),
    });
    const r = await checkTickets(dir);
    expect(lines(r)).toEqual(['tickets/A-1.md: a dependency cycle: A-1 → A-2 → A-1']);
  });

  it('a longer cycle is reported once too, and a diamond is not a cycle', async () => {
    const cycle = repo({
      'tickets/A-1.md': ticket('id: A-1\ndepends_on: [A-2]'),
      'tickets/A-2.md': ticket('id: A-2\ndepends_on: [A-3]'),
      'tickets/A-3.md': ticket('id: A-3\ndepends_on: [A-1]'),
    });
    expect(lines(await checkTickets(cycle))).toEqual(['tickets/A-1.md: a dependency cycle: A-1 → A-2 → A-3 → A-1']);
    const diamond = repo({
      'tickets/A-1.md': ticket('id: A-1'),
      'tickets/A-2.md': ticket('id: A-2\ndepends_on: [A-1]'),
      'tickets/A-3.md': ticket('id: A-3\ndepends_on: [A-1]'),
      'tickets/A-4.md': ticket('id: A-4\ndepends_on: [A-2, A-3]'),
    });
    expect((await checkTickets(diamond)).findings).toEqual([]);
  });

  it('a self-dependency is a cycle of one: A-1 → A-1', async () => {
    const dir = repo({ 'tickets/A-1.md': ticket('id: A-1\ndepends_on: [A-1]') });
    expect(lines(await checkTickets(dir))).toEqual(['tickets/A-1.md: a dependency cycle: A-1 → A-1']);
  });

  it('a dependency a closed ticket takes part in is no cycle: it left the board', async () => {
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1\ndepends_on: [A-2]'),
      'tickets/A-2.md': ticket('id: A-2\nstatus: done\ndepends_on: [A-1]'),
    });
    // A-2 is closed, so the cycle is not in the live graph; the board sees the same.
    expect((await checkTickets(dir)).findings).toEqual([]);
  });

  it('a depends_on naming no ticket here is reported against its file', async () => {
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1\ndepends_on: [A-9]'),
      'tickets/A-2.md': ticket('id: A-2'),
    });
    expect(lines(await checkTickets(dir))).toEqual(['tickets/A-1.md: depends_on names A-9, which is neither live nor closed']);
  });

  it('a parent is not a dependency: a parent loop is not the check’s to refuse', async () => {
    // The markdown source makes a parent its children's `blocked_by`, never their `depends_on`.
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1\nparent: A-2'),
      'tickets/A-2.md': ticket('id: A-2\nparent: A-1'),
    });
    expect((await checkTickets(dir)).findings).toEqual([]);
  });
});

describe('checkTickets: the source’s own refusals', () => {
  it('a duplicate id is one finding, carrying the sync’s own message', async () => {
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1'),
      'tickets/A-1-copy.md': ticket('id: A-1'),
    });
    const r = await checkTickets(dir);
    // The markdown source names the folder's files as `readBoard` reads them, the sync's own
    // message verbatim (`tickets/A-1.md: id A-1 already appears in …`).
    expect(lines(r)).toEqual(['tickets: A-1.md: id A-1 already appears in A-1-copy.md']);
    expect(r.findings[0].message).toContain('id A-1 already appears in');
    expect(r.counts).toEqual({ tickets: 0, closed: 0 });
  });

  it('a repos short name with no mapping is one finding, naming the file', async () => {
    const dir = repo({ 'tickets/A-1.md': ticket('id: A-1\nrepos: [nowhere]') });
    expect(lines(await checkTickets(dir))).toEqual(['tickets: A-1.md: repos names nowhere, which the baton.json repos map does not resolve']);
  });

  it('an order that is not a number is one finding too, at the folder whose read it is', async () => {
    const dir = repo({ 'tickets/A-1.md': ticket('id: A-1\norder: soon') });
    expect(lines(await checkTickets(dir))).toEqual(['tickets: A-1.md: order "soon" is not a number']);
  });

  it('a root with no .baton/baton.json, and one whose baton.json is not JSON, throw', async () => {
    const bare = mkdtempSync(join(tmpdir(), 'baton-b111-bare-'));
    dirs.push(bare);
    await expect(checkTickets(bare)).rejects.toThrow('has no .baton/baton.json');
    const bad = repo({});
    writeFileSync(join(bad, '.baton', 'baton.json'), '{not json');
    await expect(checkTickets(bad)).rejects.toThrow('.baton/baton.json is not JSON');
    await expect(checkTicketsMain(['--repo', bad], { log: () => {} })).rejects.toThrow('.baton/baton.json is not JSON');
  });
});

describe('checkTickets: the board post’s validation, run locally', () => {
  it('S-BTN-189: reports a non-string custom source path as a board finding', async () => {
    const dir = repo({
      '.baton/tickets.mjs': `export default { tickets() {
        return { tickets: [{id: 'A-1', title: 'Custom ticket', course_id: 'create-pr', requires: [], operator_only: false, expedite: false, repos: [], depends_on: [], blocked_by: [], path: 123}], closed: [] };
      } };`,
    });
    expect(lines(await checkTickets(dir))).toEqual([
      'board: A-1.path: must be a relative path, no segment empty, . or ..',
    ]);
  });

  it('what the board refuses is a finding, at `board`, the validator naming its field', async () => {
    // An id the board's grammar refuses (a space) is the source's ticket, not the source's throw.
    const dir = repo({ 'tickets/A-1.md': ticket('id: A 1') });
    const r = await checkTickets(dir);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0].path).toBe('board');
    expect(r.findings[0].message).toMatch(/must be a local id/);
    // The same object the route validates: the payload below throws exactly as the post does.
    expect(() => checkPayload({ sha: '0'.repeat(40), parent_sha: null, observation: 1, tickets: [{ id: 'A 1', course_id: 'create-pr', path: 'tickets/A-1.md', title: 'A', requires: [], operator_only: false, expedite: false, depends_on: [], blocked_by: [], repos: [] }] })).toThrow('must be a local id');
  });

  it('and a cycle the board refuses is that one finding', async () => {
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1\ndepends_on: [A-2]'),
      'tickets/A-2.md': ticket('id: A-2\ndepends_on: [A-1]'),
    });
    const r = await checkTickets(dir);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0].message).toBe('a dependency cycle: A-1 → A-2 → A-1');
  });
});


describe('checkTickets: the markdown source’s **Depends on:** line (check.depends_line)', () => {
  const on = { check: { depends_line: true } };

  it('reads a wiki link as its ticket, and a requirement or scenario id as prose (round 4, 4-r2-0/-1)', async () => {
    // docs writes the line as a wiki link; requirement ids (R-BTN-83) and scenario ids
    // (S-BTN-62) are cited on the line too but are not this repository's dependencies.
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1\ndepends_on: [B-2]', '**Depends on:** [[B-2.mdx]] (R-BTN-83, S-BTN-62).\n'),
      'tickets/B-2.md': ticket('id: B-2'),
    }, on);
    expect((await checkTickets(dir, {}, { depends_line: true })).findings).toEqual([]);
    // The link's id is read: a link to a ticket the field omits is a finding.
    const bad = repo({
      'tickets/A-1.md': ticket('id: A-1', '**Depends on:** [[B-2.mdx]]\n'),
      'tickets/B-2.md': ticket('id: B-2'),
    }, on);
    expect((await checkTickets(bad, {}, { depends_line: true })).findings.map((x) => x.message))
      .toEqual(['**Depends on:** names B-2, which depends_on does not']);
  });

  it('a qualified dependency is one token on the line, and not this repository\'s to look for (B-113)', async () => {
    // depends_on: [baton:B-1] is no finding (the target is another repository's, resolved at the
    // claim and against its board), and the line names it whole — its local half alone is not
    // the dependency. `baton` is one of the repos map's names, as a dependency's repository is.
    const withMap = { repos: { baton: 'immediately-run/baton' } };
    const ok = repo({
      'tickets/A-1.md': ticket('id: A-1\ndepends_on: [baton:B-1, A-2]', '**Depends on:** baton:B-1 and A-2.\n'),
      'tickets/A-2.md': ticket('id: A-2'),
    }, { ...on, ...withMap });
    expect((await checkTickets(ok, {}, { depends_line: true })).findings).toEqual([]);
    const half = repo({
      'tickets/A-1.md': ticket('id: A-1\ndepends_on: [baton:B-1]', '**Depends on:** B-1.\n'),
    }, { ...on, ...withMap });
    // The line's bare `B-1` is prose (no such ticket here, 4-r2-1's rule); the disagreement is
    // still a finding — the line does not name the dependency it must.
    expect(lines(await checkTickets(half, {}, { depends_line: true }))).toEqual([
      'tickets/A-1.md: depends_on names baton:B-1, which **Depends on:** does not',
    ]);
    // A qualified id whose repository the repos map names is the comparison's; one it does not
    // name is prose (as another prefix's local id is, 4-r2-1).
    const unMapped = repo({
      'tickets/A-1.md': ticket('id: A-1', '**Depends on:** ghost:B-1 and R-FH-40.\n'),
    }, on);
    expect((await checkTickets(unMapped, {}, { depends_line: true })).findings).toEqual([]);
  });

  it('a self-qualified id — the own repository\'s, `.git` and all — is checked as a local one, and a self-qualified cycle is named (B-113 round 1)', async () => {
    // The repos map names this checkout's own repository by its origin, with the `.git` suffix
    // round 1 found unmatched: `fieldhouse:A-2` here is the local A-2 (§3.1), so a known one is
    // no finding and an unknown one is, where before every colon-bearing id skipped the check.
    const own = (files: Record<string, string>): string => {
      const dir = repo(files, { repos: {} });
      execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://github.com/immediately-run/fieldhouse.git'], { stdio: 'ignore' });
      writeFileSync(join(dir, '.baton', 'baton.json'), JSON.stringify({ items: 'tickets', default_course: 'create-pr', repos: { fieldhouse: 'immediately-run/fieldhouse.git' } }, null, 2));
      return dir;
    };
    const ok = own({
      'tickets/A-1.md': ticket('id: A-1\ndepends_on: [fieldhouse:A-2]'),
      'tickets/A-2.md': ticket('id: A-2'),
    });
    expect((await checkTickets(ok)).findings).toEqual([]);
    const unknown = own({
      'tickets/A-1.md': ticket('id: A-1\ndepends_on: [fieldhouse:A-9]'),
    });
    expect(lines(await checkTickets(unknown))).toEqual(['tickets/A-1.md: depends_on names fieldhouse:A-9, which is neither live nor closed']);
    // One edge self-qualified, one bare: the one-board cycle, named as its path.
    const loop = own({
      'tickets/A-1.md': ticket('id: A-1\ndepends_on: [fieldhouse:A-2]'),
      'tickets/A-2.md': ticket('id: A-2\ndepends_on: [A-1]'),
    });
    expect(lines(await checkTickets(loop))).toEqual(['tickets/A-1.md: a dependency cycle: A-1 → A-2 → A-1']);
  });

  it('a line naming an id depends_on does not, and depends_on naming one the line does not, are both findings', async () => {
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1\ndepends_on: [A-2]', 'Prose, with a **Depends on:** mention in it — not the line.\n\n**Depends on:** A-3, A-4\n\nMore prose.\n'),
      'tickets/A-2.md': ticket('id: A-2'),
      'tickets/A-3.md': ticket('id: A-3'),
      'tickets/A-4.md': ticket('id: A-4'),
    }, on);
    expect(lines(await checkTickets(dir, {}, { depends_line: true }))).toEqual([
      'tickets/A-1.md: **Depends on:** names A-3, which depends_on does not',
      'tickets/A-1.md: **Depends on:** names A-4, which depends_on does not',
      'tickets/A-1.md: depends_on names A-2, which **Depends on:** does not',
    ]);
  });

  it('a multi-line line is read whole, to the next blank line or **Label:** line; **Used by:** is never read', async () => {
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1\ndepends_on: [A-2, A-3, A-4]', '**Depends on:** A-2\nA-3,\nA-4\n\n**Used by:** A-5\n'),
      'tickets/A-2.md': ticket('id: A-2'),
      'tickets/A-3.md': ticket('id: A-3'),
      'tickets/A-4.md': ticket('id: A-4'),
      'tickets/A-5.md': ticket('id: A-5'),
      // A `**Label:**` line ends a line of its own, naming nothing that would leak in.
      'tickets/A-6.md': ticket('id: A-6\ndepends_on: [A-2]', '**Depends on:** A-2\n**Why:** A-7 is a different matter\n'),
      'tickets/A-7.md': ticket('id: A-7'),
      // A ticket with no such line is not compared, whatever its depends_on.
      'tickets/A-8.md': ticket('id: A-8\ndepends_on: [A-2]', 'No line here.\n'),
    }, on);
    expect(lines(await checkTickets(dir, {}, { depends_line: true }))).toEqual([]);
  });

  it('the setting is off by default: the same repository has no findings without it', async () => {
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1\ndepends_on: [A-2]', '**Depends on:** A-3\n'),
      'tickets/A-2.md': ticket('id: A-2'),
      'tickets/A-3.md': ticket('id: A-3'),
    }, on);
    expect((await checkTickets(dir)).findings).toEqual([]);
    expect((await checkTickets(dir, {}, {})).findings).toEqual([]);
    // And the command reads the setting from .baton/baton.json alone.
    const said: string[] = [];
    expect(await checkTicketsMain(['--repo', dir], { log: (l) => said.push(l) })).toBe(1);
    expect(said).toEqual([
      'tickets/A-1.md: **Depends on:** names A-3, which depends_on does not',
      'tickets/A-1.md: depends_on names A-2, which **Depends on:** does not',
      'baton tickets check: 3 ticket(s), 2 finding(s)',
    ]);
  });

  it('the ejected source is not compared, and the setting says so instead of silently doing nothing', async () => {
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1', '**Depends on:** A-9\n'),
      '.baton/tickets.mjs': `export default { async tickets() { return { tickets: [${JSON.stringify(tkt('A-1'))}], closed: [] }; } };\n`,
    }, on);
    // Round 1, 1-A-6: one note, never the markdown comparison (which would compare a file the
    // source does not read).
    const found = (await checkTickets(dir, {}, { depends_line: true })).findings;
    expect(found.map((f) => f.path)).toEqual(['.baton/tickets.mjs']);
    expect(found[0].message).toMatch(/check.depends_line is on, but this repository's tickets come from its own source/);
  });
});

/** A posted ticket the ejected sources below return, in the board's shape. */
function tkt(id: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, course_id: 'create-pr', path: `tickets/${id}.md`, title: id, requires: [], operator_only: false, expedite: false, depends_on: [], blocked_by: [], repos: [], rank: null, ...over };
}

describe('checkTickets: an ejected .baton/tickets.mjs', () => {
  it('the check runs IT, not the markdown: a source that throws is one finding with its own message', async () => {
    const dir = repo({
      // The markdown alone would be clean; the source refuses.
      'tickets/A-1.md': ticket('id: A-1'),
      '.baton/tickets.mjs': `export default { async tickets() { throw new Error('tickets/B-4.mdx: id B-4 already appears in tickets/B-4-copy.mdx'); } };\n`,
    });
    const r = await checkTickets(dir);
    // The source's own message, passed through as it came: it opens with the file it names.
    expect(r.findings).toEqual([{ path: 'tickets', message: 'tickets/B-4.mdx: id B-4 already appears in tickets/B-4-copy.mdx' }]);
  });

  it('one returning good tickets is checked as the markdown’s are: its depends_on, its cycles, no report of the folder', async () => {
    const dir = repo({
      // In the folder, unread by the ejected source: a cycle the check must not see.
      'tickets/A-1.md': ticket('id: A-1\ndepends_on: [A-2]'),
      'tickets/A-2.md': ticket('id: A-2\ndepends_on: [A-1]'),
      '.baton/tickets.mjs': `export default { async tickets(ctx) { return { tickets: [${JSON.stringify(tkt('X-1'))}, ${JSON.stringify(tkt('X-2', { depends_on: ['X-1'] }))}], closed: [${JSON.stringify({ id: 'X-3', as: 'done' })}] }; } };\n`,
    });
    const r = await checkTickets(dir);
    expect(r.findings).toEqual([]);
    expect(r.counts).toEqual({ tickets: 2, closed: 1 });
  });

  it('and its own cycle, and a dependency it names that nothing has, are findings', async () => {
    const dir = repo({
      '.baton/tickets.mjs': `export default { async tickets() { return { tickets: [${JSON.stringify(tkt('X-1', { depends_on: ['X-2', 'X-9'] }))}, ${JSON.stringify(tkt('X-2', { depends_on: ['X-1'] }))}], closed: [] }; } };\n`,
    });
    const r = await checkTickets(dir);
    expect(lines(r)).toEqual([
      'tickets/X-1.md: a dependency cycle: X-1 → X-2 → X-1',
      'tickets/X-1.md: depends_on names X-9, which is neither live nor closed',
    ]);
  });

  it('a source that default-exports no tickets(ctx) is the finding', async () => {
    const dir = repo({ '.baton/tickets.mjs': 'export default {};\n' });
    expect(lines(await checkTickets(dir))).toEqual(['.baton/tickets.mjs: .baton/tickets.mjs default-exports no tickets(ctx)']);
  });
});

describe('checkTicketsMain: exit codes, the count line, --quiet', () => {
  it('reports board-done live files without a finding (S-BTN-309)', async () => {
    const dir = repo({ 'tickets/A-1.md': ticket('id: A-1'), 'tickets/A-2.md': ticket('id: A-2') });
    const said: string[] = [];
    const boardDone = async () => new Set(['A-1']);
    expect(await checkTicketsMain(['--repo', dir], { boardDone, log: (l) => said.push(l) })).toBe(0);
    expect(said).toEqual([
      'tickets/A-1.md: A-1 is done on Baton\'s board but its file is still live (reported, not a finding)',
      'baton tickets check: 2 ticket(s), ✓ no findings',
    ]);
  });

  it('0 with a count when clean, 1 with one line per finding otherwise, 2 by throwing on a bad flag', async () => {
    const clean = repo({ 'tickets/A-1.md': ticket('id: A-1') });
    const said: string[] = [];
    expect(await checkTicketsMain(['--repo', clean], { log: (l) => said.push(l) })).toBe(0);
    expect(said).toEqual(['baton tickets check: 1 ticket(s), ✓ no findings']);
    const loop = repo({
      'tickets/A-1.md': ticket('id: A-1\ndepends_on: [A-2]'),
      'tickets/A-2.md': ticket('id: A-2\ndepends_on: [A-1]'),
    });
    said.length = 0;
    expect(await checkTicketsMain(['--repo', loop], { log: (l) => said.push(l) })).toBe(1);
    expect(said).toEqual(['tickets/A-1.md: a dependency cycle: A-1 → A-2 → A-1', 'baton tickets check: 2 ticket(s), 1 finding(s)']);
    said.length = 0;
    expect(await checkTicketsMain(['--repo', clean, '--quiet'], { log: (l) => said.push(l) })).toBe(0);
    expect(said).toEqual([]);
    await expect(checkTicketsMain(['--repo'], { log: () => {} })).rejects.toThrow('--repo needs a value');
    await expect(checkTicketsMain(['--bogus'], { log: () => {} })).rejects.toThrow('not a flag of baton tickets check');
    await expect(checkTicketsMain(['--repo', '/nonexistent/b111'], { log: () => {} })).rejects.toThrow('no such directory');
  });
});

describe('dependsLine and bodyDependencies: the line’s bounds', () => {
  it('runs to the next blank line or the next **Label:** line, joins its lines, and de-duplicates (ported from fieldhouse’s check-wiki)', () => {
    const id = /[A-Z]+-\d+/;
    expect(bodyDependencies('intro\n**Depends on:** A-1, B-2\nand A-1 again\nmore\n\n**Used by:** C-3\n', id)).toEqual(['A-1', 'B-2']);
    expect(bodyDependencies('**Depends on:** A-1\n**Label:** B-2\n', id)).toEqual(['A-1']);
    expect(bodyDependencies('**Depends on:**\nA-1\nA-2\n', id)).toEqual(['A-1', 'A-2']);
    expect(bodyDependencies('no line at all\n', id)).toBeNull();
    // Only a line that opens the paragraph is read: a mention mid-prose is not the line.
    expect(bodyDependencies('see **Depends on:** A-1\n', id)).toBeNull();
  });

  it('reads the body past the frontmatter, by the id grammar prose uses — never a bare word, never a partial id', () => {
    // A whole token only: `R-BTN-83` is never `BTN-83`; a dotted sub-id (`B-4.1`) is not its
    // parent `B-4` (2-r0-1); and a sentence-final full stop is punctuation, not part of the id
    // (3-r1-1 — this repository's own B-38 writes `R3-1254.`).
    expect(dependsLine('**Depends on:** R-BTN-83, B-4.1, see B-2.\n')).toEqual(['R-BTN-83', 'B-2']);
    // A letter-suffixed id is an id (docs' R3-277c, R3-633d — round 5, 5-r3-1).
    expect(dependsLine('**Depends on:** R3-277c, R3-633d\n')).toEqual(['R3-277c', 'R3-633d']);
    const file = '---\nid: B-111\ntitle: A ticket with depends_on in prose\n---\n\n**Depends on:** B-1, R3-1205 and B-2.\n\n**Used by:** B-3\n';
    // The line is prose: an id-SHAPED token (`B-1`, `R3-1205`) is a dependency, and "and" is
    // not (round 1, 1-A-0: the board's `LOCAL_ID` un-anchored read `none.`, `the` and `and`).
    // A sentence-final full stop is punctuation: `B-2.` is the id `B-2` (3-r1-1).
    expect(dependsLine(file)).toEqual(['B-1', 'R3-1205', 'B-2']);
    // 'none' is the empty list, as `depends_on: []` is.
    expect(dependsLine('**Depends on:** none\n')).toEqual([]);
    // There is no separator after the marker: a first id keeps its first letter (`B-1`, never `1`).
    expect(dependsLine('**Depends on:** B-1\n')).toEqual(['B-1']);
    expect(dependsLine('---\nid: B-1\n---\n\nno line\n')).toBeNull();
    // Never the frontmatter's own keys: `depends_on: ...` is a field, not a `**Depends on:**` line.
    expect(dependsLine('---\nid: B-1\ndepends_on: [B-2]\n---\n\nprose\n')).toBeNull();
  });

  it('finds the line that opens a paragraph, not a mention of it inside prose', () => {
    expect(dependsLine('The introduction, which mentions **Depends on:** in passing.\n\n**Depends on:** A-1\n')).toEqual(['A-1']);
  });

  it('names a cycle once as its path, a self-edge as A → A, and nothing for a diamond or an unknown id', () => {
    expect(dependsCycle([{ id: 'B-1', depends_on: ['B-2'] }, { id: 'B-2', depends_on: ['B-1'] }])).toEqual(['B-1', 'B-2', 'B-1']);
    expect(dependsCycle([{ id: 'A', depends_on: ['A'] }])).toEqual(['A', 'A']);
    expect(dependsCycle([{ id: 'A', depends_on: [] }, { id: 'B', depends_on: ['A'] }, { id: 'C', depends_on: ['A'] }, { id: 'D', depends_on: ['B', 'C'] }])).toBeNull();
    // An id that is not in the graph is not an edge: naming it is the check's, not the board's.
    expect(dependsCycle([{ id: 'A', depends_on: ['Z'] }])).toBeNull();
    expect(dependsCycle([])).toBeNull();
  });

  it('finds the cycle whatever the order the tickets arrive in, and only one', () => {
    const a = { id: 'B-1', depends_on: ['B-3'] };
    const b = { id: 'B-2', depends_on: ['B-1'] };
    const c = { id: 'B-3', depends_on: ['B-2'] };
    expect(dependsCycle([c, b, a])).toEqual(dependsCycle([a, b, c]));
    expect(dependsCycle([c, b, a])).toEqual(['B-1', 'B-3', 'B-2', 'B-1']);
    // The cycle is the path from the dependency's own visit, even when the walk reached it twice.
    expect(dependsCycle([{ id: 'A', depends_on: [] }, { id: 'B', depends_on: ['C'] }, { id: 'C', depends_on: ['A', 'B'] }])).toEqual(['B', 'C', 'B']);
  });

  it('a shared, acyclic dependency is no loop: visiting a chain twice reads the same ids', () => {
    expect(dependsCycle([{ id: 'A', depends_on: ['B', 'C'] }, { id: 'B', depends_on: ['C'] }, { id: 'C', depends_on: [] }])).toBeNull();
  });
});

/** `repo`, its commit dated `day`: the day the tickets were filed, which the stale-rule report reads. */
function datedRepo(day: string, files: Record<string, string>, settings: Record<string, unknown> = {}): string {
  const before = { a: process.env.GIT_COMMITTER_DATE, b: process.env.GIT_AUTHOR_DATE };
  process.env.GIT_COMMITTER_DATE = `${day}T12:00:00Z`;
  process.env.GIT_AUTHOR_DATE = `${day}T12:00:00Z`;
  try {
    return repo(files, settings);
  } finally {
    if (before.a === undefined) delete process.env.GIT_COMMITTER_DATE; else process.env.GIT_COMMITTER_DATE = before.a;
    if (before.b === undefined) delete process.env.GIT_AUTHOR_DATE; else process.env.GIT_AUTHOR_DATE = before.b;
  }
}

/** Commit `text` to `path` in `dir`, authored and committed on `day`. */
function edit(dir: string, path: string, text: string, day: string, subject = 'an edit'): void {
  mkdirSync(join(dir, path, '..'), { recursive: true });
  writeFileSync(join(dir, path), text);
  execFileSync('git', ['-C', dir, 'add', '-A'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'commit', '-q', '-m', subject], { stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_DATE: `${day}T12:00:00Z`, GIT_COMMITTER_DATE: `${day}T12:00:00Z` } });
}

/** A `--depth 1` clone of `dir`: its boundary commit is `dir`'s head. */
function shallowClone(dir: string): string {
  const clone = mkdtempSync(join(tmpdir(), 'baton-shallow-'));
  dirs.push(clone);
  rmSync(clone, { recursive: true, force: true });
  execFileSync('git', ['clone', '-q', '--depth', '1', `file://${dir}`, clone], { stdio: 'ignore' });
  return clone;
}

const HISTORY = '## Changelog\n\n- **2026-11-01 — R-BTN-50: the ruling.** R-BTN-50 changed.\n\n- **2026-11-02 — R-BTN-50, R-BTN-33: another.** Both changed.\n\n- **2026-11-03 — R-BTN-9: a third.** Its review round cites R-BTN-50 and R-BTN-33 as evidence, which amends neither.\n\n## Retired requirements\n';

describe('checkTickets: the stale-rule report (2026-11-03)', () => {
  it('S-BTN-451: the CLI reports a fragment amendment without a canonical history, until the ticket re-reads it', async () => {
    const dir = datedRepo('2026-10-29', {
      'tickets/A-1.md': ticket('id: A-1', 'Cites R-BTN-50.\n'),
      'tickets/A-2.md': ticket('id: A-2', 'Cites R-BTN-50.\n\n## Status\n\n_2026-11-05: rules re-read: R-BTN-50._\n'),
    });
    edit(dir, 'spec/history/amendment.md', '# 2026-11-04: A dated fragment\n\nRules changed: R-BTN-50.\n', '2026-11-04');
    const out: string[] = [];
    expect(await checkTicketsMain(['--repo', dir], { log: (l) => out.push(l) })).toBe(0);
    expect(out).toEqual([
      'tickets/A-1.md: cites rules amended since it answered for them (filed 2026-10-29): R-BTN-50 (2026-11-04)',
      'baton tickets check: 1 live ticket(s) cite rules amended since they answered for them (reported, not a finding)',
      'baton tickets check: 2 ticket(s), ✓ no findings',
    ]);
    const shallow = await checkTickets(shallowClone(dir));
    expect(shallow.findings).toEqual([]);
    expect(shallow.stale).toBeUndefined();
    expect(shallow.notes?.[0]).toContain('a shallow clone — the stale-rule report is skipped');
  });

  it('S-BTN-451: a duplicated amendment counts once and a different amendment on the same day still counts', async () => {
    const amendment = '- **2026-11-04 — The ruling.**\n  Rules changed: R-BTN-50.\n';
    const dir = datedRepo('2026-10-29', {
      'spec/BATON_SPEC_HISTORY.md': amendment,
      'notes/history/first.md': `# A fragment\n\n${amendment}`,
      'notes/history/second.md': '- **2026-11-04 — R-BTN-50: Another ruling.**\n',
      'notes/history/ignored.txt': '- **2026-11-04 — R-BTN-50: Not Markdown.**\n',
      'spec/history/ignored.md': '- **2026-11-04 — R-BTN-50: Not the configured folder.**\n',
      'tickets/A-1.md': ticket('id: A-1', 'Cites R-BTN-50.\n'),
    }, { check: { rules: { fragments: 'notes/history' } } });
    const out: string[] = [];
    expect(await checkTicketsMain(['--repo', dir], { log: (l) => out.push(l) })).toBe(0);
    expect(out[0]).toBe('tickets/A-1.md: cites rules amended since it answered for them (filed 2026-10-29): R-BTN-50 (2026-11-04, 2 entries)');
  });

  it('S-BTN-451: the report reads the recorded B-57 amendment', async () => {
    const dir = datedRepo('2026-12-01', {
      'spec/history/B-57.md': readFileSync(new URL('../../spec/history/B-57.md', import.meta.url), 'utf8'),
      'tickets/A-1.md': ticket('id: A-1', 'Cites R-BTN-163.\n'),
    });
    const out: string[] = [];
    expect(await checkTicketsMain(['--repo', dir], { log: (l) => out.push(l) })).toBe(0);
    expect(out[0]).toContain('R-BTN-163 (2026-12-13)');
  });

  it('S-BTN-451: B-567 flags tickets citing the override rule as well as the shared routes rule', async () => {
    const dir = datedRepo('2026-12-01', {
      'spec/history/B-567.md': readFileSync(new URL('../../spec/history/B-567.md', import.meta.url), 'utf8'),
      'tickets/A-1.md': ticket('id: A-1', 'Cites R-BTN-12.\n'),
      'tickets/A-2.md': ticket('id: A-2', 'Cites R-BTN-129.\n'),
    });
    const out: string[] = [];
    expect(await checkTicketsMain(['--repo', dir], { log: (l) => out.push(l) })).toBe(0);
    expect(out).toEqual([
      'tickets/A-1.md: cites rules amended since it answered for them (filed 2026-12-01): R-BTN-12 (2026-12-10)',
      'tickets/A-2.md: cites rules amended since it answered for them (filed 2026-12-01): R-BTN-129 (2026-12-10)',
      'baton tickets check: 2 live ticket(s) cite rules amended since they answered for them (reported, not a finding)',
      'baton tickets check: 2 ticket(s), ✓ no findings',
    ]);
  });

  it('S-BTN-451: a regular file at the fragment-folder path does not hide canonical amendments', async () => {
    const dir = datedRepo('2026-10-29', {
      'spec/BATON_SPEC_HISTORY.md': HISTORY,
      'notes/history': 'This is not a directory.',
      'tickets/A-1.md': ticket('id: A-1', 'Cites R-BTN-9.\n'),
    }, { check: { rules: { fragments: 'notes/history' } } });
    const out: string[] = [];
    expect(await checkTicketsMain(['--repo', dir], { log: (l) => out.push(l) })).toBe(0);
    expect(out[0]).toContain('R-BTN-9 (2026-11-03)');
  });

  it('a live ticket citing a rule amended after it was filed is reported, never a finding; a closed one, or one that cites nothing amended, is not', async () => {
    const dir = datedRepo('2026-10-29', {
      'spec/BATON_SPEC_HISTORY.md': HISTORY,
      'tickets/A-1.md': ticket('id: A-1', 'The core reads `prs` (R-BTN-50, R-BTN-33).\n'),
      'tickets/A-2.md': ticket('id: A-2', 'Cites R-BTN-7 alone.\n'),
      'tickets/A-3.md': ticket('id: A-3\nstatus: done', 'Cites R-BTN-50.\n'),
    });
    const r = await checkTickets(dir);
    expect(r.findings).toEqual([]);
    expect(r.stale?.map((s) => [s.path, s.since, s.rules.map((x) => `${x.id}@${x.date}`)])).toEqual([
      ['tickets/A-1.md', '2026-10-29', ['R-BTN-33@2026-11-02', 'R-BTN-50@2026-11-01', 'R-BTN-50@2026-11-02']],
    ]);
    const out: string[] = [];
    expect(await checkTicketsMain(['--repo', dir], { log: (l) => out.push(l) })).toBe(0);
    expect(out).toEqual([
      'tickets/A-1.md: cites rules amended since it answered for them (filed 2026-10-29): R-BTN-33 (2026-11-02), R-BTN-50 (2026-11-02, 2 entries)',
      'baton tickets check: 1 live ticket(s) cite rules amended since they answered for them (reported, not a finding)',
      'baton tickets check: 2 ticket(s), ✓ no findings',
    ]);
    // --quiet keeps stdout for the exit code, the report included.
    const quiet: string[] = [];
    expect(await checkTicketsMain(['--repo', dir, '--quiet'], { log: (l) => quiet.push(l) })).toBe(0);
    expect(quiet).toEqual([]);
  });

  it('a later edit of the ticket — a spec PR’s note, a strike — clears nothing; only a re-read note naming the rule does', async () => {
    const dir = datedRepo('2026-10-29', { 'spec/BATON_SPEC_HISTORY.md': HISTORY, 'tickets/A-1.md': ticket('id: A-1', 'The core reads `prs` (R-BTN-50, R-BTN-33).\n') });
    edit(dir, 'tickets/A-1.md', ticket('id: A-1', 'The core reads ~~`prs`~~ (R-BTN-50, R-BTN-33).\n\n_(2026-11-05: struck by a spec PR.)_\n'), '2026-11-05', 'spec: strike what R-BTN-50 contradicts');
    expect((await checkTickets(dir)).stale?.map((s) => [s.since, s.rules.map((x) => x.id)])).toEqual([['2026-10-29', ['R-BTN-33', 'R-BTN-50', 'R-BTN-50']]]);
    edit(dir, 'tickets/A-1.md', ticket('id: A-1', 'The core reads ~~`prs`~~ (R-BTN-50, R-BTN-33).\n\n_(2026-11-05: rules re-read: R-BTN-50)_\n'), '2026-11-05', 'spec: re-read R-BTN-50 for A-1');
    expect((await checkTickets(dir)).stale?.map((s) => s.rules.map((x) => x.id))).toEqual([['R-BTN-33']]);
  });

  it('a shallow clone skips the report with one line saying so, never a finding', async () => {
    const dir = datedRepo('2026-10-29', { 'spec/BATON_SPEC_HISTORY.md': HISTORY, 'tickets/A-1.md': ticket('id: A-1', 'The core reads `prs` (R-BTN-50).\n') });
    edit(dir, 'tickets/A-2.md', ticket('id: A-2'), '2026-11-05');
    const clone = shallowClone(dir);
    const r = await checkTickets(clone);
    expect(r.findings).toEqual([]);
    expect(r.stale).toBeUndefined();
    expect(r.notes).toEqual(['baton tickets check: a shallow clone — the stale-rule report is skipped, since its dates need the whole history (`git fetch --unshallow` to read it; never a finding)']);
    const out: string[] = [];
    expect(await checkTicketsMain(['--repo', clone], { log: (l) => out.push(l) })).toBe(0);
    expect(out).toEqual([r.notes![0], 'baton tickets check: 2 ticket(s), ✓ no findings']);
  });

  it('check.rules names another history and prefix; a repository without the file has no report', async () => {
    const fh = datedRepo('2026-10-29', { 'spec/FH_HISTORY.md': HISTORY.replace(/R-BTN/g, 'R-FH'), 'tickets/A-1.md': ticket('id: A-1', 'R-FH-50 and R-BTN-50.\n') }, { check: { rules: { prefix: 'R-FH', history: 'spec/FH_HISTORY.md' } } });
    expect((await checkTickets(fh, {}, { rules: { prefix: 'R-FH', history: 'spec/FH_HISTORY.md' } })).stale?.[0].rules.map((x) => x.id)).toEqual(['R-FH-50', 'R-FH-50']);
    const none = datedRepo('2026-10-29', { 'tickets/A-1.md': ticket('id: A-1', 'R-BTN-50.\n') });
    expect(await checkTickets(none)).toEqual({ findings: [], counts: { tickets: 1, closed: 0 } });
  });
});

describe('checkTickets: Trust and Invariants after check.sections_since (2026-11-03)', () => {
  const filed = (day: string, sections: string) => `**Brief:** b\n\n${sections}\n\n## Status\n\n_filed ${day}._\n`;
  const BOTH = '### Trust\n\nno new input\n\n### Invariants\n\nR-BTN-33, kept by storing nothing';

  it('fails a ticket filed on or after the day without either heading; passes one filed before, and one with both', async () => {
    const files = {
      'tickets/A-1.md': ticket('id: A-1', filed('2026-11-02', '')),
      'tickets/A-2.md': ticket('id: A-2', filed('2026-11-03', '### Trust\n\nno new input')),
      'tickets/A-3.md': ticket('id: A-3', filed('2026-11-04', BOTH)),
      'tickets/A-4.md': ticket('id: A-4', 'no status line: dated by its first commit, 2026-11-02\n'),
      'tickets/A-5.md': ticket('id: A-5\nstatus: done', filed('2026-11-04', '')),
    };
    const dir = datedRepo('2026-11-02', files, { check: { sections_since: '2026-11-03' } });
    expect(lines(await checkTickets(dir, {}, { sections_since: '2026-11-03' }))).toEqual([
      'tickets/A-2.md: filed 2026-11-03, on or after check.sections_since (2026-11-03), and has no ### Invariants section — the rules it must not break, by id, and how the design keeps each',
    ]);
    const out: string[] = [];
    expect(await checkTicketsMain(['--repo', dir], { log: (l) => out.push(l) })).toBe(1);
    expect(out.at(-1)).toBe('baton tickets check: 4 ticket(s), 1 finding(s)');
    // Off without the setting: the same tickets pass.
    expect((await checkTickets(dir)).findings).toEqual([]);
    // A Trust missing too is its own finding.
    const both = datedRepo('2026-11-03', { 'tickets/A-1.md': ticket('id: A-1', filed('2026-11-03', '')) });
    expect(lines(await checkTickets(both, {}, { sections_since: '2026-11-03' })).map((l) => l.split(' — ')[0])).toEqual([
      'tickets/A-1.md: filed 2026-11-03, on or after check.sections_since (2026-11-03), and has no ### Trust section',
      'tickets/A-1.md: filed 2026-11-03, on or after check.sections_since (2026-11-03), and has no ### Invariants section',
    ]);
  });

  it('a ticket with no _filed line is dated by its file’s first commit — a hand filing is judged too; an uncommitted one is filed today', async () => {
    const dir = datedRepo('2026-11-03', { 'tickets/A-1.md': ticket('id: A-1', '**Brief:** filed by hand in a PR.\n') });
    edit(dir, 'tickets/A-1.md', ticket('id: A-1', '**Brief:** filed by hand in a PR, then edited.\n'), '2026-11-09');
    expect(lines(await checkTickets(dir, {}, { sections_since: '2026-11-03' })).map((l) => l.split(' — ')[0])).toEqual([
      'tickets/A-1.md: filed 2026-11-03, on or after check.sections_since (2026-11-03), and has no ### Trust section',
      'tickets/A-1.md: filed 2026-11-03, on or after check.sections_since (2026-11-03), and has no ### Invariants section',
    ]);
    // Filed by hand the day before the cutover: not judged, however late its last edit.
    const before = datedRepo('2026-11-02', { 'tickets/A-1.md': ticket('id: A-1', '**Brief:** b\n') });
    edit(before, 'tickets/A-1.md', ticket('id: A-1', '**Brief:** b, edited\n'), '2026-11-09');
    expect((await checkTickets(before, {}, { sections_since: '2026-11-03' })).findings).toEqual([]);
    // Not yet committed: filed today.
    writeFileSync(join(before, 'tickets', 'A-2.md'), ticket('id: A-2', '**Brief:** new\n'));
    expect(lines(await checkTickets(before, {}, { sections_since: '2026-11-03' }, { today: '2026-11-04' })).map((l) => l.split(' — ')[0])).toEqual([
      'tickets/A-2.md: filed 2026-11-04, on or after check.sections_since (2026-11-03), and has no ### Trust section',
      'tickets/A-2.md: filed 2026-11-04, on or after check.sections_since (2026-11-03), and has no ### Invariants section',
    ]);
  });

  it('in a shallow clone, a ticket whose first commit is the boundary is undetermined: said, never a finding, never passed silently', async () => {
    const dir = datedRepo('2026-11-04', {
      'tickets/A-1.md': ticket('id: A-1', '**Brief:** filed by hand, no sections.\n'),
      'tickets/A-2.md': ticket('id: A-2', filed('2026-11-04', '')),
      'tickets/A-3.md': ticket('id: A-3', `**Brief:** b\n\n${BOTH}\n`),
    });
    edit(dir, 'tickets/A-4.md', ticket('id: A-4', '**Brief:** after the boundary\n'), '2026-11-05');
    const clone = shallowClone(dir);
    // The clone's boundary is the 2026-11-05 commit, so A-1..A-3 are seen as added there.
    const r = await checkTickets(clone, {}, { sections_since: '2026-11-03' });
    expect(lines(r).map((l) => l.split(' — ')[0])).toEqual([
      'tickets/A-2.md: filed 2026-11-04, on or after check.sections_since (2026-11-03), and has no ### Trust section',
      'tickets/A-2.md: filed 2026-11-04, on or after check.sections_since (2026-11-03), and has no ### Invariants section',
    ]);
    // A-4's first commit is the boundary too: a depth-1 clone sees nothing older than its head.
    expect(r.notes).toEqual(['baton tickets check: 2 ticket(s) lacking ### Trust or ### Invariants, with no _filed line and a first commit this shallow clone does not show, not judged against check.sections_since (2026-11-03): A-1, A-4']);
  });

  it('round 2, finding 6: a _filed line older than the first commit git shows does not date the ticket; the later of the two does', async () => {
    // Copied from an older ticket: `_filed 2026-10-20`, committed on 2026-11-04.
    const dir = datedRepo('2026-11-04', { 'tickets/A-1.md': ticket('id: A-1', filed('2026-10-20', '')) });
    expect(lines(await checkTickets(dir, {}, { sections_since: '2026-11-03' })).map((l) => l.split(' — ')[0])).toEqual([
      'tickets/A-1.md: filed 2026-11-04, on or after check.sections_since (2026-11-03), and has no ### Trust section',
      'tickets/A-1.md: filed 2026-11-04, on or after check.sections_since (2026-11-03), and has no ### Invariants section',
    ]);
    // Truly older: committed before the cutover, so the later of the two is still before it.
    const old = datedRepo('2026-10-21', { 'tickets/A-1.md': ticket('id: A-1', filed('2026-10-20', '')) });
    expect((await checkTickets(old, {}, { sections_since: '2026-11-03' })).findings).toEqual([]);
    // A `_filed` line later than the commit wins, as it did.
    const later = datedRepo('2026-11-01', { 'tickets/A-1.md': ticket('id: A-1', filed('2026-11-05', '')) });
    expect((await checkTickets(later, {}, { sections_since: '2026-11-03' })).findings.map((f) => f.message.split(',')[0])).toEqual(['filed 2026-11-05', 'filed 2026-11-05']);
  });

  it('round 2, finding 3 (narrowed in round 3): a request ticket is not judged; a leg’s child and the tickets its legs write are', async () => {
    const files = {
      'tickets/A-1.md': ticket('id: A-1\ntags:\n  - request', '**Brief:** a sentence.\n'),
      'tickets/A-2.md': ticket('id: A-2\ntags: [request]', '**Brief:** a sentence.\n'),
      'tickets/A-3.md': ticket('id: A-3\nparent: A-1', '**Brief:** a child a leg filed.\n'),
      'tickets/A-4.md': ticket('id: A-4', '**Brief:** the work’s own ticket, which a leg wrote.\n'),
      'tickets/A-1.c1.md': ticket('id: A-1.c1\nparent: A-1\nhandles:\n  type: x\n  condition_id: 1', 'the leg’s subject and body\n'),
      'tickets/A-5.md': ticket('id: A-5\nparent: A-1\ncalled_by:\n  leg: verify\n  run: 1', 'the call’s body\n'),
    };
    const dir = datedRepo('2026-11-04', files);
    expect(lines(await checkTickets(dir, {}, { sections_since: '2026-11-03', sections_from_id: 'A-1' })).map((l) => l.split(' — ')[0])).toEqual([
      'tickets/A-3.md: A-3 is at or above check.sections_from_id (A-1) and has no `_filed YYYY-MM-DD` line in its ## Status',
      'tickets/A-3.md: filed 2026-11-04, on or after check.sections_since (2026-11-03), and has no ### Trust section',
      'tickets/A-3.md: filed 2026-11-04, on or after check.sections_since (2026-11-03), and has no ### Invariants section',
      'tickets/A-4.md: A-4 is at or above check.sections_from_id (A-1) and has no `_filed YYYY-MM-DD` line in its ## Status',
      'tickets/A-4.md: filed 2026-11-04, on or after check.sections_since (2026-11-03), and has no ### Trust section',
      'tickets/A-4.md: filed 2026-11-04, on or after check.sections_since (2026-11-03), and has no ### Invariants section',
    ]);
  });

  it('round 2, finding 2: in a depth-1 clone, a ticket at or above sections_from_id without _filed is a finding; one with it is judged by it; one below is undetermined', async () => {
    const dir = datedRepo('2026-11-02', {
      'tickets/A-5.md': ticket('id: A-5', '**Brief:** filed by hand before the cutover.\n'),
      'tickets/R3-9.md': ticket('id: R3-9', '**Brief:** a legacy id.\n'),
    }, { check: { sections_since: '2026-11-03', sections_from_id: 'A-10' } });
    edit(dir, 'tickets/A-10.md', ticket('id: A-10', '**Brief:** filed by hand after the cutover, no _filed line.\n'), '2026-11-04');
    edit(dir, 'tickets/A-11.md', ticket('id: A-11', filed('2026-11-04', '### Trust\n\nno new input')), '2026-11-04');
    edit(dir, 'tickets/A-12.md', ticket('id: A-12', filed('2026-11-04', BOTH)), '2026-11-04');
    const clone = shallowClone(dir);
    const r = await checkTickets(clone, {}, { sections_since: '2026-11-03', sections_from_id: 'A-10' });
    expect(lines(r).map((l) => l.split(' — ')[0])).toEqual([
      'tickets/A-10.md: A-10 is at or above check.sections_from_id (A-10) and has no `_filed YYYY-MM-DD` line in its ## Status',
      'tickets/A-11.md: filed 2026-11-04, on or after check.sections_since (2026-11-03), and has no ### Invariants section',
    ]);
    expect(r.notes).toEqual(['baton tickets check: 2 ticket(s) lacking ### Trust or ### Invariants, with no _filed line and a first commit this shallow clone does not show, not judged against check.sections_since (2026-11-03) — each below check.sections_from_id (A-10): A-5, R3-9']);
    // The same through the CLI's entry, as CI runs it: exit 1.
    writeFileSync(join(clone, '.baton', 'baton.json'), JSON.stringify({ items: 'tickets', default_course: 'create-pr', repos: {}, legacy_ids: ['R3-\\d+'], check: { sections_since: '2026-11-03', sections_from_id: 'A-10' } }));
    const out: string[] = [];
    expect(await checkTicketsMain(['--repo', clone], { log: (l) => out.push(l) })).toBe(1);
    expect(out.at(-1)).toBe('baton tickets check: 5 ticket(s), 2 finding(s)');
  });

  it('a sections_from_id that is no id, or set without sections_since, is the operator’s error', async () => {
    const dir = repo({ 'tickets/A-1.md': ticket('id: A-1') });
    await expect(checkTickets(dir, {}, { sections_since: '2026-11-03', sections_from_id: '176' })).rejects.toThrow('check.sections_from_id is a ticket id, <prefix>-<n> (B-176), not "176"');
    await expect(checkTickets(dir, {}, { sections_from_id: 'A-1' })).rejects.toThrow('check.sections_from_id needs check.sections_since');
  });

  it('a sections_since that is not a day is the operator’s error', async () => {
    const dir = repo({ 'tickets/A-1.md': ticket('id: A-1') }, { check: { sections_since: 'yesterday' } });
    await expect(checkTicketsMain(['--repo', dir], { log: () => {} })).rejects.toThrow('check.sections_since is a day, YYYY-MM-DD, not "yesterday"');
  });
});

describe('sectionsExempt: a page is not judged (B-482, S-BTN-43)', () => {
  it('exempts page: project as the older kind: project, and any other page', () => {
    expect(sectionsExempt({ id: 'baton', status: 'active', page: 'project' })).toBe('project');
    expect(sectionsExempt({ id: 'baton', status: 'active', kind: 'project' })).toBe('project');
    expect(sectionsExempt({ id: 'guide', status: 'active', page: 'doc' })).toBe('page');
    expect(sectionsExempt({ id: 'B-1', status: 'available' })).toBeNull();
  });
});

const { rules } = ruleStatuses([
  '- **R-BTN-183 (review input and what the merge runner merges).** `status: partly B-140 B-189`',
  '- **R-BTN-188 (the repository policy).** `status: partly B-189`',
  '- **R-BTN-184 (protected paths).** `status: specified B-141`',
].join('\n'));
const open = new Set(['B-140', 'B-141', 'B-267', 'B-45']);
const check = (text: string, facts: { id?: string; deps?: string[]; hasNeeds?: boolean } = {}) =>
  filingWarnings(text, facts.hasNeeds ?? false, { filing: { id: facts.id ?? 'B-45', declared: new Set(facts.deps), live: open, rules } });

// Relevant excerpts of B-267 as filed (cf9b85d6) and B-45 as first numbered (9469d4d3).
const merge = [
  '**Spec:** [BATON_SPEC §12.8](../spec/BATON_SPEC/12-security.md#sec-12-8) ([R-BTN-183](../spec/BATON_SPEC/12-security.md#sec-12-8) *How*: "Squash or merge at exactly `H`, with the base pinned too"; [R-BTN-188](../spec/BATON_SPEC/12-security.md#sec-12-8), the policy\'s `merge` knobs).',
  '**Depends on:** none.',
].join('\n');
const tenancy = [
  '### What to build',
  '1. **Served only at its origin** (R-BTN-135).',
  '2. **Object names and the handshake** (R-BTN-135).',
  '3. **Rate limits** (§3 as amended).',
  '4. **Refusals every client handles** (R-BTN-135).',
  '5. **A runner\'s origin** (R-BTN-137).',
  '6. **The secret sink** (R-BTN-136).',
  '7. **Forge ids** (R-BTN-138).',
  '8. **Round 5\'s additions** *(§3b fifth look)*:',
  '',
  '### Exit criteria',
  '',
  '- `npm test` and `npm run typecheck` green, with S-BTN-111 to S-BTN-114 and G-BTN-130 to',
  '  G-BTN-134 passing.',
  '- One real GitHub Actions OIDC token, from a workflow in a scratch repository, verified by id',
  '  against a local Baton.',
  '- `wrangler.toml` serves no `workers.dev` or preview URL.',
].join('\n');

describe('S-BTN-172 filing warnings', () => {
  it('finds B-267’s undeclared open B-140 from the status token, not closed or unknown tickets', () => {
    expect(check(merge, { id: 'B-267' })).toEqual([expect.stringContaining('B-140: the status of R-BTN-183')]);
    expect(check(merge, { id: 'B-267', deps: ['B-140'] })).toEqual([]);
    expect(check(merge, { id: 'B-140' })).toEqual([]);
    expect(check('An ordinary mention of B-140.')).toEqual([]);
  });

  it('finds B-45’s eight numbered items and its real credential criterion', () => {
    expect(check(tenancy)).toEqual([
      expect.stringContaining('What to build: 8 numbered items'),
      expect.stringContaining('against a local Baton.": “real GitHub Actions OIDC token”'),
    ]);
    const narrow = tenancy.replace(/^7\..*\n8\..*\n/m, '');
    expect(check(narrow, { hasNeeds: true })).toEqual([]);
    expect(check(narrow.replace('real GitHub Actions OIDC token', 'fixture token'))).toEqual([]);
  });

  it('counts top-level exit items and follows wrapped criteria but not fenced examples', () => {
    const six = '### Exit criteria\n1. First\n   - detail\n2. Second\n3. Third\n4. Fourth\n5. Fifth\n6. Sixth';
    expect(check(`${six}\n\n~~~md\n7. The owner must sign\n~~~`)).toEqual([]);
    expect(check(`${six}\n\nThe owner\nruns the query on production.`)).toEqual([
      expect.stringContaining('exit criterion "The owner runs the query on production.":'),
    ]);
    expect(check(`${six}\n7. The\n   owner must verify the live result`)).toEqual([
      expect.stringContaining('Exit criteria: 7 criteria'),
      expect.stringContaining('exit criterion "The owner must verify the live result": “The owner must”'),
    ]);
  });

  it('answers only the exact subject in this ticket and requires an unfenced reason', () => {
    const text = `${merge}\n${tenancy}`;
    expect(check(`${text}\n\n**Not needed:** B-140 — Only the spec changes.`)).toEqual(check(tenancy));
    expect(check(`${text}\n\n**Not needed:** What to build — One inseparable change.`)).toEqual([
      expect.stringContaining('B-140:'), expect.stringContaining('exit criterion "One real GitHub Actions OIDC token'),
    ]);
    expect(check(`${text}\n\n**Not needed:** exit criterion "One real GitHub Actions OIDC token, from a workflow in a scratch repository, verified by id against a local Baton." — The test uses a stub.`)).toEqual([
      expect.stringContaining('B-140:'), expect.stringContaining('What to build:'),
    ]);
    expect(check(`${text}\n\n**Not needed:** B-140 — \n~~~md\n**Not needed:** What to build — Example.\n~~~`)).toEqual(check(text));
    expect(check('**Not needed:** B-140 — R-BTN-184 is not a citation here.')).toEqual([]);
  });

  it('keeps an answer with its criterion when items are inserted, removed or reordered', () => {
    const first = '- [ ] Verify with a live token — in the test arena.';
    const second = '- Requires a person to sign off.';
    const answer = '**Not needed:** exit criterion "Verify with a live token \\u2014 in the test arena." — The test uses a fixture — not a live token.';
    const ticketWith = (...criteria: string[]) => ['### Exit criteria', ...criteria, '', answer].join('\n');
    const warning = expect.stringContaining('exit criterion "Requires a person to sign off.":');
    expect(check(ticketWith(first, second))).toEqual([warning]);
    expect(check(ticketWith(second))).toEqual([warning]);
    expect(check(ticketWith('- Run unit tests.', second, '- [x] Verify with a live\n  token — in the test arena.'))).toEqual([warning]);
    expect(check(ticketWith(first.replace('test arena', 'production arena')))).toEqual([
      expect.stringContaining('exit criterion "Verify with a live token \\u2014 in the production arena.":'),
    ]);
  });

  it('answers only the plan step that was acknowledged, even when steps share the same cue', () => {
    const preview = 'Test the live preview locally.';
    const deploy = 'Verify deployment on the live service.';
    const plan = `### What to build\n\n1. ${preview}\n2. ${deploy}`;
    expect(check(plan)).toEqual([
      expect.stringContaining(`plan step "${preview}":`),
      expect.stringContaining(`plan step "${deploy}":`),
    ]);
    const answer = `**Not needed:** plan step "${preview}" — The preview is a local fixture.`;
    expect(check(`### What to build\n\n1. ${deploy}\n2. Test the live\n   preview locally.\n\n${answer}`)).toEqual([
      expect.stringContaining(`plan step "${deploy}":`),
    ]);
  });

  it('keeps nested plan steps independently answerable without counting them as top-level items', () => {
    const preview = 'Test the live preview locally.';
    const production = 'The owner runs the query on production.';
    const plan = [
      '### What to build', '',
      `1. ${preview}`,
      '    - The owner runs',
      '      the query on production.',
      '    1. Save the result.',
      '2. Second', '3. Third', '4. Fourth', '5. Fifth', '6. Sixth',
    ].join('\n');
    const nested = expect.stringContaining(`plan step "${production}":`);
    expect(check(plan)).toEqual([expect.stringContaining(`plan step "${preview}":`), nested]);
    expect(check(`${plan}\n\n**Not needed:** plan step "${preview}" — The preview is a local fixture.`)).toEqual([nested]);
  });
});

// S-BTN-172 the ticket check (B-111, BATON_SPEC R-BTN-74, §4.4): `baton tickets check`, as an
// operator runs it — through the CLI's own entry, `node cli/baton.mjs tickets check`, which bundles
// src/defaults/tickets-check.ts as it bundles `repo sync`. A clean repository exits 0 with a
// count; one whose tickets loop exits 1 with one `path: message` line per finding and the count;
// a repository with no `.baton/` is the CLI's error exit 2; and this repository's own tickets pass,
// which is what CI runs (`npm run check:tickets`). The slow cases (a fixture's `**Depends on:**`
// line, an ejected source, `--quiet`) are test/unit/tickets-check.test.ts's. Node only: it spawns
// the CLI, which writes a real git checkout and bundles the command with esbuild.
import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'cli', 'baton.mjs');

/** `baton tickets check --repo <dir>` as the CLI runs it: its exit code, stdout's lines, stderr. */
const check = (dir: string, ...args: string[]): { status: number | null; lines: string[]; stderr: string } => {
  const out = spawnSync(process.execPath, [CLI, 'tickets', 'check', '--repo', dir, ...args], { encoding: 'utf8', cwd: ROOT, env: { PATH: process.env.PATH } });
  return { status: out.status, lines: out.stdout.split('\n').filter(Boolean), stderr: out.stderr };
};

const dirs: string[] = [];
/** A fixture repository: git, `.baton/baton.json`, and the ticket files given, `path → text`. */
function repo(files: Record<string, string>, settings: Record<string, unknown> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'baton-s172-'));
  dirs.push(dir);
  const git = (...a: string[]) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  mkdirSync(join(dir, '.baton'), { recursive: true });
  writeFileSync(join(dir, '.baton', 'baton.json'), JSON.stringify({ items: 'tickets', default_course: 'create-pr', repos: {}, ...settings }));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  git('add', '-A');
  git('commit', '-qm', 'fixture');
  return dir;
}

const ticket = (fm: string, prose = 'Prose.'): string => `---\ntitle: A ticket\n${fm}\n---\n\n${prose}\n`;

afterAll(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('S-BTN-172 the ticket check', () => {
  it.each(['default', 'Baton override'])('%s source refuses an unknown waits_for id and a mixed dependency cycle', (source) => {
    const dir = repo({
      'tickets/A-1.mdx': ticket('id: A-1\ndepends_on: [A-2]'),
      'tickets/A-2.mdx': ticket('id: A-2\nwaits_for: [A-1, A-99]'),
      ...(source === 'Baton override' ? { '.baton/tickets.mjs': readFileSync(join(ROOT, '.baton/tickets.mjs'), 'utf8') } : {}),
    });
    const r = check(dir);
    expect(r.status).toBe(1);
    expect(r.lines).toContain('tickets/A-1.mdx: a dependency cycle: A-1 → A-2 → A-1');
    expect(r.lines).toContain('tickets/A-2.mdx: waits_for names A-99, which is neither live nor closed');
  });

  it('a clean repository: exit 0 and the count', () => {
    const dir = repo({ 'tickets/A-1.md': ticket('id: A-1'), 'tickets/A-2.md': ticket('id: A-2\ndepends_on: [A-1]') });
    const r = check(dir);
    expect(r).toMatchObject({ status: 0, stderr: '' });
    expect(r.lines).toEqual(['baton tickets check: 2 ticket(s), ✓ no findings']);
  });

  it('scopes filing checks to the named ticket and reports outside needs in a store-wide check', () => {
    const body = '**Spec:** R-BTN-183\n\n### Exit criteria\n\n- One live credential.';
    const dir = repo({
      'tickets/B-1.md': ticket('id: B-1', body),
      'tickets/B-2.md': ticket('id: B-2', body),
      'tickets/B-140.md': ticket('id: B-140'),
      'spec/BATON_SPEC/12-security.md': '- **R-BTN-183 (review input).** `status: partly B-140`\n',
    });
    const result = check(dir, 'B-1');
    expect(result).toMatchObject({ status: 0, stderr: '' });
    expect(result.lines).toEqual([
      expect.stringContaining('tickets/B-1.md: filing warning: B-140:'),
      expect.stringContaining('tickets/B-1.md: filing warning: exit criterion "One live credential.":'),
      'baton tickets check: 3 ticket(s), ✓ no findings',
    ]);
    expect(check(dir).lines).toEqual([
      expect.stringContaining('tickets/B-1.md: filing warning: exit criterion'),
      expect.stringContaining('tickets/B-2.md: filing warning: exit criterion'),
      'baton tickets check: 3 ticket(s), ✓ no findings',
    ]);
    expect(check(dir, 'B-1', '--quiet').lines).toEqual([]);
    expect(check(dir, 'B-404')).toMatchObject({ status: 2, stderr: expect.stringContaining('no such ticket') });
    writeFileSync(join(dir, 'tickets/B-1.md'), ticket('id: B-1', `${body}\n\n**Not needed:** B-140 — Only the spec changes.`));
    expect(check(dir, 'B-1').lines.filter((line) => line.includes('filing warning'))).toEqual([expect.stringContaining('exit criterion "One live credential.":')]);
    expect(check(dir, 'B-2').lines.filter((line) => line.includes('filing warning'))).toHaveLength(2);
  });

  it.each(['default', 'Baton override'])('%s source advises on a production criterion only when there is no declared need', (source) => {
    const body = '### Exit criteria\n\n- [ ] The owner runs the query on production.';
    const prose = '### Exit criteria\n\nThe owner runs the query on production.';
    const dir = repo({
      'tickets/A-1.mdx': ticket('id: A-1', body),
      'tickets/A-2.mdx': ticket('id: A-2\nneeds: ["person:run the query on production"]', body),
      'tickets/A-3.mdx': ticket('id: A-3\nstatus: done', body),
      'tickets/A-4.mdx': ticket('id: A-4\nneeds: []', prose),
      ...(source === 'Baton override' ? { '.baton/tickets.mjs': readFileSync(join(ROOT, '.baton/tickets.mjs'), 'utf8') } : {}),
    });
    const result = check(dir);
    expect(result).toMatchObject({ status: 0, stderr: '' });
    expect(result.lines).toEqual([
      expect.stringContaining('tickets/A-1.mdx: filing warning: exit criterion "The owner runs the query on production.":'),
      expect.stringContaining('tickets/A-4.mdx: filing warning: exit criterion "The owner runs the query on production.":'),
      'baton tickets check: 3 ticket(s), ✓ no findings',
    ]);
    expect(result.lines[0]).toContain('needs: ["person:plain text"]');
    expect(check(dir, 'A-4').lines).toEqual([result.lines[1], result.lines[2]]);
  });

  it('uses configured literal phrases in wrapped plans, not background prose, examples or word fragments', () => {
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1', '## What to build (in docs, committed to its main)\n\n1. Ask for OPS+\n   approval.\n\n## Planning context\n\nIgnore OPS+ approval here.'),
      'tickets/A-2.md': ticket('id: A-2', '## Why\n\nOPS+ approval.\n\n## What to build\n\n~~~md\nOPS+ approval.\n~~~\nNoops+ approval. Do not go live.'),
    }, { check: { owner_only_phrases: ['ops+ approval'] } });
    expect(check(dir)).toMatchObject({ status: 0, lines: [
      expect.stringContaining('tickets/A-1.md: filing warning: plan step "Ask for OPS+ approval.": “OPS+ approval”'),
      'baton tickets check: 2 ticket(s), ✓ no findings',
    ] });
  });

  it('advises on runner host needs and rollout for live tickets planning .baton/ or course pin changes', () => {
    const plan = '### Plan\n\n1. Update `.baton/baton.json`.';
    const after = '\n\n### After it lands\n\nRunners start using the new course.';
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1', plan),
      'tickets/A-2.md': ticket('id: A-2\nneeds: ["person:ready the runner hosts"]', plan + after),
      'tickets/A-3.md': ticket('id: A-3\nstatus: done', plan),
      'tickets/A-4.md': ticket('id: A-4\nneeds: []', '### Exit criteria\n\n- [ ] Move the course\n  pin.'),
      'tickets/A-5.md': ticket('id: A-5', '### Why\n\nSee `.baton/baton.json`.\n\n### Plan\n\n```md\nUpdate `.baton/baton.json`.\n```\nUpdate `example.baton/config.json`.'),
      'tickets/A-6.md': ticket('id: A-6', plan + after),
    });
    const count = 'baton tickets check: 5 ticket(s), ✓ no findings';
    const warning = 'filing warning: runner host needs and rollout:';
    const result = check(dir);
    expect(result).toMatchObject({ status: 0, stderr: '', lines: [
      expect.stringContaining(`tickets/A-1.md: ${warning}`),
      expect.stringContaining(`tickets/A-4.md: ${warning}`),
      expect.stringContaining(`tickets/A-6.md: ${warning}`),
      count,
    ] });
    expect(result.lines[0]).toContain('needs:');
    expect(result.lines[0]).toContain('After it lands');
    expect(result.lines[2]).not.toContain('After it lands');
    expect(check(dir, 'A-1').lines).toEqual([result.lines[0], count]);
  });

  it('takes an exact Not needed answer for runner host needs and rollout', () => {
    const plan = '### What to build\n\nEdit [the runner config](../.baton/baton.json).';
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1', `${plan}\n\n**Not needed:** runner host needs and rollout — Only a comment changes.`),
      'tickets/A-2.md': ticket('id: A-2', `${plan}\n\n**Not needed:** runner host needs — Only a comment changes.`),
    });
    const count = 'baton tickets check: 2 ticket(s), ✓ no findings';
    expect(check(dir, 'A-1')).toMatchObject({ status: 0, stderr: '', lines: [count] });
    expect(check(dir).lines).toEqual([
      expect.stringContaining('tickets/A-2.md: filing warning: runner host needs and rollout:'),
      count,
    ]);
  });

  it('recognizes pinned sources and nested headings without joining separate plan items or criteria', () => {
    const ref = 'github/immediately-run/baton/0123456789abcdef0123456789abcdef01234567';
    const source = `${ref}/create-pr`;
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1', `### Exit criteria\n\n- [ ] Use \`${source}\`.`),
      'tickets/A-2.md': ticket('id: A-2', '### Plan\n\n1. Move the create-pr source pin to the new commit.'),
      'tickets/A-3.md': ticket('id: A-3', '### Plan\n#### Update .baton/baton.json\n\nAdd the new runner setting.'),
      'tickets/A-4.md': ticket('id: A-4', '### Plan\n\n1. Document how to choose a course\n2. Pin the Node version in .nvmrc.'),
      'tickets/A-5.md': ticket('id: A-5', '### Exit criteria\n\n- Document how to choose a course\n- Pin the Node version in .nvmrc.'),
      'tickets/A-6.md': ticket('id: A-6', `### Why\n#### Use ${source}\n\n### Plan\n\nEdit the guide.\n\n### Status\n#### Update .baton/baton.json`),
      'tickets/A-7.md': ticket('id: A-7', '### Plan\n\n1. Follow `github/immediately-run/baton/main/create-pr`.'),
      'tickets/A-8.md': ticket('id: A-8', '### Plan\n#### Exit criteria\n\n- The setting is documented.\n\n#### Update .baton/baton.json\n\nAdd the setting.'),
      'tickets/A-9.md': ticket('id: A-9', `### Plan\n\nCopy \`${ref}/release.v2/create-pr\` into the guide.`),
      'tickets/A-10.md': ticket('id: A-10', `### Plan\n\nPin to ${source}.`),
    });
    expect(check(dir)).toMatchObject({ status: 0, stderr: '', lines: [
      ...[1, 10, 2, 3, 8].map((n) => expect.stringContaining(`tickets/A-${n}.md: filing warning: runner host needs and rollout:`)),
      'baton tickets check: 10 ticket(s), ✓ no findings',
    ] });
  });

  it('still asks for rollout details when the After it lands section is empty or comment-only', () => {
    const plan = '### Plan\n\nUpdate `.baton/baton.json`.\n\n### After it lands\n\n';
    const exit = '### Exit criteria\n\n- The new setting is documented.';
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1', plan + exit),
      'tickets/A-2.md': ticket('id: A-2', plan + 'Runners start using the new setting.\n\n' + exit),
      'tickets/A-3.md': ticket('id: A-3', plan + '{/* TODO: Describe the rollout. */}\n\n' + exit),
      'tickets/A-4.md': ticket('id: A-4', plan + '<!-- TODO:\nDescribe the rollout. -->\n\n' + exit),
    });
    expect(check(dir)).toMatchObject({ status: 0, stderr: '', lines: [
      expect.stringMatching(/^tickets\/A-1\.md: filing warning: runner host needs and rollout: .*After it lands section/),
      expect.stringMatching(/^tickets\/A-2\.md: filing warning: runner host needs and rollout: [^.]+\. To answer:/),
      expect.stringMatching(/^tickets\/A-3\.md: filing warning: runner host needs and rollout: .*After it lands section/),
      expect.stringMatching(/^tickets\/A-4\.md: filing warning: runner host needs and rollout: .*After it lands section/),
      'baton tickets check: 4 ticket(s), ✓ no findings',
    ] });
  });

  it('advises on undeclared open prerequisites, not ordinary mentions, without failing', () => {
    const dir = repo({
      'tickets/A-1.md': ticket('id: A-1\ndepends_on: [A-4]\ndescription: This needs A-7', [
        'Start after', '[A-2](A-2.md) and', '  `A-3` land.',
        'The plan also requires [[A-6.mdx]].',
        'This needs A-4, A-5, A-1 and other:A-7.',
        'It needs storage; A-7 is a related ticket.',
        'See [earlier work](A-7.md).',
        '```md', 'The example requires A-7.', '```',
        'This needs', '', '[A-7](A-7.md) is in a separate paragraph.',
        'This requires', '~~~text', 'example', '~~~', '[A-7](A-7.md) is after the fence.',
        '## What follows after', '[A-7](A-7.md) starts the section.',
        '- Check what this needs', '- [A-7](A-7.md) is a new item.',
      ].join('\n')),
      'tickets/A-2.md': ticket('id: A-2'),
      'tickets/A-3.md': ticket('id: A-3'),
      'tickets/A-4.md': ticket('id: A-4'),
      'tickets/A-5.md': ticket('id: A-5\nstatus: done'),
      'tickets/A-6.mdx': ticket('id: A-6', 'See A-7 for context.'),
      'tickets/A-7.md': ticket('id: A-7'),
    });
    const r = check(dir);
    expect(r).toMatchObject({ status: 0, stderr: '' });
    expect(r.lines).toEqual([
      ...['A-2', 'A-3', 'A-6'].map((id) => `tickets/A-1.md: possible prerequisite ${id} is not in depends_on (advice, not a finding)`),
      'baton tickets check: 6 ticket(s), ✓ no findings',
    ]);
  });

  it('a cycle: exit 1, the loop named once at its first ticket’s file, then the count', () => {
    const dir = repo({ 'tickets/A-1.md': ticket('id: A-1\ndepends_on: [A-2]'), 'tickets/A-2.md': ticket('id: A-2\ndepends_on: [A-1]') });
    const r = check(dir);
    expect(r.status).toBe(1);
    expect(r.lines).toEqual(['tickets/A-1.md: a dependency cycle: A-1 → A-2 → A-1', 'baton tickets check: 2 ticket(s), 1 finding(s)']);
  });

  it('a repository with no .baton/baton.json is the CLI’s error: exit 2, the reason on stderr', () => {
    const bare = mkdtempSync(join(tmpdir(), 'baton-s172-bare-'));
    dirs.push(bare);
    const r = check(bare);
    expect(r.status).toBe(2);
    expect(r.lines).toEqual([]);
    expect(r.stderr).toContain('has no .baton/baton.json');
  });

  it('a live ticket citing a rule amended since it was filed: its line and the count, exit 0', () => {
    const env = { GIT_COMMITTER_DATE: '2026-10-29T12:00:00Z', GIT_AUTHOR_DATE: '2026-10-29T12:00:00Z' };
    const saved = { ...process.env };
    Object.assign(process.env, env);
    let dir: string;
    try {
      dir = repo({ 'tickets/A-1.md': ticket('id: A-1').replace('Prose.', 'Reads `prs` (R-BTN-50).'), 'spec/BATON_SPEC_HISTORY.md': '- **2026-11-01 — R-BTN-50: the ruling.** R-BTN-50 changed.\n' });
    } finally {
      for (const k of Object.keys(env)) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
    const r = check(dir);
    expect(r).toMatchObject({ status: 0, stderr: '' });
    expect(r.lines).toEqual([
      'tickets/A-1.md: cites rules amended since it answered for them (filed 2026-10-29): R-BTN-50 (2026-11-01)',
      'baton tickets check: 1 live ticket(s) cite rules amended since they answered for them (reported, not a finding)',
      'baton tickets check: 1 ticket(s), ✓ no findings',
    ]);
  });

  it('check.sections_since: a ticket filed before it passes, one filed on it without ### Trust fails', () => {
    const body = (day: string) => `---\ntitle: t\nid: A-${day.slice(-1)}\n---\n\n### Invariants\n\nR-BTN-33.\n\n## Status\n\n_filed ${day}._\n`;
    // Committed on 2026-11-02: the sections check takes the later of `_filed` and the first commit.
    const env = { GIT_COMMITTER_DATE: '2026-11-02T12:00:00Z', GIT_AUTHOR_DATE: '2026-11-02T12:00:00Z' };
    const saved = { ...process.env };
    Object.assign(process.env, env);
    let dir: string;
    try {
      dir = repo({ 'tickets/A-2.md': body('2026-11-02'), 'tickets/A-3.md': body('2026-11-03') }, { check: { sections_since: '2026-11-03' } });
    } finally {
      for (const k of Object.keys(env)) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
    const r = check(dir);
    expect(r.status).toBe(1);
    expect(r.lines).toEqual([
      'tickets/A-3.md: filed 2026-11-03, on or after check.sections_since (2026-11-03), and has no ### Trust section — every new input it adds (a field, a file, a commit trailer, a request), who may write it and how it is verified, or "no new input"',
      'baton tickets check: 2 ticket(s), 1 finding(s)',
    ]);
  });

  it('check.sections_from_id in a depth-1 clone, as CI checks out: a new hand-filed ticket without a _filed line is a finding, exit 1', () => {
    const settings = { check: { sections_since: '2026-11-03', sections_from_id: 'A-10' } };
    const full = repo({ 'tickets/A-9.md': ticket('id: A-9'), 'tickets/A-10.md': ticket('id: A-10') }, settings);
    const clone = mkdtempSync(join(tmpdir(), 'baton-s172-shallow-'));
    dirs.push(clone);
    rmSync(clone, { recursive: true, force: true });
    expect(spawnSync('git', ['clone', '-q', '--depth', '1', `file://${full}`, clone]).status).toBe(0);
    const r = check(clone);
    expect(r.status).toBe(1);
    expect(r.lines).toEqual([
      'tickets/A-10.md: A-10 is at or above check.sections_from_id (A-10) and has no `_filed YYYY-MM-DD` line in its ## Status — the line `baton ticket new` writes; add the day it was filed',
      'baton tickets check: 1 ticket(s) lacking ### Trust or ### Invariants, with no _filed line and a first commit this shallow clone does not show, not judged against check.sections_since (2026-11-03) — each below check.sections_from_id (A-10): A-9',
      'baton tickets check: 2 ticket(s), 1 finding(s)',
    ]);
  });

  it('this repository’s own tickets pass — the repository CI runs the check on', () => {
    const r = check(ROOT);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.lines.at(-1)).toMatch(/^baton tickets check: \d+ ticket\(s\), ✓ no findings$/);
  });
});

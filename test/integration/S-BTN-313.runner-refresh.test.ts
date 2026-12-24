// S-BTN-313 (BATON_SPEC §15, R-BTN-22, R-BTN-34, R-BTN-72), Node only: a real local
// Baton, git checkouts, and legs that finish across a course update.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { call as hostCall, withCore } from '#host';
import { BatonApi } from '../../src/runner/api';
import { cliBehind, readCliPin } from '../../src/runner/cliPin';
import { builtIn } from '../../src/defaults/courses';
import { git } from '../../src/defaults/git.mjs';
import { stubBytes } from '../../src/defaults/stubs';
import { dropCourse, loadCourse, prepareClone, sourceContext } from '../../src/runner/home';
import { checkDeclaredCourses } from '../../src/core/validate';
import { courseReader, refreshHome, runMain, servedCourses } from '../../src/runner/main';
import { Runner } from '../../src/runner/runner';
import { claimItem, course, cutover, keyCall, ORIGIN, placed, register, rows, setAdminKeys, setClock, setRepositoryDefaultBranch, syncCall, syncToken, ticket, TOKENS } from '../helpers';
import { makeKey } from '../lib/sshKeys';
import relay from '../fixtures/courses/relay/course.json';

const settings = '.baton/baton.json';
const root = resolve(import.meta.dirname, '../..');
const historical = 'f7a69036ba7e5f2eb4074d336cfcb49329d060c7';
const hasHistorical = spawnSync('git', ['-C', root, 'cat-file', '-e', `${historical}^{commit}`]).status === 0;
const localCourse = '.baton/courses/create-pr';
const gate = `${localCourse}/legs/run-tests.mjs`;
const graph = { ...relay, legs: { ...relay.legs, build: { ...relay.legs.build, requires: undefined } } };
const writeCourses = (repo: string, version: number) => writeFileSync(join(repo, settings), JSON.stringify({ courses: [{ id: 'relay', version }] }));
const commit = (repo: string) => {
  git(repo, ['add', settings, '.baton/courses']);
  git(repo, ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '-q', '--no-gpg-sign', '-m', 'snapshot']);
  return git(repo, ['rev-parse', 'HEAD']).trim();
};

let dir: string, source: string, home: string, start: string;
let lines: string[];
let runner: Runner | undefined;
beforeEach(async () => {
  await setClock(Date.parse('2026-11-23T12:00:00Z'));
  await cutover();
  dir = mkdtempSync(join(tmpdir(), 'baton-s313-'));
  source = join(dir, 'source');
  home = join(dir, 'home');
  lines = [];
  mkdirSync(join(source, '.baton/courses/relay/legs'), { recursive: true });
  git(source, ['init', '-q', '-b', 'main']);
  writeCourses(source, 1);
  writeFileSync(join(source, '.baton/courses/relay/course.json'), JSON.stringify(graph));
  start = commit(source);
  git(dir, ['clone', '-q', source, home]);
});
afterEach(() => {
  runner?.stop();
  runner = undefined;
  rmSync(dir, { recursive: true, force: true });
});

const path = (checkout: string, leg: string) => join(checkout, `.baton/courses/relay/legs/${leg}.mjs`);
const log = (line: string) => lines.push(line);

async function post(sha: string, parent: string | null, version: number, ids: string[], token?: string, registryGraph = graph, floor = version) {
  const result = await syncCall('/v1/sync/board', {
    sha, parent_sha: parent, registry: [course(version, floor, { id: 'relay', course: registryGraph })],
    tickets: ids.map((id) => ticket(id, { course_id: 'relay' })), closed: [],
    stations: Object.fromEntries(ids.map((id) => [id, placed('filed', [], [['build', 'ready']])])),
  }, token);
  expect(result.status, await result.text()).toBe(200);
}

async function makeRunner(options: Partial<ConstructorParameters<typeof Runner>[0]> = {}) {
  const api = new BatonApi({
    url: ORIGIN, transport: (req) => hostCall(req),
    auth: (_m, _u, _b, secret) => ({ Authorization: `Bearer ${TOKENS['vm-a']}`, ...(secret ? { 'X-Runner-Secret': secret } : {}) }),
  });
  const readCourses = options.readCourses ?? courseReader(home, 'docs');
  return runner = new Runner({
    api, home, repository: 'docs', hostname: 'vm-a', harness: 'opencode', session: 's313',
    courses: await readCourses(), readCourses, refreshHome: () => refreshHome(home, log),
    stateFile: join(dir, 'runner.json'), beatEvery: 100, log, ...options,
  });
}

const built = `export async function run() { return { suspend: true, reached: 'built' }; }
  export async function close() { return 'https://example.test/close'; }
  export async function handoff() { return 'https://example.test/handoff'; }`;

it.each(['cli pin', 'explicit pin', 'branch'] as const)('S-BTN-430 selects the course at startup (%s)', async (mode) => {
  const ran = join(dir, 'ran');
  const instructions = path(source, 'build').replace(/\.mjs$/, '.md');
  writeFileSync(instructions, 'pinned instructions');
  writeFileSync(join(source, settings), JSON.stringify({ courses: [{ id: 'relay' }] }));
  writeFileSync(join(source, '.baton/courses/relay/course.json'), JSON.stringify({ ...graph, version: 1 }));
  writeFileSync(path(source, 'build'), `import { readFileSync, writeFileSync } from 'node:fs';
    ${built.replace('run() {', `run(ctx) {
      writeFileSync(${JSON.stringify(ran)}, readFileSync(ctx.instructions, 'utf8') + '\\n' + ctx.snapshot.sha);`)}
  `);
  const a = commit(source);
  const cli = join(dir, 'cli');
  git(dir, ['clone', '-q', source, cli]);
  git(cli, ['switch', '-q', '--detach', mode === 'explicit pin' ? start : a]);

  const newer = { ...graph, legs: { ...graph.legs, decide: { from: ['built'], to: 'checked' } } };
  writeFileSync(join(source, '.baton/courses/relay/course.json'), JSON.stringify({ ...newer, version: 2 }));
  writeFileSync(instructions, 'new instructions');
  writeFileSync(path(source, 'build'), built.replace('suspend: true,', `suspend: true, next: 'decide',`));
  if (mode === 'branch') writeFileSync(path(source, 'build'), built);
  const b = commit(source);
  git(home, ['pull', '--ff-only', '-q']);
  await post(b, null, 2, ['T-1'], undefined, newer, 1);

  const handlers = new Set(process.listeners('SIGTERM'));
  for (const name of ['BATON_PARENT', 'BATON_KEY', 'BATON_KEY_FILE', 'BATON_COURSE_COMMIT']) vi.stubEnv(name, undefined);
  vi.stubEnv('BATON_TOKEN', TOKENS['vm-a']);
  vi.stubEnv('HOME', dir);
  const work = runMain(['--home', home, '--hostname', 'vm-a', '--repository', 'docs', '--session', 's426', '--url', ORIGIN,
    ...(mode === 'branch' ? ['--follow-course-branch'] : mode === 'explicit pin' ? ['--course-commit', a] : [])], {
    cliFile: join(cli, 'baton.mjs'), log, transport: hostCall,
  });
  try {
    await Promise.race([work.then(() => { throw new Error('runner stopped before finishing'); }), vi.waitFor(async () => {
      expect(await rows('SELECT end_reason FROM claims'), lines.join('\n')).toEqual([{ end_reason: 'suspended:built' }]);
    }, { timeout: 15_000 })]);
    expect(await rows('SELECT ticket_id FROM ticket_overrides WHERE hold = 1')).toEqual([]);
    if (mode === 'branch') {
      expect(lines.join('\n')).toContain(`follows branch main (resolved to ${b.slice(0, 10)}): unpinned, no trust check`);
      expect(existsSync(ran)).toBe(false);
    } else {
      expect(readFileSync(ran, 'utf8')).toBe(`pinned instructions\n${b}`);
      expect(await rows('SELECT version FROM runner_courses')).toEqual([{ version: 1 }]);
      expect(lines).toContain(`baton: course pin: relay ${a}; CLI ${mode === 'explicit pin' ? start : a}`);
    }
  } finally {
    const drain = process.listeners('SIGTERM').find((handler) => !handlers.has(handler)) as ((s: NodeJS.Signals) => void) | undefined;
    drain?.('SIGTERM');
    try { await work; } finally { vi.unstubAllEnvs(); }
  }
}, 30_000);

it.each(['committed', 'regenerated'] as const)('S-BTN-430 fetches a tag-only pin and runs the pinned override (%s launcher)', async (bundle) => {
  const slot = join(dir, 'slot');
  await prepareClone(home, slot, start, 'main');
  git(source, ['switch', '-q', '--detach']);
  mkdirSync(join(source, localCourse, 'legs'), { recursive: true });
  writeFileSync(join(source, localCourse, 'course.json'), JSON.stringify({ ...graph, test_script: 'old' }));
  const launcher = bundle === 'committed' ? readFileSync(join(root, gate)) : await stubBytes(builtIn('create-pr')!, 'run-tests');
  writeFileSync(join(source, gate), launcher);
  const override = join(source, gate.replace(/\.mjs$/, '.run.mjs'));
  writeFileSync(override, `export const run = (ctx) => ({ override: 'old', snapshot: ctx.snapshot.sha });`);
  const pin = commit(source);
  git(source, ['tag', 'course-pin', pin]);
  // Give main different override bytes without making the pin an ancestor of main.
  git(source, ['switch', '-q', 'main']);
  mkdirSync(join(source, localCourse, 'legs'), { recursive: true });
  writeFileSync(override, `export const run = () => ({ override: 'new' });`);
  const snapshot = commit(source);
  git(home, ['fetch', '-q', 'origin', 'main', 'tag', 'course-pin']);
  expect(spawnSync('git', ['-C', slot, 'cat-file', '-e', `${pin}^{commit}`]).status).not.toBe(0);
  await prepareClone(home, slot, snapshot, 'main', pin);
  expect(git(slot, ['rev-parse', 'HEAD']).trim()).toBe(snapshot);
  const loaded = await loadCourse(home, snapshot, 'create-pr', snapshot, undefined, pin);
  try {
    const ctx = { ...sourceContext(loaded), leg: 'run-tests', checkout: slot, snapshot: { sha: snapshot } };
    const run = spawnSync(process.execPath, [join(root, 'src/runner/legProcess.mjs'), 'run', loaded.scripts.get('run-tests')!], {
      input: `${JSON.stringify([ctx])}\n`, encoding: 'utf8',
    });
    expect(run.status, run.stdout || run.stderr).toBe(0);
    expect(JSON.parse(run.stdout.trim()).result).toEqual({ override: 'old', snapshot });
  } finally {
    dropCourse(loaded.scratch);
  }
});

it.each(['unmarked bundle', ...(hasHistorical ? ['incident launcher'] : [])])('S-BTN-430 refuses a pinned historical local %s', async (kind) => {
  mkdirSync(join(source, localCourse, 'legs'), { recursive: true });
  const courseFile = join(source, localCourse, 'course.json');
  writeFileSync(courseFile, JSON.stringify({ ...graph, test_script: 'old' }));
  const launcher = kind === 'incident launcher' ? git(root, ['show', `${historical}:${gate}`])
    : (await stubBytes(builtIn('create-pr')!, 'run-tests')).toString('utf8').replace('/*! @baton-course-pin-aware */', '');
  writeFileSync(join(source, gate), launcher);
  const pin = commit(source);
  writeFileSync(courseFile, JSON.stringify({ ...graph, test_script: 'new' }));
  const snapshot = commit(source);
  await expect(loadCourse(source, snapshot, 'create-pr', snapshot, undefined, pin)).rejects.toThrow(/historical local launcher \(run-tests\.mjs\)/);
});

describe('S-BTN-313 refresh course versions and request a restart', () => {
  it('finishes the held protocol, then declares v2 before the next claim', async () => {
    const marker = join(dir, 'started');
    const release = join(dir, 'release');
    // The new script will throw. The held claim must instead finish both old legs.
    writeFileSync(path(source, 'build'), `import { existsSync, writeFileSync } from 'node:fs';
      export async function run() {
        writeFileSync(${JSON.stringify(marker)}, '');
        while (!existsSync(${JSON.stringify(release)})) await new Promise(r => setTimeout(r, 20));
        return { reached: 'built', next: 'check' };
      }
      export async function close() { return 'https://example.test/close'; }`);
    writeFileSync(path(source, 'check'), built.replace("reached: 'built'", "reached: 'checked'"));
    const v1 = commit(source);
    await post(v1, null, 1, ['T-1']);
    const r = await makeRunner();
    const held = r.runOnce();
    try {
      await vi.waitFor(() => expect(existsSync(marker)).toBe(true), { timeout: 15_000 });
      writeCourses(source, 2);
      writeFileSync(path(source, 'check'), `export function run() { throw new Error('not the held protocol'); }`);
      writeFileSync(path(source, 'build'), built);
      const v2 = commit(source);
      await post(v2, v1, 2, ['T-1', 'T-2']);
      const late = await register('vm-b', { courses: [{ repository: 'docs', course: 'relay', version: 1 }] });
      expect(await claimItem('vm-b', late.secret, { ticket_id: 'docs:T-2' })).toMatchObject({ status: 409, json: { code: 'stale-skills' } });
      await r.tick();
      expect(await rows('SELECT version FROM runner_courses WHERE course_id = ? ORDER BY version', 'relay')).toEqual([{ version: 1 }, { version: 1 }]);
    } finally {
      writeFileSync(release, '');
      expect(await held).toMatchObject({ ticket: 'docs:T-1', end_reason: 'suspended:checked' });
    }
    expect(await r.runOnce()).toMatchObject({ ticket: 'docs:T-2', end_reason: 'suspended:built' });
    expect(await rows('SELECT version FROM runner_courses WHERE course_id = ? ORDER BY version', 'relay')).toEqual([{ version: 1 }, { version: 2 }]);
    expect(lines).toContain('baton: course relay now version 2 (was 1)');
  }, 30_000);

  it.each(['{"courses":[]}', '{"skills_version":2}'])('refreshes after a claim fast-forward and omits a removed selected course (%s)', async (replacement) => {
    writeCourses(source, 2);
    writeFileSync(path(source, 'build'), built);
    const v2 = commit(source);
    // Rule 9 still allows v1 to take this claim; only the claim path fetches and advances.
    await post(v2, null, 1, ['T-1']);
    let refreshBetweenClaims = false;
    const r = await makeRunner({
      refreshHome: () => refreshBetweenClaims && refreshHome(home, log),
      fetch: () => { git(home, ['fetch', '-q', 'origin', 'main']); },
      readCourses: courseReader(home, 'docs', 'relay'),
    });
    expect(await r.runOnce()).toMatchObject({ end_reason: 'suspended:built' });
    await r.tick();
    expect(await rows('SELECT version FROM runner_courses')).toEqual([{ version: 2 }]);
    writeFileSync(join(source, settings), replacement);
    commit(source);
    refreshBetweenClaims = true;
    expect(await r.runOnce()).toBeNull();
    expect(await rows('SELECT version FROM runner_courses')).toEqual([]);
    expect(await courseReader(home, 'docs')()).toEqual([]);
    await expect(courseReader(home, 'docs', 'relay')()).rejects.toThrow('--course relay: the home checkout declares');
    await expect(courseReader(home, 'docs', 'realy')()).rejects.toThrow('--course realy: the home checkout declares');
  }, 30_000);

  it.each([{ courses: [{ id: 'relay', version: 1 }] }, { course: 'relay', skills_version: 1 }, { courses: [{ id: 'relay' }] }])(
    'does not rediscover a removed course on the first restart from an older CLI (%j)', async (explicit) => {
      // Use a separate lineage so each declaration form is the only explicit one in history.
      git(source, ['switch', '--orphan', 'upgrade']);
      mkdirSync(join(source, '.baton/courses/relay'), { recursive: true });
      writeFileSync(join(source, '.baton/courses/relay/course.json'), JSON.stringify({ ...graph, version: 1 }));
      writeFileSync(join(source, settings), JSON.stringify(explicit));
      commit(source);
      git(home, ['fetch', 'origin', 'upgrade']);
      git(home, ['switch', '--track', 'origin/upgrade']);
      // The old reader left no marker. Only this checkout's previous HEAD survives exit 75.
      expect(servedCourses(home, 'relay')).toEqual([{ course: 'relay', version: 1 }]);
      writeFileSync(join(source, settings), '{"skills_version":2}');
      commit(source);
      expect(refreshHome(home, log)).toBe(true);
      expect(existsSync(join(home, '.git/baton-explicit-courses'))).toBe(false);
      await expect(courseReader(home, 'docs', 'relay')()).rejects.toThrow('--course relay: the home checkout declares');
      expect(await courseReader(home, 'docs')()).toEqual([]);
    },
  );

  it('only resolves sources for the selected course on startup and refresh', async () => {
    const config = { courses: [{ id: 'relay', version: 3 }, { id: 'unavailable', source: 'not-a-source' }] };
    writeFileSync(join(source, settings), JSON.stringify(config));
    commit(source);
    expect(refreshHome(home, log)).toBe(true);
    const read = courseReader(home, 'docs', 'relay');
    expect(await read()).toEqual([{ course: 'relay', version: 3 }]);
    await expect(courseReader(home, 'docs')()).rejects.toThrow('not-a-source');

    writeFileSync(join(source, settings), JSON.stringify({ courses: config.courses.slice(1) }));
    commit(source);
    expect(refreshHome(home, log)).toBe(true);
    expect(await read()).toEqual([]);
  });

  it('does not rediscover a removed course after a markerless restart from a mixed declaration', async () => {
    // The mixed list must be the only explicit declaration in this checkout's history.
    git(source, ['switch', '--orphan', 'mixed']);
    mkdirSync(join(source, '.baton/courses/relay'), { recursive: true });
    writeFileSync(join(source, '.baton/courses/relay/course.json'), JSON.stringify({ ...graph, version: 3 }));
    writeFileSync(join(source, settings), JSON.stringify({ courses: [
      { id: 'unavailable', source: 'not-a-source' }, { id: 'relay' },
    ] }));
    commit(source);
    const mixed = join(dir, 'mixed');
    git(dir, ['clone', '-q', source, mixed]);
    expect(await courseReader(mixed, 'docs', 'relay')()).toEqual([{ course: 'relay', version: 3 }]);

    writeFileSync(join(source, settings), '{}');
    commit(source);
    expect(refreshHome(mixed, log)).toBe(true);
    rmSync(join(mixed, '.git/baton-explicit-courses'));
    expect(await courseReader(mixed, 'docs')()).toEqual([]);
  });

  it('recovers an explicit declaration that was versioned by the interim settings at the time', async () => {
    git(source, ['switch', '--orphan', 'interim']);
    mkdirSync(join(source, '.baton/courses/relay'), { recursive: true });
    writeFileSync(join(source, '.baton/courses/relay/course.json'), JSON.stringify(graph));
    writeFileSync(join(source, settings), '{"courses":[{"id":"relay"}]}');
    commit(source);
    // Only the interim file changes here. It makes the existing declaration valid.
    mkdirSync(join(source, 'scripts/data'), { recursive: true });
    writeFileSync(join(source, 'scripts/data/baton.json'), '{"skills_version":1}');
    git(source, ['add', 'scripts/data/baton.json']);
    commit(source);
    const interim = join(dir, 'interim');
    git(dir, ['clone', '-q', source, interim]);
    expect(servedCourses(interim)).toEqual([{ course: 'relay', version: 1 }]);
    writeFileSync(join(source, settings), '{"skills_version":2}');
    git(source, ['rm', 'scripts/data/baton.json']);
    commit(source);
    expect(refreshHome(interim, log)).toBe(true);
    expect(await courseReader(interim, 'docs')()).toEqual([]);
  });

  it('recovers the old side of the oldest retained HEAD transition after expiry', async () => {
    const aged = join(dir, 'aged');
    git(dir, ['clone', '-q', source, aged], { env: { GIT_COMMITTER_DATE: '2024-01-01T00:00:00Z' } });
    expect(servedCourses(aged)).toEqual([{ course: 'relay', version: 1 }]);
    writeFileSync(join(source, settings), '{"skills_version":2}');
    const removed = commit(source);
    expect(refreshHome(aged, log)).toBe(true);
    git(aged, ['reflog', 'expire', '--expire=2025-01-01T00:00:00Z', '--expire-unreachable=never', 'HEAD']);
    expect(git(aged, ['reflog', 'show', '--format=%H', 'HEAD']).trim()).toBe(removed);
    expect(git(aged, ['rev-parse', 'HEAD@{1}']).trim()).toBe(start);
    expect(await courseReader(aged, 'docs')()).toEqual([]);
  });

  it.each([0, 1 << 20])('recovers inline proof despite an unreadable newer fallback (inline padding: %i)', async (padding) => {
    const inline = join(dir, 'inline');
    const interimPath = 'scripts/data/baton.json';
    writeFileSync(join(source, settings), '{"courses":[{"id":"relay","version":1}]}' + ' '.repeat(padding));
    mkdirSync(join(source, 'scripts/data'), { recursive: true });
    writeFileSync(join(source, interimPath), '{"skills_version":1}' + ' '.repeat(17 << 20));
    git(source, ['add', interimPath]);
    commit(source);
    git(dir, ['clone', '-q', source, inline]);
    expect(servedCourses(inline)).toEqual([{ course: 'relay', version: 1 }]);
    const both = join(dir, 'both');
    git(dir, ['clone', '-q', source, both]);

    writeFileSync(join(source, settings), '{"courses":[{"id":"relay"}]}');
    commit(source);
    const fallback = join(dir, 'fallback');
    git(dir, ['clone', '-q', source, fallback]);
    expect(servedCourses(fallback)).toEqual([{ course: 'relay', version: 1 }]);
    expect(refreshHome(both, log)).toBe(true);
    expect(servedCourses(both)).toEqual([{ course: 'relay', version: 1 }]);

    writeFileSync(join(source, settings), '{"skills_version":2}');
    git(source, ['rm', interimPath]);
    commit(source);
    expect(refreshHome(inline, log)).toBe(true);
    expect(refreshHome(fallback, log)).toBe(true);
    expect(refreshHome(both, log)).toBe(true);
    expect(await courseReader(inline, 'docs')()).toEqual([]);
    await expect(courseReader(fallback, 'docs')()).rejects.toThrow(expect.objectContaining({ code: 'ENOBUFS' }));
    // This checkout saw both declarations. The inline one alone proves explicit mode.
    expect(existsSync(join(both, '.git/baton-explicit-courses'))).toBe(false);
    expect(await courseReader(both, 'docs')()).toEqual([]);
  });

  it('validates a recent interim-versioned declaration before reading older oversized primary settings', async () => {
    const legacy = join(dir, 'legacy');
    writeFileSync(join(source, settings), '{"skills_version":2}' + ' '.repeat(17 << 20));
    commit(source);
    git(dir, ['clone', '-q', source, legacy]);
    expect(servedCourses(legacy)).toEqual([{ course: 'relay', version: 2 }]);

    const interimPath = 'scripts/data/baton.json';
    mkdirSync(join(source, 'scripts/data'), { recursive: true });
    writeFileSync(join(source, interimPath), '{"skills_version":1}');
    git(source, ['add', interimPath]);
    writeFileSync(join(source, settings), '{"courses":[{"id":"relay"}]}');
    commit(source);
    expect(refreshHome(legacy, log)).toBe(true);
    expect(servedCourses(legacy)).toEqual([{ course: 'relay', version: 1 }]);

    writeFileSync(join(source, settings), '{"skills_version":2}');
    git(source, ['rm', interimPath]);
    commit(source);
    expect(refreshHome(legacy, log)).toBe(true);
    expect(existsSync(join(legacy, '.git/baton-explicit-courses'))).toBe(false);
    expect(await courseReader(legacy, 'docs')()).toEqual([]);
  });

  it('preserves removal when the old default tip is the second parent of the new tip', async () => {
    expect(servedCourses(home)).toEqual([{ course: 'relay', version: 1 }]);
    git(source, ['switch', '--orphan', 'trunk']);
    mkdirSync(join(source, '.baton/courses/relay'), { recursive: true });
    writeFileSync(join(source, '.baton/courses/relay/course.json'), JSON.stringify(graph));
    writeFileSync(join(source, settings), '{"skills_version":2}');
    commit(source);
    // Keep the new default's legacy-looking settings, but allow an old checkout to fast-forward.
    git(source, ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'merge',
      '--no-gpg-sign', '--allow-unrelated-histories', '-s', 'ours', '-m', 'retire relay', 'main']);
    git(source, ['branch', '-f', 'main', 'HEAD']);
    git(source, ['switch', 'main']);
    expect(git(source, ['rev-parse', 'HEAD^2']).trim()).toBe(start);
    expect(refreshHome(home, log)).toBe(true);
    expect(existsSync(join(home, '.git/baton-explicit-courses'))).toBe(false);
    expect(await courseReader(home, 'docs')()).toEqual([]);
  });

  it('does not count explicit settings on a merge parent this legacy home never checked out', async () => {
    git(source, ['switch', '--orphan', 'legacy']);
    mkdirSync(join(source, '.baton/courses/relay'), { recursive: true });
    writeFileSync(join(source, '.baton/courses/relay/course.json'), JSON.stringify(graph));
    writeFileSync(join(source, settings), '{"skills_version":2}');
    commit(source);
    const legacy = join(dir, 'legacy');
    git(dir, ['clone', '-q', source, legacy]);
    const expected = [{ course: 'relay', version: 2 }];
    expect(servedCourses(legacy)).toEqual(expected);
    git(source, ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'merge',
      '--no-gpg-sign', '--allow-unrelated-histories', '-s', 'ours', '-m', 'record trial without adopting it', 'main']);
    expect(refreshHome(legacy, log)).toBe(true);
    expect(await courseReader(legacy, 'docs')()).toEqual(expected);
    expect(existsSync(join(legacy, '.git/baton-explicit-courses'))).toBe(false);
  });

  it('recovers explicit mode when the old runner could validate a selected course but not the whole list', async () => {
    git(source, ['switch', '--orphan', 'selected']);
    mkdirSync(join(source, '.baton/courses/relay'), { recursive: true });
    writeFileSync(join(source, '.baton/courses/relay/course.json'), JSON.stringify(graph));
    writeFileSync(join(source, settings), '{"courses":[{"id":"relay","version":1},{"id":"other","version":-1}]}');
    commit(source);
    const selected = join(dir, 'selected');
    git(dir, ['clone', '-q', source, selected]);
    const validate = (chosen?: string) => checkDeclaredCourses(servedCourses(selected, chosen).map((c) => ({ ...c, repository: 'docs' })));
    expect(validate('relay')).toEqual([{ course: 'relay', version: 1, repository: 'docs' }]);
    expect(() => validate()).toThrow(/courses\[1\]\.version/);

    writeFileSync(join(source, settings), '{"skills_version":2}');
    commit(source);
    expect(refreshHome(selected, log)).toBe(true);
    await expect(courseReader(selected, 'docs', 'relay')()).rejects.toThrow('--course relay: the home checkout declares');
    expect(existsSync(join(selected, '.git/baton-explicit-courses'))).toBe(false);
    expect(await courseReader(selected, 'docs')()).toEqual([]);
  });

  it('reads historical settings through tracked in-tree symlinks', async () => {
    const linked = join(dir, 'linked');
    git(source, ['switch', '--orphan', 'linked']);
    mkdirSync(join(source, '.baton/courses/relay'), { recursive: true });
    mkdirSync(join(source, 'scripts/data'), { recursive: true });
    writeFileSync(join(source, '.baton/courses/relay/course.json'), JSON.stringify(graph));
    writeFileSync(join(source, 'course-settings.json'), '{"courses":[{"id":"relay"}]}');
    writeFileSync(join(source, 'course-version.json'), '{"skills_version":1}');
    symlinkSync('../course-settings.json', join(source, settings));
    symlinkSync('../../course-version.json', join(source, 'scripts/data/baton.json'));
    git(source, ['add', 'course-settings.json', 'course-version.json', 'scripts/data/baton.json']);
    commit(source);
    git(dir, ['clone', '-q', source, linked]);
    expect(servedCourses(linked)).toEqual([{ course: 'relay', version: 1 }]);

    git(source, ['rm', 'course-settings.json', 'course-version.json', 'scripts/data/baton.json', settings]);
    writeFileSync(join(source, settings), '{"skills_version":2}');
    commit(source);
    expect(refreshHome(linked, log)).toBe(true);
    expect(await courseReader(linked, 'docs')()).toEqual([]);
  });

  it.each([{ courses: [{}] }, { courses: [{ id: 'relay', version: -1 }] }, { course: 'relay' }])(
    'still discovers a legacy course after correcting an invalid declaration (%j)', async (invalid) => {
      git(source, ['switch', '--orphan', 'legacy']);
      mkdirSync(join(source, '.baton/courses/relay'), { recursive: true });
      writeFileSync(join(source, '.baton/courses/relay/course.json'), JSON.stringify(graph));
      writeFileSync(join(source, settings), JSON.stringify(invalid));
      commit(source);
      const legacy = join(dir, 'legacy');
      git(dir, ['clone', '-q', source, legacy]);
      await expect(courseReader(legacy, 'docs')()).rejects.toThrow();
      writeFileSync(join(source, settings), '{"skills_version":2}');
      commit(source);
      expect(refreshHome(legacy, log)).toBe(true);
      expect(await courseReader(legacy, 'docs')()).toEqual([{ course: 'relay', version: 2 }]);
      expect(existsSync(join(legacy, '.git/baton-explicit-courses'))).toBe(false);
    },
  );

  it('still discovers the single course in a legacy home that has never read an explicit declaration', async () => {
    const legacy = join(dir, 'legacy');
    mkdirSync(join(legacy, '.baton/courses/relay'), { recursive: true });
    git(legacy, ['init', '-q', '-b', 'main']);
    writeFileSync(join(legacy, '.baton/courses/relay/course.json'), JSON.stringify(graph));
    writeFileSync(join(legacy, settings), '{"skills_version":2}');
    commit(legacy);
    expect(await courseReader(legacy, 'docs', 'relay')()).toEqual([{ course: 'relay', version: 2 }]);
  });

  it.each([false, true])('starts a legacy home with 6000 retained tips (distinct settings: %s)', async (distinct) => {
    const legacy = join(dir, 'long-legacy');
    mkdirSync(join(legacy, '.baton/courses/relay'), { recursive: true });
    git(legacy, ['init', '-q', '-b', 'main']);
    writeFileSync(join(legacy, '.baton/courses/relay/course.json'), JSON.stringify(graph));
    writeFileSync(join(legacy, settings), '{"skills_version":2}');
    const first = commit(legacy);
    // Populate real commit trees in one Git invocation, then record those tips in the
    // fixture's HEAD log without paying for 6000 separate worktree updates.
    const identity = 'Test <test@example.test> 1795000000 +0000';
    const input = Array.from({ length: 5999 }, (_, i) => {
      const contents = JSON.stringify({ skills_version: 2, unrelated: `\u00e9${i}` }, null, 2);
      const modify = distinct ? `M 100644 inline ${settings}\ndata ${Buffer.byteLength(contents)}\n${contents}\n` : '';
      return `commit refs/heads/main\ncommitter ${identity}\ndata 1\nx\n${i === 0 ? `from ${first}\n` : ''}${modify}\n`;
    }).join('');
    git(legacy, ['fast-import', '--quiet'], { input });
    git(legacy, ['restore', '--source=HEAD', '--', settings]);
    const tips = git(legacy, ['rev-list', '--reverse', 'HEAD']).trim().split('\n');
    expect(tips).toHaveLength(6000);
    writeFileSync(join(legacy, '.git/logs/HEAD'), tips.map((tip, i) =>
      `${tips[i - 1] ?? '0'.repeat(first.length)} ${tip} ${identity}\tcommit: fixture\n`).join(''));
    expect(await courseReader(legacy, 'docs')()).toEqual([{ course: 'relay', version: 2 }]);
    expect(existsSync(join(legacy, '.git/baton-explicit-courses'))).toBe(false);
  }, 30_000);

  it.each(['missing', 'stale'])('refreshes a renamed default branch with a %s origin/HEAD before applying Rule 9', async (symref) => {
    git(source, ['branch', '-m', 'trunk']);
    git(home, ['fetch', '-q', 'origin', 'trunk']);
    git(home, ['switch', '-q', '--track', 'origin/trunk']);
    if (symref === 'missing') git(home, ['symbolic-ref', '--delete', 'refs/remotes/origin/HEAD']);
    else git(home, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
    await setRepositoryDefaultBranch('docs', 'trunk');
    const token = await syncToken({ ref: 'refs/heads/trunk', job_workflow_ref: 'immediately-run/docs/.github/workflows/baton-sync.yml@refs/heads/trunk' });
    const r = await makeRunner();
    writeCourses(source, 2);
    writeFileSync(path(source, 'build'), built);
    await post(commit(source), null, 2, ['T-1'], token);
    expect(await r.runOnce()).toMatchObject({ ticket: 'docs:T-1', end_reason: 'suspended:built' });
    expect(await rows('SELECT version FROM runner_courses')).toEqual([{ version: 2 }]);
  });

  it.each([-1, 1.5, 1_000_000_001])('keeps a valid heartbeat and can claim when the refreshed version is %s', async (invalid) => {
    const r = await makeRunner();
    writeCourses(source, invalid);
    writeFileSync(path(source, 'build'), built);
    await post(commit(source), null, 1, ['T-1']);
    expect(await r.runOnce()).toMatchObject({ ticket: 'docs:T-1', end_reason: 'suspended:built' });
    expect(await rows('SELECT version FROM runner_courses')).toEqual([{ version: 1 }]);
    expect(lines.join('\n')).toMatch(/keeping the last course declaration .*courses\[0\]\.version/);
  });

  it('does not claim when refreshing the shared CLI and home reveals an update', async () => {
    const cliFile = join(home, 'baton.mjs');
    // A tag of the same name must not hide the branch's configured upstream.
    git(home, ['tag', 'main']);
    const pin = readCliPin(cliFile);
    const r = await makeRunner({ restartReason: () => cliBehind(cliFile, pin), readCourses: courseReader(home, 'docs', 'relay') });
    writeFileSync(join(source, settings), '{"skills_version":2}');
    writeFileSync(path(source, 'build'), built);
    const sha = commit(source);
    await post(sha, null, 1, ['T-1']);
    expect(cliBehind(cliFile, pin)).toBeNull();
    expect(await r.runOnce()).toBeNull();
    expect(git(home, ['rev-parse', 'HEAD']).trim()).toBe(sha);
    expect(await rows('SELECT id FROM claims')).toEqual([]);
    expect(await r.work()).toBe(75);
    expect(await courseReader(home, 'docs')()).toEqual([]);
    await expect(courseReader(home, 'docs', 'relay')()).rejects.toThrow('--course relay: the home checkout declares');
  });

  it.each(['ahead', 'diverged', 'edited'] as const)('keeps the last declaration when the home is %s', async (kind) => {
    const r = await makeRunner();
    await post(start, null, 1, []);
    await r.tick();
    writeCourses(home, 9);
    if (kind !== 'edited') commit(home);
    if (kind !== 'ahead') { writeCourses(source, 2); commit(source); }
    await r.runOnce();
    expect(await rows('SELECT version FROM runner_courses')).toEqual([{ version: 1 }]);
    expect(lines.join('\n')).toContain(kind === 'edited' ? 'the home has tracked changes' : 'is not behind the snapshot');
  });

  it.each([true, false])('checks its own tracking ref at the claim boundary (flag: %s)', async (restart) => {
    // A CLI checkout distinct from the home. Its upstream moves only after a leg has started.
    const cli = join(dir, 'cli');
    git(dir, ['clone', '-q', source, cli]);
    const cliFile = join(cli, 'baton.mjs');
    const pin = readCliPin(cliFile);
    const release = join(dir, 'release');
    const active = join(dir, 'active');
    writeFileSync(path(source, 'build'), `import { existsSync, writeFileSync } from 'node:fs';
      ${built.replace('return {', `writeFileSync(${JSON.stringify(active)}, '');
      while (!existsSync(${JSON.stringify(release)})) await new Promise(r => setTimeout(r, 20));
      return {`)}`);
    const sha = commit(source);
    await post(sha, null, 1, ['T-1', 'T-2']);
    const r = await makeRunner({ restartReason: restart ? () => cliBehind(cliFile, pin) : undefined });
    const work = r.work();
    try {
      await vi.waitFor(() => expect(existsSync(active)).toBe(true), { timeout: 15_000 });
      // Update only the CLI's tracking ref, not its working tree.
      git(cli, ['fetch', '-q', 'origin', 'main']);
      expect(cliBehind(cliFile, pin)).toContain('restart requested');
      expect(await rows('SELECT status FROM claims')).toEqual([{ status: 'active' }]);
      writeFileSync(release, '');
      if (restart) {
        expect(await work).toBe(75);
        expect(await rows('SELECT end_reason FROM claims')).toEqual([{ end_reason: 'suspended:built' }]);
      } else {
        await vi.waitFor(async () => expect(await rows('SELECT end_reason FROM claims ORDER BY id')).toEqual([{ end_reason: 'suspended:built' }, { end_reason: 'suspended:built' }]), { timeout: 15_000 });
      }
      expect(lines.some((line) => line.includes('restart requested'))).toBe(restart);
    } finally {
      writeFileSync(release, '');
      r.stop();
      await work;
    }
  }, 40_000);
});

describe('S-BTN-469 arena runner target', () => {
  const settingsPath = '/v1/owner/docs/settings';
  let owner: Awaited<ReturnType<typeof makeKey>>;
  let cli: string;
  let requests: string[];
  let target: { cli: string; course: string; executor: string };
  beforeEach(async () => {
    writeFileSync(path(source, 'build'), built);
    const tip = commit(source);
    git(home, ['pull', '--ff-only', '-q']);
    await post(tip, null, 1, ['T-1']);
    const admin = await makeKey('ssh-ed25519', 'admin');
    owner = await makeKey('ssh-ed25519', 'docs-owner');
    await setAdminKeys(admin);
    expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
    cli = join(home, 'baton.mjs');
    target = { cli: tip, course: tip, executor: 'builtin' };
    for (const name of ['BATON_PARENT', 'BATON_KEY', 'BATON_KEY_FILE', 'BATON_COURSE_COMMIT', 'BATON_SESSION']) vi.stubEnv(name, undefined);
    vi.stubEnv('HOME', dir);
    requests = [];
  });
  afterEach(() => vi.unstubAllEnvs());

  function launch(course = target.course) {
    vi.stubEnv('BATON_TOKEN', TOKENS['vm-a']);
    return runMain(['--home', home, '--hostname', 'vm-a', '--repository', 'docs', '--url', ORIGIN,
      '--course-commit', course, '--beat-every-ms', '100'], {
      cliFile: cli, log, transport: (request) => {
        if (request.method === 'POST') requests.push(new URL(request.url).pathname);
        return hostCall(request);
      },
    });
  }
  async function whileRunning(check: () => Promise<void>, course?: string) {
    const handlers = new Set(process.listeners('SIGTERM'));
    const work = launch(course);
    try {
      await Promise.race([work.then((code) => { throw new Error(`unexpected exit ${code}: ${lines.join('\n')}`); }),
        vi.waitFor(check, { timeout: 10_000 })]);
    } finally {
      const drain = process.listeners('SIGTERM').find((handler) => !handlers.has(handler)) as ((s: NodeJS.Signals) => void) | undefined;
      drain?.('SIGTERM');
      await work;
    }
  }

  it('drains and exits 75 on a course mismatch, then reports only the stuck pin on restart', async () => {
    expect((await keyCall(owner, settingsPath, { runner_target: target }, 'PUT')).status).toBe(200);
    expect(await launch(start)).toBe(75);
    expect(requests).not.toContain('/v1/runner/claim');
    expect(await rows('SELECT id FROM claims')).toEqual([]);
    expect((await keyCall(owner, '/v1/repositories/docs/runners')).json.runners[0].rollout).toMatchObject({
      status: 'draining', target, pins: { cli: target.cli, executor: 'builtin', courses: [start] },
    });
    await whileRunning(async () => {
      const condition = await rows<{ detail_json: string }>("SELECT detail_json FROM conditions WHERE type = 'baton.runner-pin-stuck' AND outcome = 'open'");
      expect(condition).toHaveLength(1);
      expect(JSON.parse(condition[0].detail_json).reason).toMatch(/after restart: course$/);
      expect(requests.filter((r) => r === '/v1/runner/heartbeat').length).toBeGreaterThan(2);
      expect(requests).not.toContain('/v1/runner/claim');
      expect(await rows('SELECT id FROM claims')).toEqual([]);
    }, start);
    const [{ ref }] = await rows<{ ref: string }>("SELECT ref FROM conditions WHERE type = 'baton.runner-pin-stuck'");
    const reapedAt = Date.parse('2026-11-23T13:00:00Z');
    await withCore((core) => { core.store.exec('UPDATE runners SET reaped_at = ? WHERE id = ?', reapedAt, Number(ref)); });
    expect(await rows("SELECT outcome, closed_at FROM conditions WHERE type = 'baton.runner-pin-stuck'")).toEqual([{ outcome: 'closed', closed_at: reapedAt }]);
  }, 20_000);

  it.each([true, false])('keeps claiming with a matching target or no target (%s)', async (setTarget) => {
    if (setTarget) expect((await keyCall(owner, settingsPath, { runner_target: target }, 'PUT')).status).toBe(200);
    await whileRunning(async () => {
      expect(await rows('SELECT end_reason FROM claims')).toEqual([{ end_reason: 'suspended:built' }]);
      expect((await keyCall(owner, '/v1/repositories/docs/runners')).json.runners[0].rollout.status).toBe(setTarget ? 'current' : 'no target');
    });
  }, 20_000);

  it('drains on a home-only change to a sourced course, then claims at the target home pin', async () => {
    const sourceSha = target.course;
    vi.stubEnv('GIT_CONFIG_COUNT', '1');
    vi.stubEnv('GIT_CONFIG_KEY_0', `url.${source}.insteadOf`);
    vi.stubEnv('GIT_CONFIG_VALUE_0', 'https://github.com/fixture/course.git');
    writeFileSync(join(source, settings), JSON.stringify({ courses: [{ id: 'relay', version: 1, source: `github/fixture/course/${sourceSha}/relay` }] }));
    const instructions = path(source, 'build').replace(/\.mjs$/, '.md');
    writeFileSync(instructions, 'old instructions');
    const oldHome = commit(source);
    writeFileSync(instructions, 'new instructions');
    target.course = commit(source);
    git(home, ['pull', '--ff-only', '-q']);
    // Keep the advertised CLI pin fixed as well, so only the course component differs.
    const cliCheckout = join(dir, 'cli');
    git(dir, ['clone', '-q', source, cliCheckout]);
    git(cliCheckout, ['switch', '-q', '--detach', sourceSha]);
    cli = join(cliCheckout, 'baton.mjs');

    expect((await keyCall(owner, settingsPath, { runner_target: target }, 'PUT')).status).toBe(200);
    expect(await launch(oldHome)).toBe(75);
    expect(lines).toContain(`baton: course pin: relay ${sourceSha}; CLI ${sourceSha}`);
    expect(requests).not.toContain('/v1/runner/claim');
    expect((await keyCall(owner, '/v1/repositories/docs/runners')).json.runners[0].rollout).toMatchObject({
      status: 'draining', pins: { courses: [oldHome] }, target,
    });
    await whileRunning(async () => {
      expect(await rows('SELECT end_reason FROM claims'), lines.join('\n')).toEqual([{ end_reason: 'suspended:built' }]);
      expect((await keyCall(owner, '/v1/repositories/docs/runners')).json.runners).toContainEqual(expect.objectContaining({
        rollout: { status: 'current', pins: { cli: target.cli, executor: target.executor, courses: [target.course] }, target },
      }));
    });
  }, 20_000);

  it('refuses a malformed owner setting and a runner credential setting it', async () => {
    expect((await keyCall(owner, settingsPath, { runner_target: { ...target, executor: 'bad' } }, 'PUT')).status).toBe(400);
    const response = await hostCall(new Request(ORIGIN + settingsPath, { method: 'PUT',
      headers: { Authorization: `Bearer ${TOKENS['vm-a']}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ runner_target: target }) }));
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(await rows('SELECT runner_target FROM repositories WHERE id = ?', 'docs')).toEqual([{ runner_target: null }]);
  });
});

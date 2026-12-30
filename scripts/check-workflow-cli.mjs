// S-BTN-97, S-BTN-311. Run the installed executable as a consumer, outside the
// source checkout. The preceding release can run the same isolated fixtures.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { git } from '../src/defaults/git.mjs';

export function checkWorkflowCli(bin, preceding = false) {
  const root = mkdtempSync(join(tmpdir(), 'workflow fixture '));
  const env = { PATH: process.env.PATH, HOME: root, BATON_URL: 'http://127.0.0.1:1' };
  const check = (args, status, pattern) => {
    const r = spawnSync(bin, args, { cwd: root, env, encoding: 'utf8', timeout: 30000 });
    const text = `${r.stdout}${r.stderr}`;
    assert.equal(r.status, status, `${args.join(' ')}: ${r.error ?? text.slice(0, 500)}`);
    assert.match(text, pattern);
    assert.doesNotMatch(text, /private-fixture/);
  };
  const workflow = preceding ? 'course' : 'workflow';
  const step = preceding ? 'leg' : 'step';
  const stage = preceding ? 'station' : 'stage';
  const commit = 'a'.repeat(40);
  const missingKey = /BATON_KEY_FILE/;
  try {
    const retired = [
      [['course', 'show', 'course'], /baton workflow/],
      [['test-course', '.', 'course'], /workflow test/],
      [['leg', 'stop', 'docs:T', '--yes'], /baton step/],
      [['leg', 'done', '--reached', 'done'], /baton step/],
      [['repo', 'init', '--workflow', 'create-pr', '--course', 'other'], /--workflow/],
      [['repo', 'init', '--eject', 'stations'], /--eject stages/],
      [['request', 'private-fixture', '--course', 'course'], /--workflow/],
      [['runner', 'start', '--course-commit', commit], /--workflow-commit/],
      [['run', '--follow-course-branch'], /--follow-workflow-branch/],
      [['run', '--steps', 'leg', '--legs', 'leg'], /--steps/],
      [['run', '--max-legs', '1'], /--max-steps/],
      [['session', 'claim', 'docs:T', '--leg', 'leg'], /--step/],
      [['repo', 'resolve', 'docs', 'retry', '--station', 'station', '--yes'], /--stage/],
      [['owner', 'bar', 'docs', '--workflow', 'course', '--legs', 'leg'], /--steps/],
      [['owner', 'settings', 'docs', '--required-bar', '*', '--course', 'course'], /--workflow/],
    ];
    if (!preceding) for (const [args, replacement] of retired) check(args, 2, replacement);
    if (!preceding) {
      const runnerRename = /--course was renamed to --workflow/;
      check(['run', '--course', 'private-fixture', '--help'], 2, runnerRename);
      check(['runner', 'start', '-h', '--workflow', 'course', '--course', 'private-fixture'], 2, runnerRename);
      check(['request', '--help', '--course', 'private-fixture'], 2, runnerRename);
      check(['request', '--course', 'private-fixture', '-h'], 2, runnerRename);
      check(['run', '--home', '--course', '--help'], 0, /usage: baton runner start/);
      check(['request', '--help', '--repo', '--course', '--', '--course', 'private-fixture'], 0, /baton request .*--workflow/);
      check(['request', '--workflow', 'course', '--', '--help', '--course', 'private-fixture'], 2, /git checkout/);
    }
    assert.equal(existsSync(join(root, '.baton')), false);
    check(['queue', '--help'], 0, preceding ? /@leg is a note/ : /@step is a note; Baton selects the step/);
    for (const prefix of [['run'], ['runner', 'start']]) {
      const bounds = [`--${workflow}`, 'course', `--${step}s`, 'leg', `--max-${step}s`, '2'];
      check([...prefix, ...bounds, `--${workflow}-commit`, commit], 2, missingKey);
      check([...prefix, ...bounds, `--follow-${workflow}-branch`], 2, missingKey);
    }
    check(['repo', 'resolve', 'docs', 'retry', `--${stage}`, 'station', '--dry-run'], 2, missingKey);
    check(['owner', 'bar', 'docs', `--${workflow}`, 'course', `--${step}s`, 'leg', '--tag', 'family:a',
      '--applies', 'claim', '--reason', 'private-fixture'], 2, missingKey);
    check(['owner', 'settings', 'docs', '--required-bar', '*', `--${workflow}`, 'course',
      '--except', 'leg,review', '--tag-prefix', 'family:'], 2, missingKey);
    check(['session', 'claim', 'docs:T', `--${step}`, 'leg'], 2, missingKey);
    check(['request', `--${workflow}`, 'course', '--', '--course', 'private-fixture'], 2, /git checkout/);
    check([step, 'why', 'docs:T', 'leg'], 2, missingKey);
    check([step, 'stop', 'docs:T', '--yes'], 2, missingKey);
    for (const selector of ['--run', '--run-id']) check([step, 'replay', 'docs:T', 'leg', selector, '1'], 2, missingKey);
    for (const args of [['status'], ['output', 'NAME', '--value', '{}'], ['done', '--reached', 'station', '--next', 'leg'],
      ['suspend', '--reached', 'station'], ['release', '--reason', 'test'], ['raise', 'ask.owner', '--subject', 'leg']]) {
      check([step, ...args], 2, /not inside/);
    }
    git(null, ['init', '-q', '-b', 'main', root]);
    const dir = join(root, '.baton/courses/course');
    mkdirSync(join(dir, 'legs'), { recursive: true });
    writeFileSync(join(root, '.baton/baton.json'), JSON.stringify({ courses: [{ id: 'course' }] }));
    writeFileSync(join(dir, 'course.json'), readFileSync(new URL('../test/fixtures/courses/roadmap-pr/course.json', import.meta.url)));
    writeFileSync(join(dir, 'legs/leg.md'), 'Literal step called leg');
    git(root, ['add', '-f', '.baton']);
    git(root, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false',
      '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Fixture']);
    check([workflow, 'show', 'course'], 0, /--- course\.json ---/);
    check([workflow, 'show', 'course', 'leg'], 0, /Literal step called leg/);
    rmSync(join(dir, 'legs'), { recursive: true });
    const file = join(root, 'board post.json');
    const replay = [workflow, 'test', root, 'course', '--board', file, '--base', 'none'];
    const post = { tickets: [{ id: 'T', course_id: 'course' }], stations: { T: { path: [{ leg: 'implement', reached: 'pr-open' }] } } };
    writeFileSync(file, JSON.stringify(post));
    check(replay, 0, /1 live ticket\(s\) replayed/);
    post.stations.T.path[0].leg = 'removed';
    writeFileSync(file, JSON.stringify(post));
    check(replay, 1, /moves-back: T/);
    if (!preceding) {
      writeFileSync(file, JSON.stringify({ repository: { id: 'docs' }, tickets: [], holders: [] }));
      check(replay, 2, /board post.*tickets.*stations/);
    }
    check(['repo', 'init', `--${workflow}`, 'create-pr', '--eject', `${stage}s`], 0, /sync\.mjs/);
    assert.ok(existsSync(join(root, '.baton/courses/create-pr/sync.mjs')));
    // Scaffolding needs a clean build for its source pin. Check the dirty-build
    // refusal in check-package.mjs; CI exercises these writes on a clean build.
    const build = JSON.parse(readFileSync(join(dirname(realpathSync(bin)), 'build.json'), 'utf8'));
    if (!build.dirty) {
      const init = ['repo', 'init', `--${workflow}`, 'create-pr'];
      const legs = join(root, '.baton/courses/create-pr/legs');
      const override = join(legs, 'review.run.mjs');
      const instructions = join(legs, 'review.md');
      assert.ok(!existsSync(override) && !existsSync(instructions));
      check([...init, '--override', 'review'], 0, /legs\/review\.run\.mjs/);
      assert.ok(readFileSync(override, 'utf8').trim());
      assert.ok(!existsSync(instructions));
      check([...init, '--instructions', 'review'], 0, /scaffolded/);
      assert.ok(readFileSync(instructions, 'utf8').trim());
    }
  } finally { rmSync(root, { force: true, recursive: true }); }
}

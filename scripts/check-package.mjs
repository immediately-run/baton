// check-package.mjs — the npm package as a consumer installs it (R-BTN-134's `npx --yes
// @immediately-run/baton@<version>`): pack the tarball `npm publish` would upload, install it
// into an empty directory, and run the installed `baton`. Fails when the tarball carries a file
// outside its allowlist, misses one the CLI needs, or its bin cannot start — the mistakes a
// checkout's own suite never sees, since it runs cli/baton.mjs with every devDependency present.
//
//   node scripts/check-package.mjs        (CI runs it before the release job may publish)
import { git } from '../src/defaults/git.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { assertOperatorSurface } from './check-operator-surface.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const SSH_ASSET = 'dist/baton-transport/ssh';
const ALLOWED = [/^package\.json$/, /^README\.md$/, /^LICENSE$/, /^NOTICE$/, /^dist\/baton\.mjs$/, /^dist\/legProcess\.mjs$/, /^dist\/legClient\.(mjs|d\.mts)$/, /^dist\/build\.json$/, /^dist\/defaults\/[\w./-]+\.(mjs|md)$/, /^dist\/defaults\/sources\/standard-[\w-]+\/((entry|course)|schemas\/[\w-]+@\d+)\.json$/, /^dist\/defaults\/course-assets\/[\w-]+\/schemas\/[\w-]+@\d+\.json$/, /^dist\/defaults\/leg-wrapper\.example$/, /^scripts\/cloud-runner\.sh$/, /^skills\/baton-(cloud-runner|person-legs)\/SKILL\.md$/];
const REQUIRED = ['package.json', 'LICENSE', 'NOTICE', 'dist/baton.mjs', SSH_ASSET, 'dist/legProcess.mjs', 'dist/legClient.mjs', 'dist/legClient.d.mts', 'dist/build.json', 'dist/defaults/tickets.mjs', 'dist/defaults/stubs/create-pr/implement.mjs', 'dist/defaults/courses/create-pr/implement.md', 'dist/defaults/leg-wrapper.example', 'scripts/cloud-runner.sh', 'skills/baton-cloud-runner/SKILL.md', 'skills/baton-person-legs/SKILL.md', 'dist/defaults/course-assets/build-app/schemas/document-answer@1.json'];

const fail = (msg) => {
  process.stderr.write(`check-package: ${msg}\n`);
  process.exit(1);
};

const dir = mkdtempSync(join(tmpdir(), 'baton-package-'));
try {
  // `npm pack` runs `prepack` (build:cli), as `npm publish` does.
  // npm 12 prints an object keyed by package name where npm 10 and 11 print a one-element array.
  const report = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', dir], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
  const packed = Array.isArray(report) ? report[0] : Object.values(report)[0];
  const files = packed.files.map((f) => f.path);
  const stray = files.filter((f) => f !== SSH_ASSET && !ALLOWED.some((re) => re.test(f)));
  if (stray.length) fail(`the tarball carries files outside its allowlist: ${stray.join(', ')}`);
  const missing = REQUIRED.filter((f) => !files.includes(f));
  if (missing.length) fail(`the tarball misses ${missing.join(', ')}`);
  const operatorSource = (path) => ({ version: pkg.version, source: readFileSync(join(ROOT, path), 'utf8'), label: path });
  assertOperatorSurface(operatorSource('dist/baton.mjs'), operatorSource('cli/baton.mjs'));

  const app = join(dir, 'app');
  execFileSync('mkdir', [app]);
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'consumer', private: true }));
  execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--silent', join(dir, packed.filename)], { cwd: app, stdio: ['ignore', 'ignore', 'inherit'] });
  accessSync(join(app, 'node_modules', pkg.name, SSH_ASSET), constants.X_OK);

  // The runner bundle and its leg wrapper load: `run` reaches its credential check (§6.4) and
  // stops there, so nothing contacts a Baton. The environment is cleared of any real credential.
  const env = { PATH: process.env.PATH, HOME: dir };
  // S-BTN-97: dashboard terms and implementation names resolve with no home, key or server.
  for (const [term, ...expected] of [
    ['Runners', 'Implementation: runner, runner_id', 'baton runner status ID'],
    ['Holds', 'prevents new offers', 'unanswered attempts-exhausted hold', 'eligible for one automatic retry', 'does not expire manual holds',
      'baton ticket hold TICKET\n', 'baton ticket unhold TICKET'],
    ['retry_after', 'delay before another attempt', '--retry-first-s sets the first delay', '--retry-factor multiplies it',
      '--retry-cap-s caps the delay', 'At --max-failed counted failures, the policy holds the ticket',
      'baton owner settings REPO --retry-first-s', 'baton owner settings REPO --retry default'],
  ]) {
    const lookup = spawnSync(join(app, 'node_modules', '.bin', 'baton'), ['vocabulary', 'show', term],
      { cwd: app, env: { ...env, BATON_URL: 'invalid' }, encoding: 'utf8' });
    if (lookup.status !== 0 || !expected.every(text => lookup.stdout.includes(text))) {
      fail(`packed vocabulary lookup for ${term}: ${lookup.stdout}${lookup.stderr}`);
    }
  }
  // Match loadCourse: the leg is outside the consumer's node_modules ancestry.
  const script = join(mkdtempSync(join(dir, 'baton-legs-')), 'leg.mjs');
  writeFileSync(script, `import { LegError } from '@immediately-run/baton/leg';
export function run(ctx) { if (typeof ctx.raise === 'function') throw new LegError('error.spec', 'test'); }
export function close(ctx, result) { return result; }
export function handoff(ctx) { return ctx.ticket; }
`);
  const wrapper = join(app, 'node_modules', pkg.name, 'dist', 'legProcess.mjs');
  const invoke = (call, args) => spawnSync(process.execPath, [wrapper, call, script], { cwd: app, env, input: JSON.stringify(args) + '\n', encoding: 'utf8', maxBuffer: 64 << 20 });
  const leg = invoke('run', [{}]);
  if (leg.status !== 4 || !leg.stdout.includes('"errorType":"error.spec"')) fail(`the installed leg wrapper lost the typed error:\n${leg.stdout}${leg.stderr}`);
  for (const [call, args, result] of [['close', [{}, 'marker'], 'marker'], ['handoff', [{ ticket: 'example:T' }], 'example:T']]) {
    const callback = invoke(call, args);
    if (callback.status !== 0 || !callback.stdout.includes(JSON.stringify({ ok: true, result }))) fail(`the installed leg wrapper could not call ${call}:\n${callback.stdout}${callback.stderr}`);
  }
  const run = spawnSync(join(app, 'node_modules', '.bin', 'baton'), ['run'], { cwd: app, env, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (!/no credential: BATON_KEY_FILE/.test(run.stderr)) fail(`the installed \`baton run\` did not reach its credential check:\n${run.stdout}${run.stderr}`);
  // B-97: the release dropped the transition's IR_BATON_* spellings — only they set, the same check.
  const legacy = spawnSync(join(app, 'node_modules', '.bin', 'baton'), ['run'], { cwd: app, env: { ...env, IR_BATON_TOKEN: 'legacy' }, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (!/no credential: BATON_KEY_FILE/.test(legacy.stderr)) fail(`the installed \`baton run\` still reads the dropped IR_BATON_* spellings:\n${legacy.stdout}${legacy.stderr}`);
  // The API client: an unknown role is refused by the CLI itself, before any request.
  const api = spawnSync(join(app, 'node_modules', '.bin', 'baton'), [], { cwd: app, env, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (!/baton admin … \| baton owner …/.test(api.stderr)) fail(`the installed \`baton\` did not print its usage:\n${api.stdout}${api.stderr}`);

  // The prebuilt stand-ins (build-cli.mjs PREBUILT) carry every name the entry imports from the
  // on-demand bundlers: `baton home list` reaches homeMain and BATON_HOME on an API command
  // reaches resolveHomes — each was `… is not a function` in the package while a checkout worked.
  const home = spawnSync(join(app, 'node_modules', '.bin', 'baton'), ['home', 'list'], { cwd: app, env, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (home.status !== 0 || !/no homes configured/.test(home.stdout)) fail(`the installed \`baton home list\` did not run:\n${home.stdout}${home.stderr}`);
  const homed = spawnSync(join(app, 'node_modules', '.bin', 'baton'), ['board', 'none'], { cwd: app, env: { ...env, BATON_HOME: 'none' }, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (/is not a function/.test(homed.stderr)) fail(`the installed \`baton\` misses a prebuilt export:\n${homed.stdout}${homed.stderr}`);

  // S-BTN-172: the filing check must read the consumer's spec parts, without running a
  // bundled script entry point before the CLI dispatches (B-444).
  const filingRepo = join(dir, 'filing');
  git(null, ['init', '-q', '-b', 'main', filingRepo]);
  for (const [file, text] of Object.entries({
    '.baton/baton.json': JSON.stringify({ items: 'tickets', default_course: 'create-pr', repos: {} }),
    'spec/BATON_SPEC/01-rules.md': '- **R-BTN-183 (review input).** `status: partly B-2`\n',
    'tickets/B-1.md': '---\ntitle: Filing check\nid: B-1\n---\n\n**Spec:** R-BTN-183\n',
    'tickets/B-2.md': '---\ntitle: Prerequisite\nid: B-2\n---\n',
  })) {
    const at = join(filingRepo, file);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, text);
  }
  git(filingRepo, ['add', '.baton', 'spec', 'tickets']);
  git(filingRepo, ['-c', 'user.name=Package check', '-c', 'user.email=package@example.test', 'commit', '-qm', 'filing fixture']);
  const filing = spawnSync(join(app, 'node_modules', '.bin', 'baton'), ['tickets', 'check', 'B-1', '--offline'], { cwd: filingRepo, env, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (filing.status !== 0 || !filing.stdout.includes('tickets/B-1.md: filing warning: B-2: the status of R-BTN-183')) {
    fail(`the installed CLI did not report the named ticket's filing warning:\n${filing.stdout}${filing.stderr}`);
  }

  // `baton repo init` (G1 of the 2026-10-19 gap run): the installed package scaffolds create-pr
  // with no checkout and no esbuild, naming the commit it was built from as the course's source.
  const buildFile = join(app, 'node_modules', '@immediately-run', 'baton', 'dist', 'build.json');
  const build = JSON.parse(readFileSync(buildFile, 'utf8'));
  if (build.dirty && process.env.CI) fail(`the package was built from a modified tree (${build.commit}); CI builds a clean one`);
  const repo = join(dir, 'repo');
  git(null, ['init', '-q', '-b', 'main', repo]);
  const init = spawnSync(join(app, 'node_modules', '.bin', 'baton'), ['repo', 'init'], { cwd: repo, env, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (build.dirty) {
    if (!/built from a modified tree/.test(init.stderr)) fail(`a modified-tree package's \`baton repo init\` did not refuse to pin itself:\n${init.stdout}${init.stderr}`);
  } else {
    if (init.status !== 0) fail(`the installed \`baton repo init\` failed:\n${init.stdout}${init.stderr}`);
    const settings = JSON.parse(readFileSync(join(repo, '.baton', 'baton.json'), 'utf8'));
    const want = `github/${build.repository}/${build.commit}/standard-create-pr`;
    if (settings.courses?.[0]?.source !== want) fail(`init named the source ${settings.courses?.[0]?.source}, not ${want}`);
    for (const f of ['.github/workflows/baton-sync.yml', '.baton/leg-wrapper.example']) {
      if (!existsSync(join(repo, f))) fail(`the installed \`baton repo init\` wrote no ${f}`);
    }
    if (!readFileSync(join(repo, '.github', 'workflows', 'baton-sync.yml'), 'utf8').includes(`ref: ${build.commit}`)) fail('the sync workflow does not pin the commit the package was built from');
    if (existsSync(join(repo, '.baton/courses/create-pr'))) fail('the installed init copied a sourced course into the home');
    // B-281's `--check`, re-scoped to B-139 (the owner, 2026-11-26): the installed CLI, at the
    // home's pin, finds no home copy beside an entry-only course, and reports one read-only.
    const check = () => spawnSync(join(app, 'node_modules', '.bin', 'baton'), ['repo', 'init', '--check'], { cwd: repo, env, encoding: 'utf8', maxBuffer: 64 << 20 });
    const clean = check();
    if (clean.status !== 0 || !/1 sourced course holds no home copies/.test(clean.stdout)) fail(`the installed CLI did not check its sourced course:\n${clean.stdout}${clean.stderr}`);
    const copy = join(repo, '.baton', 'courses', 'create-pr', 'legs', 'implement.mjs');
    const edited = 'throw new Error("the check must not execute this");\n';
    mkdirSync(dirname(copy), { recursive: true });
    writeFileSync(copy, edited);
    const drift = check();
    if (drift.status !== 1 || !/implement\.mjs differs from github\//.test(drift.stdout) || readFileSync(copy, 'utf8') !== edited) {
      fail(`the installed CLI did not report a home copy read-only:\n${drift.stdout}${drift.stderr}`);
    }
    rmSync(join(repo, '.baton', 'courses', 'create-pr'), { recursive: true });
    execFileSync('git', ['-C', repo, 'add', '.baton']);
    execFileSync('git', ['-C', repo, '-c', 'user.name=Package check', '-c', 'user.email=package@example.test', 'commit', '-qm', 'course entry']);
    const show = spawnSync(join(app, 'node_modules', '.bin', 'baton'), ['course', 'show', 'create-pr'], { cwd: repo, env, encoding: 'utf8', maxBuffer: 64 << 20 });
    if (show.status !== 0 || !['course.json', 'legs/implement.mjs', 'legs/implement.md'].every((name) => show.stdout.includes(`--- ${name} ---`))) {
      fail(`the installed CLI did not show the bundled course: ${show.error ?? show.stderr}\n${show.stdout?.slice(0, 400)}`);
    }

    // Use the committed tree, with no parents so the fixture also works in CI's shallow clone.
    const upstream = join(dir, 'upstream.git');
    const gitEnv = { ...env, GIT_AUTHOR_NAME: 'Package check', GIT_AUTHOR_EMAIL: 'package@example.test',
      GIT_COMMITTER_NAME: 'Package check', GIT_COMMITTER_EMAIL: 'package@example.test' };
    git(null, ['init', '--bare', '-q', '-b', 'main', upstream]);
    writeFileSync(join(upstream, 'objects', 'info', 'alternates'), git(ROOT, ['rev-parse', '--path-format=absolute', '--git-path', 'objects']));
    const pin = execFileSync('git', ['-C', upstream, 'commit-tree', `${build.commit}^{tree}`, '-m', 'source fixture'], { env: gitEnv, encoding: 'utf8', maxBuffer: 64 << 20 }).trim();
    execFileSync('git', ['-C', upstream, 'update-ref', 'refs/heads/main', pin], { env: gitEnv });
    const baton = (args, extraEnv = {}) => execFileSync(join(app, 'node_modules', '.bin', 'baton'), args, { cwd: repo, env: { ...env, ...extraEnv }, encoding: 'utf8', maxBuffer: 64 << 20 });
    // Only the producer's build identity changes; the fixture tree is byte-identical.
    writeFileSync(buildFile, JSON.stringify({ ...build, commit: pin }));
    baton(['repo', 'init', '--course', 'review-pr']);
    execFileSync('git', ['-C', repo, 'add', '.baton']);
    execFileSync('git', ['-C', repo, '-c', 'user.name=Package check', '-c', 'user.email=package@example.test', 'commit', '-qm', 'review-pr entry']);
    const bundled = baton(['course', 'show', 'review-pr']);
    writeFileSync(buildFile, JSON.stringify(build));
    const fetched = baton(['course', 'show', 'review-pr'], { GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: `url.${upstream}.insteadOf`, GIT_CONFIG_VALUE_0: `https://github.com/${build.repository.toLowerCase()}.git` });
    if (fetched !== bundled || !['course.json', 'sync.mjs', 'legs/review.mjs', 'legs/review.md'].every((name) => fetched.includes(`--- ${name} ---`))) {
      fail('the installed CLI did not read the same review-pr course from a different build pin');
    }
    if (fetched.includes('--- entry.json ---')) fail('the installed CLI still shows the retired entry.json');
  }

  process.stdout.write(`check-package OK — ${pkg.name}@${pkg.version}: ${files.length} files, ${Math.round(packed.size / 1024)} KB packed; the installed bin runs${build.dirty ? '; init refuses a modified-tree build' : `; init scaffolds create-pr at ${build.commit.slice(0, 10)}`}\n`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

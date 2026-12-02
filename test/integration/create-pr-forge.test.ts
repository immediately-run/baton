// Exercise S-BTN-12 completion confirmation through the shipped create-pr course (R-BTN-10).
import { execFile, execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { call as hostCall } from '#host';
import { gitText } from '../../src/defaults/git.mjs';
import { CREATE_PR_COURSE, stationsPr } from '../../src/defaults/course-pr';
import { commitsOf, type RecordedLeg } from '../../src/defaults/pr-markers';
import type { SourceTicket } from '../../src/defaults/tickets-markdown';
import { syncMain } from '../../src/defaults/sync';
import { courseReader } from '../../src/runner/main';
import { keyCall, ORIGIN, putRunnerGrant, register, rows, seedRetryPolicy, setAdminKeys, setClock } from '../helpers';
import { CODE_REPO, createPrForge, PR_URL } from '../lib/createPrForge';
import { testRunner } from '../lib/runnerRig';
import { makeKey } from '../lib/sshKeys';
import config from '../../.baton/baton.json';

const coursePath = '.baton/courses/create-pr';
const source = join(import.meta.dirname, '../..');
const fixture = join(import.meta.dirname, '../fixtures/create-pr-forge');
const ticket = 'home:T-1';
const file = 'tickets/T-1.md';
const branch = 'claude/T-1-fixture';
const refused = 'released:cannot-finish:blocked';
let dir: string, home: string, mirror: string, remote: string, syncKey: string, time: number;
let forge: Awaited<ReturnType<typeof createPrForge>> | undefined;
let board: { attestations?: unknown[]; closed?: unknown[] };

function identity(root: string) {
  gitText(root, 'config', 'user.name', 'Baton Fixture');
  gitText(root, 'config', 'user.email', 'fixture@example.test');
  gitText(root, 'config', 'commit.gpgsign', 'false');
}

function pushFiles(ref: string, files: Record<string, string>) {
  const tree = mkdtempSync(join(dir, 'edit-'));
  gitText(home, 'fetch', '-q', 'origin', ref);
  gitText(home, 'worktree', 'add', '-q', '--detach', tree, 'FETCH_HEAD');
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(tree, path, '..'), { recursive: true });
    writeFileSync(join(tree, path), text);
  }
  gitText(tree, 'add', '--', ...Object.keys(files));
  gitText(tree, 'commit', '--allow-empty', '-qm', 'Fixture advance');
  const sha = gitText(tree, 'rev-parse', 'HEAD');
  gitText(tree, 'push', '-q', 'origin', `HEAD:refs/heads/${ref}`);
  gitText(home, 'worktree', 'remove', tree);
  return sha;
}

function syntheticMerge(base: string, head: string, message = 'Fixture merge candidate') {
  const tree = gitText(remote, 'merge-tree', '--write-tree', base, head);
  gitText(remote, 'config', 'user.name', 'Fixture Forge');
  gitText(remote, 'config', 'user.email', 'forge@example.test');
  const oid = gitText(remote, 'commit-tree', tree, '-p', base, '-p', head, '-m', message);
  gitText(remote, 'update-ref', 'refs/pull/7/merge', oid);
  return oid;
}

// Use the shipped standard stub in a child so fake gh can talk to the forge in this process.
async function stub(leg: 'run-tests' | 'fix' | 'merge', station = 'pr-open', forgeAtHome = false, decision_answers?: { decision: string; answer: string }[]) {
  const ctx = { checkout: home, leg, ticket: { id: ticket, path: file }, claim: { station, nonce: 'fixture-claim' },
    snapshot: { sha: gitText(home, 'rev-parse', 'HEAD') }, default_branch: 'main', decision_answers,
    forge_home: forgeAtHome ? { forge: 'github', path: CODE_REPO, webBase: `https://github.com/${CODE_REPO}` }
      : { forge: 'git', path: 'acme/home', webBase: null },
    forge_repositories: [{ path: CODE_REPO, forge: 'github', web_base: `https://github.com/${CODE_REPO}` }] };
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
    import { run, close } from './${coursePath}/legs/${leg}.mjs';
    const ctx = ${JSON.stringify(ctx)};
    const result = await run(ctx);
    console.log(JSON.stringify({ ...result, evidence: await close(ctx, result) }));
  `], { cwd: home });
  return JSON.parse(stdout);
}
const gate = () => stub('run-tests');

async function setup(forgeAtHome = false, reviewLimit?: number) {
  time = Date.now();
  await setClock(time);
  dir = mkdtempSync(join(tmpdir(), 'baton-create-pr-forge-'));
  home = join(dir, 'home');
  mirror = join(dir, 'sync');
  remote = join(dir, 'remote.git');
  syncKey = join(dir, 'sync-key');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', syncKey]);
  const publicKey = execFileSync('ssh-keygen', ['-y', '-f', syncKey], { encoding: 'utf8' }).trim();
  const admin = await makeKey('ssh-ed25519', 'admin');
  const owner = await makeKey('ssh-ed25519', 'owner');
  await setAdminKeys(admin);
  const repo = await keyCall(admin, '/v1/admin/repositories', {
    id: 'home', github: forgeAtHome ? CODE_REPO : 'acme/home',
    ...(forgeAtHome ? { forge: 'github', remote: `ssh://git@github.com/${CODE_REPO}` }
      : { forge: 'git', remote: 'ssh://git@localhost/home.git' }), default_branch: 'main',
    sync_keys: [{ public_key: publicKey, role: 'sync' }], owner_keys: [owner.publicKey], cut_over: true,
  });
  expect(repo.status, JSON.stringify(repo.json)).toBe(200);
  if (!forgeAtHome) {
    const settings = await keyCall(owner, '/v1/owner/home/settings', {
      code_repos: [{ path: CODE_REPO, forge: 'github', host: 'github.com', repo_id: '7001', owner_id: '31' }],
    }, 'PUT');
    expect(settings.status, JSON.stringify(settings.json)).toBe(200);
  }
  await register();
  await putRunnerGrant({ credential_id: 'vm-a', repository_id: 'home', capabilities: ['agent-venue'], granted_by: 'admin:test', granted_at: time });

  gitText(dir, 'init', '-q', '--bare', '-b', 'main', remote);
  gitText(dir, 'clone', '-q', remote, home);
  identity(home);
  cpSync(join(source, coursePath), join(home, coursePath), { recursive: true });
  // Baton's own course makes one review pass until the pinned executor can run two; the shipped
  // default makes two, and these tests cover that run (S-BTN-370).
  const courseFile = join(home, coursePath, 'course.json');
  const course = JSON.parse(readFileSync(courseFile, 'utf8'));
  course.legs.review.passes = { count: 2, on: 'first-run' };
  if (reviewLimit != null) course.legs.review.max_runs = reviewLimit;
  writeFileSync(courseFile, `${JSON.stringify(course, null, 2)}\n`);
  writeFileSync(join(home, '.baton/baton.json'), JSON.stringify({
    items: 'tickets', ticket_prefix: 'T', default_course: 'create-pr', courses: config.courses,
    agent_command: `node '${join(fixture, 'agent.mjs')}'`, repos: { code: CODE_REPO },
  }));
  mkdirSync(join(home, 'tickets'));
  writeFileSync(join(home, file), '---\nid: T-1\ntitle: Fixture change\nstatus: available\nrepos: [code]\n---\n\nFixture work.\n');
  writeFileSync(join(home, 'package.json'), '{"name":"fixture-home","scripts":{"test":"exit 0"}}');
  gitText(home, 'add', '.baton', 'tickets', 'package.json');
  gitText(home, 'commit', '-qm', 'Fixture home');
  gitText(home, 'push', '-q', 'origin', 'main');
  gitText(home, 'switch', '-qc', branch);
  writeFileSync(join(home, 'change.txt'), 'Fixture change\n');
  gitText(home, 'add', 'change.txt');
  gitText(home, 'commit', '-qm', 'Fixture change');
  const head = gitText(home, 'rev-parse', 'HEAD');
  gitText(home, 'push', '-q', 'origin', branch);
  gitText(home, 'config', `url.${remote}.insteadOf`, `https://github.com/${CODE_REPO}.git`);
  gitText(home, 'switch', '-q', 'main');
  gitText(home, 'branch', '-D', branch);
  gitText(dir, 'clone', '-q', remote, mirror);
  if (forgeAtHome) {
    const ssh = join(dir, 'fixture-ssh');
    writeFileSync(ssh, `#!/bin/sh\nexec git-upload-pack '${remote}'\n`, { mode: 0o755 });
    // Keep the forge URL for sync's identity check without inheriting the gate's SSH transport.
    vi.stubEnv('GIT_SSH_COMMAND', `"${ssh}"`);
    vi.stubEnv('GIT_SSH_VARIANT', 'simple');
    gitText(mirror, 'remote', 'set-url', 'origin', `ssh://git@github.com/${CODE_REPO}`);
  }
  forge = await createPrForge(head, () => time);
  const gh = join(dir, 'gh');
  cpSync(join(fixture, 'gh.mjs'), gh);
  // No extension at the executable path; the fixture's package is ESM.
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  execFileSync('chmod', ['+x', gh]);
  vi.stubEnv('PATH', `${dir}:${process.env.PATH}`);
  vi.stubEnv('TEST_FORGE_URL', forge.url);
  vi.stubEnv('TEST_FORGE_REPO', CODE_REPO);
  vi.stubEnv('TEST_PR_URL', PR_URL);
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'BATON_AGENT_WRAPPER']) vi.stubEnv(name, undefined);
  const fetchLocal = fetch;
  const url = forge.url;
  vi.stubGlobal('fetch', (input: string | URL, init?: RequestInit) => {
    const at = new URL(input);
    if (at.origin !== 'https://api.github.com') throw new Error(`unexpected forge origin ${at.origin}`);
    return fetchLocal(`${url}${at.pathname}${at.search}`, init);
  });
}

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await forge?.close();
  forge = undefined;
  rmSync(dir, { recursive: true, force: true });
});

async function sync() {
  await setClock(time += 1000);
  gitText(mirror, 'pull', '-q', '--ff-only');
  const logs: string[] = [];
  board = {};
  process.env.GITHUB_TOKEN = 'fixture-token';
  try {
    expect(await syncMain({ root: mirror, url: ORIGIN, syncKey, log: (line) => logs.push(line), transport: async (req) => {
      if (new URL(req.url).pathname.endsWith('/board') && req.method === 'POST') {
        board = await req.clone().json();
      }
      return hostCall(req);
    } }), logs.join('\n')).toBe(0);
  } finally {
    delete process.env.GITHUB_TOKEN;
  }
}

async function run(leg: string, expected = ticket) {
  const log: string[] = [];
  const runner = testRunner({ home, repository: 'home', session: 'create-pr-forge', courses: courseReader(home, 'home')(),
    stateFile: join(dir, 'runner.json'), now: () => time, bounds: { legs: [leg], maxLegs: 1 }, log: (line) => log.push(line) });
  try {
    const outcome = await runner.runOnce();
    expect(outcome, log.join('\n')).toMatchObject({ ticket: expected });
    return { outcome, log };
  } finally {
    runner.stop();
  }
}

const station = async () => (await rows<{ station: string; next_leg: string | null }>(
  'SELECT station, next_leg FROM ticket_stations WHERE ticket_id = ?', ticket))[0];
const end = async () => (await rows<{ id: number; ended_at_sha: string; end_detail: string | null; confirmed_at: number | null }>(
  'SELECT id, ended_at_sha, end_detail, confirmed_at FROM claims WHERE ticket_id = ? ORDER BY id DESC LIMIT 1', ticket))[0];

async function confirmEvidence(evidence: string) {
  const claim = await end();
  expect(claim).toMatchObject({ ended_at_sha: evidence, confirmed_at: null });
  await sync();
  expect(board.attestations).toContainEqual({ ref: String(claim.id), ticket: 'T-1', type: 'std:git.evidence@1', value: { claim: claim.id, evidence, found: true } });
  expect(await end()).toMatchObject({ id: claim.id, confirmed_at: time });
}

async function review(verdict: 'approve' | 'changes') {
  await sync();
  expect(await station()).toEqual({ station: 'pr-open', next_leg: 'review' });
  vi.stubEnv('TEST_VERDICT', verdict);
  const { outcome, log } = await run('review');
  expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'suspended:reviewed' });
  const [comment] = forge!.comments;
  expect(comment?.body).toContain(`<!-- baton:verdict ${verdict} -->`);
  await confirmEvidence(comment.html_url);
  expect(await station()).toEqual({ station: 'reviewed', next_leg: verdict === 'approve' ? 'merge' : 'fix' });
}

function readPrHead() {
  const f = forge!;
  f.pr.head.sha = gitText(remote, 'rev-parse', branch);
  const prefix = `/repos/${CODE_REPO}`;
  f.routes[`${prefix}/commits/${f.pr.head.sha}/check-runs`] = { check_runs: f.checks };
  f.routes[`${prefix}/pulls/7/commits`] = commitsOf((args) => gitText(remote, ...args), ['--first-parent', branch, '--not', 'main'])
    .map((c) => {
      if (c.parent) f.routes[`${prefix}/git/commits/${c.parent}`] = { tree: { sha: gitText(remote, 'rev-parse', `${c.parent}^{tree}`) } };
      return { sha: c.sha, parents: c.parent ? [{ sha: c.parent }] : [], commit: { tree: { sha: c.tree },
        message: c.message, committer: { date: new Date(c.at).toISOString() } } };
    });
}

async function testHead() {
  await run('run-tests');
  readPrHead();
}

describe('shipped create-pr against a fake forge', () => {
  beforeEach(() => setup());
  it('confirms the review comment URL through the forge evidence read', async () => {
    await review('approve');
    expect(forge!.calls).toContain(`/repos/${CODE_REPO}/issues/comments/${forge!.comments[0].id}`);
  });

  it('S-BTN-370 the first review round makes two blind passes in parallel, then one merge pass answers', async () => {
    const log = join(dir, 'passes.log');
    vi.stubEnv('TEST_PASS_LOG', log);
    await review('approve');
    const starts = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(starts).toHaveLength(3);
    expect(starts.slice(0, 2).map((x) => [x.pass, x.mode, x.outputs]).sort()).toEqual([['0', 'pass', null], ['1', 'pass', null]]);
    expect(starts[2]).toEqual({ pass: '0', mode: 'merge', outputs: [[{ severity: 'nit', title: 'finding of pass 0' }], [{ severity: 'nit', title: 'finding of pass 1' }]] });
    expect(forge!.comments).toHaveLength(1);
  });

  it('S-BTN-370 a pass that leaves no findings fails the run, and no merge runs', async () => {
    const log = join(dir, 'passes.log');
    vi.stubEnv('TEST_PASS_LOG', log);
    vi.stubEnv('TEST_PASS_SILENT', '1');
    vi.stubEnv('TEST_VERDICT', 'approve');
    await sync();
    const { outcome, log: lines } = await run('review');
    expect(outcome, lines.join('\n')).toMatchObject({ end_reason: 'released:cannot-finish:contract-output' });
    expect(lines.join('\n')).toContain('pass 1 of 2 left no findings list');
    expect(readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l).mode)).not.toContain('merge');
    expect(forge!.comments).toHaveLength(0);
  });

  it('confirms the fix commit pushed by the agent even after switching to main', async () => {
    await review('changes');
    vi.stubEnv('TEST_FIX_SWITCH_BACK', '1');
    const { outcome, log } = await run('fix');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'suspended:fixed' });
    const evidence = gitText(remote, 'rev-parse', `refs/heads/${branch}`);
    expect(evidence).not.toBe(forge!.pr.head.sha);
    await confirmEvidence(evidence);
  });

  // S-BTN-230 (PR test routing), S-BTN-12 (completion from forge evidence).
  it('pushes the clean default-branch merge before the fix agent starts', async () => {
    await review('changes');
    const base = pushFiles('main', { 'base.txt': 'New on main\n' });
    vi.stubEnv('TEST_FIX_BASE', base);
    const { outcome, log } = await run('fix');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'suspended:fixed' });
    expect(gitText(remote, 'rev-parse', `${branch}~1^2`)).toBe(base);
  });

  it('routes a conflicting candidate to fix without npm and leaves the conflict for the fix agent', async () => {
    await review('changes');
    const base = pushFiles('main', { 'change.txt': 'Conflicting change on main\n' });
    const original = gitText(remote, 'rev-parse', branch);
    const result = await gate();
    expect(result).toMatchObject({ reached: 'pr-open', next: 'fix', tests: 'red', tested: original });
    expect(result.tail).toContain('conflicts with the default branch');
    expect(result.tail).toContain('no tests ran');
    expect(gitText(remote, 'rev-parse', `${branch}^{tree}`)).toBe(gitText(remote, 'rev-parse', `${original}^{tree}`));
    vi.stubEnv('TEST_FIX_CONFLICT', '1');
    const { outcome, log } = await run('fix');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'suspended:fixed' });
    expect(gitText(remote, 'rev-parse', `${branch}^2`)).toBe(base);
  });

  it('tests the scratch merge with its own changed npm lockfile, without lifecycle scripts', async () => {
    const dependencies = { 'fixture-dep': 'file:dep' };
    const pkg = { name: 'merge-test', version: '1.0.0', dependencies, scripts: {
      prepare: 'exit 42', test: `node -e "const fs = require('node:fs'); if (!fs.existsSync('base.txt') || fs.existsSync('node_modules/from-home') || require('fixture-dep') !== 42) process.exit(1)"`,
    } };
    mkdirSync(join(home, 'node_modules'));
    writeFileSync(join(home, 'node_modules/from-home'), 'Only in the home install\n');
    const original = pushFiles(branch, {
      'dep/package.json': JSON.stringify({ name: 'fixture-dep', version: '1.0.0' }),
      'dep/index.js': 'module.exports = 42;\n',
      'package.json': JSON.stringify(pkg),
      'package-lock.json': JSON.stringify({ name: pkg.name, version: pkg.version, lockfileVersion: 3, packages: {
        '': { name: pkg.name, version: pkg.version, dependencies },
        dep: { name: 'fixture-dep', version: '1.0.0' },
        'node_modules/fixture-dep': { resolved: 'dep', link: true },
      } }),
    });
    const base = pushFiles('main', { 'base.txt': 'Only added on main\n' });
    const result = await gate();
    expect(result).toMatchObject({ tests: 'green', next: 'review', tested: original });
    expect(gitText(remote, 'show', '-s', '--format=%B', branch)).toContain(`Baton-Tested-Base: ${base}`);
    expect(gitText(remote, 'rev-parse', `${branch}^`)).toBe(original);
    expect(gitText(home, 'status', '--porcelain', '--untracked-files=no')).toBe('');
  });

  it('tests and prepares the explicitly mapped PR, never the stale patterned ref', async () => {
    const stale = pushFiles(branch, { 'package.json': '{"scripts":{"test":"exit 0"}}' });
    const real = 'real-pr';
    gitText(remote, 'branch', real, branch);
    forge!.pr.head.ref = real;
    forge!.pr.head.sha = pushFiles(real, { 'package.json': '{"scripts":{"test":"exit 1"}}' });
    writeFileSync(join(home, file), `---\nid: T-1\nprs: [${PR_URL}]\n---\n`);
    const base = pushFiles('main', { 'base.txt': 'New on main\n' });
    const result = await stub('run-tests', 'pr-open', true);
    expect(result).toMatchObject({ branch: real, tested: forge!.pr.head.sha, tests: 'red', next: 'fix' });
    forge!.pr.head.sha = result.marker;
    vi.stubEnv('TEST_FIX_BRANCH', real);
    vi.stubEnv('TEST_FIX_BASE', base);
    expect(await stub('fix', 'pr-open', true)).toMatchObject({ reached: 'fixed' });
    expect(gitText(remote, 'rev-parse', `${real}~1^2`)).toBe(base);
    expect(gitText(remote, 'rev-parse', branch)).toBe(stale);
  });

  it.each([false, true])('credits preparation only if the tested candidate changed (changed: %s)', async (changed) => {
    pushFiles(branch, { 'package.json': '{"scripts":{"test":"exit 1"}}' });
    pushFiles('main', { 'base.txt': 'Tested on main\n' });
    const red = await gate();
    expect(red).toMatchObject({ tests: 'red', next: 'fix' });
    if (changed) pushFiles('main', { 'base.txt': 'Changed since the test\n' });
    vi.stubEnv('TEST_FIX_NOOP', '1');
    const fix = stub('fix');
    if (changed) expect(await fix).toMatchObject({ reached: 'fixed' });
    else await expect(fix).rejects.toThrow('the fix leg pushed nothing');
    expect(gitText(remote, 'rev-parse', `${branch}^`)).toBe(red.marker);
    const base = gitText(remote, 'rev-parse', 'main');
    const commits = commitsOf((args) => gitText(remote, ...args), [branch, '--not', 'main']);
    const posted = { id: 'T-1', depends_on: [], blocked_by: [] } as unknown as SourceTicket;
    const placed = stationsPr({ tickets: [posted], closed: new Set(), graph: CREATE_PR_COURSE, defaultHead: base,
      facts: [{ number: 1, state: 'open', head: branch, checks: [], reviews: [], pushedAt: 0, commits }],
      baton: { legs: [{ leg: 'run-tests', ticket: 'T-1', evidence: red.marker, claim_nonce: 'fixture-claim' }] },
    }).stations['T-1'];
    expect(placed).toMatchObject(changed ? { station: 'fixed', next_leg: 'run-tests' } : { station: 'pr-open', next_leg: 'fix' });
  });

  it('S-BTN-230: ignores repeated no-op preparations but counts a recorded same-tree conflict resolution', async () => {
    const openedAt = Number(gitText(remote, 'show', '-s', '--format=%ct', branch)) * 1000;
    vi.stubEnv('GIT_COMMITTER_DATE', new Date(openedAt + 1000).toISOString());
    const head = pushFiles(branch, { 'package.json': '{"scripts":{"test":"exit 1"}}' });
    const testedBase = pushFiles('main', { 'base.txt': 'Tested on main\n' });
    vi.stubEnv('GIT_COMMITTER_DATE', new Date(openedAt + 3000).toISOString());
    forge!.pr.head.sha = head;
    const red = await stub('run-tests', 'reviewed', true);
    forge!.pr.head.sha = red.marker;
    vi.stubEnv('TEST_FIX_NOOP', '1');
    await expect(stub('fix', 'reviewed', true)).rejects.toThrow('the fix leg pushed nothing');
    const prepared = gitText(remote, 'rev-parse', branch);
    expect(gitText(remote, 'rev-parse', `${branch}^`)).toBe(red.marker);
    forge!.pr.head.sha = prepared;
    await expect(stub('fix', 'reviewed', true)).rejects.toThrow('the fix leg pushed nothing');
    expect(gitText(remote, 'rev-parse', branch)).toBe(prepared);

    const verdictUrl = `https://github.com/${CODE_REPO}/pull/1#issuecomment-1`;
    const place = (defaultHead: string, fixes: RecordedLeg[] = []) => stationsPr({
      tickets: [{ id: 'T-1', depends_on: [], blocked_by: [] } as unknown as SourceTicket],
      closed: new Set(), graph: CREATE_PR_COURSE, defaultHead,
      facts: [{ number: 1, state: 'open', head: branch, checks: [], pushedAt: 0,
        reviews: [{ author: 'reviewer', state: 'APPROVED', submittedAt: openedAt + 2000, url: verdictUrl }],
        commits: commitsOf((args) => gitText(remote, ...args), ['--first-parent', branch, '--not', 'main']),
      }],
      baton: { legs: [...fixes,
        { leg: 'review', ticket: 'T-1', evidence: verdictUrl, claim_nonce: 'fixture-claim', reached: 'reviewed' },
        { leg: 'run-tests', ticket: 'T-1', evidence: red.marker, claim_nonce: 'fixture-claim', reached: 'reviewed' },
      ] },
    }).stations['T-1'];
    const before = place(testedBase);
    expect(before).toMatchObject({ station: 'reviewed', next_leg: 'fix' });

    const advanced = pushFiles('main', {});
    await expect(stub('fix', 'reviewed', true)).rejects.toThrow('the fix leg pushed nothing');
    const preparedAgain = gitText(remote, 'rev-parse', branch);
    expect(gitText(remote, 'rev-parse', `${branch}^1`, `${branch}^2`).split('\n')).toEqual([prepared, advanced]);
    expect(gitText(remote, 'rev-parse', `${branch}^{tree}`)).toBe(gitText(remote, 'rev-parse', `${prepared}^{tree}`));
    expect(place(testedBase)).toMatchObject({ station: 'reviewed', next_leg: 'fix', path: before.path });
    expect(place(advanced)).toMatchObject({ station: 'reviewed', next_leg: 'run-tests', path: before.path });

    forge!.pr.head.sha = preparedAgain;
    await expect(stub('fix', 'reviewed', true)).rejects.toThrow('the fix leg pushed nothing');
    expect(gitText(remote, 'rev-parse', branch)).toBe(preparedAgain);

    const conflicting = pushFiles('main', { 'change.txt': 'Conflicting change on main\n' });
    vi.stubEnv('TEST_FIX_NOOP', '');
    vi.stubEnv('GIT_COMMITTER_DATE', new Date(openedAt + 4000).toISOString());
    vi.stubEnv('TEST_FIX_CONFLICT', 'ours');
    vi.stubEnv('TEST_FIX_SWITCH_BACK', '1');
    const resolved = await stub('fix', 'reviewed', true);
    expect(resolved).toMatchObject({ reached: 'fixed' });
    expect(gitText(home, 'branch', '--show-current')).toBe('main');
    expect(resolved.evidence).toBe(gitText(remote, 'rev-parse', branch));
    expect(gitText(remote, 'rev-parse', `${branch}^1`, `${branch}^2`).split('\n')).toEqual([preparedAgain, conflicting]);
    expect(gitText(remote, 'rev-parse', `${branch}^{tree}`)).toBe(gitText(remote, 'rev-parse', `${preparedAgain}^{tree}`));
    const fix = { leg: 'fix', ticket: 'T-1', evidence: resolved.evidence, claim_nonce: 'fixture-claim', reached: 'fixed' };
    expect(place(conflicting, [{ ...fix, ticket: 'OTHER' }])).toMatchObject({ station: 'reviewed', next_leg: 'run-tests', path: before.path });
    expect(place(conflicting, [fix])).toMatchObject({ station: 'fixed', next_leg: 'run-tests',
      path: [...before.path, { leg: 'fix', reached: 'fixed' }],
    });
  });

  it('ends run-tests and fix at merged when the forge confirms the merge', async () => {
    await review('changes');
    forge!.pr.state = 'closed';
    forge!.pr.merged_at = new Date(time).toISOString();
    forge!.pr.merge_commit_sha = forge!.pr.head.sha;
    const head = gitText(remote, 'rev-parse', branch);
    gitText(home, 'push', 'origin', `${head}:refs/heads/main`);
    expect(await gate()).toMatchObject({ end: 'done', reached: 'merged', evidence: null, detail: expect.stringContaining(`${CODE_REPO}#7`) });
    const { outcome, log } = await run('fix');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'done' });
    expect(await rows('SELECT end_detail FROM claims WHERE ticket_id = ? ORDER BY id DESC LIMIT 1', ticket))
      .toEqual([{ end_detail: expect.stringContaining(`${CODE_REPO}#7`) }]);
    expect(gitText(remote, 'rev-parse', branch)).toBe(head);
  });

  it('does not skip testing or fixing for a main merge whose SHA is not on main', async () => {
    forge!.pr.state = 'closed';
    forge!.pr.merged_at = new Date(time).toISOString();
    forge!.pr.merge_commit_sha = forge!.pr.head.sha;
    expect(await gate()).toMatchObject({ reached: 'pr-open', tests: 'green' });
    expect(await stub('fix', 'reviewed')).toMatchObject({ reached: 'fixed' });
  });

  it('does not start the merge agent if a base-only advance made its candidate red', async () => {
    expect(await stub('run-tests', 'pr-open', true)).toMatchObject({ tests: 'green' });
    forge!.pr.head.sha = gitText(remote, 'rev-parse', branch);
    pushFiles('main', { 'package.json': '{"scripts":{"test":"exit 1"}}' });
    await expect(stub('merge', 'reviewed', true)).rejects.toThrow('refusing to merge: npm run test exited 1');
    expect(forge!.merge.attempts).toBe(0);
    expect(await stub('run-tests', 'reviewed', true)).toMatchObject({ reached: 'reviewed', next: 'fix', tests: 'red' });
  });

  it('S-BTN-372 suspends on the forge-proved base failure, then blocks a red current candidate', async () => {
    const f = forge!;
    const api = `/repos/${CODE_REPO}`;
    const base = pushFiles('main', { 'base.txt': 'old base' });
    const merge = syntheticMerge(base, f.pr.head.sha);
    f.pr.merge_commit_sha = merge;
    f.routes[`${api}/git/commits/${merge}`] = { sha: merge, parents: [{ sha: base }, { sha: f.pr.head.sha }] };
    const check = (oid: string, conclusion: string) => {
      f.routes[`${api}/commits/${oid}/check-runs?filter=latest`] = { total_count: 1,
        check_runs: [{ name: 'CI', head_sha: oid, status: 'completed', app: { id: 1 }, conclusion }] };
    };
    f.routes[`${api}/commits/${merge}/check-runs?filter=latest`] = { total_count: 0, check_runs: [] };
    f.routes[`${api}/commits/${f.pr.head.sha}/check-runs?filter=latest`] = { total_count: 1,
      check_runs: [{ name: 'CI', head_sha: f.pr.head.sha, status: 'completed', app: { id: 1, slug: 'github-actions' },
        check_suite: { id: 42 }, conclusion: 'failure' }] };
    const actions = `${api}/actions/runs?check_suite_id=42`;
    const run = { check_suite_id: 42, event: 'pull_request', head_sha: f.pr.head.sha,
      pull_requests: [{ number: 7, base: { sha: base }, head: { sha: f.pr.head.sha } }] };
    f.routes[actions] = { total_count: 1, workflow_runs: [run] };
    check(base, 'failure');
    // The association can be the live PR even on an older run. It doesn't prove the tested base.
    await expect(stub('merge', 'reviewed', true)).rejects.toThrow('no base-bound landing operation');
    run.head_sha = merge;
    expect(await stub('merge', 'reviewed', true)).toMatchObject({ suspend: true, reached: 'reviewed', next: 'merge', evidence: null });
    check(base, 'success');
    const current = pushFiles('main', { 'package.json': '{"scripts":{"test":"exit 1"}}' });
    await expect(stub('merge', 'reviewed', true)).rejects.toThrow('refusing to merge: npm run test exited 1');
    check(base, 'failure');
    check(current, 'success');
    f.routes[`${api}/compare/${base}...${current}`] = { status: 'ahead' };
    // Neither the old failed candidate nor a green check on the new base alone replaces testing
    // the approved head and the new base together.
    await expect(stub('merge', 'reviewed', true)).rejects.toThrow('refusing to merge: npm run test exited 1');
    f.routes[actions] = { total_count: 0, workflow_runs: [] };
    check(merge, 'success');
    await expect(stub('merge', 'reviewed', true)).rejects.toThrow('refusing to merge: npm run test exited 1');
    expect(f.merge.attempts).toBe(0);
    expect(gitText(remote, 'rev-parse', branch)).toBe(f.pr.head.sha);
  });

  it('S-BTN-372 does not launch a head-only merge when the base moves after the candidate test', async () => {
    const testedBase = gitText(remote, 'rev-parse', 'main');
    const nextBase = pushFiles(branch, { 'next-base.txt': 'concurrent change' });
    forge!.pr.head.sha = nextBase;
    const bin = join(dir, 'npm');
    // The fake check passes and moves the remote default branch before returning to the stub.
    writeFileSync(bin, `#!/bin/sh\nexec git --git-dir='${remote}' update-ref refs/heads/main '${nextBase}' '${testedBase}'\n`, { mode: 0o755 });
    await expect(stub('merge', 'reviewed', true)).rejects.toThrow('default branch moved while testing');
    expect(gitText(remote, 'rev-parse', 'main')).toBe(nextBase);
    expect(forge!.merge.attempts).toBe(0);
  });

  it('S-BTN-372 suspends and sync verifies the locator when Git cannot fetch the object', async () => {
    await review('approve');
    const f = forge!;
    const api = `/repos/${CODE_REPO}`;
    const base = gitText(remote, 'rev-parse', 'main');
    const merge = 'e'.repeat(40); // Known to the forge API, not advertised or fetchable from origin.
    f.pr.merge_commit_sha = merge;
    f.routes[`${api}/git/commits/${merge}`] = { sha: merge, parents: [{ sha: base }, { sha: f.pr.head.sha }] };
    f.routes[`${api}/git/ref/heads/main`] = { object: { sha: base } };
    for (const oid of [base, merge]) {
      f.routes[`${api}/commits/${oid}/check-runs?filter=latest`] = { total_count: 1,
        check_runs: [{ name: 'CI', head_sha: oid, status: 'completed', app: { id: 1 }, conclusion: 'failure' }] };
    }
    expect(await stub('merge', 'reviewed', true)).toMatchObject({ suspend: true, reached: 'reviewed', next: 'merge' });
    expect(f.comments.at(-1)?.body).toBe(`<!-- baton:base-candidate main ${f.pr.head.sha} ${merge} -->`);
    f.pr.merge_commit_sha = null;
    await sync();
    expect(await rows(`SELECT state, waiting_on FROM ticket_next_legs WHERE ticket_id = ? AND leg = 'merge'`, ticket))
      .toEqual([{ state: 'waiting', waiting_on: 'default-branch-red' }]);
  });

  it('S-BTN-372 queues both merge legs on recovery and raises one repository condition', async () => {
    await review('approve');
    const f = forge!;
    const api = `/repos/${CODE_REPO}`;
    const base = pushFiles('main', { 'base.txt': 'old base' });
    const merge = syntheticMerge(base, f.pr.head.sha, 'Long merge message\n\n' + 'x'.repeat(48 * 1024));
    f.pr.merge_commit_sha = merge;
    f.routes[`${api}/git/commits/${merge}`] = { sha: merge, parents: [{ sha: base }, { sha: f.pr.head.sha }] };
    const check = (oid: string, conclusion: string) => {
      f.routes[`${api}/commits/${oid}/check-runs?filter=latest`] = { total_count: 1,
        check_runs: [{ name: 'CI', head_sha: oid, status: 'completed', app: { id: 1 }, conclusion }] };
    };
    check(merge, 'failure');
    check(base, 'failure');
    f.routes[`${api}/git/ref/heads/main`] = { object: { sha: base } };
    expect(await stub('merge', 'reviewed', true)).toMatchObject({ suspend: true, reached: 'reviewed', next: 'merge' });
    const [part, lastPart, locator] = f.comments.slice(-3);
    expect(locator.body).toBe(`<!-- baton:base-candidate main ${f.pr.head.sha} ${merge} parts:2 -->`);
    expect(f.comments.slice(-3).every(({ body }) => body.length <= 65_536)).toBe(true);
    // Both the live ref and the REST commit object disappear before the first sync.
    f.pr.merge_commit_sha = null;
    delete f.routes[`${api}/git/commits/${merge}`];
    gitText(remote, 'update-ref', '-d', 'refs/pull/7/merge');
    const second = 'c'.repeat(40);
    f.prs.push({ ...f.pr, number: 8, head: { ...f.pr.head, ref: 'claude/T-2-fixture' }, merge_commit_sha: second });
    f.routes[`${api}/pulls/8/commits`] = f.routes[`${api}/pulls/7/commits`];
    f.routes[`${api}/issues/8/comments`] = [];
    f.routes[`${api}/git/commits/${second}`] = { sha: second, parents: [{ sha: base }, { sha: f.pr.head.sha }] };
    check(second, 'failure');
    pushFiles('main', { 'tickets/T-2.md': '---\nid: T-2\ntitle: Second PR\nstatus: available\nrepos: [code]\n---\n\nSecond change.\n' });
    const next = () => rows(`SELECT ticket_id, state, waiting_on FROM ticket_next_legs WHERE leg = 'merge' ORDER BY ticket_id`);
    const notice = () => rows(`SELECT ticket_id, outcome FROM conditions WHERE type = 'baton.default-branch-red'`);
    const finalChunk = lastPart.body;
    lastPart.body = '';
    await sync(); // An incomplete handoff cannot supply the missing parents.
    expect(await next()).toContainEqual({ ticket_id: ticket, state: 'ready', waiting_on: null });
    lastPart.body = finalChunk;
    const firstChunk = part.body;
    part.body = firstChunk.replace(/([A-Za-z0-9_-]) -->$/, (_, c) => `${c === 'A' ? 'B' : 'A'} -->`);
    await sync(); // A complete handoff with the wrong hash cannot supply the missing parents.
    expect(f.calls).toContain(`${api}/git/commits/${merge}`);
    expect(await next()).toContainEqual({ ticket_id: ticket, state: 'ready', waiting_on: null });
    part.body = firstChunk;
    check(merge, 'queued'); // Even a valid Git object is not proof of a red check.
    await sync();
    expect(await next()).toContainEqual({ ticket_id: ticket, state: 'ready', waiting_on: null });
    check(merge, 'failure');

    // A newer handoff for the same head is incomplete, and its commit lookup also fails.
    // Sync must still discover the older intact proof before any wait has been persisted.
    const newer = 'd'.repeat(40);
    const newerAt = new Date(Date.parse(locator.created_at) + 1_000).toISOString();
    for (const comment of [part, locator]) {
      f.comments.push({ ...comment, body: comment.body.replace(merge, newer), created_at: newerAt, updated_at: newerAt });
    }
    f.calls.length = 0;
    await sync();
    expect(f.calls).toContain(`${api}/git/commits/${newer}`);
    expect(await next()).toContainEqual({ ticket_id: ticket, state: 'waiting', waiting_on: 'default-branch-red' });
    vi.stubEnv('TEST_PR_URL', PR_URL.replace(/7$/, '8'));
    const secondReview = await run('review', 'home:T-2');
    expect(secondReview.outcome, secondReview.log.join('\n')).toMatchObject({ end_reason: 'suspended:reviewed' });
    await sync();
    expect(await next()).toEqual(['T-1', 'T-2'].map((id) => ({ ticket_id: `home:${id}`, state: 'waiting', waiting_on: 'default-branch-red' })));
    expect(await notice()).toEqual([{ ticket_id: null, outcome: 'open' }]);
    const current = pushFiles('main', { 'base.txt': 'fixed base' });
    f.routes[`${api}/git/ref/heads/main`] = { object: { sha: current } };
    f.routes[`${api}/compare/${base}...${current}`] = { status: 'ahead' };
    f.pr.merge_commit_sha = newer; // refresh to a candidate that has no checks
    f.prs[1].merge_commit_sha = null; // GitHub has not recomputed this ref yet
    check(current, 'queued');
    await sync();
    expect(await next()).toEqual(['T-1', 'T-2'].map((id) => ({ ticket_id: `home:${id}`, state: 'waiting', waiting_on: 'default-branch-red' })));
    expect(await notice()).toEqual([{ ticket_id: null, outcome: 'open' }]);
    check(current, 'success');
    await sync();
    expect(await next()).toEqual(['T-1', 'T-2'].map((id) => ({ ticket_id: `home:${id}`, state: 'ready', waiting_on: null })));
    expect(await notice()).toEqual([{ ticket_id: null, outcome: 'closed' }]);
  });

});

describe('merge preflight against a fake home forge', () => {
  beforeEach(() => setup(true, 3));

  it('S-BTN-7: still blocks if tests fail on the live merge candidate', async () => {
    await sync();
    await testHead();
    await review('approve');
    const approved = forge!.pr.head.sha;
    pushFiles('main', { 'package.json': '{"scripts":{"test":"exit 1"}}' });
    const merge = await run('merge');
    expect(merge.outcome, merge.log.join('\n')).toMatchObject({ end_reason: refused });
    expect(merge.log.join('\n')).toContain('refusing to merge: npm run test exited 1');
    expect(forge!.merge.attempts).toBe(0);
    expect(gitText(remote, 'rev-parse', branch)).toBe(approved);
  });

  it.each([
    ['merge', 'approve'],
    ['merge', 'changes'],
    ['run-tests', 'approve'],
  ] as const)('S-BTN-12: reviews a last-round conflict found by %s (%s)', async (conflictLeg, verdict) => {
    await sync();
    expect(await station()).toEqual({ station: 'pr-open', next_leg: 'run-tests' });
    await testHead();
    await review('changes');
    for (const answer of ['changes', 'approve']) {
      vi.stubEnv('GIT_COMMITTER_DATE', new Date(time).toISOString());
      expect((await run('fix')).outcome).toMatchObject({ end_reason: 'suspended:fixed' });
      readPrHead();
      await sync();
      await testHead();
      await sync();
      vi.stubEnv('TEST_VERDICT', answer);
      expect((await run('review')).outcome).toMatchObject({ end_reason: 'suspended:reviewed' });
      await confirmEvidence(forge!.comments.at(-1)!.html_url);
    }
    expect(await station()).toEqual({ station: 'reviewed', next_leg: 'merge' });
    const original = forge!.pr.head.sha;
    if (conflictLeg === 'run-tests') {
      pushFiles('main', { 'clean-base.txt': 'Non-conflicting change on main\n' });
      await sync();
      expect(await station()).toEqual({ station: 'reviewed', next_leg: 'run-tests' });
      vi.stubEnv('GIT_COMMITTER_DATE', new Date(time).toISOString());
      await testHead();
      expect(forge!.pr.head.sha).not.toBe(original);
      await confirmEvidence(forge!.pr.head.sha);
      expect(await station()).toEqual({ station: 'reviewed', next_leg: 'merge' });
      expect(forge!.comments).toHaveLength(3);
    }
    const tested = forge!.pr.head.sha;
    const base = pushFiles('main', { 'change.txt': 'Conflicting change on main\n' });
    if (conflictLeg === 'run-tests') {
      await sync();
      expect(await station()).toEqual({ station: 'reviewed', next_leg: 'run-tests' });
    }
    vi.stubEnv('GIT_COMMITTER_DATE', new Date(time).toISOString());
    const conflict = await run(conflictLeg);
    expect(conflict.outcome, conflict.log.join('\n')).toMatchObject({ end_reason: 'suspended:reviewed' });
    const marker = gitText(remote, 'rev-parse', branch);
    expect(await end()).toMatchObject({ ended_at_sha: marker, end_detail: expect.stringContaining('conflicts with the default branch') });
    readPrHead();
    await confirmEvidence(marker);
    expect(await station()).toEqual({ station: 'reviewed', next_leg: 'fix' });
    expect(gitText(remote, 'show', '-s', '--format=%B', marker)).toContain('conflicts with the default branch');
    expect(forge!.merge.attempts).toBe(0);
    expect(gitText(remote, 'rev-parse', `${marker}^`)).toBe(tested);
    vi.stubEnv('TEST_FIX_CONFLICT', '1');
    vi.stubEnv('TEST_FIX_SWITCH_BACK', '1');
    vi.stubEnv('GIT_COMMITTER_DATE', new Date(time).toISOString());
    const fix = await run('fix');
    expect(fix.outcome, fix.log.join('\n')).toMatchObject({ end_reason: 'suspended:fixed' });
    const resolved = gitText(remote, 'rev-parse', branch);
    expect(gitText(remote, 'rev-parse', `${resolved}^1`, `${resolved}^2`).split('\n')).toEqual([marker, base]);
    expect(await end()).toMatchObject({ ended_at_sha: resolved, end_detail: `Merge-only fix: prior review head ${original}; resolution ${resolved}.` });
    readPrHead();
    await sync();
    expect(await station()).toEqual({ station: 'fixed', next_leg: 'run-tests' });
    await testHead();
    await sync();
    expect(await station()).toEqual({ station: 'fixed', next_leg: 'review-resolution' });
    vi.stubEnv('TEST_VERDICT', verdict);
    const recovery = await run('review-resolution');
    expect(recovery.outcome, recovery.log.join('\n')).toMatchObject({ end_reason: 'suspended:reviewed' });
    expect(forge!.comments).toHaveLength(4);
    await confirmEvidence(forge!.comments.at(-1)!.html_url);
    if (verdict === 'changes') {
      expect(await station()).toEqual({ station: 'reviewed', next_leg: 'adjudicate' });
      expect(await rows('SELECT decision_id FROM ticket_decisions WHERE ticket_id = ?', ticket)).toContainEqual({ decision_id: 'review-rounds-4' });
      expect(forge!.merge.attempts).toBe(0);
      return;
    }
    expect(await station()).toEqual({ station: 'reviewed', next_leg: 'merge' });
    const approved = forge!.pr.head.sha;
    const merge = await run('merge');
    expect(merge.outcome, merge.log.join('\n')).toMatchObject({ end_reason: refused });
    expect(merge.log.join('\n')).toContain(`head ${approved} passed on main at ${base}, but this launcher has no base-bound landing operation`);
    expect(gitText(remote, 'rev-parse', `${approved}^`)).toBe(resolved);
    expect(gitText(remote, 'rev-parse', branch, 'main').split('\n')).toEqual([approved, base]);
    expect(forge!.merge.attempts).toBe(0);
  });

  it('S-BTN-5: retries and retests when main advances during merge testing', async () => {
    await seedRetryPolicy({ backoff_ms: [1000], max_failed: 3 }, 'home');
    await sync();
    await testHead();
    await review('approve');
    const logFile = join(dir, 'tested-bases');
    const old = pushFiles('main', { 'package.json': JSON.stringify({ scripts: { test: 'node test.mjs' } }),
      'test.mjs': `import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const base = git('rev-parse', 'HEAD^2');
appendFileSync(${JSON.stringify(logFile)}, base + '\\n');
git('--git-dir', ${JSON.stringify(remote)}, 'update-ref', 'refs/heads/main',
  git('--git-dir', ${JSON.stringify(remote)}, 'rev-parse', 'refs/heads/advance'));` });
    gitText(remote, 'branch', 'advance', old);
    const advanced = pushFiles('advance', { 'base.txt': 'Advanced during testing\n' });
    const first = await run('merge');
    expect(first.outcome, first.log.join('\n')).toMatchObject({ end_reason: 'released:cannot-finish:transient' });
    expect(first.log.join('\n')).toContain('the default branch moved while testing');
    expect(forge!.merge.attempts).toBe(0);
    expect(await station()).toEqual({ station: 'reviewed', next_leg: 'merge' });
    // Refresh the gate reading with an empty marker. The merge leg still tests its own
    // candidate rather than trusting that reading to authorize landing.
    await sync();
    await testHead();
    await sync();
    const second = await run('merge');
    expect(second.outcome, second.log.join('\n')).toMatchObject({ end_reason: refused });
    expect(second.log.join('\n')).toContain('no base-bound landing operation');
    expect(forge!.merge.attempts).toBe(0);
    expect(readFileSync(logFile, 'utf8').trim().split('\n')).toEqual([old, advanced, advanced]);
  });
});

describe('merge verification against a fake forge', () => {
  beforeEach(() => setup());
  it('S-BTN-230: a recorded skip lets the merge agent run with two mapped home PRs', async () => {
    const f = forge!;
    f.prs.push({ ...f.pr, number: 8, html_url: PR_URL.replace(/7$/, '8'), head: { ...f.pr.head, ref: 'claude/T-1-second' } });
    f.merge.refusal = 'fixture refusal';
    await expect(stub('merge', 'reviewed', true)).rejects.toThrow('several mapped open PRs');
    expect(f.merge.attempts).toBe(0);
    await expect(stub('merge', 'reviewed', true, [{ decision: 'run-tests-unreachable', answer: 'skip' }])).rejects.toThrow('is still open');
    expect(f.merge.attempts).toBe(1); // Waiving the test gate does not waive merge verification.
  });

  it.each(['still open', 'conflicting', 'red', 'pending'])('does not land when the PR is %s', async (state) => {
    await review('approve');
    const f = forge!;
    if (state === 'still open' || state === 'conflicting') f.merge.refusal = state === 'conflicting' ? 'merge conflict' : 'merge refused';
    else f.checks[0].conclusion = state === 'red' ? 'failure' : null;
    const { outcome, log } = await run('merge');
    expect(f.merge.attempts).toBe(1);
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: refused });
    expect(log.join('\n')).toContain('is still open');
    expect(f.pr.state).toBe('open');
    expect(await station()).toMatchObject({ station: 'reviewed' });
    await sync();
    expect(await station()).toMatchObject({ station: 'reviewed' });
    expect((await end()).ended_at_sha).toBeNull();
  });

  it('confirms the successful merge by ticket closure', async () => {
    await review('approve');
    vi.stubEnv('TEST_MERGE_BASE', 'main');
    const { outcome, log } = await run('merge');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'done' });
    expect(forge!.pr.merged_at).not.toBeNull();
    expect(gitText(remote, 'branch', '--contains', forge!.pr.head.sha)).toContain('main');
    const claim = await end();
    expect(claim.confirmed_at).toBeNull();
    await sync();
    expect(await end()).toMatchObject({ id: claim.id, confirmed_at: time });
    expect(board.closed).toContainEqual(expect.objectContaining({ id: 'T-1', as: 'done' }));
    expect(await rows(`SELECT actor FROM events WHERE kind = 'confirmed' AND claim_id = ?`, claim.id)).toEqual([{ actor: 'sync' }]);
  });

  describe('when GitHub merged into staging, not main', () => {
    let result: Awaited<ReturnType<typeof run>>;
    beforeEach(async () => {
      await review('approve');
      forge!.pr.base.ref = 'staging';
      vi.stubEnv('TEST_MERGE_BASE', 'staging');
      result = await run('merge');
      expect(forge!.pr.merged_at).not.toBeNull();
      expect(gitText(remote, 'rev-parse', 'staging')).toBe(forge!.pr.head.sha);
      expect(gitText(remote, 'branch', '--contains', forge!.pr.head.sha)).not.toContain('main');
    });
    it('does not report merged', async () => {
      expect(result.outcome, result.log.join('\n')).toMatchObject({ end_reason: refused });
      pushFiles(branch, { 'package.json': '{"scripts":{"test":"exit 0"}}' });
      expect(await gate()).toMatchObject({ reached: 'pr-open', tests: 'green' });
      expect(await stub('fix', 'reviewed')).toMatchObject({ reached: 'fixed' });
    });
  });
});

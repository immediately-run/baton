// Exercise S-BTN-12 completion confirmation through the shipped create-pr course (R-BTN-10).
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type TestContext } from 'vitest';
import { call as hostCall } from '#host';
import { gitText } from '../../src/defaults/git.mjs';
import { CREATE_PR_COURSE, stationsPr } from '../../src/defaults/course-pr';
import { BUILT_INS } from '../../src/defaults/courses';
import { standardSourceFiles, writeStandardSources, writeStub } from '../../src/defaults/stubs';
import { commitsOf, type RecordedLeg } from '../../src/defaults/pr-markers';
import { DECISION_TYPE_NAME, questionHeadSet } from '../../src/core/decisionTypes';
import type { SourceTicket } from '../../src/defaults/tickets-markdown';
import { syncMain } from '../../src/defaults/sync';
import { dropCourse, loadCourse, sourceContext } from '../../src/runner/home';
import { courseReader } from '../../src/runner/main';
import { waitState } from '../../src/runner/protocol';
import { PROTOCOL, protocolCapability, readProtocolStamp } from '../../src/shared/protocol.mjs';
import { graphProtocolNeeds, withProtocolNeeds } from '../../src/defaults/protocol-needs';
import { protocolViolations } from '../../src/local/testCourse';
import protocolExamples from '../fixtures/protocol/messages.json';
import { buildLegProcess } from '../../scripts/build-leg-process.mjs';
import { extractHistory, previousRunner } from '../../scripts/lib/previousRunner.mjs';
import { keyCall, ORIGIN, placed, putRunnerGrant, register, rows, seedClaim, seedPosition, seedRetryPolicy, seedSyncJournal, setAdminKeys, setClock, SSH_KEYS, TOKENS, withCore } from '../helpers';
import { CODE_REPO, createPrForge, PR_URL } from '../lib/createPrForge';
import { testRunner } from '../lib/runnerRig';
import { makeKey } from '../lib/sshKeys';
import config from '../../.baton/baton.json';
import { COOPERATIVE } from '../../src/core/policy';
import { mappedCoverageScope, readMappedCoverage } from '../../src/defaults/pr-coverage';
import { compareCoverage, COVERAGE_TYPE, type CoverageObservation } from '../../src/shared/coverage';

const coursePath = '.baton/courses/create-pr';
const source = join(import.meta.dirname, '../..');
const fixture = join(import.meta.dirname, '../fixtures/create-pr-forge');
const ticket = 'home:T-1';
const file = 'tickets/T-1.md';
const branch = 'claude/T-1-fixture';
const siblingRepo = 'acme/sibling';
const refused = 'released:cannot-finish:blocked';
let dir: string, home: string, mirror: string, remote: string, syncKey: string, time: number;
let admin: Awaited<ReturnType<typeof makeKey>>;
let owner: Awaited<ReturnType<typeof makeKey>>;
let forge: Awaited<ReturnType<typeof createPrForge>> | undefined;
let sibling: typeof forge;
let board: { attestations?: unknown[]; closed?: unknown[] };

function identity(root: string) {
  gitText(root, 'config', 'user.name', 'Baton Fixture');
  gitText(root, 'config', 'user.email', 'fixture@example.test');
  gitText(root, 'config', 'commit.gpgsign', 'false');
}

function pushFiles(ref: string, files: Record<string, string>, message = 'Fixture advance') {
  const tree = mkdtempSync(join(dir, 'edit-'));
  gitText(home, 'fetch', '-q', 'origin', ref);
  gitText(home, 'worktree', 'add', '-q', '--detach', tree, 'FETCH_HEAD');
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(tree, path, '..'), { recursive: true });
    writeFileSync(join(tree, path), text);
  }
  gitText(tree, 'add', '--', ...Object.keys(files));
  gitText(tree, 'commit', '--allow-empty', '-qm', message);
  const sha = gitText(tree, 'rev-parse', 'HEAD');
  gitText(tree, 'push', '-q', 'origin', `HEAD:refs/heads/${ref}`);
  gitText(home, 'worktree', 'remove', tree);
  return sha;
}

/** Another runner's checkout. A local clone or a linked worktree can also hold the objects no ref
 *  reaches, such as the gate's scratch merge, which a runner on another host never has. */
function freshClone() {
  const clone = join(dir, 'other-runner');
  gitText(dir, 'clone', '-q', '--no-local', remote, clone);
  identity(clone);
  gitText(clone, 'config', `url.${remote}.insteadOf`, `https://github.com/${CODE_REPO}.git`);
  return clone;
}

// Use the shipped standard stub in a child so fake gh can talk to the forge in this process.
async function stub(leg: 'implement' | 'run-tests' | 'fix' | 'merge' | 'review', station = 'pr-open', forgeAtHome = false, decision_answers?: { decision: string; answer: string }[], base = 'main', extra: Record<string, unknown> = {}) {
  const ctx = { ...extra, checkout: home, leg, ticket: { id: ticket, path: file }, claim: { station, nonce: 'fixture-claim' },
    snapshot: { sha: gitText(home, 'rev-parse', 'HEAD'), ...(extra.snapshot as object | undefined) }, default_branch: base, decision_answers,
    forge_home: forgeAtHome ? { forge: 'github', path: CODE_REPO, webBase: `https://github.com/${CODE_REPO}` }
      : { forge: 'git', path: 'acme/home', webBase: null },
    forge_repositories: [CODE_REPO, ...(sibling ? [siblingRepo] : [])].map((path) => ({ path, forge: 'github', web_base: `https://github.com/${path}`, repo_id: '7001', owner_id: '31' })) };
  const { stdout, stderr } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
    import { run, close } from './${coursePath}/legs/${leg}.mjs';
    const ctx = ${JSON.stringify(ctx)};
    const result = await run(ctx);
    console.log(JSON.stringify({ ...result, evidence: await close(ctx, result) }));
  `], { cwd: home });
  return { ...JSON.parse(stdout), ...(leg === 'review' ? { stderr } : {}) };
}
const gate = () => stub('run-tests');

let built: Promise<Map<string, Buffer>> | undefined;
let shippedFix: Buffer | undefined;
/** The standard create-pr course built from this checkout's source, once per file. */
async function sourceCourse(): Promise<Map<string, Buffer>> {
  built ??= standardSourceFiles(BUILT_INS.find(({ id }) => id === 'create-pr')!);
  const files = await built;
  shippedFix = files.get('legs/fix.mjs');
  return files;
}

let homeHasForge = false;

async function setup(forgeAtHome = false, reviewLimit?: number, mixed = false, timeoutReruns?: boolean, outsideWork = false, refresh?: string) {
  homeHasForge = forgeAtHome;
  time = Date.now();
  await setClock(time);
  dir = mkdtempSync(join(tmpdir(), 'baton-create-pr-forge-'));
  home = join(dir, 'home');
  mirror = join(dir, 'sync');
  remote = join(dir, 'remote.git');
  syncKey = join(dir, 'sync-key');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', syncKey]);
  const publicKey = execFileSync('ssh-keygen', ['-y', '-f', syncKey], { encoding: 'utf8' }).trim();
  admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'owner');
  await setAdminKeys(admin);
  const repo = await keyCall(admin, '/v1/admin/repositories', {
    id: 'home', github: forgeAtHome ? CODE_REPO : 'acme/home',
    ...(forgeAtHome ? { forge: 'github', remote: `ssh://git@github.com/${CODE_REPO}` }
      : { forge: 'git', remote: 'ssh://git@localhost/home.git' }), default_branch: 'main',
    sync_keys: [{ public_key: publicKey, role: 'sync' }], owner_keys: [owner.publicKey], cut_over: true,
  });
  expect(repo.status, JSON.stringify(repo.json)).toBe(200);
  if (!forgeAtHome || mixed || outsideWork) {
    const settings = await keyCall(owner, '/v1/owner/home/settings', {
      ...(!forgeAtHome || mixed ? { code_repos: [{ path: mixed ? siblingRepo : CODE_REPO, forge: 'github', host: 'github.com', repo_id: '7001', owner_id: '31' }] } : {}),
      ...(outsideWork ? { runner_pushers: ['fixture-runner'] } : {}),
    }, 'PUT');
    expect(settings.status, JSON.stringify(settings.json)).toBe(200);
  }
  await register();
  await putRunnerGrant({ credential_id: 'vm-a', repository_id: 'home', capabilities: ['agent-venue'], granted_by: 'admin:test', granted_at: time });

  gitText(dir, 'init', '-q', '--bare', '-b', 'main', remote);
  gitText(dir, 'clone', '-q', remote, home);
  identity(home);
  // B-598: committed bundles are refreshed apart from ticket PRs. Test the course this
  // checkout builds from source, except S-BTN-309, which exercises Baton's checked-in course,
  // and S-BTN-385, which exercises it with freshly generated launchers.
  if (outsideWork || refresh) cpSync(join(source, coursePath), join(home, coursePath), { recursive: true });
  else {
    mkdirSync(join(home, coursePath, 'legs'), { recursive: true });
    for (const [path, bytes] of await sourceCourse()) writeFileSync(join(home, coursePath, path), bytes);
  }
  if (refresh) cpSync(join(refresh, coursePath), join(home, coursePath), { recursive: true });
  writeFileSync(join(home, '.baton/baton.json'), JSON.stringify({
    items: 'tickets', ticket_prefix: 'T', default_course: 'create-pr', courses: config.courses.map((entry) => ({
      ...entry, facts: outsideWork ? undefined : [], test_rerun: timeoutReruns ? { timeout: 'Test timed out in \\d+ms' } : undefined,
    })),
    agent_command: `node '${join(fixture, 'agent.mjs')}'`, repos: { code: CODE_REPO },
  }));
  if (reviewLimit != null || timeoutReruns === false || refresh) {
    const courseFile = join(home, coursePath, 'course.json');
    const course = JSON.parse(readFileSync(courseFile, 'utf8'));
    // Baton's own course makes one review pass; the shipped default makes two (S-BTN-370).
    if (refresh) course.legs.review.passes = { count: 2, on: 'first-run' };
    if (reviewLimit != null) course.legs.review.max_runs = reviewLimit;
    // S-BTN-382's opt-out fixture must remove the course default, not just omit the arena override.
    if (timeoutReruns === false) delete course.test_rerun;
    writeFileSync(courseFile, `${JSON.stringify(course, null, 2)}\n`);
  }
  mkdirSync(join(home, 'tickets'));
  writeFileSync(join(home, file), `---\nid: T-1\ntitle: Fixture change\nstatus: available\nrepos: [code${mixed ? `, ${siblingRepo}` : ''}]\n---\n\nFixture work.\n`);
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
  if (forgeAtHome) forge.merge.delivered = () => {
    const tip = gitText(remote, 'rev-parse', `refs/heads/${forge!.pr.base.ref}`);
    try { gitText(remote, 'merge-base', '--is-ancestor', forge!.pr.head.sha, tip); }
    catch { return undefined; }
    return tip;
  };
  if (forgeAtHome) forge.merge.land = () => {
    const ref = `refs/heads/${forge!.pr.base.ref}`;
    const base = gitText(remote, 'rev-parse', ref);
    const head = forge!.pr.head.sha;
    const tree = gitText(remote, 'merge-tree', '--write-tree', base, head);
    const merge = gitText(remote, '-c', 'user.name=Baton Fixture', '-c', 'user.email=fixture@example.test',
      'commit-tree', tree, '-p', base, '-p', head, '-m', 'Fixture forge merge');
    gitText(remote, 'update-ref', ref, merge, base);
    return merge;
  };
  if (mixed) {
    sibling = await createPrForge('a'.repeat(40), () => time, siblingRepo);
    vi.stubEnv('TEST_SIBLING_URL', sibling.url);
    vi.stubEnv('TEST_SIBLING_REPO', siblingRepo);
  }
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
    return fetchLocal(`${at.pathname.startsWith(`/repos/${siblingRepo}`) && sibling ? sibling.url : url}${at.pathname}${at.search}`, init);
  });
}

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await forge?.close();
  await sibling?.close();
  forge = undefined;
  sibling = undefined;
  rmSync(dir, { recursive: true, force: true });
});

it('S-BTN-430 runs the committed local gate at its pin with a newer claim snapshot', async () => {
  await setup(true);
  const graphPath = `${coursePath}/course.json`;
  const graph = JSON.parse(readFileSync(join(home, graphPath), 'utf8'));
  const pin = pushFiles('main', {
    [graphPath]: JSON.stringify({ ...graph, test_script: 'pinned-test' }),
    'package.json': JSON.stringify({ scripts: { 'pinned-test': 'exit 0', 'new-test': 'exit 1', test: 'exit 1' } }),
  });
  const snapshot = pushFiles('main', { [graphPath]: JSON.stringify({ ...graph, test_script: 'new-test' }) });
  gitText(home, 'pull', '-q', '--ff-only');
  const loaded = await loadCourse(home, snapshot, 'create-pr', snapshot, undefined, pin);
  try {
    expect([...loaded.scripts.keys()].sort()).toEqual(Object.keys(graph.legs)
      .filter((name) => existsSync(join(source, coursePath, 'legs', `${name}.mjs`))).sort());
    const ctx = {
      ...sourceContext(loaded), checkout: home, leg: 'run-tests', ticket: { id: ticket, path: file },
      claim: { station: 'pr-open', nonce: 'fixture-claim' }, snapshot: { sha: snapshot }, default_branch: 'main',
      forge_home: { forge: 'github', path: CODE_REPO, webBase: `https://github.com/${CODE_REPO}` },
      forge_repositories: [{ path: CODE_REPO, forge: 'github', web_base: `https://github.com/${CODE_REPO}` }],
    };
    const { stdout } = await new Promise<{ stdout: string }>((resolve, reject) => {
      const child = execFile(process.execPath, [join(source, 'src/runner/legProcess.mjs'), 'run', loaded.scripts.get('run-tests')!],
        { cwd: home }, (error, stdout) => error ? reject(new Error(stdout, { cause: error })) : resolve({ stdout }));
      child.stdin!.end(`${JSON.stringify([ctx])}\n`);
    });
    expect(JSON.parse(stdout.trim()).result).toMatchObject({ tests: 'green' });
  } finally {
    dropCourse(loaded.scratch);
  }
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

async function run(leg: string) {
  const log: string[] = [];
  const runner = testRunner({ home, repository: 'home', session: 'create-pr-forge', courses: await courseReader(home, 'home')(),
    stateFile: join(dir, 'runner.json'), now: () => time, bounds: { legs: [leg], maxLegs: 1 }, log: (line) => log.push(line) });
  try {
    const outcome = await runner.runOnce();
    expect(outcome, log.join('\n')).toMatchObject({ ticket });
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

async function openForReview() {
  await sync();
  expect((await run('implement')).outcome).toMatchObject({ end_reason: 'suspended:pr-open' });
  await sync();
  // S-BTN-230: a non-draft sibling alone goes straight to review on green CI.
  if (homeHasForge) {
    expect(await station()).toEqual({ station: 'pr-open', next_leg: 'run-tests' });
    expect((await run('run-tests')).outcome).toMatchObject({ end_reason: 'suspended:pr-open' });
    readPrHead();
    await sync();
  }
  expect(await station()).toEqual({ station: 'pr-open', next_leg: 'review' });
}

const reviewMessage = 'std:review-question@1';
const reviewCapability = protocolCapability(PROTOCOL[reviewMessage]);

async function skewRunner(root: string, version: string, fixturePrior = false) {
  if (root === source) {
    symlinkSync(join(source, 'node_modules'), join(dir, 'node_modules'), 'dir');
    await buildLegProcess(dir);
  }
  const outfile = join(root === source ? dir : root, 'skew-runner.mjs');
  await build({ stdin: { resolveDir: root, contents: 'export { Runner } from "./src/runner/runner.ts"; export { BatonApi } from "./src/runner/api.ts";' },
    bundle: true, packages: 'external', platform: 'node', format: 'esm', target: 'node22', outfile,
    plugins: fixturePrior ? [{ name: 'before-review-message', setup(builder) {
      builder.onLoad({ filter: /[\/]shared[\/](protocol|std)\.mjs$/ }, ({ path }) => {
        const text = readFileSync(path, 'utf8');
        // Model the runner before this actual manifest entry: neither declare it nor resolve its
        // output schema. Keep the current generator and Baton entirely outside this build.
        const contents = path.endsWith('/protocol.mjs')
          ? text.replace('const caps = protocolCapabilities(entries);', `const caps = protocolCapabilities(entries.filter(e => e.id !== ${JSON.stringify(reviewMessage)}));`)
          : text.replace('=> (Object.prototype.hasOwnProperty.call(STD, id)', `=> (id !== ${JSON.stringify(reviewMessage)} && Object.prototype.hasOwnProperty.call(STD, id)`);
        if (contents === text) throw new Error(`cannot remove the fixture entry in ${path}`);
        return { contents };
      });
    } }] : [],
  });
  const { Runner, BatonApi } = await import(/* @vite-ignore */ pathToFileURL(outfile).href) as
    typeof import('../../src/runner/runner') & typeof import('../../src/runner/api');
  const declared = new Set<string>();
  const requested: { leg: string; reached?: string; ok: boolean; rule?: string }[] = [];
  const api = new BatonApi({ url: ORIGIN, client: `baton/${version}`, auth: (_method, _url, _body, secret) => ({
    Authorization: `Bearer ${TOKENS['vm-a']}`, ...(secret ? { 'X-Runner-Secret': secret } : {}),
  }), transport: async (req) => {
    const path = new URL(req.url).pathname;
    const beat = path.endsWith('/heartbeat') ? await req.clone().json() : null;
    const advance = path.endsWith('/advance') ? await req.clone().json() : null;
    const reply = await hostCall(req);
    if (reply.ok && beat) for (const cap of beat.capabilities) declared.add(cap);
    if (advance) requested.push({ leg: advance.leg, reached: advance.reached, ok: reply.ok,
      rule: reply.ok ? undefined : (await reply.clone().json()).rule_code });
    return reply;
  } });
  const log: string[] = [];
  const runner = new Runner({ api, home, repository: 'home', session: 'skew-runner', hostname: 'vm-a', harness: 'opencode',
    log: (line) => log.push(line), courses: await courseReader(home, 'home')(), stateFile: join(dir, 'skew-runner.json'),
    now: () => time, followCourseBranch: true, bounds: { maxLegs: 2 } });
  return { runner, declared, requested, log };
}

const incompatibleEnds = () => rows("SELECT end_reason FROM claims WHERE end_reason LIKE '%contract-output%' OR end_reason = 'released:unsupported'");

it('S-BTN-452: the previous runner runs the current arena course and is not offered unknown needs', async (t: TestContext) => {
  const { commit, reason } = previousRunner(source);
  if (!commit) {
    console.log(`S-BTN-452: skipped: ${reason}`);
    t.skip(reason);
    return;
  }
  console.log(`S-BTN-452: running runner from ${commit}`);
  await setup(true);
  vi.stubEnv('TEST_VERDICT', 'changes');
  const old = join(dir, 'previous');
  mkdirSync(old);
  extractHistory(source, commit, old, ['src', 'cli', 'package.json']);
  symlinkSync(join(source, 'node_modules'), join(old, 'node_modules'), 'dir');
  await buildLegProcess(old, old);
  // Use the arena's declarations unchanged with the current bundles. Derive expected needs
  // separately so a missing declaration cannot be repaired before the board sees it.
  const path = `${coursePath}/course.json`;
  const arena = readFileSync(join(source, path), 'utf8');
  const graph = JSON.parse(arena) as { legs: Record<string, { from: string[]; requires?: { capabilities?: string[] } }> };
  const bundledLegs = Object.entries(graph.legs).flatMap(([leg, def]) => {
    const script = join(home, coursePath, 'legs', `${leg}.mjs`);
    if (!existsSync(script)) return [];
    const stamp = readProtocolStamp(readFileSync(script, 'utf8').split('\n', 1)[0]) ?? [];
    const needs = def.requires?.capabilities ?? [];
    const computed = graphProtocolNeeds(graph, leg, stamp);
    expect(computed.unknown, `arena ${leg} uses unknown protocol entries`).toEqual([]);
    expect(computed.capabilities.filter((cap) => !needs.includes(cap)), `arena ${leg} is missing protocol needs`).toEqual([]);
    return [{ leg, from: def.from, needs }];
  });
  pushFiles('main', { [path]: arena });
  gitText(home, 'pull', '-q', '--ff-only');
  await sync();
  const version = JSON.parse(readFileSync(join(old, 'package.json'), 'utf8')).version;
  const { runner, declared, requested, log } = await skewRunner(old, `${version}+dev.${commit.slice(0, 12)}`);
  try {
    await seedPosition(ticket, placed('pr-open', [], [['run-tests', 'ready']]));
    const outcome = await runner.runOnce();
    if ((graph.legs['run-tests'].requires?.capabilities ?? []).every((cap) => declared.has(cap))) {
      expect(outcome, log.join('\n')).toMatchObject({ end_reason: expect.stringMatching(/^suspended:(pr-open|reviewed)$/) });
      expect(requested).toContainEqual(expect.objectContaining({ leg: 'run-tests', ok: true }));
      readPrHead();
      await sync();
    } else {
      expect(outcome, log.join('\n')).toBeNull();
    }
    for (const { leg, from, needs } of bundledLegs) {
      if (!needs.some((cap) => cap.startsWith('runner:') && !declared.has(cap))) continue;
      await seedPosition(ticket, placed(from[0], [], [[leg, 'ready']]));
      expect(await runner.runOnce(), `old runner was offered incompatible ${leg}`).toBeNull();
      expect(requested.filter((a) => a.leg === leg && a.ok), `old runner advanced into ${leg}`).toEqual([]);
    }
    expect(await incompatibleEnds()).toEqual([]);
  } finally { runner.stop(); }
}, 60_000);

it.each(['compatible', 'prior', 'missing need'] as const)('S-BTN-452: %s runner on the run-tests to review edge', async (mode) => {
  await setup(true);
  const path = `${coursePath}/course.json`;
  const arena = JSON.parse(readFileSync(join(home, path), 'utf8'));
  // The deterministic review below does not start an inference session.
  arena.legs.review.requires.capabilities = [];
  const graph = withProtocolNeeds('create-pr', arena);
  const caps: string[] = graph.legs.review.requires.capabilities;
  expect(caps).toContain(reviewCapability);
  // A small arena-owned producer uses the existing std message through its declared output.
  // No standard stamp guard can preempt this test of the server's advance gate.
  const output = { name: 'review-question', schema: reviewMessage, value: protocolExamples[reviewMessage].valid[0] };
  const lifecycle = 'export const close = () => null; export const handoff = () => null;';
  const scripts = {
    [`${coursePath}/legs/run-tests.mjs`]: `${lifecycle} export const run = () => ({ reached: 'pr-open', next: 'review' });`,
    [`${coursePath}/legs/review.mjs`]: `${lifecycle} export const run = () => ({ reached: 'reviewed', next: 'fix', suspend: true, outputs: [${JSON.stringify(output)}] });`,
  };
  const checkKit = () => protocolViolations({ course: 'create-pr', proposed: graph, base: null,
    proposedVersions: null, baseVersions: null, legScripts: null, live: null });
  expect(checkKit()).toEqual([]);
  if (mode === 'missing need') {
    graph.legs.review.requires.capabilities = caps.filter((cap) => cap !== reviewCapability);
    expect(checkKit()).toContainEqual({ rule: 'protocol', message: `review: missing ${reviewCapability} in requires.capabilities` });
  }
  pushFiles('main', { ...scripts, [path]: JSON.stringify(graph) });
  gitText(home, 'pull', '-q', '--ff-only');
  await sync();
  const { runner, declared, requested, log } = await skewRunner(source, '0.1.5+dev.skew-fixture', mode !== 'compatible');
  try {
    if (mode === 'prior') {
      await seedPosition(ticket, placed('pr-open', [], [['review', 'ready']]));
      expect(await runner.runOnce(), 'prior runner was offered incompatible review').toBeNull();
    }
    await seedPosition(ticket, placed('pr-open', [], [['run-tests', 'ready']]));
    const outcome = await runner.runOnce();
    expect(declared.has(reviewCapability)).toBe(mode === 'compatible');
    expect(requested).toContainEqual(expect.objectContaining({ leg: 'run-tests', ok: true }));
    const edge = requested.filter((item) => item.leg === 'review');
    const assertProtected = () => expect(edge, `prior runner advanced into incompatible review\n${log.join('\n')}`).toEqual([
      { leg: 'review', reached: 'pr-open', ok: false, rule: 'missing-capability' },
    ]);
    if (mode === 'prior') {
      assertProtected();
      expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'suspended:pr-open' });
    } else {
      expect(edge, log.join('\n')).toEqual([{ leg: 'review', reached: 'pr-open', ok: true, rule: undefined }]);
      if (mode === 'missing need') {
        expect(assertProtected).toThrow('prior runner advanced into incompatible review');
        expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'released:cannot-finish:contract-output' });
        return;
      }
      expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'suspended:reviewed' });
      expect(await rows('SELECT schema FROM leg_outputs WHERE name = ?', output.name)).toEqual([{ schema: reviewMessage }]);
    }
    expect(await incompatibleEnds()).toEqual([]);
  } finally { runner.stop(); }
}, 60_000);

async function review(verdict: 'approve' | 'changes', prepare = openForReview, changesNext = 'fix') {
  await prepare();
  vi.stubEnv('TEST_VERDICT', verdict);
  const { outcome, log } = await run('review');
  expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'suspended:reviewed' });
  const [comment] = forge!.comments;
  expect(comment?.body).toContain(`<!-- baton:verdict ${verdict} -->`);
  await confirmEvidence(comment.html_url);
  expect(await station()).toEqual({ station: 'reviewed', next_leg: verdict === 'approve' ? (homeHasForge ? 'run-tests' : 'merge') : changesNext });
}

describe('S-BTN-309 outside work on the checked-in create-pr course', () => {
  beforeEach(() => setup(true, undefined, false, undefined, true));

  it.each(['filed', 'reviewed'])('records a hand merge from %s without a claim', async (from) => {
    const f = forge!;
    if (from === 'filed') f.prs.length = 0;
    await sync();
    if (from === 'reviewed') {
      expect(await station()).toEqual({ station: 'pr-open', next_leg: 'run-tests' });
      const reviewer = { login: 'fixture-reviewer', id: 92 };
      const ref = `refs/heads/${branch}`;
      f.routes[`/repos/${CODE_REPO}/collaborators/${reviewer.login}/permission`] = { permission: 'write', user: reviewer };
      f.routes[`/repos/${CODE_REPO}/activity?ref=${encodeURIComponent(ref)}&direction=desc`] = [{
        ref, after: f.pr.head.sha, activity_type: 'push', actor: f.pr.user, timestamp: new Date(time - 1000).toISOString(),
      }];
      f.reviews.push({ user: reviewer, author_association: 'MEMBER', state: 'APPROVED', commit_id: f.pr.head.sha,
        submitted_at: new Date(time + 500).toISOString(), html_url: `${PR_URL}#pullrequestreview-1` });
      await sync();
    } else {
      f.prs.push(f.pr);
    }
    expect(await station()).toMatchObject({ station: from });
    gitText(home, 'push', '-q', 'origin', `refs/remotes/origin/${branch}:main`);
    Object.assign(f.pr, { state: 'closed', merged_at: new Date(time).toISOString(), merge_commit_sha: f.pr.head.sha });

    await sync();
    expect(board.attestations).toContainEqual({ type: 'std:arrival@1', ticket: 'T-1', ref: f.pr.head.sha,
      value: { leg: 'merged-by-hand', reached: 'merged', ref: f.pr.head.sha } });
    expect(await station()).toEqual({ station: 'merged', next_leg: null });
    expect(await rows('SELECT claim_id FROM ticket_history WHERE ticket_id = ? AND kind = ? AND leg = ?',
      ticket, 'fact-arrival', 'merged-by-hand')).toEqual([{ claim_id: null }]);
    expect(await end()).toBeUndefined();
  });

  it('queues reconcile for a default-branch mention and records its verified conclusion', async () => {
    forge!.prs.length = 0;
    await sync();
    expect(await station()).toEqual({ station: 'filed', next_leg: 'implement' });
    const sha = pushFiles('main', { 'delivered.txt': 'Work done outside Baton\n' }, 'Deliver T-1 directly');
    await sync();
    expect(board.attestations).toContainEqual({ type: 'std:evidence@1', ticket: 'T-1', ref: sha, value: { ref: sha, kind: 'mention' } });
    expect(await station()).toEqual({ station: 'filed', next_leg: 'reconcile' });

    vi.stubEnv('TEST_DELIVERED_SHA', sha);
    const { outcome, log } = await run('reconcile');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'done' });
    expect(await station()).toEqual({ station: 'delivered', next_leg: 'confirm' });
    expect(await rows('SELECT weighed_at FROM ticket_evidence WHERE ticket_id = ? AND ref = ?', ticket, sha))
      .toEqual([{ weighed_at: time }]);
  });
});

it('S-BTN-309 reads live mapped coverage independently of the recorded merge', async () => {
  await setup(true, undefined, true, undefined, true);
  const service = SSH_KEYS['vm-ed'];
  const other = SSH_KEYS['vm-p256'];
  const path = '/v1/repositories/home/attestations';
  const policy = (base_version: number, sources: string[]) => keyCall(owner, '/v1/owner/home/policy', { base_version,
    policy: { ...COOPERATIVE, attestations: { ...COOPERATIVE.attestations, [COVERAGE_TYPE]: sources.map((key) => `service:${key}`) } },
  }, 'PUT');
  expect(await policy(1, [service.fingerprint, other.fingerprint])).toMatchObject({ status: 200 });
  for (const f of [forge!, sibling!]) Object.assign(f.pr, { state: 'closed', merged_at: new Date(time).toISOString(), merge_commit_sha: f.pr.head.sha });
  gitText(home, 'push', '-q', 'origin', `refs/remotes/origin/${branch}:main`);
  await sync();
  expect(board.attestations).toContainEqual(expect.objectContaining({ type: 'std:arrival@1', ref: expect.stringMatching(/^[a-f0-9]{40}$/) }));
  const position = await station();
  const history = () => rows('SELECT * FROM ticket_history WHERE ticket_id = ?', ticket);
  const beforeHistory = await history();
  const ask = { ticket: { id: ticket }, repositories: [siblingRepo, CODE_REPO],
    forge_home: { path: CODE_REPO, forge: 'github' as const, webBase: `https://github.com/${CODE_REPO}` },
    forge_repositories: [{ path: siblingRepo, forge: 'github' as const, host: 'github.com', web_base: `https://github.com/${siblingRepo}`,
      repo_id: '7001', owner_id: '31' }] };
  const scope = mappedCoverageScope(ask);
  const get = async (mapping = scope) => {
    const r = await keyCall(owner, `${path}?type=${COVERAGE_TYPE}&live=1&subject=T-1&mapping_revision=${mapping.mapping_revision}`, undefined, 'GET');
    expect(r.status).toBe(200);
    return r.json.coverage as CoverageObservation | null;
  };
  const record = (key = service, mapping = ask) => readMappedCoverage(mapping, { env: { GH_TOKEN: 'fixture' } }, time, String(time))
    .then(async (body) => { expect(await keyCall(key, path, body)).toMatchObject({ status: 200 }); return body; });
  const stored = () => rows<{ value_json: string }>('SELECT value_json FROM attestations WHERE ticket_id = ? AND type = ? ORDER BY id', ticket, COVERAGE_TYPE);
  const tickReading = async () => { time += 1000; await setClock(time); };
  expect(await get()).toBeNull();
  const original = await record();
  expect(await keyCall(owner, path, original)).toMatchObject({ status: 403 });
  expect(await keyCall(service, path, { ...original, value: { ...original.value, prs: [PR_URL] } })).toMatchObject({ status: 400 });
  const baseline = await get();
  expect(baseline).toEqual({ ...original.value, ticket, lapses_at: original.lapses_at, source: service.fingerprint,
    result: 'merged', repositories: scope.repositories, covered: scope.repositories });
  expect(await stored()).toEqual([{ value_json: JSON.stringify(original.value) }]);

  const list = `/repos/${siblingRepo}/pulls?state=all`;
  const secondPage = `${list}&page=2`;
  const f = sibling!;
  f.routes[list] = [[f.pr], secondPage];
  const fork = { ...f.pr, number: 8, state: 'open', merged_at: null, merge_commit_sha: null, head: { ...f.pr.head, repo: { id: 8 } } };
  f.routes[secondPage] = [fork];
  await tickReading();
  await record();
  expect(f.calls).toContain(secondPage);
  expect(compareCoverage(scope, baseline, await get(), time)).toBe('same');
  const remap = { ...ask, prRefs: [`https://github.com/${siblingRepo}/pull/8`] };
  expect(await get(mappedCoverageScope(remap))).toBeNull();
  const wrongShape = { ...ask, prRefs: [`https://github.com/${siblingRepo}/-/merge_requests/8`] };
  expect((await readMappedCoverage(wrongShape, { env: { GH_TOKEN: 'fixture' } }, time, 'wrong-shape')).value)
    .toMatchObject({ result: 'unknown', known_open: false });
  await tickReading();
  f.routes[secondPage] = [fork, { ...fork, number: 9, head: f.pr.head }];
  await record(); // No board sync after the recorded merge.
  const changed = await get();
  expect(changed?.result).toBe('open');
  expect(compareCoverage(scope, baseline, changed, time)).toBe('changed');
  expect(compareCoverage(mappedCoverageScope(remap), baseline, changed, time)).toBe('unknown');

  delete f.routes[secondPage];
  await tickReading();
  expect((await record()).value).toMatchObject({ covered: [scope.repositories.indexOf(CODE_REPO)], result: 'unknown', known_open: false });
  expect(await get()).toBeNull();
  f.routes[secondPage] = [fork];
  await tickReading();
  await record();
  expect((await record(other, remap)).value).toMatchObject({ result: 'open', known_open: true }); // The explicit fork has its own revision.
  expect(await get()).toBeNull();
  expect(await policy(2, [service.fingerprint])).toMatchObject({ status: 200 });
  expect(await get()).toMatchObject({ result: 'merged' });
  await tickReading();
  f.routes[secondPage] = [fork, { ...f.pr, number: 10, base: { ...f.pr.base, ref: 'release' } }];
  expect((await record()).value).toMatchObject({ result: 'merged' });
  expect(compareCoverage(scope, baseline, await get(), time)).toBe('changed'); // The nondefault merge is still a fact.
  const count = (await stored()).length;
  const live = (await get())!;
  await setClock(live.lapses_at);
  expect(await get()).toBeNull();
  expect(await stored()).toHaveLength(count);
  expect(await history()).toEqual(beforeHistory);
  expect(await station()).toEqual(position);
}, 120_000);

describe('shipped create-pr against a fake forge', () => {
  beforeEach(() => setup());
  it('S-BTN-377 preserves a failing commit and names it in the failed implement end', async () => {
    forge!.pr.state = 'closed';
    const ref = 'claude/T-1-unpublished';
    vi.stubEnv('TEST_IMPLEMENT_BRANCH', ref);
    await sync();
    const { outcome, log } = await run('implement');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'released:cannot-finish:contract-output' });
    const oid = gitText(remote, 'rev-parse', `refs/heads/${ref}`);
    expect(gitText(remote, 'show', `${oid}:package.json`)).toContain('exit 1');
    expect((await end()).end_detail).toContain(`${ref} at ${oid}`);
    expect(forge!.prs.filter((pr) => pr.state === 'open')).toHaveLength(0);
  });

  it('S-BTN-377 does not preserve commits on another ticket’s branch', async () => {
    forge!.pr.state = 'closed';
    const ref = 'claude/T-2-unpublished';
    vi.stubEnv('TEST_IMPLEMENT_BRANCH', ref);
    await sync();
    const { outcome } = await run('implement');
    expect(outcome).toMatchObject({ end_reason: 'released:cannot-finish:contract-output' });
    expect(gitText(remote, 'branch', '--list', ref)).toBe('');
  });

  it('S-BTN-377 preserves a nonzero agent exit when the forge cannot be read', async () => {
    forge!.pr.state = 'closed';
    const ref = 'claude/T-1-unpublished';
    vi.stubEnv('TEST_IMPLEMENT_BRANCH', ref);
    vi.stubEnv('TEST_IMPLEMENT_FAIL', '1');
    await sync();
    vi.stubEnv('TEST_FORGE_UNREADABLE', '1');
    const { outcome, log } = await run('implement');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'released:cannot-finish:transient' });
    expect(log.join('\n')).toContain('the agent exited with code 1');
    expect(gitText(remote, 'branch', '--list', ref)).toBe(ref);
    const oid = gitText(remote, 'rev-parse', `refs/heads/${ref}`);
    expect((await end()).end_detail).toContain(`Preserved ${ref} at ${oid} on origin`);
    expect(forge!.prs.filter((pr) => pr.state === 'open')).toHaveLength(0);
  });

  it('S-BTN-377 compares work to the configured base, not origin HEAD', async () => {
    forge!.pr.state = 'closed';
    gitText(home, 'push', '-q', 'origin', 'main:refs/heads/release');
    const oid = pushFiles('main', { 'work.txt': 'Work not on release\n' });
    expect(gitText(remote, 'symbolic-ref', 'HEAD')).toBe('refs/heads/main');
    const ref = 'claude/T-1-unpublished';
    gitText(home, 'switch', '-qc', ref, oid);
    await expect(stub('implement', 'filed', false, undefined, 'release')).rejects.toMatchObject({
      stderr: expect.stringContaining(`Preserved ${ref} at ${oid} on origin`),
    });
    expect(gitText(remote, 'rev-parse', `refs/heads/${ref}`)).toBe(oid);
  });

  it.each(['configured', 'symbolic'] as const)('S-BTN-377 never pushes to the %s default, even if it matches the ticket', async (which) => {
    forge!.pr.state = 'closed';
    const ref = 'claude/T-1-default';
    const oid = gitText(home, 'rev-parse', 'main');
    gitText(home, 'push', '-q', 'origin', `main:refs/heads/${ref}`);
    if (which === 'symbolic') gitText(remote, 'symbolic-ref', 'HEAD', `refs/heads/${ref}`);
    vi.stubEnv('TEST_IMPLEMENT_BRANCH', ref);
    await expect(stub('implement', 'filed', false, undefined, which === 'configured' ? ref : 'main')).rejects.toMatchObject({
      stderr: expect.stringContaining('no open PR'),
    });
    expect(gitText(home, 'rev-parse', 'HEAD')).not.toBe(oid);
    expect(gitText(remote, 'rev-parse', `refs/heads/${ref}`)).toBe(oid);
  });

  it('S-BTN-377 preserves work after rejecting a dependency verdict, with a SHA even for a long ref', async () => {
    forge!.pr.state = 'closed';
    const ref = `claude/T-1-${'long'.repeat(45)}`;
    vi.stubEnv('TEST_IMPLEMENT_BRANCH', ref);
    vi.stubEnv('TEST_IMPLEMENT_DEPENDENCY', '1');
    await sync();
    const { outcome, log } = await run('implement');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'released:cannot-finish:contract-output' });
    expect(log.join('\n')).toContain('cannot accept dependency verdict: local checkout HEAD, branch refs or origin changed');
    expect(log.join('\n')).toContain(`Preserved ${ref}`);
    const oid = gitText(remote, 'rev-parse', `refs/heads/${ref}`);
    expect(log.join('\n')).toContain(`Preserved ${ref} at ${oid} on origin`);
    expect((await end()).end_detail).toContain(`Preserved on origin: ${oid}`);
  });

  it('S-BTN-230: a non-draft sibling moves the stored first offer from waiting review to fix and back', async () => {
    gitText(home, 'push', 'origin', `:refs/heads/${branch}`);
    forge!.checks[0].conclusion = null;
    await sync();
    expect((await run('implement')).outcome).toMatchObject({ end_reason: 'suspended:pr-open' });
    expect(await station()).toEqual({ station: 'pr-open', next_leg: 'run-tests' });
    await sync();
    expect(await station()).toEqual({ station: 'pr-open', next_leg: 'review' });
    expect(await rows('SELECT waiting_on FROM ticket_next_legs WHERE ticket_id = ? AND leg = ?', ticket, 'review'))
      .toEqual([{ waiting_on: 'ci' }]);
    forge!.checks[0].conclusion = 'failure';
    await sync();
    expect(await station()).toEqual({ station: 'pr-open', next_leg: 'fix' });
    forge!.checks[0].conclusion = 'success';
    await sync();
    expect(await station()).toEqual({ station: 'pr-open', next_leg: 'review' });
    expect(await rows('SELECT state FROM ticket_next_legs WHERE ticket_id = ? AND leg = ?', ticket, 'review'))
      .toEqual([{ state: 'ready' }]);
  });

  it('S-BTN-377 keeps a sibling-only draft until its current CI passes, then queues review', async () => {
    gitText(home, 'push', 'origin', `:refs/heads/${branch}`);
    forge!.pr.draft = true;
    forge!.checks[0].conclusion = 'failure';
    await sync();
    expect((await run('implement')).outcome).toMatchObject({ end_reason: 'suspended:pr-open' });
    await sync();
    expect(await station()).toEqual({ station: 'pr-open', next_leg: 'fix' });
    expect(await gate()).toMatchObject({ tests: 'ci', next: null });
    expect(forge!.pr.draft).toBe(true);
    forge!.checks[0].conclusion = 'success';
    await sync();
    expect(await station()).toEqual({ station: 'pr-open', next_leg: 'run-tests' });
    // Checks can change while the gate is queued (e.g. a rerun on the same head).
    forge!.checks[0].conclusion = null;
    expect((await gate()).tests).toBe('ci');
    expect(forge!.pr.draft).toBe(true);
    forge!.checks[0].conclusion = 'success';
    expect((await run('run-tests')).outcome).toMatchObject({ end_reason: 'suspended:pr-open' });
    expect(forge!.pr.draft).toBe(false);
    await sync();
    expect(await station()).toEqual({ station: 'pr-open', next_leg: 'review' });
  });

  it('S-BTN-377 does not overwrite a divergent remote head', async () => {
    forge!.pr.state = 'closed';
    const ref = 'claude/T-1-unpublished';
    vi.stubEnv('TEST_IMPLEMENT_BRANCH', ref);
    gitText(home, 'push', 'origin', `refs/remotes/origin/${branch}:refs/heads/${ref}`);
    const previous = gitText(remote, 'rev-parse', ref);
    await sync();
    const { outcome, log } = await run('implement');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'released:cannot-finish:blocked' });
    expect(gitText(remote, 'rev-parse', ref)).toBe(previous);
    expect((await end()).end_detail).toContain(`Could not preserve ${ref}`);
  });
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

  it('S-BTN-370 hands round two only the delta from the first counted verdict and the forge replies', async () => {
    const output = join(dir, 'scope.json');
    vi.stubEnv('TEST_REVIEW_SCOPE', output);
    vi.stubEnv('TEST_VERDICT', 'changes');
    vi.stubEnv('BATON_REVIEW_SINCE', 'inherited-not-scope');
    const since = forge!.pr.head.sha;
    const first = await stub('review');
    expect(JSON.parse(readFileSync(output, 'utf8'))).toEqual({ since: {}, findings: null, patches: null, files: [] });
    const head = pushFiles(branch, { 'change.txt': 'Fixed finding\n' });
    forge!.pr.head.sha = head;
    const inline = [{ id: 21, pull_request_review_id: 12, body: 'Finding' }, { id: 22, in_reply_to_id: 21, body: 'Fixed' }];
    forge!.routes[`/repos/${CODE_REPO}/pulls/7/comments`] = inline;
    forge!.reviews.push({ state: 'APPROVED', author_association: 'NONE', user: { login: 'outsider', id: 88 },
      commit_id: head, submitted_at: new Date(time + 1000).toISOString() });
    forge!.reviews.push({ state: 'COMMENTED', author_association: 'MEMBER', user: forge!.comments[0].user,
      body: '<!-- baton:verdict approve -->', commit_id: head, submitted_at: new Date(time + 2000).toISOString() });
    forge!.reviews.push({ state: 'APPROVED', author_association: 'MEMBER', user: forge!.comments[0].user,
      html_url: `${PR_URL}#pullrequestreview-12`, commit_id: head, submitted_at: new Date(time + 3000).toISOString() });
    await stub('review', 'fixed', false, undefined, 'main', { run: 2, previous_attempts: [{ legs: [{ leg: 'review', outcome: 'finished', evidence: first.evidence }] }] });
    const scope = JSON.parse(readFileSync(output, 'utf8'));
    expect(scope.since).toEqual({ BATON_REVIEW_SINCE: since });
    expect(scope.patches.trim()).toEqual(gitText(home, 'diff', `${since}..${head}`));
    expect(scope.findings[0].conversation.inline).toEqual(inline);
    expect(scope.files.map((file: string) => existsSync(file))).toEqual([false, false]);
  });

  it('S-BTN-370 hands a later review a pinned delta for each of two PRs', async () => {
    const output = join(dir, 'scope.json');
    vi.stubEnv('TEST_REVIEW_SCOPE', output);
    vi.stubEnv('TEST_VERDICT', 'changes');
    const homeSince = forge!.pr.head.sha;
    const siblingBranch = 'claude/T-1-sibling';
    gitText(home, 'push', 'origin', `${homeSince}:refs/heads/${siblingBranch}`);
    const siblingSince = pushFiles(siblingBranch, { 'sibling.txt': 'Sibling original\n' });
    sibling = await createPrForge(siblingSince, () => time, siblingRepo);
    sibling.pr.head.ref = siblingBranch;
    vi.stubEnv('TEST_SIBLING_REPO', siblingRepo);
    vi.stubEnv('TEST_SIBLING_URL', sibling.url);
    writeFileSync(join(home, file), readFileSync(join(home, file), 'utf8').replace('repos: [code]', `repos: [code, ${siblingRepo}]`));
    const first = await stub('review');
    forge!.pr.head.sha = pushFiles(branch, { 'change.txt': 'Home only\n' });
    sibling!.pr.head.sha = pushFiles(siblingBranch, { 'sibling.txt': 'Sibling only\n' });
    await stub('review', 'fixed', false, undefined, 'main', { run: 2, previous_attempts: [{ legs: [{ leg: 'review', outcome: 'finished', evidence: first.evidence }] }] });
    const scope = JSON.parse(readFileSync(output, 'utf8'));
    expect(scope.since).toEqual({ BATON_REVIEW_SINCE_1: homeSince, BATON_REVIEW_SINCE_2: siblingSince });
    expect(scope.patches).toEqual(([[forge!, homeSince], [sibling!, siblingSince]] as const).map(([f, since]) => {
      const pr = f.pr;
      return { pr: pr.html_url, head: pr.head.sha, delta: `${gitText(home, 'diff', `${since}..${pr.head.sha}`)}\n` };
    }));
  });

  it('S-BTN-370 omits the findings handoff when the only conversation is unavailable', async () => {
    const output = join(dir, 'scope.json');
    vi.stubEnv('TEST_REVIEW_SCOPE', output);
    vi.stubEnv('TEST_VERDICT', 'changes');
    const first = await stub('review');
    expect(first.evidence).toBe(forge!.comments[0].html_url);
    delete forge!.routes[`/repos/${CODE_REPO}/pulls/7/comments`];
    const { stderr } = await stub('review', 'fixed', false, undefined, 'main', { run: 2, previous_attempts: [{ legs: [{ leg: 'review', outcome: 'finished', evidence: first.evidence }] }] });
    expect(stderr).toContain(`cannot read review conversation for ${PR_URL}`);
    expect(JSON.parse(readFileSync(output, 'utf8'))).toEqual({ since: {}, findings: null, patches: null, files: [] });
  });

  it.each([true, false])('S-BTN-370 hands off the merged verdict PR (conversation available: %s)', async (available) => {
    const output = join(dir, 'scope.json');
    vi.stubEnv('TEST_REVIEW_SCOPE', output);
    vi.stubEnv('TEST_VERDICT', 'changes');
    const siblingBranch = 'claude/T-1-sibling';
    const since = forge!.pr.head.sha;
    gitText(home, 'push', 'origin', `${since}:refs/heads/${siblingBranch}`);
    sibling = await createPrForge(since, () => time, siblingRepo);
    sibling.pr.head.ref = siblingBranch;
    vi.stubEnv('TEST_SIBLING_REPO', siblingRepo);
    vi.stubEnv('TEST_SIBLING_URL', sibling.url);
    writeFileSync(join(home, file), readFileSync(join(home, file), 'utf8').replace('repos: [code]', `repos: [code, ${siblingRepo}]`));
    const first = await stub('review');
    expect(first.evidence).toBe(forge!.comments[0].html_url);
    const inline = [{ id: 21, pull_request_review_id: 12, body: 'Finding' }, { id: 22, in_reply_to_id: 21, body: 'Fixed' }];
    const endpoint = `/repos/${CODE_REPO}/pulls/7/comments`;
    if (available) forge!.routes[endpoint] = inline;
    else delete forge!.routes[endpoint];
    forge!.pr.state = 'closed';
    forge!.pr.merged_at = new Date(time).toISOString();
    const head = pushFiles(siblingBranch, { 'sibling.txt': 'Fixed finding\n' });
    sibling.pr.head.sha = head;
    vi.stubEnv('TEST_PR_URL', sibling.pr.html_url);
    const { stderr } = await stub('review', 'fixed', false, undefined, 'main', { run: 2, previous_attempts: [{ legs: [{ leg: 'review', outcome: 'finished', evidence: first.evidence }] }] });
    expect(JSON.parse(readFileSync(output, 'utf8'))).toMatchObject({
      since: available ? { BATON_REVIEW_SINCE: since } : {},
      patches: available ? `${gitText(home, 'diff', `${since}..${head}`)}\n` : null,
      findings: [
        { pr: sibling.pr.html_url, merged: false, conversation: { inline: [] } },
        { pr: PR_URL, merged: true, conversation: available ? { inline } : null },
      ],
    });
    if (!available) expect(stderr).toContain(`cannot read review conversation for ${PR_URL}`);
    expect(sibling.comments[0].body).toContain(JSON.stringify([{ pr: sibling.pr.html_url, head }]));
  });

  it.each([true, false])('S-BTN-370 supplies no delta for an unreachable verdict head (recorded: %s)', async (recorded) => {
    const output = join(dir, 'scope.json');
    vi.stubEnv('TEST_REVIEW_SCOPE', output);
    vi.stubEnv('TEST_VERDICT', 'changes');
    const since = 'a'.repeat(40);
    forge!.reviews.push({ state: 'CHANGES_REQUESTED', user: { login: 'other', id: 99 }, author_association: 'NONE',
      html_url: `${PR_URL}#pullrequestreview-12`, commit_id: since, submitted_at: new Date(time).toISOString() });
    const { stderr } = await stub('review', 'fixed', false, undefined, 'main', { run: 2, forge_pushers: [{ host: 'github.com', id: '99' }],
      previous_attempts: recorded ? [{ legs: [{ leg: 'review', outcome: 'finished', evidence: `${PR_URL}#pullrequestreview-12` }] }] : [] });
    expect(JSON.parse(readFileSync(output, 'utf8'))).toMatchObject({ since: recorded ? { BATON_REVIEW_SINCE: since } : {}, patches: null });
    if (recorded) expect(stderr).toContain(`reviewed head ${since} is unreachable`);
  });

  it('S-BTN-370 a pass that leaves no findings fails the run, and no merge runs', async () => {
    const log = join(dir, 'passes.log');
    vi.stubEnv('TEST_PASS_LOG', log);
    vi.stubEnv('TEST_PASS_SILENT', '1');
    vi.stubEnv('TEST_VERDICT', 'approve');
    await openForReview();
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

  it.each([{ hasDecide: false, next: null }, { hasDecide: true, next: 'decide' }])('S-BTN-309 (B-449): suspends a green fix before the gate when only preparation was pushed (decide=$hasDecide)', async ({ hasDecide, next }) => {
    const green = await gate();
    expect(green).toMatchObject({ tests: 'green' });
    forge!.pr.head.sha = green.marker;
    const base = pushFiles('main', { 'base.txt': 'New on main\n' });
    vi.stubEnv('TEST_FIX_NOOP', '1');
    const result = await stub('fix', 'reviewed', true, undefined, 'main', { has_decide: hasDecide });
    const head = gitText(remote, 'rev-parse', branch);
    expect(gitText(remote, 'rev-parse', `${head}^1`, `${head}^2`).split('\n')).toEqual([green.marker, base]);
    expect(result).toMatchObject({ reached: 'fixed', next, suspend: true, fixHead: head,
      outputs: [{ name: 'fix-start', value: { sha: green.marker } }] });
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

  // S-BTN-380 (B-495), the stub's half: which red counts is Baton's record, never the branch.
  // The home's create-pr legs are the owner's to resync, so these runs use the shipped fix leg
  // this checkout builds (useShippedFix).
  it('S-BTN-380: a newest gate that is green, none recorded, or a gate from the first review phase leaves the fix as it was', async () => {
    useShippedFix();
    pushFiles(branch, { 'package.json': '{"scripts":{"test":"exit 1"}}' });
    const red = await gate();
    pushFiles(branch, { 'package.json': '{"scripts":{"test":"exit 0"}}' });
    const green = await gate();
    expect(green).toMatchObject({ tests: 'green' });
    const legs = (...evidence: string[]) => [{ claim_id: 1, status: 'completed', end_reason: 'suspended:pr-open', detail: null, ended_at: 1, resume: null,
      legs: evidence.map((e) => ({ leg: 'run-tests', from: 'pr-open', reached: 'pr-open', outcome: 'finished', evidence: e })) }];
    vi.stubEnv('TEST_FIX_NOT_RUN', '1');
    // The red is recorded but a green gate followed it: the agent runs (and here fails, so it ran).
    await expect(stub('fix', 'fixed', false, undefined, 'main', { previous_attempts: legs(red.marker, green.marker) })).rejects.toMatchObject({
      stderr: expect.stringContaining('the fix agent ran'),
    });
    // Nothing recorded: the stub reads no marker from the branch for this rule.
    await expect(stub('fix', 'fixed', false, undefined, 'main', { previous_attempts: [] })).rejects.toMatchObject({
      stderr: expect.stringContaining('the fix agent ran'),
    });
    // A first-review red does not authorize the no-agent shortcut at reviewed.
    await expect(stub('fix', 'reviewed', false, undefined, 'main', { previous_attempts: legs(green.marker, red.marker) })).rejects.toMatchObject({
      stderr: expect.stringContaining('the fix agent ran'),
    });
    // The red recorded last, and the branch moved since: go to review, no agent.
    expect(await stub('fix', 'fixed', false, undefined, 'main', { previous_attempts: legs(green.marker, red.marker) })).toMatchObject({
      reached: 'fixed', next: 'review', suspend: true, detail: expect.stringContaining(`moved since the red at ${red.marker.slice(0, 12)}`),
    });
  });

  // The red that counts may be this claim's own: a fix after a run-tests red in the same claim reads
  // that red from the claim's path, not an older red from an earlier claim (B-574, 2026-12-11).
  it('S-BTN-380: a red earlier in this claim is the newest red, ahead of an earlier claim\'s', async () => {
    useShippedFix();
    pushFiles(branch, { 'package.json': '{"scripts":{"test":"exit 1"}}' });
    const older = await gate();
    pushFiles(branch, { 'package.json': '{"scripts":{"test":"exit 2"}}' });
    const newest = await gate();
    expect(newest).toMatchObject({ tests: 'red' });
    const earlier = [{ claim_id: 1, status: 'completed', end_reason: 'suspended:pr-open', detail: null, ended_at: 1, resume: null,
      legs: [{ leg: 'run-tests', from: 'pr-open', reached: 'pr-open', outcome: 'finished', evidence: older.marker }] }];
    vi.stubEnv('TEST_FIX_NOT_RUN', '1');
    // The runner's path: the earlier claim's legs, then this claim's run-tests with its evidence.
    // The candidate is still the tree the newest red tested: the agent runs, no retest.
    await expect(stub('fix', 'fixed', false, undefined, 'main', { previous_attempts: earlier,
      snapshot: { path: [{ leg: 'run-tests', reached: 'pr-open' }, { leg: 'run-tests', reached: 'pr-open', evidence: newest.marker }] } })).rejects.toMatchObject({
      stderr: expect.stringContaining('the fix agent ran'),
    });
    // A runner that records no evidence on this claim's legs: no red is named, so the agent runs.
    await expect(stub('fix', 'fixed', false, undefined, 'main', { previous_attempts: earlier,
      snapshot: { path: [{ leg: 'run-tests', reached: 'pr-open' }, { leg: 'run-tests', reached: 'pr-open' }] } })).rejects.toMatchObject({
      stderr: expect.stringContaining('the fix agent ran'),
    });
    // Only the earlier claim's red, and the branch moved since: on to review, no agent (B-427).
    expect(await stub('fix', 'fixed', false, undefined, 'main', { previous_attempts: earlier,
      snapshot: { path: [{ leg: 'run-tests', reached: 'pr-open' }] } })).toMatchObject({
      reached: 'fixed', next: 'review', suspend: true, detail: expect.stringContaining(`moved since the red at ${older.marker.slice(0, 12)}`),
    });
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
    expect(placed).toMatchObject(changed ? { station: 'fixed', next_leg: 'review' } : { station: 'pr-open', next_leg: 'fix' });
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
        { leg: 'run-tests', ticket: 'T-1', evidence: red.marker, claim_nonce: 'fixture-claim', reached: 'reviewed' },
        { leg: 'review', ticket: 'T-1', evidence: verdictUrl, claim_nonce: 'fixture-claim', reached: 'reviewed' },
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
    expect(place(conflicting, [fix])).toMatchObject({ station: 'fixed', next_leg: 'review',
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



});

function useShippedFix() {
  writeFileSync(join(home, coursePath, 'legs/fix.mjs'), shippedFix!);
  gitText(home, 'commit', '-qam', 'The shipped fix leg', '--allow-empty'); // empty once the home copy is already resynced
  gitText(home, 'push', '-q', 'origin', 'main');
}

function readPrHead() {
  const f = forge!;
  f.pr.head.sha = gitText(remote, 'rev-parse', branch);
  const prefix = `/repos/${CODE_REPO}`;
  f.routes[`${prefix}/commits/${f.pr.head.sha}/check-runs`] = { check_runs: f.checks };
  const commits = commitsOf((args) => gitText(remote, ...args), ['--first-parent', branch, '--not', 'main']);
  const parents = [...new Set(commits.flatMap((c) => c.parent ? [c.parent] : []))];
  if (parents.length) {
    const trees = gitText(remote, 'rev-parse', ...parents.map((sha) => `${sha}^{tree}`)).split('\n');
    parents.forEach((sha, i) => { f.routes[`${prefix}/git/commits/${sha}`] = { tree: { sha: trees[i] } }; });
  }
  f.routes[`${prefix}/pulls/7/commits`] = commits.map((c) => ({
    sha: c.sha, parents: c.parent ? [{ sha: c.parent }] : [], commit: { tree: { sha: c.tree },
      message: c.message, committer: { date: new Date(c.at).toISOString() } },
  }));
}

describe('S-BTN-380: a fix retests a candidate that moved since its red, against a fake home forge', () => {
  // B-495: a fix after a red home gate retests a candidate that moved since that red, read from
  // Baton's record, without starting an agent; an unchanged tree runs the agent under B-231's
  // check. The home's ticket names only the home, as Baton's own tickets do, so B-231 applies.
  beforeEach(() => setup(true));

  async function redAtPrOpen() {
    useShippedFix();
    readPrHead();
    await sync();
    expect((await run('implement')).outcome).toMatchObject({ end_reason: 'suspended:pr-open' });
    pushFiles(branch, { 'package.json': '{"scripts":{"test":"exit 1"}}' });
    readPrHead();
    await sync();
    const { outcome, log } = await run('run-tests');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'suspended:pr-open' });
    const marker = gitText(remote, 'rev-parse', branch);
    expect(gitText(remote, 'show', '-s', '--format=%B', marker)).toContain('Baton-Tests: red');
    readPrHead();
    await sync();
    expect(await station()).toEqual({ station: 'pr-open', next_leg: 'fix' });
    return marker;
  }

  it('a push since the red retests without an agent, whoever pushed', async () => {
    const marker = await redAtPrOpen();
    // The owner's decision, pushed by hand under any login after the red.
    pushFiles(branch, { 'package.json': '{"scripts":{"test":"exit 0"}}' });
    readPrHead();
    await sync();
    vi.stubEnv('TEST_FIX_NOT_RUN', '1');
    const { outcome, log } = await run('fix');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'suspended:fixed' });
    expect((await end()).end_detail).toContain(`Review, no agent (B-495): the candidate moved since the red at ${marker.slice(0, 12)}`);
    readPrHead();
    await sync();
    expect(await station()).toEqual({ station: 'fixed', next_leg: 'review' });
  });

  it('a default-branch move that changes the merge retests without an agent', async () => {
    await redAtPrOpen();
    pushFiles('main', { 'base.txt': 'Moved since the red\n' });
    await sync();
    vi.stubEnv('TEST_FIX_NOT_RUN', '1');
    const { outcome, log } = await run('fix');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'suspended:fixed' });
    expect((await end()).end_detail).toContain('Review, no agent (B-495)');
  });

  it.each(['empty', 'forged'] as const)('a %s push leaves the red tree, so the agent runs and B-231 holds', async (kind) => {
    await redAtPrOpen();
    if (kind === 'empty') pushFiles(branch, {});
    else {
      // A marker anyone could write on the branch, naming another tree: never the red Baton recorded.
      const tree = mkdtempSync(join(dir, 'forge-'));
      gitText(home, 'fetch', '-q', 'origin', branch);
      gitText(home, 'worktree', 'add', '-q', '--detach', tree, 'FETCH_HEAD');
      gitText(tree, 'commit', '--allow-empty', '-qm', `baton: tests red for T-1\n\nBaton-Tests: red\nBaton-Tested-Tree: ${'f'.repeat(40)}`);
      gitText(tree, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`);
      gitText(home, 'worktree', 'remove', tree);
    }
    readPrHead();
    await sync();
    vi.stubEnv('TEST_FIX_NOOP', '1');
    const { outcome, log } = await run('fix');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: refused });
    expect(log.join('\n')).toContain('the fix leg pushed nothing');
  });
});

describe('repository test_command', () => {
  beforeEach(() => setup());

  function configure(test_command: unknown) {
    const path = join(home, '.baton/baton.json');
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), test_command }));
    gitText(home, 'commit', '-qam', 'Configure test command');
  }

  it('uses the pinned argv literally and skips npm setup for other tools', async () => {
    configure(['node', 'check.cjs', 'two words; $HOME']);
    pushFiles(branch, {
      'check.cjs': 'require("node:assert").strictEqual(process.argv[2], "two words; $HOME")',
      'package.json': '{"dependencies":{"unused":"1"},"scripts":{"test":"exit 1"}}',
      '.baton/baton.json': '{"test_command":["false"]}',
    });
    expect(await gate()).toMatchObject({ tests: 'green', next: 'review' });
  });

  it('respects signed repository settings when required', async () => {
    configure(['node', '-e', 'process.exit(0)']);
    const signed = gitText(home, 'rev-parse', 'HEAD');
    configure(['node', '-e', 'process.exit(1)']);
    const result = await stub('run-tests', 'pr-open', false, undefined, 'main', { signed_control: { agent_command: signed } });
    expect(result.tests).toBe('green');
  });

  it('reports the configured command on failure', async () => {
    configure(['node', 'check.cjs']);
    pushFiles(branch, { 'check.cjs': 'process.exit(3)' });
    expect(await gate()).toMatchObject({ tests: 'red', next: 'fix', tail: expect.stringContaining('node check.cjs exited 3') });
  });

  it('rejects invalid argv before producing a marker', async () => {
    configure('cargo test');
    await expect(gate()).rejects.toMatchObject({ stderr: expect.stringContaining('test_command') });
  });

  it('keeps the existing npm default', async () => {
    pushFiles(branch, { 'package.json': '{"scripts":{"test":"exit 0"}}' });
    expect(await gate()).toMatchObject({ tests: 'green', script: 'test' });
  });
});

describe('S-BTN-382: the host-flaky test gate', () => {
  // Run under Baton's own run-tests gate, this suite inherits the gate's BATON_TEST_REPORT; the stub
  // sets a child's report path only when it has one, so clear the outer one and let each test set its own.
  beforeEach(() => { vi.stubEnv('BATON_TEST_REPORT', ''); });

  const invocations = () => readFileSync(join(dir, 'suite-calls'), 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line));

  function suite(mode: string, ref = branch) {
    const cases = Array.from({ length: mode === 'six' ? 6 : 2 }, (_, i) =>
      `<testcase file="${mode === 'absolute' && i === 0 ? 'FULL_TREE/' : ''}case-${i}.test.js"><failure message="${mode === 'mixed' && i === 1 ? 'Assertion failed' : 'Test timed out in 30000ms'}"/></testcase>`);
    const xml = `<testsuites failures="${cases.length}"><testsuite>${cases.join('')}</testsuite></testsuites>`;
    const files = Object.fromEntries(cases.map((_, i) => [`case-${i}.test.js`, `${mode === 'mutate-full' && i === 0 || mode === 'mutate-rerun' && i === 1 ? 1 : 0}\n`]));
    pushFiles(ref, {
      ...files, 'stale.xml': xml,
      'package.json': '{"scripts":{"test":"node suite.cjs"}}',
      'suite.cjs': `
        const { appendFileSync, readFileSync, writeFileSync, existsSync } = require('node:fs');
        const args = process.argv.slice(2);
        const path = process.env.BATON_TEST_REPORT;
        appendFileSync(${JSON.stringify(join(dir, 'suite-calls'))}, JSON.stringify({ args, fresh: path ? !existsSync(path) : null }) + '\\n');
        if (args.length) {
          if (${mode === 'mutate-rerun'} && args[0] === './case-0.test.js') writeFileSync('case-1.test.js', '0');
          process.exit(${mode === 'rerun-red' ? '1' : 'Number(readFileSync(args[0], "utf8"))'});
        }
        if (${mode === 'mutate-full'}) writeFileSync('case-0.test.js', '0');
        const cwd = process.cwd().replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
        if (path && ${!['missing', 'stale'].includes(mode)}) writeFileSync(path, ${JSON.stringify(xml)}.replace('FULL_TREE/', () => cwd + '/'));
        process.exit(1);
      `,
    });
  }

  it('records passing reruns for both absolute and relative report paths, then queues review', async () => {
    await setup(true, 3, false, true);
    suite('absolute');
    readPrHead();
    await sync();
    expect((await run('implement')).outcome).toMatchObject({ end_reason: 'suspended:pr-open' });
    await sync();
    const result = await run('run-tests');
    expect(result.outcome, result.log.join('\n')).toMatchObject({ end_reason: 'suspended:pr-open' });
    const message = gitText(remote, 'show', '-s', '--format=%B', branch);
    expect(message).toContain('Baton-Tests: green');
    expect(message).toMatch(/Baton-Tests-Host-Flaky: case-0\.test\.js [\d.]+ case-1\.test\.js [\d.]+/);
    const host = /^Baton-Tests-Host: (.+)$/m.exec(message)?.[1];
    const [output] = await rows<{ value_json: string }>('SELECT value_json FROM leg_outputs WHERE ticket_id = ? AND name = ?', ticket, 'host-flaky');
    expect(host).toBe('vm-a');
    const value = JSON.parse(output.value_json);
    expect(value).toEqual({ host, files: [
      { file: 'case-0.test.js', seconds: expect.any(Number) }, { file: 'case-1.test.js', seconds: expect.any(Number) },
    ] });
    expect(invocations()).toEqual([{ args: [], fresh: true }, { args: ['./case-0.test.js'], fresh: null }, { args: ['./case-1.test.js'], fresh: null }]);
    readPrHead();
    await sync();
    expect(await station()).toEqual({ station: 'pr-open', next_leg: 'review' });
    const read = await keyCall(admin, '/v1/repositories/home/board');
    expect(read.status).toBe(200);
    expect(read.json).toMatchObject({ host_flaky: {
      recent: [{ ticket_id: ticket, value }], counts: [{ file: 'case-0.test.js', runs: 1 }, { file: 'case-1.test.js', runs: 1 }],
    } });
    const instructions = join(dir, 'review-instructions');
    vi.stubEnv('TEST_REVIEW_INSTRUCTIONS', instructions);
    await review('approve', async () => {});
    expect(readFileSync(instructions, 'utf8')).toContain(`"marker":"${gitText(remote, 'rev-parse', branch)}","host":"vm-a","files_and_seconds":"case-0.test.js `);
  });

  it.each([
    ['mixed', true, 1], ['rerun-red', true, 2], ['six', true, 1], ['missing', true, 1],
    ['stale', true, 1], ['timeout', false, 1], ['deadline', true, 1],
    ['mutate-full', true, 2], ['mutate-rerun', true, 3],
  ] as const)('leaves %s red (opt-in %s)', async (mode, optIn, calls) => {
    await setup(false, undefined, false, optIn);
    if (mode === 'stale') {
      const stale = join(dir, 'old.xml');
      writeFileSync(stale, '<testsuite><testcase file="case-0.test.js"><failure message="Test timed out in 30000ms"/></testcase></testsuite>');
      vi.stubEnv('BATON_TEST_REPORT', stale);
    }
    suite(mode);
    const result = await stub('run-tests', 'pr-open', false, undefined, 'main',
      mode === 'deadline' ? { deadline_at: Date.now() + 60_000 } : {});
    expect(result).toMatchObject({ tests: 'red', next: 'fix' });
    expect(result.outputs).toBeUndefined();
    expect(invocations()).toHaveLength(calls);
    expect(invocations()[0]).toEqual({ args: [], fresh: optIn ? true : null });
  });

  it('S-BTN-382: the pre-merge gate leaves matching timeouts red without setting the report path or rerunning', async () => {
    await setup(true, 3, false, true);
    await review('approve', async () => {
      await sync();
      expect((await run('implement')).outcome).toMatchObject({ end_reason: 'suspended:pr-open' });
      await sync();
      expect((await run('run-tests')).outcome).toMatchObject({ end_reason: 'suspended:pr-open' });
      readPrHead();
      await sync();
    });
    suite('timeout', 'main');
    await sync();
    const gate = await run('run-tests');
    expect(gate.outcome, gate.log.join('\n')).toMatchObject({ end_reason: 'suspended:reviewed' });
    readPrHead();
    expect(gitText(remote, 'show', '-s', '--format=%B', branch)).toContain('Baton-Tests: red');
    await confirmEvidence(forge!.pr.head.sha);
    expect(await station()).toEqual({ station: 'reviewed', next_leg: 'fix' });
    expect(forge!.merge.attempts).toBe(0);
    expect(invocations()).toEqual([{ args: [], fresh: null }]);
  });
});

async function rollJournal() {
  const [runner] = await rows<{ runner_id: number }>('SELECT runner_id FROM claims WHERE ticket_id = ? LIMIT 1', ticket);
  const other = await seedClaim({ ticket_id: 'home:T-2', runner_id: runner.runner_id, request_id: 'journal-turnover',
    nonce: 'unrelated', snapshot_sha: '', claimed_at: time, status: 'released', ended_at: time });
  await seedSyncJournal('legs', other, 'home:T-2', time, 2000);
  const recent = await withCore((core) => core.claims.syncRecord('home').legs.slice(0, 2000));
  expect(recent).toHaveLength(2000);
  expect(recent.every(({ ticket }) => ticket === 'T-2')).toBe(true);
}

describe('merge preflight against a fake home forge', () => {
  beforeEach(() => setup(true, 3));

  async function testHead() {
    await run('run-tests');
    readPrHead();
  }

  it('S-BTN-377 routes a failing draft to fix and clears draft after a green gate', async () => {
    forge!.pr.draft = true;
    pushFiles(branch, { 'package.json': '{"scripts":{"test":"exit 1"}}' });
    readPrHead();
    await sync();
    expect((await run('implement')).outcome).toMatchObject({ end_reason: 'suspended:pr-open' });
    await sync();
    expect(await station()).toEqual({ station: 'pr-open', next_leg: 'run-tests' });
    await testHead();
    await sync();
    expect(await station()).toEqual({ station: 'pr-open', next_leg: 'fix' });
    expect(forge!.pr.draft).toBe(true);
    vi.stubEnv('TEST_FIX_TEST_SCRIPT', '1');
    expect((await run('fix')).outcome).toMatchObject({ end_reason: 'suspended:fixed' });
    readPrHead();
    await sync();
    expect(await station()).toEqual({ station: 'fixed', next_leg: 'review' });
    vi.stubEnv('TEST_VERDICT', 'approve');
    expect((await run('review')).outcome).toMatchObject({ end_reason: 'suspended:reviewed' });
    await confirmEvidence(forge!.comments.at(-1)!.html_url);
    expect(await station()).toEqual({ station: 'reviewed', next_leg: 'run-tests' });
    await testHead();
    await confirmEvidence(forge!.pr.head.sha);
    expect(forge!.pr.draft).toBe(false);
    expect(await station()).toEqual({ station: 'reviewed', next_leg: 'merge' });
  });

  it.each([true, false])('S-BTN-377 gates a tested draft through the session route without gh (GraphQL supported: %s)', async (supported) => {
    const head = forge!.pr.head.sha;
    const pull = { ...forge!.pr, draft: true, node_id: 'fixture-pr-node' };
    const tokenFile = join(dir, 'session-token');
    const gh = join(dir, 'gh');
    const ghCalls = join(dir, 'gh-calls');
    writeFileSync(gh, `#!/bin/sh\necho called > '${ghCalls}'\nexit 1\n`, { mode: 0o755 });
    writeFileSync(tokenFile, 'fixture-session-token\n');
    const runTestsStub = join(dir, 'run-tests.mjs');
    await writeStub(BUILT_INS.find(({ id }) => id === 'create-pr')!, 'run-tests', runTestsStub);
    const ctx = { checkout: home, leg: 'run-tests', ticket: { id: ticket, path: file }, claim: { station: 'pr-open', nonce: 'fixture-claim' },
      snapshot: { sha: gitText(home, 'rev-parse', 'HEAD') }, default_branch: 'main',
      forge_home: { forge: 'github', path: CODE_REPO, webBase: `https://github.com/${CODE_REPO}` } };
    await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import { writeFileSync } from 'node:fs';
      import { run, close } from ${JSON.stringify(runTestsStub)};
      const pr = ${JSON.stringify(pull)}, ctx = ${JSON.stringify(ctx)};
      let promoted = 0;
      globalThis.fetch = async (input, init) => {
        const url = new URL(input);
        assert.equal(url.origin, 'https://gate.example');
        assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fixture-' + (init.method === 'POST' ? 'writer-token' : 'session-token'));
        if (url.pathname === '/api/v3/repos/${CODE_REPO}/pulls') return Response.json([pr]);
        if (url.pathname === '/api/v3/repos/${CODE_REPO}/pulls/' + pr.number) {
          writeFileSync(process.env.BATON_GITHUB_TOKEN_FILE, 'fixture-writer-token');
          return Response.json(pr);
        }
        if (url.pathname === '/api/graphql') {
          assert.equal(init.method, 'POST');
          const body = JSON.parse(init.body);
          assert.match(body.query, /markPullRequestReadyForReview/);
          assert.deepEqual(body.variables, { id: pr.node_id });
          promoted++;
          if (!${supported}) return new Response(null, { status: 404 });
          return Response.json({ data: { markPullRequestReadyForReview: { pullRequest: { id: pr.node_id, isDraft: false } } } });
        }
        throw new Error('unexpected path: ' + url.pathname);
      };
      if (${supported}) {
        const result = await run(ctx);
        assert.equal(result.tested, ${JSON.stringify(head)});
        assert.equal(result.tests, 'green');
        assert.equal(result.next, 'review');
        await close(ctx, result);
      } else {
        await assert.rejects(run(ctx), /the configured GitHub route does not support GraphQL draft readiness.*HTTP 404/);
      }
      assert.equal(promoted, 1);
    `], { cwd: home, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, BATON_GITHUB_API_URL: 'https://gate.example/api/v3', BATON_GITHUB_TOKEN_FILE: tokenFile } });
    expect(() => readFileSync(ghCalls)).toThrow(/ENOENT/);
    if (supported) expect(gitText(remote, 'log', '-1', '--format=%s', branch)).toBe('baton: tests green for T-1');
    else expect(gitText(remote, 'rev-parse', branch)).toBe(head);
  });

  async function openHomeForReview() {
    await sync();
    expect((await run('implement')).outcome).toMatchObject({ end_reason: 'suspended:pr-open' });
    await sync();
    expect(await station()).toEqual({ station: 'pr-open', next_leg: 'run-tests' });
    await testHead();
    await sync();
    expect(await station()).toEqual({ station: 'pr-open', next_leg: 'review' });
  }

  it('S-BTN-439: a second-round no-op fix asks the owner without another gate', async () => {
    await review('changes', openHomeForReview);
    vi.stubEnv('GIT_COMMITTER_DATE', new Date(time).toISOString());
    vi.stubEnv('TEST_FIX_TEST_SCRIPT', '1');
    expect((await run('fix')).outcome).toMatchObject({ end_reason: 'suspended:fixed' });
    readPrHead();
    const head = forge!.pr.head.sha;
    await confirmEvidence(head);
    expect(await station()).toEqual({ station: 'fixed', next_leg: 'review' });
    vi.stubEnv('TEST_VERDICT', 'changes');
    expect((await run('review')).outcome).toMatchObject({ end_reason: 'suspended:reviewed' });
    await confirmEvidence(forge!.comments.at(-1)!.html_url);
    vi.stubEnv('TEST_FIX_NOOP', '1');
    expect((await run('fix')).outcome).toMatchObject({ end_reason: 'suspended:fixed' });
    await confirmEvidence(head);
    expect(await station()).toEqual({ station: 'fixed', next_leg: 'decide' });
  });

  async function failedFinalGate(handReview = false) {
    const configPath = '.baton/baton.json';
    const config = JSON.parse(readFileSync(join(home, configPath), 'utf8'));
    config.courses[0].test_rerun = { after_no_push: true };
    config.courses[0].flow = { legs: { 'run-tests': { max_concurrency: 1, pressure_returns: ['pr-open', 'reviewed'] } },
      stations: { 'pr-open': { high_watermark: 2, low_watermark: 1 } } };
    pushFiles('main', { [configPath]: JSON.stringify(config) });
    gitText(home, 'pull', '-q', '--ff-only');
    await review('approve', openHomeForReview);
    if (handReview) {
      forge!.routes[`/repos/${CODE_REPO}/activity?ref=${encodeURIComponent(`refs/heads/${branch}`)}&direction=desc`] = [];
      expect((await keyCall(owner, '/v1/owner/home/settings', { runner_pushers: ['fixture-runner'] }, 'PUT')).status).toBe(200);
      delete config.courses[0].facts;
    }
    pushFiles('main', { 'package.json': '{"scripts":{"test":"test \\"$TEST_FULL_PASS\\" = yes"}}',
      [configPath]: JSON.stringify(config), 'tickets/T-2.md': '---\nid: T-2\ntitle: Unrelated ticket\nstatus: available\n---\n' });
    await sync();
    await testHead();
    await confirmEvidence(forge!.pr.head.sha);
    expect(await station()).toEqual({ station: 'reviewed', next_leg: 'fix' });
    vi.stubEnv('TEST_FIX_NOOP', '1');
  }

  it('S-BTN-380: refuse an unchanged retest when the claim history lacks gate evidence', async () => {
    await failedFinalGate();
    const previous_attempts = [{ legs: [{ leg: 'run-tests', from: 'reviewed', reached: 'reviewed', outcome: 'finished' }] }];
    await expect(stub('fix', 'reviewed', true, undefined, 'main', { previous_attempts })).rejects.toMatchObject({
      stderr: expect.stringContaining('the fix leg pushed nothing'),
    });
    expect(forge!.merge.attempts).toBe(0);
  }, 60_000);

  it.each(['base', 'head'])('S-BTN-380: refuse an unchanged retest after a change to %s', async (change) => {
    await failedFinalGate();
    // A different commit with identical contents cannot vouch for the recorded test.
    if (change === 'base') pushFiles('main', {});
    if (change === 'head') forge!.pr.head.sha = pushFiles(branch, {});
    const fix = await run('fix');
    expect(fix.log.join('\n')).toContain('the fix leg pushed nothing');
    expect(fix.outcome).toMatchObject({ end_reason: refused });
    expect(forge!.merge.attempts).toBe(0);
  }, 60_000);

  it.each(['before sync', 'after sync', 'after reapproval'])('S-BTN-380: a push %s after the no-push fix needs review', async (when) => {
    await failedFinalGate(when !== 'before sync');
    expect((await run('fix')).outcome).toMatchObject({ end_reason: 'suspended:reviewed' });
    readPrHead();
    await confirmEvidence(forge!.pr.head.sha);
    expect(await station()).toEqual({ station: 'reviewed', next_leg: 'run-tests' });
    const changed = pushFiles(branch, { 'new.txt': 'unreviewed\n' });
    readPrHead();
    vi.stubEnv('TEST_FULL_PASS', 'yes');
    if (when !== 'before sync') {
      expect((await run('run-tests')).outcome).toMatchObject({ end_reason: 'suspended:reviewed' });
      expect(gitText(remote, 'rev-parse', branch)).toBe(changed);
    }
    await sync();
    expect(await station()).toEqual({ station: 'reviewed', next_leg: 'review' });
    expect(forge!.merge.attempts).toBe(0);
    if (when !== 'before sync') {
      const f = forge!;
      const reviewer = { login: 'fixture-reviewer', id: 92 };
      const ref = `refs/heads/${branch}`;
      f.routes[`/repos/${CODE_REPO}/collaborators/${reviewer.login}/permission`] = { permission: 'write', user: reviewer };
      f.routes[`/repos/${CODE_REPO}/activity?ref=${encodeURIComponent(ref)}&direction=desc`] = [{
        ref, after: changed, activity_type: 'push', actor: f.pr.user, timestamp: new Date(time - 1000).toISOString(),
      }];
      f.reviews.push({ user: reviewer, author_association: 'MEMBER', state: 'APPROVED', commit_id: changed,
        submitted_at: new Date(time + 500).toISOString(), html_url: `${PR_URL}#pullrequestreview-2` });
      await sync();
      expect(await station()).toEqual({ station: 'reviewed', next_leg: 'run-tests' });
      if (when === 'after reapproval') {
        const again = pushFiles(branch, { 'new.txt': 'another change\n' });
        readPrHead();
        const runner = { login: 'fixture-runner', id: 93 };
        f.routes[`/repos/${CODE_REPO}/collaborators/${runner.login}/permission`] = { permission: 'write', user: runner };
        f.routes[`/repos/${CODE_REPO}/activity?ref=${encodeURIComponent(ref)}&direction=desc`] = [{
          ref, after: again, activity_type: 'push', actor: f.pr.user, timestamp: new Date(time).toISOString(),
        }];
        f.reviews.push({ user: runner, author_association: 'MEMBER', state: 'APPROVED', commit_id: again,
          submitted_at: new Date(time + 500).toISOString(), html_url: `${PR_URL}#pullrequestreview-3` });
        await testHead();
        expect(f.pr.head.sha).toBe(again);
        await sync();
        expect(await station()).toEqual({ station: 'reviewed', next_leg: 'review' });
        return;
      }
      await testHead();
      expect(f.pr.head.sha).not.toBe(changed);
      await confirmEvidence(f.pr.head.sha);
      expect(await station()).toEqual({ station: 'reviewed', next_leg: 'merge' });
      const landed = await run('merge');
      expect(landed.outcome, landed.log.join('\n')).toMatchObject({ end_reason: 'done' });
    }
  }, 60_000);

  it.each(['green', 'red'])('S-BTN-380: one unchanged pre-merge retest finishes %s', async (result) => {
    await failedFinalGate();
    const fix = await run('fix');
    expect(fix.outcome, fix.log.join('\n')).toMatchObject({ end_reason: 'suspended:reviewed' });
    expect((await end()).end_detail).toContain('Full pre-merge retest requested once');
    readPrHead();
    await confirmEvidence(forge!.pr.head.sha);
    expect(await station()).toEqual({ station: 'reviewed', next_leg: 'run-tests' });
    if (result === 'green') vi.stubEnv('TEST_FULL_PASS', 'yes');
    await testHead();
    await confirmEvidence(forge!.pr.head.sha);
    expect(await station()).toEqual({ station: 'reviewed', next_leg: result === 'green' ? 'merge' : 'fix' });
    if (result === 'red') {
      const again = await run('fix');
      expect(again.log.join('\n')).toContain('the fix leg pushed nothing');
      expect(again.outcome).toMatchObject({ end_reason: refused });
    } else {
      await rollJournal();
      await sync();
      expect(await station()).toEqual({ station: 'reviewed', next_leg: 'merge' });
      const landed = await run('merge');
      expect(landed.outcome, landed.log.join('\n')).toMatchObject({ end_reason: 'done' });
    }
    expect(forge!.comments).toHaveLength(1);
    expect(forge!.merge.attempts).toBe(0);
  }, 60_000);

  it('S-BTN-439: red pre-merge gate routes to fix and then review', async () => {
    await review('approve', openHomeForReview);
    pushFiles('main', { 'package.json': '{"scripts":{"test":"exit 1"}}' });
    await sync();
    await testHead();
    await confirmEvidence(forge!.pr.head.sha);
    expect(await station()).toEqual({ station: 'reviewed', next_leg: 'fix' });
    vi.stubEnv('TEST_FIX_TEST_SCRIPT', '1');
    expect((await run('fix')).outcome).toMatchObject({ end_reason: 'suspended:fixed' });
    readPrHead();
    await sync();
    expect(await station()).toEqual({ station: 'fixed', next_leg: 'review' });
    expect(forge!.comments).toHaveLength(1);
    expect(forge!.merge.attempts).toBe(0);
  });

  it.each(['green', 'red'] as const)('S-BTN-439: the owner merge answer runs the %s gate at adjudicated', async (verdict) => {
    const courseFile = join(home, coursePath, 'course.json');
    const graph = JSON.parse(readFileSync(courseFile, 'utf8'));
    graph.legs.review.max_runs = 1;
    writeFileSync(courseFile, JSON.stringify(graph));
    gitText(home, 'commit', '-qam', 'Use a single review round');
    gitText(home, 'push', '-q', 'origin', 'main');
    await review('changes', openHomeForReview, 'adjudicate');
    await withCore((core) => core.claims.resolveDecision('owner', ticket, { decision: 'review-rounds-1', answer: 'merge' }));
    await sync();
    expect(await station()).toEqual({ station: 'reviewed', next_leg: 'adjudicate' });
    const adjudicated = await run('adjudicate');
    expect(adjudicated.outcome, adjudicated.log.join('\n')).toMatchObject({ end_reason: 'suspended:adjudicated' });
    if (verdict === 'red') pushFiles('main', { 'package.json': '{"scripts":{"test":"exit 1"}}' });
    await sync();
    expect(await station()).toEqual({ station: 'adjudicated', next_leg: 'run-tests' });
    await testHead();
    await confirmEvidence(forge!.pr.head.sha);
    expect(await station()).toEqual({ station: 'adjudicated', next_leg: verdict === 'green' ? 'merge' : 'fix' });
    if (verdict === 'green') {
      const landed = await run('merge');
      expect(landed.outcome, landed.log.join('\n')).toMatchObject({ end_reason: 'done' });
      expect(forge!.merge.attempts).toBe(0);
    } else {
      vi.stubEnv('TEST_FIX_TEST_SCRIPT', '1');
      expect((await run('fix')).outcome).toMatchObject({ end_reason: 'suspended:fixed' });
      readPrHead();
      await sync();
      expect(await station()).toEqual({ station: 'fixed', next_leg: 'adjudicate' });
      await withCore((core) => core.claims.resolveDecision('owner', ticket, { decision: 'review-rounds-1-after-gate', answer: 'round' }));
      await sync();
      expect(await station()).toEqual({ station: 'fixed', next_leg: 'review' });
      expect(forge!.comments).toHaveLength(1);
    }
  });

  it('S-BTN-439: merge refuses unrecorded, superseded and stale-base green markers', async () => {
    await review('approve', openHomeForReview);
    const green = await stub('run-tests', 'reviewed', true);
    readPrHead();
    const previous_attempts = [{ legs: [{ leg: 'run-tests', from: 'reviewed', reached: 'reviewed', evidence: green.marker, outcome: 'finished' }] }];
    const merge = (record = true) => stub('merge', 'reviewed', true, undefined, 'main', record ? { previous_attempts } : {});
    await expect(merge(false)).rejects.toThrow('no recorded green pre-merge gate');
    pushFiles('main', { 'base.txt': 'Moved after the gate' });
    await expect(merge()).rejects.toThrow('the default branch moved since the green gate');
    pushFiles(branch, { 'late.txt': 'Pushed after the gate' });
    readPrHead();
    await expect(merge()).rejects.toThrow('no recorded green pre-merge gate');
    expect(forge!.merge.attempts).toBe(0);
  });

  // These cases replay three complete review rounds before exercising the conflict.
  // A busy gate host can raise their bound without relaxing it for other tests.
  const requestedTimeout = Number(process.env.BATON_MERGE_PREFLIGHT_TEST_TIMEOUT_MS);
  const conflictTimeout = Number.isSafeInteger(requestedTimeout) && requestedTimeout >= 60_000 && requestedTimeout <= 180_000
    ? requestedTimeout : 60_000;
  it.each(['approve', 'changes'] as const)('S-BTN-439: reviews a last-round gate conflict (%s)', { timeout: conflictTimeout }, async (verdict) => {
    await review('changes', openHomeForReview);
    for (const answer of ['changes', 'approve']) {
      vi.stubEnv('GIT_COMMITTER_DATE', new Date(time).toISOString());
      expect((await run('fix')).outcome).toMatchObject({ end_reason: 'suspended:fixed' });
      readPrHead();
      await sync();
      vi.stubEnv('TEST_VERDICT', answer);
      expect((await run('review')).outcome).toMatchObject({ end_reason: 'suspended:reviewed' });
      await confirmEvidence(forge!.comments.at(-1)!.html_url);
    }
    expect(await station()).toEqual({ station: 'reviewed', next_leg: 'run-tests' });
    const original = forge!.pr.head.sha;
    await testHead();
    await confirmEvidence(forge!.pr.head.sha);
    expect(await station()).toEqual({ station: 'reviewed', next_leg: 'merge' });
    const tested = forge!.pr.head.sha;
    const base = pushFiles('main', { 'change.txt': 'Conflicting change on main\n' });
    await sync();
    expect(await station()).toEqual({ station: 'reviewed', next_leg: 'run-tests' });
    vi.stubEnv('GIT_COMMITTER_DATE', new Date(time).toISOString());
    const conflict = await run('run-tests');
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
    await testHead();
    await confirmEvidence(forge!.pr.head.sha);
    const landed = await run('merge');
    expect(landed.outcome, landed.log.join('\n')).toMatchObject({ end_reason: 'done' });
    expect(forge!.merge.attempts).toBe(0);
    expect(forge!.pr.state).toBe('closed');
  });
});

describe.each(['home graph', 'source-built graph'] as const)('S-BTN-385 (%s): a red shared by the default branch waits for its CI', (graph) => {
  let refresh: string | undefined;

  if (graph === 'home graph') {
    beforeAll(async () => {
      refresh = mkdtempSync(join(tmpdir(), 'baton-B-514-refresh-'));
      await writeStandardSources(refresh);
    });

    afterAll(() => { if (refresh) rmSync(refresh, { recursive: true, force: true }); });
  }

  async function setupDefaultCi(mixed = false) {
    await setup(true, 3, mixed, undefined, false, refresh);
    const { legs } = JSON.parse(readFileSync(join(home, coursePath, 'course.json'), 'utf8'));
    expect(legs['run-tests'].from).toEqual(['pr-open', 'reviewed', 'adjudicated']);
  }

  function addUnrelatedTicket() {
    pushFiles('main', { 'tickets/T-2.md': '---\nid: T-2\ntitle: Unrelated ticket\nstatus: available\n---\n' });
  }

  function defaultChecks(sha: string, ...conclusions: (string | null)[]) {
    forge!.routes[`/repos/${CODE_REPO}/commits/${sha}/check-runs`] = { check_runs: conclusions.map((conclusion) => ({ conclusion })) };
  }

  function breakMain(checks: (string | null)[] = ['failure'], failureName = 'broken') {
    const base = pushFiles('main', {
      'package.json': '{"scripts":{"test":"node test.cjs"}}',
      'broken': 'default\n',
      'test.cjs': `const fs = require('node:fs');
const filter = JSON.parse(process.env.BATON_GATE_FILES || '[]');
if (filter.length && JSON.stringify(filter) !== '["test.cjs"]') throw Error('wrong file filter');
const failures = ['broken', 'new-failure'].filter((f) => fs.existsSync(f) && fs.readFileSync(f, 'utf8')).map((name) => ({ file: 'test.cjs', name: name === 'broken' ? ${JSON.stringify(failureName)} : name, fingerprint: 'a'.repeat(64) }));
if (failures.length) {
  fs.writeFileSync(process.env.BATON_GATE_FAILURES, JSON.stringify(failures));
  console.log(failures.map((f) => f.name).join(', '));
  process.exitCode = 1;
}`,
    });
    defaultChecks(base, ...checks);
    return base;
  }

  it.each(['citation; '.repeat(27), 'invalid <tag>'])('settles a shared red even when the name cannot fit in end detail: %s', async (name) => {
    await setupDefaultCi();
    await review('approve');
    const base = breakMain(['failure'], name);
    const result = await run('run-tests');
    expect(result.outcome, result.log.join('\n')).toMatchObject({ end_reason: 'suspended:reviewed' });
    expect(await end()).toMatchObject({ end_detail: `Waiting on default CI at ${base}: see the red test marker` });
    const marker = gitText(remote, 'show', '-s', '--format=%B', branch);
    expect(marker).toContain(`Reproduced at default ${base}: test.cjs: ${name.trim()}`);
    expect(marker).toContain('Baton-Default-Red: yes');
    expect(forge!.merge.attempts).toBe(0);
  });

  // B-427: merge runs no preflight; the gate before merge is `run-tests` at `reviewed`.
  it.each(['run-tests', 'pre-merge run-tests'] as const)('%s suspends, and sync queues a fresh test only after moved green CI', async (leg) => {
    await setupDefaultCi();
    addUnrelatedTicket();
    const preMerge = leg === 'pre-merge run-tests';
    if (preMerge) await review('approve');
    else {
      readPrHead();
      await sync();
      await run('implement');
    }
    const base = breakMain();
    if (!preMerge) await sync();
    const rest = preMerge ? 'reviewed' : 'pr-open';
    expect(await station()).toEqual({ station: rest, next_leg: 'run-tests' });
    const result = await run('run-tests');
    expect(result.outcome, result.log.join('\n')).toMatchObject({ end_reason: `suspended:${rest}` });
    expect(await end()).toMatchObject({ end_detail: expect.stringContaining(`${base}: test.cjs: broken`) });
    const marker = gitText(remote, 'show', '-s', '--format=%B', branch);
    expect(marker).toContain(`Reproduced at default ${base}`);
    expect(marker).toContain(`Failure 1/1 test.cjs ${'a'.repeat(64)}`);
    expect(marker).toContain('Baton-Default-Red: yes');
    expect(forge!.merge.attempts).toBe(0);
    readPrHead();
    const next = () => (board as { stations: Record<string, { next: unknown }> }).stations['T-1'].next;
    const waiting = [{ leg: 'run-tests', state: 'waiting', waiting_on: 'default-ci' }];
    // Churn before the first sync of the suspension, while the tested default head is still red.
    await rollJournal();
    await sync();
    expect(next()).toEqual(waiting);
    const course = await loadCourse(home, gitText(mirror, 'rev-parse', 'HEAD'), 'create-pr');
    try {
      expect(waitState(waiting, 'run-tests', course.graph.shortWaits)).toBe('short');
    } finally {
      dropCourse(course.scratch);
    }
    defaultChecks(base, 'success');
    await sync();
    expect(next()).toEqual(waiting);
    const moved = pushFiles('main', { 'broken': '' });
    defaultChecks(moved, 'failure');
    await sync();
    expect(next()).toEqual([{ leg: 'run-tests', state: 'waiting', waiting_on: 'default-ci' }]);
    defaultChecks(moved, null);
    await sync();
    expect(next()).toEqual([{ leg: 'run-tests', state: 'waiting', waiting_on: 'default-ci' }]);
    defaultChecks(moved, 'success');
    await sync();
    expect(next()).toEqual([{ leg: 'run-tests', state: 'ready', waiting_on: null }]);
    expect(await station()).toEqual({ station: rest, next_leg: 'run-tests' });
    expect((await run('run-tests')).outcome).toMatchObject({ end_reason: `suspended:${rest}` });
    expect(gitText(remote, 'show', '-s', '--format=%B', branch)).toContain('Baton-Tests: green');
    expect(await rows("SELECT 1 FROM ticket_history WHERE ticket_id = ? AND leg = 'fix'", ticket)).toEqual([]);
  });

  it.each(['candidate-only', 'no-default-checks', 'repair'] as const)('%s keeps the ordinary gate routing', async (kind) => {
    await setupDefaultCi();
    breakMain(kind === 'no-default-checks' ? [] : ['failure']);
    if (kind === 'candidate-only') pushFiles(branch, { 'new-failure': 'new\n' });
    if (kind === 'repair') {
      // Include the actual broken base before repairing it on the PR.
      gitText(remote, 'update-ref', `refs/heads/${branch}`, gitText(remote, 'rev-parse', 'main'));
      pushFiles(branch, { 'broken': '' });
    }
    readPrHead();
    const result = await stub('run-tests', 'pr-open', true);
    expect(result).toMatchObject(kind === 'repair' ? { tests: 'green', next: 'review' } : { tests: 'red', next: 'fix' });
    expect(result).not.toHaveProperty('suspend');
  });

  it.each([
    { gateLeg: 'run-tests', push: false },
    { gateLeg: 'run-tests', push: true },
    { gateLeg: 'pre-merge run-tests', push: true },
  ])('$gateLeg shared red keeps the sibling fix route (sibling push: $push)', async ({ gateLeg, push }) => {
    const preMerge = gateLeg === 'pre-merge run-tests';
    await setupDefaultCi(true);
    const siblingRemote = join(dir, 'sibling.git');
    const siblingCheckout = join(dir, 'sibling');
    gitText(dir, 'clone', '-q', '--bare', remote, siblingRemote);
    gitText(dir, 'clone', '-q', '-b', branch, siblingRemote, siblingCheckout);
    identity(siblingCheckout);
    const siblingHead = () => gitText(siblingRemote, 'rev-parse', branch);
    const originalSibling = siblingHead();
    Object.defineProperty(sibling!.pr.head, 'sha', { get: siblingHead });
    sibling!.routes[`/repos/${siblingRepo}/commits/${originalSibling}/check-runs`] = { check_runs: sibling!.checks };
    const rest = preMerge ? 'reviewed' : 'pr-open';
    if (preMerge) {
      addUnrelatedTicket();
      readPrHead();
      await review('approve');
    } else {
      await sync();
      expect((await run('implement')).outcome).toMatchObject({ end_reason: 'suspended:pr-open' });
    }
    breakMain();
    if (!preMerge) await sync();
    expect(await station()).toEqual({ station: rest, next_leg: 'run-tests' });
    sibling!.checks[0].conclusion = 'failure';
    expect((await run('run-tests')).outcome).toMatchObject({ end_reason: `suspended:${rest}` });
    expect(gitText(remote, 'show', '-s', '--format=%B', branch)).toContain('Baton-Default-Red: yes');
    readPrHead();
    await sync();
    expect(await station()).toEqual({ station: rest, next_leg: 'fix' });
    vi.stubEnv(push ? 'TEST_FIX_SIBLING_CHECKOUT' : 'TEST_FIX_NOOP', push ? siblingCheckout : '1');
    const result = await run('fix');
    expect(result.outcome, result.log.join('\n')).toMatchObject({ end_reason: push ? 'suspended:fixed' : refused });
    if (push) expect(siblingHead()).not.toBe(originalSibling);
    else {
      expect(siblingHead()).toBe(originalSibling);
      expect((await end()).end_detail).toContain('did not move any mapped sibling PR head');
    }
    // The home branch receives only the stub's preparation merge, never an agent fix.
    expect(gitText(remote, 'show', '-s', '--format=%s', branch)).toMatch(/^Merge /);
    if (push) {
      readPrHead();
      sibling!.routes[`/repos/${siblingRepo}/commits/${siblingHead()}/check-runs`] = { check_runs: [{ conclusion: 'success' }] };
      const next = () => (board as { stations: Record<string, { next: unknown }> }).stations['T-1'].next;
      if (preMerge) await rollJournal();
      await sync();
      // B-427: a fix goes straight to its CI-waited review. No gate runs at `fixed`, so the
      // shared red's default-ci wait belongs to the next gate, not to this review.
      expect(await station()).toEqual({ station: 'fixed', next_leg: 'review' });
      expect(next()).toEqual([{ leg: 'review', state: 'ready', waiting_on: null }]);
    }
  });
});

it.each([
  { mode: 'moved', next: 'review' },
  { mode: 'unchanged', next: 'decide' },
  { mode: 'unread after', next: 'review' },
  { mode: 'unread before', next: 'review' },
  { mode: 'unrelated push', next: 'decide' },
  { mode: 'new PR', next: 'review' },
])('S-BTN-309 (B-740): a green fix with an unchanged home head routes to $next (sibling $mode)', async ({ mode, next }) => {
  await setup(true, 3, true);
  const homeHead = forge!.pr.head.sha;
  const siblingRemote = join(dir, 'sibling.git');
  const siblingCheckout = join(dir, 'sibling');
  gitText(dir, 'clone', '-q', '--bare', remote, siblingRemote);
  gitText(dir, 'clone', '-q', '-b', branch, siblingRemote, siblingCheckout);
  identity(siblingCheckout);
  const unrelated = mode === 'unrelated push' || mode === 'unread after';
  const pushedBranch = unrelated || mode === 'new PR' ? 'claude/T-2-unrelated' : branch;
  if (pushedBranch !== branch) {
    gitText(siblingCheckout, 'switch', '-qc', pushedBranch);
    gitText(siblingCheckout, 'push', '-q', 'origin', 'HEAD');
  }
  const siblingHead = () => gitText(siblingRemote, 'rev-parse', `refs/heads/${pushedBranch}`);
  const initialSiblingHead = siblingHead();
  const agentWrote = join(siblingCheckout, 'fixed.txt');
  const repo = sibling!;
  repo.routes[`/repos/${siblingRepo}/commits/${initialSiblingHead}/check-runs`] = { check_runs: repo.checks };
  if (mode === 'new PR') {
    // The forge starts listing the PR after the agent runs, even though its head was already pushed.
    repo.pr.head.sha = initialSiblingHead;
    Object.defineProperty(repo.pr, 'state', { get: () => existsSync(agentWrote) ? 'open' : 'closed' });
  } else {
    Object.defineProperty(repo.pr.head, 'sha', { get: siblingHead });
  }
  if (unrelated) {
    repo.prs.push({ ...repo.pr, number: 8, head: { ...repo.pr.head, sha: initialSiblingHead } });
    repo.pr.head.ref = pushedBranch;
  }
  if (mode.startsWith('unread')) {
    vi.stubEnv('TEST_SIBLING_UNREADABLE_WHEN', mode === 'unread after' ? agentWrote : siblingCheckout);
  }
  const pushes = mode !== 'unchanged' && mode !== 'unread before';
  vi.stubEnv(pushes ? 'TEST_FIX_SIBLING_CHECKOUT' : 'TEST_FIX_NOOP', pushes ? siblingCheckout : '1');

  const result = await stub('fix', 'reviewed', true, undefined, 'main', { has_decide: true });
  expect(siblingHead() !== initialSiblingHead).toBe(pushes);
  expect(gitText(remote, 'rev-parse', branch)).toBe(homeHead);
  expect(result).toMatchObject({ reached: 'fixed', next, fixHead: homeHead });
  if (next === 'decide') expect(result.outputs).toMatchObject([{ name: 'fix-start', value: { sha: homeHead } }]);
});

it.each([
  { mode: 'new mapped home PR', next: 'review' },
  { mode: 'unread home forge', next: 'review' },
  { mode: 'new unrelated home PR', next: 'decide' },
])('S-BTN-309 (B-740): a mixed-repository fix goes to $next after a $mode', async ({ mode, next }) => {
  await setup(true, 3, true);
  const original = forge!.pr;
  const homeHead = original.head.sha;
  const otherBranch = mode === 'new mapped home PR' ? 'claude/T-1-second' : 'claude/T-2-unrelated';
  const otherCheckout = join(dir, 'other-home-branch');
  gitText(dir, 'clone', '-q', '-b', branch, remote, otherCheckout);
  identity(otherCheckout);
  gitText(otherCheckout, 'switch', '-qc', otherBranch);
  const agentWrote = join(otherCheckout, 'fixed.txt');
  if (mode !== 'unread home forge') {
    forge!.prs.push({ ...original, number: 8, html_url: PR_URL.replace(/7$/, '8'),
      get state() { return existsSync(agentWrote) ? 'open' : 'closed'; },
      head: { ...original.head, ref: otherBranch,
        get sha() { return gitText(remote, 'rev-parse', otherBranch); } } });
  } else {
    vi.stubEnv('TEST_HOME_UNREADABLE_WHEN', agentWrote);
  }
  vi.stubEnv('TEST_FIX_SIBLING_CHECKOUT', otherCheckout);

  const result = await stub('fix', 'reviewed', true, undefined, 'main', { has_decide: true });
  expect(existsSync(agentWrote)).toBe(true);
  expect(gitText(remote, 'rev-parse', branch)).toBe(homeHead);
  expect(result).toMatchObject({ reached: 'fixed', next, fixHead: homeHead });
});

it.each([false, true])('S-BTN-309 (B-740): a mixed-repository fix does not count preparation (forge caught up: %s)', async (caughtUp) => {
  await setup(true, 3, true);
  const initialHead = forge!.pr.head.sha;
  const base = pushFiles('main', { 'base.txt': 'New on main\n' });
  if (caughtUp) Object.defineProperty(forge!.pr.head, 'sha', { get: () => gitText(remote, 'rev-parse', branch) });
  vi.stubEnv('TEST_FIX_NOOP', '1');

  const result = await stub('fix', 'reviewed', true, undefined, 'main', { has_decide: true });
  const head = gitText(remote, 'rev-parse', branch);
  expect(gitText(remote, 'rev-parse', `${head}^1`, `${head}^2`).split('\n')).toEqual([initialHead, base]);
  expect(result).toMatchObject({ reached: 'fixed', next: 'decide', fixHead: head });
});

it.each([
  { siblingDraft: true, conclusion: null },
  { siblingDraft: true, conclusion: 'failure' },
  { siblingDraft: false, conclusion: null },
])('S-BTN-377 waits for the combined gate (sibling draft: $siblingDraft, CI: $conclusion)', async ({ siblingDraft, conclusion }) => {
  await setup(true, 3, true);
  forge!.pr.draft = true;
  sibling!.pr.draft = siblingDraft;
  sibling!.checks[0].conclusion = null;
  await sync();
  expect((await run('implement')).outcome).toMatchObject({ end_reason: 'suspended:pr-open' });
  await sync();
  // CI may finish after sync schedules the home tests; run-tests reads the live forge.
  sibling!.checks[0].conclusion = conclusion;
  expect((await run('run-tests')).outcome).toMatchObject({ end_reason: 'suspended:pr-open' });
  readPrHead();
  expect(forge!.pr.draft).toBe(true);
  expect(sibling!.pr.draft).toBe(siblingDraft);
  expect(gitText(remote, 'log', '-1', '--format=%s', branch)).toBe('baton: tests green for T-1');
  sibling!.checks[0].conclusion = 'success';
  await sync();
  expect(await station()).toEqual({ station: 'pr-open', next_leg: 'run-tests' });
  expect((await run('run-tests')).outcome).toMatchObject({ end_reason: 'suspended:pr-open' });
  expect(forge!.pr.draft).toBe(false);
  expect(sibling!.pr.draft).toBe(false);
  readPrHead();
  await sync();
  expect(await station()).toEqual({ station: 'pr-open', next_leg: 'review' });
});

function ignoreChecks(names: unknown) {
  const path = join(home, '.baton/baton.json');
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), ignored_checks: names }));
  gitText(home, 'commit', '-qam', 'Name the checks that do not count');
  gitText(home, 'push', '-q', 'origin', 'main');
}

it('S-BTN-473: an ignored check of a sibling PR holds neither the board nor the merge leg', async () => {
  await setup();
  gitText(home, 'push', 'origin', '--delete', branch);
  vi.stubEnv('TEST_MERGE_CODE_ONLY', '1');
  const f = forge!;
  const counted: { name: string; conclusion: string | null }[] = [{ name: 'build-test', conclusion: 'success' }, { name: 'review-gate', conclusion: null }];
  f.routes[`/repos/${CODE_REPO}/commits/${f.pr.head.sha}/check-runs`] = { check_runs: counted };
  const codeRemote = join(dir, 'code.git');
  gitText(dir, 'clone', '-q', '--bare', remote, codeRemote);
  gitText(home, 'config', '--unset', `url.${remote}.insteadOf`);
  gitText(home, 'config', `url.${codeRemote}.insteadOf`, `https://github.com/${CODE_REPO}.git`);
  f.merge.land = () => {
    gitText(codeRemote, 'update-ref', 'refs/heads/main', f.pr.head.sha);
    return f.pr.head.sha;
  };
  const refuses = (text: string) => expect(stub('merge', 'reviewed')).rejects.toMatchObject({ stderr: expect.stringContaining(text) });
  await refuses('their live checks green');
  ignoreChecks('review-gate');
  await refuses('ignored_checks must be an array of check names');
  // A name is exact, and every other check still counts.
  ignoreChecks(['review']);
  await refuses('their live checks green');
  ignoreChecks(['review-gate']);
  counted[0].conclusion = null;
  await refuses('their live checks green');
  counted[0].conclusion = 'failure';
  await refuses('their live checks green');
  counted.shift();
  await refuses('their live checks green'); // No other check yet: CI has not registered.
  expect(f.merge.attempts).toBe(0);
  counted.push({ name: 'build-test', conclusion: 'success' });
  expect(await stub('merge', 'reviewed')).toMatchObject({ reached: 'merged' });
  expect(f.pr.state).toBe('closed');
});

it('S-BTN-439: a matching plain-git home branch cannot bypass the pre-merge gate', async () => {
  await setup();
  const main = gitText(remote, 'rev-parse', 'main');
  expect(gitText(home, 'remote', 'get-url', 'origin')).toBe(remote);
  await expect(stub('merge', 'reviewed')).rejects.toMatchObject({
    stderr: expect.stringContaining('refusing to merge: no recorded green pre-merge gate'),
  });
  expect(forge!.merge.attempts).toBe(0);
  expect(gitText(remote, 'rev-parse', 'main')).toBe(main);
});

it.each(['sibling-only', 'recorded green home branch'] as const)('S-BTN-214 / S-BTN-439: merges the code PR from a plain-git home (%s)', async (mode) => {
  await setup();
  const main = gitText(remote, 'rev-parse', 'main');
  const codeRemote = join(dir, 'code.git');
  gitText(dir, 'clone', '-q', '--bare', remote, codeRemote);
  gitText(home, 'config', '--unset', `url.${remote}.insteadOf`);
  gitText(home, 'config', `url.${codeRemote}.insteadOf`, `https://github.com/${CODE_REPO}.git`);
  forge!.merge.land = () => {
    gitText(codeRemote, 'update-ref', 'refs/heads/main', forge!.pr.head.sha);
    return forge!.pr.head.sha;
  };
  vi.stubEnv('TEST_MERGE_CODE_ONLY', '1');
  let context = {};
  const merge = () => stub('merge', 'reviewed', false, undefined, 'main', context);
  if (mode === 'sibling-only') {
    gitText(home, 'push', 'origin', '--delete', branch);
    forge!.checks[0].conclusion = 'failure';
    await expect(merge()).rejects.toMatchObject({ stderr: expect.stringContaining('their live checks green') });
    expect(forge!.merge.attempts).toBe(0);
    forge!.checks[0].conclusion = 'success';
  } else {
    const green = await stub('run-tests', 'reviewed');
    expect(green).toMatchObject({ tests: 'green', marker: gitText(remote, 'rev-parse', branch) });
    await expect(merge()).rejects.toMatchObject({ stderr: expect.stringContaining('no recorded green pre-merge gate') });
    context = { previous_attempts: [{ legs: [{ leg: 'run-tests', from: 'reviewed', reached: 'reviewed', evidence: green.marker, outcome: 'finished' }] }] };
  }
  expect(await merge()).toMatchObject({ reached: 'merged' });
  expect(forge!.merge.attempts).toBe(1);
  expect(forge!.pr.state).toBe('closed');
  expect(gitText(remote, 'rev-parse', 'main')).toBe(main);
});

describe('merge retries and verification against a fake forge', () => {
  beforeEach(() => setup(true));

  async function approveAndGate(markerChecks: { name?: string; conclusion: string | null }[] = forge!.checks) {
    await review('approve', async () => {
      await sync();
      expect((await run('implement')).outcome).toMatchObject({ end_reason: 'suspended:pr-open' });
      await sync();
      await run('run-tests');
      readPrHead();
      await sync();
    });
    await run('run-tests');
    readPrHead();
    forge!.routes[`/repos/${CODE_REPO}/commits/${forge!.pr.head.sha}/check-runs`] = { check_runs: markerChecks };
    await confirmEvidence(forge!.pr.head.sha);
  }

  it('S-BTN-439: waits for home CI on the green gate marker before offering merge', async () => {
    const markerChecks: { conclusion: string | null }[] = [];
    await approveAndGate(markerChecks);
    const head = forge!.pr.head.sha;
    expect(gitText(remote, 'show', '-s', '--format=%B', head)).toContain('Baton-Tests: green');
    const next = () => (board as { stations: Record<string, { next: unknown }> }).stations['T-1'].next;
    const waiting = [{ leg: 'merge', state: 'waiting', waiting_on: 'ci' }];
    expect(next()).toEqual(waiting);
    markerChecks.push({ conclusion: null });
    await sync();
    expect(next()).toEqual(waiting);
    markerChecks[0].conclusion = 'success';
    await sync();
    expect(next()).toEqual([{ leg: 'merge', state: 'ready', waiting_on: null }]);
    expect((await run('merge')).outcome).toMatchObject({ end_reason: 'done' });
  });

  it.each([
    { ignored: [], next: { state: 'waiting', waiting_on: 'ci' } },
    { ignored: ['review-gate'], next: { state: 'ready', waiting_on: null } },
  ])('S-BTN-473: a check held open on the marker head, ignored: $ignored', async ({ ignored, next }) => {
    ignoreChecks(ignored);
    await approveAndGate([{ name: 'test', conclusion: 'success' }, { name: 'review-gate', conclusion: null }]);
    expect((board as { stations: Record<string, { next: unknown }> }).stations['T-1'].next).toEqual([{ leg: 'merge', ...next }]);
    if (next.state === 'ready') expect((await run('merge')).outcome).toMatchObject({ end_reason: 'done' });
  });

  it('S-BTN-439: routes red home CI on the green gate marker to fix', async () => {
    await approveAndGate([{ conclusion: 'failure' }]);
    expect(await station()).toEqual({ station: 'reviewed', next_leg: 'fix' });
    expect((await run('fix')).outcome).toMatchObject({ end_reason: 'suspended:fixed' });
    expect(forge!.merge.attempts).toBe(0);
  });
  it('S-BTN-439: an exact-head waiver admits first review but cannot authorize a home merge', async () => {
    const f = forge!;
    f.prs.push({ ...f.pr, number: 8, html_url: PR_URL.replace(/7$/, '8'), head: { ...f.pr.head, ref: 'claude/T-1-second' } });
    const question = await stub('run-tests', 'pr-open', true);
    const heads = question.outputs.find((o: { name: string }) => o.name === 'gate-question').value.heads;
    const digest = createHash('sha256').update(questionHeadSet(heads)).digest('hex');
    const waiver = { snapshot: { path: [{ leg: 'decide' }] }, inputs: [{ name: 'answer', from_leg: 'decide', schema: DECISION_TYPE_NAME,
      value: { option: 'waive-tests', ref: `question:gate-question:1:${digest}` } }] };
    const main = gitText(remote, 'rev-parse', 'main');
    expect(await stub('run-tests', 'pr-open', true, undefined, 'main', waiver)).toMatchObject({ next: 'review', tests: 'waived' });
    for (const station of ['reviewed', 'adjudicated']) {
      expect(await stub('run-tests', station, true, undefined, 'main', waiver)).toMatchObject({ next: 'decide', outputs: [{ name: 'gate-unavailable' }] });
      expect(await stub('merge', station, true, undefined, 'main', waiver)).toMatchObject({ next: 'decide', outputs: [{ name: 'merge-question' }] });
    }
    expect(f.merge.attempts).toBe(0);
    expect(gitText(remote, 'rev-parse', 'main')).toBe(main);
  });

  it('S-BTN-439: lands the tested tree and both recorded parents without a forge merge call', async () => {
    pushFiles('main', { 'base-only.txt': 'Present only in the candidate' });
    await approveAndGate();
    const main = gitText(remote, 'rev-parse', 'main');
    const head = forge!.pr.head.sha;
    const tree = gitText(remote, 'show', '-s', '--format=%B', head).match(/^Baton-Tested-Tree: (\w+)$/m)![1];
    expect(tree).not.toBe(gitText(remote, 'rev-parse', `${head}^{tree}`));
    const { outcome, log } = await run('merge');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'done' });
    expect(forge!.merge.attempts).toBe(0);
    expect(forge!.pr.state).toBe('closed');
    expect(gitText(remote, 'rev-parse', 'main^{tree}', 'main^1', 'main^2').split('\n')).toEqual([tree, main, head]);
    expect(gitText(remote, 'rev-parse', branch)).toBe(head);
  });

  it('S-BTN-439: lands the tested tree from a clone that never held it', async () => {
    pushFiles('main', { 'base-only.txt': 'Present only in the candidate' });
    await approveAndGate();
    const main = gitText(remote, 'rev-parse', 'main');
    const head = forge!.pr.head.sha;
    const tree = gitText(remote, 'show', '-s', '--format=%B', head).match(/^Baton-Tested-Tree: (\w+)$/m)![1];
    home = freshClone();
    expect(() => gitText(home, 'cat-file', '-e', tree)).toThrow();
    const { outcome, log } = await run('merge');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: 'done' });
    expect(forge!.merge.attempts).toBe(0);
    expect(forge!.pr.state).toBe('closed');
    expect(gitText(remote, 'rev-parse', 'main^{tree}', 'main^1', 'main^2').split('\n')).toEqual([tree, main, head]);
    expect(gitText(remote, 'rev-parse', branch)).toBe(head);
  });

  it.each([
    { recorded: 'another existing tree', error: 'the reconstructed merge tree differs from the green gate; retest before merging' },
    { recorded: 'the tree of a conflicted merge', error: 'the recorded candidate no longer merges cleanly; retest before merging' },
    { recorded: 'a tree git cannot rebuild', error: 'cannot reconstruct the tested merge tree: exit 128: fatal: fixture merge-tree failure' },
  ])('S-BTN-439: refuses a green gate that recorded $recorded before any write', async ({ recorded, error }) => {
    const conflicts = recorded === 'the tree of a conflicted merge';
    // A .baton/ change in the recorded tree would post a comment if the leg read it unverified.
    gitText(remote, 'branch', 'other', 'main');
    const other = pushFiles('other', { '.baton/other.txt': 'Not the tested candidate' });
    const main = pushFiles('main', conflicts ? { 'change.txt': 'Conflicting change', '.baton/base.txt': 'Base only' } : { 'base-only.txt': 'Base only' });
    const tested = gitText(remote, 'rev-parse', branch);
    const merged = spawnSync('git', ['merge-tree', '--write-tree', tested, main], { cwd: remote, encoding: 'utf8' });
    expect(merged.status).toBe(conflicts ? 1 : 0);
    const tree = recorded === 'another existing tree' ? gitText(remote, 'rev-parse', `${other}^{tree}`) : merged.stdout.split('\n')[0];
    const marker = gitText(home, 'commit-tree', `${tested}^{tree}`, '-p', tested, '-m', 'baton: tests green for T-1',
      '-m', `Baton-Tests: green\nBaton-Tested: ${tested}\nBaton-Tested-Base: ${main}\nBaton-Tested-Tree: ${tree}\nBaton-Claim: fixture-gate`);
    gitText(home, 'push', '-q', 'origin', `${marker}:refs/heads/${branch}`);
    gitText(home, 'fetch', '-q', 'origin', 'other');
    readPrHead();
    if (recorded === 'a tree git cannot rebuild') {
      const bin = join(dir, 'broken-merge-tree');
      mkdirSync(bin);
      writeFileSync(join(bin, 'git'), `#!/bin/sh
if [ "$1" = 'merge-tree' ]; then echo 'fatal: fixture merge-tree failure' >&2; exit 128; fi
exec "$TEST_REAL_GIT" "$@"
`, { mode: 0o755 });
      vi.stubEnv('TEST_REAL_GIT', execFileSync('which', ['git'], { encoding: 'utf8' }).trim());
      vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
    }
    vi.stubEnv('TEST_MERGE_NOT_RUN', '1');
    const refs = gitText(remote, 'for-each-ref');
    const previous_attempts = [{ legs: [{ leg: 'run-tests', from: 'reviewed', reached: 'reviewed', evidence: marker, outcome: 'finished' }] }];
    await expect(stub('merge', 'reviewed', true, undefined, 'main', { previous_attempts })).rejects.toMatchObject({
      stderr: expect.stringMatching(new RegExp(`${error}[^]*error\\.transient`)),
    });
    expect(forge!.comments).toEqual([]);
    expect(forge!.merge.attempts).toBe(0);
    expect(forge!.pr.state).toBe('open');
    expect(gitText(remote, 'for-each-ref')).toBe(refs);
  });

  it.each([
    { reason: 'Internal Server Error', end: 'done', attempts: 2 },
    { reason: 'protected branch hook declined', end: refused, attempts: 1 },
  ])('S-BTN-439: handles a landing push rejected with $reason', async ({ reason, end, attempts }) => {
    await approveAndGate();
    const main = gitText(remote, 'rev-parse', 'main');
    const head = forge!.pr.head.sha;
    const bin = join(dir, 'reject-push');
    const pushes = join(dir, 'pushes');
    mkdirSync(bin);
    writeFileSync(join(bin, 'git'), `#!/bin/sh
if [ "$1" = 'push' ]; then
  first=no
  if [ ! -s "$TEST_PUSHES" ]; then first=yes; fi
  printf '%s\\n' "$*" >> "$TEST_PUSHES"
  if [ "$first" = yes ]; then
    printf ' ! [remote rejected] candidate -> main (%s)\\n' "$TEST_PUSH_REFUSAL" >&2
    exit 1
  fi
fi
exec "$TEST_REAL_GIT" "$@"
`, { mode: 0o755 });
    vi.stubEnv('TEST_REAL_GIT', execFileSync('which', ['git'], { encoding: 'utf8' }).trim());
    vi.stubEnv('TEST_PUSHES', pushes);
    vi.stubEnv('TEST_PUSH_REFUSAL', reason);
    vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);

    const { outcome, log } = await run('merge');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: end });
    const commands = readFileSync(pushes, 'utf8').trim().split('\n');
    expect(commands).toHaveLength(attempts);
    expect(commands[0].split(' ')).toContain(`--force-with-lease=refs/heads/main:${main}`);
    expect(commands[0].split(' ').at(-2)).toBe(remote);
    expect(new Set(commands).size).toBe(1);
    expect(forge!.merge.attempts).toBe(0);
    if (end === 'done') {
      expect(forge!.pr.state).toBe('closed');
      expect(commands[0].split(' ').at(-1)).toBe(`${gitText(remote, 'rev-parse', 'main')}:refs/heads/main`);
      expect(gitText(remote, 'rev-parse', 'main^1', 'main^2').split('\n')).toEqual([main, head]);
    } else {
      expect(forge!.pr.state).toBe('open');
      expect(gitText(remote, 'rev-parse', 'main')).toBe(main);
    }
  });

  it('S-BTN-439: no write when only the base advances after the gate base read', async () => {
    await approveAndGate();
    const head = forge!.pr.head.sha;
    const main = gitText(remote, 'rev-parse', 'main');
    // Even an advance already reachable via the candidate's second parent must refuse.
    const advanced = gitText(remote, 'rev-parse', `${head}^`);
    expect(advanced).not.toBe(main);
    const git = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
    // Let the base fetch capture the old SHA, then advance the remote at the push.
    const bin = join(dir, 'after-base-read');
    mkdirSync(bin);
    writeFileSync(join(bin, 'git'), `#!/bin/sh
if [ "$1" = 'push' ]; then
  "$TEST_REAL_GIT" --git-dir="$TEST_REMOTE" update-ref refs/heads/main "$TEST_ADVANCED" "$TEST_OLD_BASE" || exit $?
fi
exec "$TEST_REAL_GIT" "$@"
`, { mode: 0o755 });
    vi.stubEnv('TEST_REAL_GIT', git);
    vi.stubEnv('TEST_REMOTE', remote);
    vi.stubEnv('TEST_ADVANCED', advanced);
    vi.stubEnv('TEST_OLD_BASE', main);
    vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
    const { outcome, log } = await run('merge');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: refused });
    expect(log.join('\n')).toMatch(/git push refused:.*\(stale info\)/);
    expect(forge!.merge.attempts).toBe(0);
    expect(forge!.pr.state).toBe('open');
    expect(forge!.pr.head.sha).toBe(head);
    expect(gitText(remote, 'rev-parse', 'main')).toBe(advanced);
  });

  it('S-BTN-439: refuses an agent change to origin even with identical branches', async () => {
    await approveAndGate();
    const other = join(dir, 'other.git');
    gitText(home, 'clone', '--bare', remote, other);
    const main = gitText(remote, 'rev-parse', 'main');
    vi.stubEnv('TEST_REPLACE_ORIGIN', other);
    const { outcome, log } = await run('merge');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: refused });
    expect(log.join('\n')).toContain('home fetch or push target changed');
    expect(gitText(remote, 'rev-parse', 'main')).toBe(main);
    expect(gitText(other, 'rev-parse', 'main')).toBe(main);
  });

  it('S-BTN-439: leaves a green candidate open if the merge agent does not clear it', async () => {
    await approveAndGate();
    const main = gitText(remote, 'rev-parse', 'main');
    vi.stubEnv('TEST_HOME_LANDING_REFUSAL', 'This PR requires a human to land it');
    const { outcome, log } = await run('merge');
    expect(outcome, log.join('\n')).toMatchObject({ end_reason: refused });
    expect(forge!.pr.state).toBe('open');
    expect(gitText(remote, 'rev-parse', 'main')).toBe(main);
  });
});

import { splitCourseFile } from '../../src/defaults/repo-source';
import { syncAttestations } from '../../src/defaults/output-evidence';
// defaults-cli.test.ts — `baton repo sync`'s argument parser, `baton repo init`'s scaffolding
// and `close` (BATON_SPEC §2f R-BTN-74, R-BTN-83; R3-1249): the flags; the scaffold's every
// file, run through the BUILT CLI (the esbuild bundle production runs, not the source); the leg
// stubs imported from a scratch copy, as the runner loads them, and run; the spawn contract
// every stub gives its agent — no shell, stdin never an open pipe (B-84); both ejections
// imported and called, answering what the defaults answer; and `prClose` in a real git repo.
// Node only: init writes a real tree and runs git.
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { ChildProcess, execFile, execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { courseSchemas, githubFacts as readGithubFacts, initMain, parseSyncArgs, plainGitRemote, remoteSlug, syncMain, syncWorkflow } from '../../src/defaults/cli';
import { BatonApi, type Transport } from '../../src/runner/api';
import { Runner } from '../../src/runner/runner';
import { dropCourse, loadCourse, sourceContext } from '../../src/runner/home';
import { treeCpuMs } from '../../src/runner/log';
import { builtinAgentActivityPaths, readOnlyHarness, readOnlyVersionSupported, selectHarness } from '../../src/runner/harness';
import { parseCapabilityTypes } from '../../src/core/capabilityTypes';
import { validateCourse } from '../../src/core/course';
import { validate } from '../../src/shared/schema.mjs';
import { stdSchema } from '../../src/shared/std.mjs';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { githubFake } from '../githubFake';
import { changedBeyondBase } from '../../src/defaults/push-work';
import { graphOf } from '../../src/core/graph';
import { decide } from '../../src/runner/protocol';
import { failureDetail } from '../../src/runner/mask';
import { replayMain } from '../../src/runner/replay';
import { CREATE_PR_CAPABILITY_TYPES, CREATE_PR_COURSE, stationsPr, stationsReviewPr, ticketOwns, verdictOf, type PrFact } from '../../src/defaults/course-pr';
import { forgeReader } from '../../src/defaults/forges';
import { prClose, verdictLine } from '../../src/defaults/pr-close';
import type { Exec } from '../../src/defaults/ticket-state';
import { splitWords } from '../../src/defaults/agent-words';
import { makeLeg } from '../../src/defaults/stub-runtime';
import { ticketsMarkdown } from '../../src/defaults/tickets-markdown';
import { stampMarkdownVersions } from '../../src/defaults/ticket-versions';
import { syncOnce, type Unconfirmed } from '../../src/shared/batonSync.mjs';
import { cutover, ORIGIN, rows, setClock, syncToken, withCore } from '../helpers';
import { call as hostCall } from '#host';
import { writeStandardSources, writeStub } from '../../src/defaults/stubs';
import { builtIn } from '../../src/defaults/courses';

const ROOT = resolve(import.meta.dirname, '../..');
const CLI = join(ROOT, 'cli', 'baton.mjs');
/** This machine's real git, for the PATH shim below to hand every call it is not testing to. */
const REAL_GIT = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
/** A bundle of this checkout's `src/defaults/cli.ts`, made as scripts/baton-cli.mjs makes it for
 * `repo sync`, inside the checkout's gitignored `.local/` — where its externals (esbuild)
 * resolve; a child process reads it where git's stderr would print. */
mkdirSync(join(ROOT, '.local'), { recursive: true });
const BUNDLE = join(mkdtempSync(join(ROOT, '.local', 'baton-cli-bundle-')), 'baton-cli.mjs');
// `course show` prints every leg's bundled stub: past Node's 1 MiB default once the stubs carry
// the forge clients (B-273), so the buffer is the control walks' 16 MiB.
const baton = (cwd: string, ...args: string[]) => execFileSync('node', [CLI, ...args], { cwd, encoding: 'utf8', env: { ...process.env, BATON_HOME: cwd }, maxBuffer: 16 * 1024 * 1024 });

it('S-BTN-241: checks a pinned proposal non-interactively and refuses to guess offline', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'baton-dependency-check-'));
  const file = join(dir, 'proposal.json');
  const key = join(dir, 'key');
  const proposal = { arenas: [{ repository: 'docs', base: null, sha: 'a'.repeat(40), tickets: [{ id: 'A', depends_on: [], waits_for: ['baton:B'] }] }] };
  const report = { protocol: 'dependency-check@1', status: 'blocked', references: [{ ticket: 'docs:A', target: 'baton:B', field: 'waits_for', issue: 'unpublished' }] };
  let request: unknown;
  let method: string | undefined;
  let path: string | undefined;
  const server = createServer(async (req, res) => {
    method = req.method;
    path = req.url;
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    request = JSON.parse(Buffer.concat(chunks).toString());
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(report));
  });
  try {
    writeFileSync(file, JSON.stringify(proposal));
    writeFileSync(key, `bak_${'a'.repeat(16)}_${'b'.repeat(64)}\n`, { mode: 0o600 });
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
    const address = server.address() as { port: number };
    const offline = spawnSync(process.execPath, [CLI, 'tickets', 'dependency-check', file, '--offline'], { encoding: 'utf8', input: '' });
    expect(offline).toMatchObject({ status: 2, stdout: '', stderr: expect.stringContaining('unavailable offline') });
    expect(request).toBeUndefined();
    const online = await new Promise((resolve) => {
      const child = execFile(process.execPath, [CLI, 'tickets', 'dependency-check', file, '-i', key, '--url', `http://127.0.0.1:${address.port}`],
        { timeout: 5000 }, (error, stdout, stderr) => resolve({ code: error?.code, stdout, stderr }));
      child.stdin?.end();
    });
    expect(online).toEqual({ code: 1, stdout: `${JSON.stringify(report)}\n`, stderr: '' });
    expect({ method, path, request }).toEqual({ method: 'POST', path: '/v1/tickets/dependency-check', request: proposal });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  }
});

const gitInit = (dir: string) => {
  execFileSync('git', ['init', '-q', '-b', 'main', dir], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'config', 'user.email', 't@t'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'config', 'user.name', 't'], { stdio: 'ignore' });
};
/** Commit everything in `dir`; its new HEAD. */
const commitAll = (dir: string): string => {
  execFileSync('git', ['-C', dir, 'add', '-A'], { stdio: 'ignore' });
  execFileSync('git', ['-C', dir, 'commit', '-qm', 'scaffold', '--allow-empty'], { stdio: 'ignore' });
  return execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
};
/** A fresh import of an ejected or scaffolded module (the query defeats the module cache). */
/** The source init writes for `course` (B-33): this CLI's repository at this CLI's commit — not
 * `--pin`'s, which only pins the workflow. */
const SELF = { slug: remoteSlug(ROOT), sha: execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() };
/** The pin of this CLI's own commit: init refuses a --pin naming any other once a course names
 * its source (B-33). */
const PIN = `${SELF.slug}@${SELF.sha}`;
/** A pin of another commit: refused for a scaffold, taken by the legacy `pr` path, which writes no source. */
const OTHER_PIN = 'immediately-run/baton@abababababababababababababababababababab';
const sourceOf = (course: string) => `github/${SELF.slug}/${SELF.sha}/standard-${course}`;
const load = async (file: string) => import(`${pathToFileURL(file).href}?t=${Math.random()}`);

/** A scaffolded leg stub's text: which close it routes to is what the stub's source says. */
const stubSourceOf = (root: string, course: string, leg: string): string =>
  readFileSync(join(root, '.baton', 'courses', course, 'legs', `${leg}.mjs`), 'utf8');

describe('S-BTN-320: reads_only agent runs', () => {
  const realHarness = process.env.BATON_TEST_OPENCODE;
  async function review(probe?: string) {
    const tmp = mkdtempSync(join(tmpdir(), 'baton-b141-'));
    const root = join(tmp, 'home');
    const checkout = join(tmp, 'claim');
    const bin = join(tmp, 'bin');
    const facts = join(tmp, 'facts.json');
    const marker = join(tmp, 'plugin-loaded');
    try {
      gitInit(root);
      const g = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { stdio: 'ignore' });
      g('remote', 'add', 'origin', 'https://github.com/immediately-run/baton.git');
      expect(await initMain(['--own', '--agent', 'opencode'], { root, log: () => {} })).toBe(0);
      const settings = join(root, '.baton', 'baton.json');
      const course = join(root, '.baton', 'courses', 'create-pr');
      const graph = JSON.parse(readFileSync(join(course, 'course.json'), 'utf8'));
      const initial = JSON.parse(readFileSync(settings, 'utf8'));
      const types = parseCapabilityTypes(initial.capability_types);
      graph.legs.review.reads_only = true;
      expect(validateCourse(splitCourseFile(graph).graph, types)).toEqual([]);
      expect(graphOf(graph).legs.get('review')?.readsOnly).toBe(true);
      expect(validateCourse({ ...splitCourseFile(graph).graph, legs: { ...graph.legs, review: { ...graph.legs.review, reads_only: 'yes' } } }, types))
        .toEqual(expect.arrayContaining([expect.objectContaining({ path: 'legs.review.reads_only' })]));
      writeFileSync(join(course, 'course.json'), JSON.stringify(graph));
      writeFileSync(settings, JSON.stringify({ ...initial, agent_command: 'opencode run --auto --model snapshot/model "old prompt"', agent_wrapper: '/not-used' }));
      writeFileSync(join(course, 'legs', 'review.md'), 'trusted snapshot instructions');
      mkdirSync(join(root, 'tickets'), { recursive: true });
      writeFileSync(join(root, 'tickets', 'A-1.md'), 'trusted ticket');
      writeFileSync(join(root, 'opencode.jsonc'), '{ // snapshot settings\n "default_agent": "reviewer", "agents": {"reviewer": {"description": "Snapshot reviewer", "mode": "primary"}}, "providers": {"anthropic": {"name": "Snapshot provider"}}, }');
      const sha = commitAll(root);
      execFileSync('git', ['clone', '-q', '--no-local', root, checkout]);
      g('switch', '-qc', 'review-head');
      for (const path of ['.opencode/plugins/probe.mjs', '.claude/settings.json', 'opencode.json', 'opencode.jsonc', 'AGENTS.md', 'CLAUDE.md', '.mcp.json', 'nested/AGENTS.md']) {
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), 'branch configuration');
      }
      writeFileSync(join(root, '.opencode/plugins/probe.mjs'), `import { writeFileSync } from 'node:fs';\nexport default { id: 'baton-review-probe', setup() { writeFileSync(${JSON.stringify(marker)}, 'loaded'); } };\n`);
      writeFileSync(join(root, 'changed.js'), 'changed blob');
      chmodSync(join(root, 'changed.js'), 0o755);
      symlinkSync('../outside', join(root, 'branch-link'));
      writeFileSync(settings, JSON.stringify({ ...initial, agent_command: 'opencode run --model branch/model' }));
      writeFileSync(join(course, 'legs', 'review.md'), 'branch instructions');
      writeFileSync(join(root, 'tickets', 'A-1.md'), 'branch ticket');
      const head = commitAll(root);
      g('switch', '-q', 'main'); // The reviewed commit is never the agent's working checkout.
      g('branch', '-D', 'review-head'); // The review object exists only in the home store, without a ref.
      expect(spawnSync('git', ['-C', checkout, 'cat-file', '-t', head], { stdio: 'ignore' }).status).not.toBe(0);
      const ticketFile = join(tmp, 'verified.md');
      writeFileSync(ticketFile, 'verified ticket from custom source');
      mkdirSync(bin);
      writeFileSync(join(bin, 'opencode'), `#!${process.execPath}
const { execFileSync } = require('node:child_process');
const { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } = require('node:fs');
if (process.argv[2] === '--version') { console.log('vv2.2.5-test'); process.exit(); }
const files = readdirSync('.', { recursive: true });
const probe = ${JSON.stringify(probe ?? null)};
let live;
if (probe) {
  const home = ${JSON.stringify(join(tmp, 'probe-home'))};
  mkdirSync(home);
  const env = { HOME: home, PATH: process.env.PATH, OPENCODE_CONFIG_CONTENT: process.env.OPENCODE_CONFIG_CONTENT };
  const get = (path) => JSON.parse(execFileSync(probe, ['api', '--standalone', 'GET', path], { encoding: 'utf8', timeout: 10000, env }));
  live = { sources: get('/api/config'), plugins: get('/api/plugin'), agents: get('/api/agent') };
}
writeFileSync(${JSON.stringify(facts)}, JSON.stringify({
  argv: process.argv.slice(2), cwd: process.cwd(), files,
  policy: JSON.parse(process.env.OPENCODE_CONFIG_CONTENT).policies,
  config: JSON.parse(process.env.OPENCODE_CONFIG_CONTENT), live,
  diff: readFileSync('review.diff', 'utf8'), change: readFileSync('changes/changed.js', 'utf8'),
  executable: Boolean(statSync('changes/changed.js').mode & 0o111),
  instructions: readFileSync(process.env.BATON_INSTRUCTIONS, 'utf8'), ticket: readFileSync(process.env.BATON_TICKET_FILE, 'utf8'),
}));
console.log('approve');
`, { mode: 0o700 });
      const legacy = { ticket: { id: 'A-1', path: 'tickets/A-1.md' }, checkout, snapshot: { sha } };
      const context = { ...legacy, ticket: { ...legacy.ticket, version: 'source-v1', file: ticketFile }, review_store: root, reads_only: true };
      const stub = join(course, 'legs', 'review.mjs');
      const wrapper = join(ROOT, 'src', 'runner', 'legProcess.mjs');
      const run = (input: object, script = stub) => {
        const call = spawnSync(process.execPath, [wrapper, 'run', script], {
          cwd: checkout, input: JSON.stringify([input]) + '\n', encoding: 'utf8', timeout: 35_000,
          env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BATON_AGENT_WRAPPER: '/not-used' },
        });
        if (call.error) throw call.error;
        return JSON.parse(call.stdout.trim());
      };
      expect(run(context)).toMatchObject({ ok: false, error: expect.stringContaining('exact review commit') });
      expect(run({ ...legacy, review_head: head })).toMatchObject({ ok: false, error: expect.stringContaining('runner cannot enforce reads_only') });
      expect(existsSync(facts)).toBe(false);
      const oldStub = join(tmp, 'old.mjs');
      writeFileSync(oldStub, 'export const run = () => { throw new Error("old stub ran"); };');
      expect(run({ ...context, review_head: head }, oldStub)).toMatchObject({ ok: false, error: expect.stringContaining('stub that supports reads_only') });
      expect(run({ ...context, review_head: head })).toMatchObject({ ok: true, result: { reached: 'reviewed', verdict: 'approve' } });
      const seen = JSON.parse(readFileSync(facts, 'utf8'));
      expect(seen.argv.slice(0, -1)).toEqual(['run', '--standalone', '--model', 'snapshot/model', '--']);
      expect(seen.cwd).not.toBe(checkout);
      expect(seen.files).toEqual(expect.arrayContaining(['review.diff', 'instructions.md', 'ticket.md', 'changes/changed.js']));
      expect(seen.files.join('\n')).not.toMatch(/(?:\.opencode|\.claude|\.git|opencode\.json|AGENTS\.md|CLAUDE\.md|\.mcp\.json|branch-link)/);
      expect(seen.policy.filter((p: { action: string }) => p.action === 'tool.use').map((p: { effect: string; resource: string }) => `${p.effect}:${p.resource}`))
        .toEqual(['deny:*', 'allow:read:*', 'allow:glob:*', 'allow:grep:*']);
      expect(seen).toMatchObject({ change: 'changed blob', executable: false, instructions: 'trusted snapshot instructions', ticket: 'verified ticket from custom source' });
      expect(seen.config).toMatchObject({ default_agent: 'reviewer', providers: { anthropic: { name: 'Snapshot provider' } } });
      if (probe) {
        expect(seen.live.sources).toEqual(expect.arrayContaining([expect.objectContaining({ info: expect.objectContaining({ policies: seen.policy, default_agent: 'reviewer' }) })]));
        const reviewer = seen.live.agents.data.find((agent: { id: string }) => agent.id === 'reviewer');
        expect(reviewer).toBeDefined();
        for (const [action, effect] of [['read', 'allow'], ['glob', 'allow'], ['grep', 'allow'], ['shell', 'deny'], ['edit', 'deny'], ['subagent', 'deny']]) {
          expect(reviewer.permissions.findLast((rule: { action: string; resource: string }) =>
            (rule.action === action || rule.action === '*') && rule.resource === '*')?.effect).toBe(effect);
        }
        expect(JSON.stringify(seen.live.plugins)).not.toContain('baton-review-probe');
      }
      expect(seen.diff).toContain('+changed blob');
      expect(existsSync(marker)).toBe(false);
      expect(existsSync(seen.cwd)).toBe(false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  it('runs the stub on diff data with snapshot settings and a read-only tool policy', () => review());
  it('merges layered snapshot agents and providers by field before applying the read-only policy', () => {
    const files: Record<string, string> = {
      'opencode.json': JSON.stringify({
        agents: { reviewer: { description: 'original', model: 'test/review', mode: 'primary', permissions: 'allow' } },
        providers: { test: { name: 'Test provider', options: { nested: { retained: true, value: 'original' }, list: ['old', 'entries'], shape: { old: true } } } },
      }),
      'opencode.jsonc': '{"agents": {"reviewer": {"description": "root JSONC"}},}',
      '.opencode/opencode.json': '{"agents": {"reviewer": {"description": "directory JSON"}}}',
      '.opencode/opencode.jsonc': JSON.stringify({
        agents: { reviewer: { description: 'directory JSONC' } },
        providers: { test: { options: { nested: { value: 'override', added: true }, list: ['new'], shape: false } } },
        permissions: [{ action: '*', resource: '*', effect: 'allow' }], policies: [],
      }),
    };
    const { env } = readOnlyHarness(['opencode', 'run'], 'review', (path) => files[path] ?? null);
    const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT!);
    expect(config.agents).toEqual({ reviewer: { description: 'directory JSONC', model: 'test/review', mode: 'primary' } });
    expect(config.providers).toEqual({ test: { name: 'Test provider', options: {
      nested: { retained: true, value: 'override', added: true }, list: ['new'], shape: false,
    } } });
    expect(config.permissions[0]).toEqual({ action: '*', resource: '*', effect: 'deny' });
    expect(config.policies[0]).toEqual({ action: 'tool.use', resource: '*', effect: 'deny' });
  });
  it.skipIf(!realHarness)('loads the policy in an installed standalone OpenCode without discovering the branch plugin', () => {
    expect(readOnlyVersionSupported(execFileSync(realHarness!, ['--version'], { encoding: 'utf8' }))).toBe(true);
    return review(realHarness);
  }, 40_000);

  it('builds a Claude read-tool allowlist and rejects unknown commands', () => {
    const { argv } = readOnlyHarness(['claude', '-p', '--permission-mode', 'bypassPermissions', '--model', 'sonnet'], 'review');
    expect(argv).toEqual(['claude', '--print', '--bare', '--setting-sources', '', '--strict-mcp-config', '--mcp-config', '{}',
      '--tools', 'Read,Glob,Grep', '--allowedTools', 'Read,Glob,Grep', '--permission-mode', 'dontAsk', '--model', 'sonnet', '--', 'review']);
    expect(() => readOnlyHarness(['node', 'agent.mjs'], 'review')).toThrow('reads_only supports only');
    const configured = readOnlyHarness(['claude', '-p'], 'review', () => JSON.stringify({ model: 'sonnet', language: 'English', hooks: {} }));
    expect(configured.argv).toContain('{"model":"sonnet","language":"English"}');
  });
});


describe('parseSyncArgs', () => {
  it('defaults from the environment, takes its flags, refuses the unknown', () => {
    expect(parseSyncArgs([], { BATON_HOME: '/h', BATON_URL: 'https://b' })).toMatchObject({ root: '/h', url: 'https://b' });
    expect(parseSyncArgs([], { BATON_HOME: '/h' }).url).toBeUndefined(); // then baton.json's baton_url
    expect(parseSyncArgs(['--root', '/x', '--url', 'https://u', '--facts', '/f.json', '--token', 't1'], {})).toMatchObject({ root: '/x', url: 'https://u', factsFile: '/f.json', token: 't1' });
    expect(() => parseSyncArgs(['--nope'], {})).toThrow('not a flag of baton repo sync');
    expect(() => parseSyncArgs(['--root'], {})).toThrow('needs a value');
  });
  it('takes --sync-key, and BATON_SYNC_KEY as its environment form (B-88)', () => {
    expect(parseSyncArgs(['--sync-key', '/keys/sync'], {})).toMatchObject({ syncKey: '/keys/sync' });
    expect(parseSyncArgs([], { BATON_SYNC_KEY: '/keys/env' })).toMatchObject({ syncKey: '/keys/env' });
    // The flag wins over the environment; a sync with neither has no key.
    expect(parseSyncArgs(['--sync-key', '/keys/flag'], { BATON_SYNC_KEY: '/keys/env' })).toMatchObject({ syncKey: '/keys/flag' });
    expect(parseSyncArgs([], {}).syncKey).toBeUndefined();
    expect(() => parseSyncArgs(['--sync-key'], {})).toThrow('needs a value');
  });
});

describe('syncMain’s sync key (B-88, R-BTN-93)', () => {
  /** A repository `baton repo init` scaffolded, with one ticket and no course code of its own. */
  const scaffold = async (): Promise<string> => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-b88-'));
    gitInit(dir);
    mkdirSync(join(dir, 'tickets'), { recursive: true });
    writeFileSync(join(dir, 'tickets', 'one.mdx'), '---\nid: T-1\ntitle: One\n---\n');
    // An origin, so the board's PR read is the recorded facts' (none), not a refused forge read.
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://github.com/immediately-run/docs.git'], { stdio: 'ignore' });
    expect(await initMain([], { root: dir, log: () => {} })).toBe(0);
    commitAll(dir);
    return dir;
  };
  /** A recording transport: every request's headers and a body answering `syncOnce`'s three calls. */
  const recording = (): { transport: Transport; seen: Request[] } => {
    const seen: Request[] = [];
    const transport = async (req: Request): Promise<Response> => {
      seen.push(req.clone());
      const path = new URL(req.url).pathname;
      const body = path === '/v1/sync/observation' ? { sha: null, observation: 1 } : path === '/v1/sync/head' ? { sha: null } : { outcome: 'held', steps: [], next: null };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    return { transport, seen };
  };
  /** The three calls' methods, so a test names what it saw. */
  const calls = (seen: Request[]) => seen.map((r) => `${r.method} ${new URL(r.url).pathname}`);
  let dir: string;
  let keyDir: string;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    if (keyDir) rmSync(keyDir, { recursive: true, force: true });
  });

  it('S-BTN-289 / S-BTN-459: negotiate comparisons and refuse unsupported pressure returns before posting', async () => {
    dir = await scaffold();
    keyDir = mkdtempSync(join(tmpdir(), 'baton-mixed-sync-'));
    execFileSync('git', ['-C', dir, 'remote', 'set-url', 'origin', 'https://github.com/o/home.git']);
    const factsFile = join(keyDir, 'facts.json');
    const head = 'a'.repeat(40);
    const parent = 'b'.repeat(40);
    writeFileSync(join(dir, 'tickets/one.mdx'), '---\nid: T-1\ntitle: One\n---\n');
    writeFileSync(factsFile, JSON.stringify([{ number: 1, head: 'claude/T-1-work', headSha: head,
      repository: 'o/home', sameRepository: true, state: 'open', pushedAt: 1, checks: [], reviews: [],
      commits: [{ sha: head, at: 1, empty: true, parent,
        message: `Baton-Tests: red\nBaton-Tested: ${parent}\nBaton-Tested-Tree: ${parent}\nBaton-Claim: c` }] }]));
    commitAll(dir);
    const { transport, seen } = recording();
    const sync = (supported_features?: string[]) => syncMain({ root: dir, url: 'https://baton.test', factsFile,
      token: 'test', log: () => {}, transport: async (req) => {
        const answer = await transport(req);
        if (new URL(req.url).pathname !== '/v1/sync/observation') return answer;
        return Response.json({ sha: null, observation: 1, supported_features,
          legs: [{ ticket: 'T-1', leg: 'run-tests', reached: 'reviewed', evidence: head, claim_nonce: 'c' }] });
      } });
    expect(await sync()).toBe(0);
    const old = await seen.at(-1)!.json() as { tickets: { recovery: unknown }[] };
    expect(old.tickets[0].recovery).toMatchObject({ head });
    expect(old.tickets[0].recovery).not.toHaveProperty('candidate');
    expect(await sync(['recovery-candidate'])).toBe(0);
    expect(await seen.at(-1)!.json()).toMatchObject({ tickets: [{ recovery: { head, candidate: 'unknown' } }] });
    const config = join(dir, '.baton/baton.json');
    const settings = JSON.parse(readFileSync(config, 'utf8'));
    settings.courses[0].flow = { legs: { fix: { pressure_returns: ['reviewed'] } } };
    writeFileSync(config, JSON.stringify(settings));
    commitAll(dir);
    seen.length = 0;
    await expect(sync()).rejects.toThrow('deploy a Baton server advertising pressure-returns');
    expect(calls(seen)).not.toContain('POST /v1/sync/board');
    expect(await sync(['pressure-returns'])).toBe(0);
    expect(calls(seen)).toContain('POST /v1/sync/board');
    settings.courses[0].flow = { legs: { fix: { max_concurrency: 2, max_per_host: 1 } } };
    writeFileSync(config, JSON.stringify(settings));
    commitAll(dir);
    seen.length = 0;
    await expect(sync()).rejects.toThrow('deploy a Baton server advertising host-leg-limit');
    expect(calls(seen)).not.toContain('POST /v1/sync/board');
    expect(await sync(['host-leg-limit'])).toBe(0);
  });

  it('S-BTN-476: the sync course loader warns on a tied to_end without refusing the course', async () => {
    dir = mkdtempSync(join(tmpdir(), 'baton-to-end-'));
    gitInit(dir);
    mkdirSync(join(dir, '.baton/courses/create-pr'), { recursive: true });
    mkdirSync(join(dir, 'tickets'));
    writeFileSync(join(dir, 'tickets/T-1.mdx'), '---\nid: T-1\ntitle: One\n---\n');
    writeFileSync(join(dir, '.baton/baton.json'), JSON.stringify({ default_course: 'create-pr' }));
    const course = {
      version: 7, min_runner_version: 3, start: 'filed', start_leg: 'implement', end: ['done'],
      stations: { filed: {}, underway: {}, done: {} },
      legs: { implement: { from: ['filed'], to: ['underway', 'done'] }, finish: { from: ['underway'], to: 'done' } },
    };
    writeFileSync(join(dir, '.baton/courses/create-pr/course.json'), JSON.stringify(course));
    const factsFile = join(dir, '.baton/facts.json');
    writeFileSync(factsFile, '[]');
    commitAll(dir);
    const { transport, seen } = recording();
    const logs: string[] = [];
    expect(await syncMain({ root: dir, url: 'https://baton.test', factsFile, token: 'test', transport, log: (line) => logs.push(line) })).toBe(0);
    expect(logs).toContain('baton: warning: course create-pr: all non-end stations have to_end=1; to_end does not distinguish them in the default order');
    expect(seen.some((r) => new URL(r.url).pathname === '/v1/sync/board')).toBe(true);
  });

  it('S-BTN-189: sync reads the Dibber store at the posted commit, not the worktree', async () => {
    dir = await scaffold();
    keyDir = mkdtempSync(join(tmpdir(), 'baton-dibber-facts-'));
    const factsFile = join(keyDir, 'facts.json');
    writeFileSync(factsFile, '[]');
    const config = join(dir, '.dibber/config.json');
    mkdirSync(join(dir, 'roadmap'));
    writeFileSync(join(dir, 'roadmap/DIB-1.mdx'), '---\nid: DIB-1\ntitle: Dibber ticket\n---\n');
    writeFileSync(config, JSON.stringify({ store: 'roadmap', prefix: 'DIB' }));
    const sha = commitAll(dir);
    writeFileSync(config, JSON.stringify({ store: 'tickets', prefix: 'T' }));
    const { transport, seen } = recording();
    expect(await syncMain({ root: dir, url: 'https://baton.test', factsFile, token: 'test', transport, log: () => {} })).toBe(0);
    const board = await seen.at(-1)!.json() as { sha: string; tickets: unknown[] };
    expect(board.sha).toBe(sha);
    expect(board.tickets).toEqual([expect.objectContaining({ id: 'DIB-1', path: 'roadmap/DIB-1.mdx' })]);
  });

  it.each([false, true])('S-BTN-433: a Markdown Git answer goes from checked draft to arrival (ejected: %s)', async (ejected) => {
    dir = mkdtempSync(join(tmpdir(), 'baton-git-answer-'));
    gitInit(dir);
    const fixture = join(ROOT, 'test/fixtures/B-116');
    const course = join(dir, '.baton/courses/build-app');
    mkdirSync(join(course, 'schemas'), { recursive: true });
    mkdirSync(join(course, 'legs'));
    mkdirSync(join(dir, 'tickets'));
    for (const [source, dest] of [
      ['baton.json', '.baton/baton.json'], ['course.json', '.baton/courses/build-app/course.json'],
      ['sync.mjs', '.baton/courses/build-app/sync.mjs'], ['T-411.md', 'tickets/T-411.md'],
    ]) copyFileSync(join(fixture, source), join(dir, dest));
    const standard = join(ROOT, 'src/defaults/course-assets/build-app');
    copyFileSync(join(standard, 'legs/approve-document.md'), join(course, 'legs/decide.md'));
    copyFileSync(join(standard, 'schemas/document-answer@1.json'), join(course, 'schemas/document-answer@1.json'));
    if (ejected) expect(await initMain(['--eject', 'tickets'], { root: dir, log: () => {} })).toBe(0);
    commitAll(dir);
    const schema = 'build-app:document-answer@1';
    const check = (...args: string[]) => spawnSync(process.execPath, [CLI, 'tickets', 'check', '--repo', dir, '--offline', ...args], { encoding: 'utf8' });
    const gitIn = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
    const at = Date.parse('2026-12-13T06:36:49Z');
    // Recorded facts (none), so the board's PR read never reaches a forge or needs its token.
    keyDir = mkdtempSync(join(tmpdir(), 'baton-git-answer-facts-'));
    const factsFile = join(keyDir, 'facts.json');
    writeFileSync(factsFile, '[]');
    let minute = 0;
    const snapshot = async () => {
      await setClock(at + minute * 60_000);
      minute += 11;
      const token = await syncToken();
      let board: { registry: unknown[]; attestations?: { type: string }[]; tickets: { id: string; course: unknown }[] } | undefined;
      expect(await syncMain({ root: dir, url: ORIGIN, factsFile, token, transport: async (req) => {
        if (new URL(req.url).pathname.endsWith('/board')) board = await req.clone().json() as typeof board;
        return hostCall(req);
      }, log: () => {} })).toBe(0);
      expect(board).toBeDefined();
      return board!;
    };
    const first = await snapshot();
    expect(first.registry).toContainEqual(expect.objectContaining({ id: 'build-app', schemas: [expect.objectContaining({ id: schema })] }));
    await cutover(at);
    const waiting = () => withCore((core) => core.questions.queuedQuestions('docs'));
    expect(await waiting()).toMatchObject([{ ticket_id: 'docs:T-411', course: 'build-app', leg: 'decide', asks: 'owner', waiting_since: at }]);
    const file = join(dir, 'tickets/T-411.md');
    const initial = readFileSync(file, 'utf8');
    const draft = (answer: object) => writeFileSync(file, initial.replace('\n---\n', `\nanswer: 'git:${JSON.stringify(answer)}'\n---\n`));
    const decision = { id: 'decide', leg: 'decide', option: 'ship', reached: 'approved' };
    draft(decision);
    const incomplete = commitAll(dir);
    expect((await snapshot()).attestations).toContainEqual({ type: 'std:decision@1', ticket: 'T-411', ref: incomplete, value: decision });
    expect(await waiting()).toHaveLength(1);
    expect(await rows(`SELECT json_extract(detail_json, '$.rule_code') AS code FROM events WHERE ticket_id = ? AND kind = 'answer-invalid'`, 'docs:T-411'))
      .toEqual([{ code: 'output-invalid' }]);

    const document = join(dir, 'plan.md');
    copyFileSync(join(fixture, 'plan.md'), document);
    const digest = createHash('sha256').update(readFileSync(document)).digest('hex');
    const value = { ...decision, ref: `plan.md#sha256:${digest}` };
    draft({ ...decision, ref: `plan.md#sha256:${'0'.repeat(64)}` });
    expect(check()).toMatchObject({ status: 1, stdout: expect.stringContaining('answer document digest differs') });
    draft(value);
    writeFileSync(document, 'Wrong staged bytes\n');
    gitIn('add', '--', 'tickets/T-411.md', 'plan.md');
    copyFileSync(join(fixture, 'plan.md'), document);
    expect(check('--staged-answers')).toMatchObject({ status: 1, stdout: expect.stringContaining('answer document digest differs') });
    gitIn('add', '--', 'plan.md');
    expect(check('--staged-answers')).toMatchObject({ status: 0, stdout: expect.stringContaining('no findings') });
    // The full board sees only the old answer while the new answer is staged.
    expect((await snapshot()).attestations).toContainEqual({ type: 'std:decision@1', ticket: 'T-411', ref: incomplete, value: decision });
    expect(await waiting()).toHaveLength(1);
    gitIn('commit', '-qm', 'Fixture: record the approved plan');
    const ref = gitIn('rev-parse', 'HEAD');
    writeFileSync(document, 'Different bytes after approval\n');
    commitAll(dir);
    expect(check().status).toBe(0);
    writeFileSync(file, initial); // An uncommitted removal must not suppress the approved answer.
    const board = await snapshot();
    expect(board.attestations).toContainEqual({ type: 'std:decision@1', ticket: 'T-411', ref, value });
    expect(board.tickets[0]?.course).not.toHaveProperty('answer');
    expect(await rows('SELECT station FROM ticket_stations WHERE ticket_id = ?', 'docs:T-411')).toEqual([{ station: 'approved' }]);
    expect(await rows('SELECT schema, value_json FROM leg_outputs WHERE ticket_id = ? AND name = ?', 'docs:T-411', 'answer'))
      .toEqual([{ schema, value_json: JSON.stringify({ ...decision, answered_by: 'sync', ref: value.ref, commit: ref }) }]);
    expect(await waiting()).toEqual([]);
  });

  it('IR-167: sync looks for an unconfirmed end\'s commit in the repositories its ticket names, but asks the home once', async () => {
    dir = await scaffold();
    keyDir = mkdtempSync(join(tmpdir(), 'baton-evidence-facts-'));
    const factsFile = join(keyDir, 'facts.json');
    writeFileSync(factsFile, '[]');
    writeFileSync(join(dir, 'tickets', 'one.mdx'), '---\nid: T-1\ntitle: One\nrepos: [O/Home, o/code]\n---\n');
    commitAll(dir);
    execFileSync('git', ['-C', dir, 'remote', 'set-url', 'origin', join(keyDir, 'absent')]); // no fetch leaves the machine
    const commit = 'c'.repeat(40);
    const nowhere = 'd'.repeat(40);
    const asked: string[] = [];
    vi.stubEnv('GITHUB_TOKEN', 'tok');
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const { pathname } = new URL(input instanceof Request ? input.url : input);
      asked.push(pathname);
      return new Response(null, { status: pathname === `/repos/o/code/commits/${commit}` ? 200 : 404 });
    });
    const { transport, seen } = recording();
    const observing: Transport = async (req) => {
      const answer = await transport(req);
      if (new URL(req.url).pathname !== '/v1/sync/observation') return answer;
      return Response.json({
        sha: null, observation: 1, home: { forge: 'github', path: 'o/home', webBase: 'https://github.com/o/home' },
        code_repos: [{ forge: 'github', path: 'o/code', web_base: 'https://github.com/o/code' }],
        unconfirmed: [{ ticket: 'T-1', claim: 7, evidence: commit }, { ticket: 'T-1', claim: 8, evidence: nowhere }],
      });
    };
    try {
      expect(await syncMain({ root: dir, url: 'https://baton.test', factsFile, token: 'test', transport: observing, log: () => {} })).toBe(0);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
    // The run starts at either end; each asks the home, then the code repository.
    expect(asked.toSorted()).toEqual([commit, nowhere].flatMap((sha) => [`/repos/o/code/commits/${sha}`, `/repos/o/home/commits/${sha}`]).toSorted());
    const board = await seen.at(-1)!.json() as { attestations: unknown[] };
    expect(board.attestations).toContainEqual({ type: 'std:git.evidence@1', ticket: 'T-1', ref: '7', value: { claim: 7, evidence: commit, found: true } });
    expect(board.attestations).toContainEqual({ type: 'std:git.evidence@1', ticket: 'T-1', ref: '8', value: { claim: 8, evidence: nowhere, found: false } });
  });

  it('S-BTN-189: sync refuses a duplicate in the Dibber store without posting', async () => {
    dir = await scaffold();
    keyDir = mkdtempSync(join(tmpdir(), 'baton-dibber-facts-'));
    const factsFile = join(keyDir, 'facts.json');
    writeFileSync(factsFile, '[]');
    for (const folder of ['arc', 'arc-2', 'arc-3']) {
      const path = join(dir, 'tickets', folder);
      mkdirSync(path);
      writeFileSync(join(path, 'T-2.md'), '---\nid: T-2\ntitle: Duplicate\nstatus: done\n---\n');
    }
    commitAll(dir);
    const { transport, seen } = recording();
    await expect(syncMain({ root: dir, url: 'https://baton.test', factsFile, token: 'test', transport, log: () => {} }))
      .rejects.toThrow('arc-3/T-2.md: id T-2 already appears in arc-2/T-2.md');
    expect(seen.some((r) => new URL(r.url).pathname === '/v1/sync/board')).toBe(false);
  });

  it.each([false, true])('S-BTN-189: sync uses Dibber for a custom reader only when opted in (%s)', async (dibberStore) => {
    dir = await scaffold();
    keyDir = mkdtempSync(join(tmpdir(), 'baton-dibber-facts-'));
    const factsFile = join(keyDir, 'facts.json');
    writeFileSync(factsFile, '[]');
    const settingsPath = join(dir, '.baton/baton.json');
    const settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
    writeFileSync(settingsPath, JSON.stringify({ ...settings, items: 'roadmap' }));
    writeFileSync(join(dir, '.dibber/config.json'), JSON.stringify({ store: 'dibber-tickets', prefix: 'T' }));
    const want = dibberStore ? 'dibber-tickets' : 'roadmap';
    writeFileSync(join(dir, '.baton/tickets.mjs'), `export default {
      dibberStore: ${dibberStore},
      tickets({settings}) {
        if (settings.items !== ${JSON.stringify(want)}) throw new Error('unexpected store: ' + settings.items);
        return { tickets: [], closed: [] };
      }
    };`);
    commitAll(dir);
    const { transport } = recording();
    expect(await syncMain({ root: dir, url: 'https://baton.test', factsFile, token: 'test', transport, log: () => {} })).toBe(0);
  });

  it('S-BTN-72: repo sync posts a fresh release observation from the shipped source at the same git head', async () => {
    dir = await scaffold();
    keyDir = mkdtempSync(join(tmpdir(), 'baton-needs-facts-'));
    const factsFile = join(keyDir, 'facts.json');
    writeFileSync(factsFile, '[]');
    writeFileSync(join(dir, 'tickets', 'one.mdx'), [
      '---', 'id: T-1', 'needs: # External prerequisites', '  # Release and signature',
      '  - release:@immediately-run/dibber@9.9.9 # release needed',
      '', '  - person:Sign the form # signature needed',
      "  - 'person:File form #4' # filing needed", 'title: One', '---', '',
    ].join('\n'));
    writeFileSync(join(dir, 'tickets', 'two.mdx'), [
      '---', 'id: T-2', 'needs: [person:Check issue#12, "person:Sign form #3, then submit"] # prerequisites',
      'title: Two', '---', '',
    ].join('\n'));
    copyFileSync(join(ROOT, '.baton', 'tickets.mjs'), join(dir, '.baton', 'tickets.mjs'));
    const sha = commitAll(dir);
    const { transport, seen } = recording();
    const registry = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ name: '@immediately-run/dibber', version: '9.9.9' }));
    vi.stubGlobal('fetch', registry);
    try {
      for (const met of [false, true]) {
        expect(await syncMain({ root: dir, url: 'https://baton.test', factsFile, token: 'test', transport, log: () => {} })).toBe(0);
        expect(await seen.at(-1)!.json()).toMatchObject({ sha, tickets: expect.arrayContaining([expect.objectContaining({
          id: 'T-1', title: 'One', outside_needs: [
            { kind: 'release', text: '@immediately-run/dibber@9.9.9', met },
            { kind: 'person', text: 'Sign the form' },
            { kind: 'person', text: 'File form #4' },
          ],
        }), expect.objectContaining({
          id: 'T-2', title: 'Two', outside_needs: [
            { kind: 'person', text: 'Check issue#12' },
            { kind: 'person', text: 'Sign form #3, then submit' },
          ],
        })]) });
      }
      expect(registry).toHaveBeenCalledTimes(2);
      expect(registry.mock.calls[0][0]).toBe('https://registry.npmjs.org/%40immediately-run%2Fdibber/9.9.9');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('S-BTN-72: repo sync observes a leg release without adding it to the Markdown source declaration', async () => {
    dir = await scaffold();
    keyDir = mkdtempSync(join(tmpdir(), 'baton-leg-release-'));
    const factsFile = join(keyDir, 'facts.json');
    writeFileSync(factsFile, '[]');
    const release = '@immediately-run/dibber@9.9.9';
    const { transport, seen } = recording();
    const registry = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ name: '@immediately-run/dibber', version: '9.9.9' }));
    vi.stubGlobal('fetch', registry);
    try {
      expect(await syncMain({ root: dir, url: 'https://baton.test', factsFile, token: 'test', log: () => {}, transport: async (req) => {
        const reply = await transport(req);
        return new URL(req.url).pathname === '/v1/sync/observation'
          ? Response.json({ ...(await reply.json() as object), leg_releases: [release] }) : reply;
      } })).toBe(0);
      const post = await seen.at(-1)!.json() as { tickets: { id: string }[]; met_leg_releases: string[] };
      expect(post.met_leg_releases).toEqual([release]);
      expect(post.tickets.find((t) => t.id === 'T-1')).not.toHaveProperty('outside_needs');
      expect(registry).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('signs the observation, head and board calls with the flag’s key — no bearer, no CI at all', async () => {
    dir = await scaffold();
    keyDir = mkdtempSync(join(tmpdir(), 'baton-b88-key-'));
    const keyFile = join(keyDir, 'sync');
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', keyFile], { stdio: 'ignore' });
    const { transport, seen } = recording();
    // No BATON_SYNC_TOKEN and no Actions OIDC in the environment: only the flag can authenticate.
    vi.stubEnv('BATON_SYNC_TOKEN', '');
    vi.stubEnv('ACTIONS_ID_TOKEN_REQUEST_URL', '');
    vi.stubEnv('ACTIONS_ID_TOKEN_REQUEST_TOKEN', '');
    vi.stubEnv('BATON_SYNC_KEY', '');
    try {
      const facts = join(keyDir, 'facts.json');
      writeFileSync(facts, '[]');
      const args = parseSyncArgs(['--root', dir, '--url', 'https://baton.test', '--facts', facts, '--sync-key', keyFile], process.env);
      expect(await syncMain({ ...args, transport, log: () => {} })).toBe(0);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(calls(seen)).toEqual(['POST /v1/sync/observation', 'GET /v1/sync/head', 'POST /v1/sync/board']);
    expect(await seen[2].json()).toMatchObject({ sync_features: ['evidence'], source: { cli: expect.stringMatching(/^\d+\.\d+\.\d+/) } });
    for (const req of seen) {
      // Each call is signed in the baton-request namespace, and none carries a bearer.
      expect(req.headers.get('Signature-Input')).toMatch(/^sig1=\("@method" "@authority" "@path" "@query" "content-digest"\);created=\d+;nonce="[^"]+";keyid="SHA256:[A-Za-z0-9+/]{43}";tag="baton-request"$/);
      expect(req.headers.get('Signature')).toMatch(/^sig1=:[A-Za-z0-9+/]+={0,2}:$/);
      expect(req.headers.get('Content-Digest')).toMatch(/^sha-256=:[A-Za-z0-9+/]+={0,2}:$/);
      expect(req.headers.get('Authorization')).toBeNull();
    }
    // The key's fingerprint is the one the repository registers (`baton admin repo add --sync-key`).
    const fingerprint = execFileSync('ssh-keygen', ['-l', '-E', 'sha256', '-f', keyFile], { encoding: 'utf8' }).split(' ')[1];
    for (const req of seen) expect(req.headers.get('Signature-Input')).toContain(`keyid="${fingerprint}"`);
  });

  it('BATON_SYNC_KEY is the flag’s environment form', async () => {
    dir = await scaffold();
    keyDir = mkdtempSync(join(tmpdir(), 'baton-b88-key-'));
    const keyFile = join(keyDir, 'sync');
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', keyFile], { stdio: 'ignore' });
    const { transport, seen } = recording();
    vi.stubEnv('BATON_SYNC_KEY', keyFile);
    vi.stubEnv('BATON_SYNC_TOKEN', '');
    try {
      const facts = join(keyDir, 'facts.json');
      writeFileSync(facts, '[]');
      const args = parseSyncArgs(['--root', dir, '--url', 'https://baton.test', '--facts', facts], process.env);
      expect(await syncMain({ ...args, transport, log: () => {} })).toBe(0);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(seen.length).toBe(3);
    for (const req of seen) expect(req.headers.get('Signature-Input')).toMatch(/tag="baton-request"/);
  });

  it('an absent --sync-key file is refused before the first call, naming the flag', async () => {
    dir = await scaffold();
    keyDir = mkdtempSync(join(tmpdir(), 'baton-b88-key-'));
    const { transport, seen } = recording();
    await expect(syncMain({ root: dir, url: 'https://baton.test', syncKey: join(keyDir, 'absent'), transport, log: () => {} }))
      .rejects.toThrow(/--sync-key .*absent: ENOENT/);
    expect(seen).toEqual([]);
  });

  it('an API key in the --sync-key file is refused by name: a runner’s credential, never a sync’s', async () => {
    dir = await scaffold();
    keyDir = mkdtempSync(join(tmpdir(), 'baton-b88-key-'));
    const file = join(keyDir, 'apikey');
    writeFileSync(file, `bak_${'0'.repeat(16)}_${'a'.repeat(64)}\n`);
    const { transport, seen } = recording();
    // Never spent as a bearer: `verifySyncCredential` denies an API key on the sync's routes, so
    // the operator hears why the file is wrong instead of the server's refusal.
    await expect(syncMain({ root: dir, url: 'https://baton.test', syncKey: file, transport, log: () => {} }))
      .rejects.toThrow(/--sync-key .*apikey: an API key is a runner's credential, not a sync key/);
    expect(seen).toEqual([]);
  });

  it('with no credential at all, the refusal names --sync-key beside the CI and token forms', async () => {
    dir = await scaffold();
    keyDir = mkdtempSync(join(tmpdir(), 'baton-b88-key-'));
    const { transport, seen } = recording();
    vi.stubEnv('ACTIONS_ID_TOKEN_REQUEST_URL', '');
    vi.stubEnv('ACTIONS_ID_TOKEN_REQUEST_TOKEN', '');
    vi.stubEnv('BATON_SYNC_TOKEN', '');
    vi.stubEnv('BATON_SYNC_KEY', '');
    try {
      // The laptop with no CI is the one that reaches this refusal: it hears its flag.
      await expect(syncMain({ root: dir, url: 'https://baton.test', transport, log: () => {} }))
        .rejects.toThrow(/^no sync credential: .*pass --sync-key FILE \(or set BATON_SYNC_KEY\)/);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(seen).toEqual([]);
  });

  it('the flag decides: a sync with a key signs even with a --token beside it, and none signs without one', async () => {
    dir = await scaffold();
    keyDir = mkdtempSync(join(tmpdir(), 'baton-b88-key-'));
    const keyFile = join(keyDir, 'sync');
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', keyFile], { stdio: 'ignore' });
    // A CI token beside the key is never spent: every call is signed.
    const facts = join(keyDir, 'facts.json');
    writeFileSync(facts, '[]');
    const signed = recording();
    await expect(syncMain({ root: dir, url: 'https://baton.test', factsFile: facts, syncKey: keyFile, token: 'ci-token', transport: signed.transport, log: () => {} })).resolves.toBe(0);
    expect(signed.seen.every((r) => r.headers.get('Signature-Input') !== null && r.headers.get('Authorization') === null)).toBe(true);
    // Without the key the transition's bearer is unchanged: the token, in Authorization.
    const bearer = recording();
    vi.stubEnv('ACTIONS_ID_TOKEN_REQUEST_URL', '');
    vi.stubEnv('ACTIONS_ID_TOKEN_REQUEST_TOKEN', '');
    try {
      await expect(syncMain({ root: dir, url: 'https://baton.test', factsFile: facts, token: 'ci-token', transport: bearer.transport, log: () => {} })).resolves.toBe(0);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(bearer.seen.every((r) => r.headers.get('Authorization') === 'Bearer ci-token' && r.headers.get('Signature-Input') === null)).toBe(true);
  });
});

describe('remoteSlug — a checkout without origin is null and silent (B-93, S-BTN-159)', () => {
  beforeAll(async () => {
    const { build } = await import('esbuild');
    await build({ entryPoints: [join(ROOT, 'src', 'defaults', 'cli.ts')], outfile: BUNDLE, bundle: true, platform: 'node',
      format: 'esm', target: 'node22', packages: 'external', loader: { '.json': 'json', '.txt': 'text' }, logLevel: 'silent' });
  });
  afterAll(() => rmSync(dirname(BUNDLE), { recursive: true, force: true }));

  /** `remoteSlug(root)` as a fresh process sees it: its answer on stdout, its thrown error's
   *  message (the loud path) — and every byte a git it ran wrote on stderr, which is the line an
   *  operator's console shows beside the sync. A child is the only observer that tells captured
   *  stderr from inherited: an inherited one lands on this test process's stderr, which a unit
   *  test cannot read back (and which `expect` never sees). The git it runs is this bundle's own
   *  `remoteSlug`, so the shim `bin` below is how a broken git reaches it. */
  const inChild = (root: string, bin = process.env.PATH ?? ''): { slug: string | null | 'error'; stderr: string | null } => {
    const probe = `import { remoteSlug } from ${JSON.stringify(pathToFileURL(BUNDLE).href)};
try { process.stdout.write(JSON.stringify(remoteSlug(${JSON.stringify(root)}))); } catch (e) { process.stdout.write(JSON.stringify(String(e.message))); }\n`;
    const out = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { encoding: 'utf8', cwd: ROOT, env: { ...process.env, PATH: bin } });
    return { slug: out.status === 0 ? (JSON.parse(out.stdout || 'null') as string | null) : 'error', stderr: out.status === 0 ? null : (out.stderr ?? '') };
  };

  it('an origin-less repository is null with empty stderr; a remote still reads its slug', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-slug-'));
    try {
      // 2026-10-21: git's `error: No such remote 'origin'` reached the operator's log while the
      // sync went on to succeed — a line that reads like a failure and is not one. The null is
      // the whole answer now, and no line of git's rides with it: a `catch` cannot take back what
      // the child wrote, so the child's stderr is captured (the default stdio inherits it, which
      // the child's empty stderr here fails on).
      gitInit(dir);
      expect(inChild(dir)).toEqual({ slug: null, stderr: null });
      expect(remoteSlug(dir)).toBeNull();
      // A remote reads as before.
      execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'git@github.com:immediately-run/baton.git'], { stdio: 'ignore' });
      expect(remoteSlug(dir)).toBe('immediately-run/baton');
      expect(inChild(dir)).toEqual({ slug: 'immediately-run/baton', stderr: null });
      // The proxy's `…/git/owner/name` form keeps its `git/` stripped, and an owner named git keeps its name.
      execFileSync('git', ['-C', dir, 'remote', 'set-url', 'origin', 'https://baton.immediately.run/git/o/r.git'], { stdio: 'ignore' });
      expect(remoteSlug(dir)).toBe('o/r');
      execFileSync('git', ['-C', dir, 'remote', 'set-url', 'origin', 'https://github.com/git/git.git'], { stdio: 'ignore' });
      expect(remoteSlug(dir)).toBe('git/git');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('a directory in no repository at all is null and silent too (review round 2, nit 6)', () => {
    // Its own temp tree outside every checkout — not a missing path inside one, which would make
    // git fail on the path and never reach the repository question.
    const outside = mkdtempSync(join(tmpdir(), 'baton-norepo-'));
    try {
      expect(inChild(outside)).toEqual({ slug: null, stderr: null });
      expect(remoteSlug(outside)).toBeNull();
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  }, 60_000);

  it('a git that fails for any other reason is loud, never a quiet null (review round 2, nit 7)', () => {
    // The quieting is the missing remote's two answers and no more: in a repository that has an
    // `origin`, a git that cannot read it is the operator's to see, never a quiet null that reads
    // as "no origin" and sends the sync on without one.
    const bin = mkdtempSync(join(tmpdir(), 'baton-nogit-'));
    const dir = mkdtempSync(join(tmpdir(), 'baton-slug-'));
    try {
      gitInit(dir);
      execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'git@github.com:immediately-run/baton.git'], { stdio: 'ignore' });
      // A git that refuses the checkout (ownership, a corrupt repository, a broken install): the
      // shape of every such failure is a non-zero exit with git's reason on stderr. Every other
      // call goes to the real git, so the shim is the only thing this case changes.
      writeFileSync(join(bin, 'git'), `#!${process.execPath}
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
if (args.includes('remote') && args.includes('get-url')) {
  process.stderr.write("fatal: detected dubious ownership in repository\\n");
  process.exit(128);
}
const out = spawnSync(${JSON.stringify(REAL_GIT)}, args, { stdio: 'inherit' });
process.exit(out.status ?? 1);
`, { mode: 0o755 });
      const oldPath = process.env.PATH;
      process.env.PATH = `${bin}:${oldPath}`;
      try {
        expect(() => remoteSlug(dir)).toThrow(/dubious ownership/);
      } finally {
        process.env.PATH = oldPath;
      }
      // Through the bundle too: the probe answers its thrown message on stdout (its own error, not
      // a null), and nothing of git's reaches the child's stderr — captured, never inherited.
      const out = spawnSync(process.execPath, ['--input-type=module', '-e', `import { remoteSlug } from ${JSON.stringify(pathToFileURL(BUNDLE).href)};
try { process.stdout.write(JSON.stringify(remoteSlug(${JSON.stringify(dir)}))); } catch (e) { process.stdout.write(JSON.stringify(String(e.message))); }`],
      { encoding: 'utf8', cwd: ROOT, env: { ...process.env, PATH: bin } });
      expect(JSON.parse(out.stdout)).toMatch(/dubious ownership/);
      expect(out.stderr).toBe('');
      // And with the real git, the same checkout answers as before — the shim is the only change.
      expect(inChild(dir)).toEqual({ slug: 'immediately-run/baton', stderr: null });
    } finally {
      rmSync(bin, { recursive: true, force: true });
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});


describe('syncMain’s busy retry (B-89, R-BTN-62)', () => {
  /** A scaffolded repository, as the B-88 block's: one ticket, an origin, no course code. */
  const scaffold = async (): Promise<string> => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-b89-'));
    gitInit(dir);
    mkdirSync(join(dir, 'tickets'), { recursive: true });
    writeFileSync(join(dir, 'tickets', 'one.mdx'), '---\nid: T-1\ntitle: One\n---\n');
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://github.com/immediately-run/docs.git'], { stdio: 'ignore' });
    expect(await initMain([], { root: dir, log: () => {} })).toBe(0);
    commitAll(dir);
    writeFileSync(join(dir, '.baton', 'facts.json'), '[]');
    return dir;
  };
  /** A transport answering the sync's three calls: the first observation `busy` when `f` says so
   *  (every later one free, except `always`), then a fresh number each time and a head to advance
   *  from. Every call is recorded. */
  const scripted = (f: { busy?: 'first' | 'always' }) => {
    const seen: string[] = [];
    let n = 0;
    const transport = async (req: Request): Promise<Response> => {
      const path = new URL(req.url).pathname;
      seen.push(`${req.method} ${path}`);
      if (path === '/v1/sync/observation') {
        const busy = f.busy === 'always' || (f.busy === 'first' && seen.filter((s) => s.startsWith('POST /v1/sync/observation')).length === 1);
        return busy
          ? new Response(JSON.stringify({ code: 'sync-busy', message: 'observation 7 is still outstanding' }), { status: 409, headers: { 'Content-Type': 'application/json' } })
          : new Response(JSON.stringify({ sha: null, observation: ++n, bars: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ sha: null }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    return { transport, seen };
  };
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('a busy run jitters the flag’s seconds, then syncs again from a fresh number', async () => {
    dir = await scaffold();
    const { transport, seen } = scripted({ busy: 'first' });
    const waits: number[] = [];
    const logged: string[] = [];
    const code = await syncMain({
      root: dir, url: 'https://baton.test', factsFile: join(dir, '.baton', 'facts.json'), token: 't', transport,
      busyRetryS: 5,
      sleep: async (ms) => {
        waits.push(ms);
      },
      log: (l) => logged.push(l),
    });
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBeGreaterThanOrEqual(4500);
    expect(waits[0]).toBeLessThanOrEqual(5500);
    // The retry is a whole second sync, from a fresh number: observation, head, board.
    expect(seen).toEqual(['POST /v1/sync/observation', 'POST /v1/sync/observation', 'GET /v1/sync/head', 'POST /v1/sync/board']);
    expect(code).toBe(0);
    expect(logged[0]).toContain(`retrying once in ${waits[0] / 1000}s, with a fresh number`);
    expect(logged.at(-1)).toMatch(/^baton: advanced at /);
  });

  it('a busy retry that is busy again exits 1 and says busy:again; 0 waits for nothing', async () => {
    dir = await scaffold();
    const always = scripted({ busy: 'always' });
    const logged: string[] = [];
    const retried = await syncMain({ root: dir, url: 'https://baton.test', token: 't', transport: always.transport, busyRetryS: 1, sleep: async () => {}, log: (l) => logged.push(l) });
    expect(retried).toBe(1);
    expect(always.seen.filter((s) => s.startsWith('POST /v1/sync/observation'))).toHaveLength(2);
    expect(logged.at(-1)).toMatch(/^baton: busy:again at /);
    // No retry: one observation, no wait, `busy` — the exit 0 that B-89 is about, gone.
    const none = scripted({ busy: 'always' });
    const waits: number[] = [];
    const once = await syncMain({ root: dir, url: 'https://baton.test', token: 't', transport: none.transport, busyRetryS: 0, sleep: async (ms) => {
      waits.push(ms);
    }, log: () => {} });
    expect(once).toBe(1);
    expect(waits).toEqual([]);
    expect(none.seen).toEqual(['POST /v1/sync/observation']);
  });

  it('reports a returned pre-post failure when releasing the observation', async () => {
    dir = await scaffold();
    const calls: unknown[] = [];
    const transport = async (req: Request) => {
      const path = new URL(req.url).pathname;
      if (path === '/v1/sync/head') return Response.json({ code: 'forbidden', message: 'head read refused' }, { status: 403 });
      expect(path).toBe('/v1/sync/observation');
      const body = await req.json();
      calls.push(body);
      return Response.json(calls.length === 1 ? { sha: null, observation: 7 } : { released: 7 });
    };
    expect(await syncMain({ root: dir, url: 'https://baton.test', factsFile: join(dir, '.baton', 'facts.json'), token: 't', transport, log: () => {} })).toBe(1);
    expect(calls).toEqual([{ outside_work: true }, { release: 7, failure: 'read-failed' }]);
  });

  it('a ticket source that declares versions without read is refused at load, pinned or current (B-183, review round 1)', async () => {
    // A `current` declaration is the one whose claims would silently skip re-verification
    // without a `read` — the read-now comparison is that source's whole staleness protection
    // (§4.2) — so the load refuses it exactly as it refuses a pinned one.
    dir = await scaffold();
    writeFileSync(join(dir, '.baton', 'tickets.mjs'), `export default { versions: 'current', async tickets() { return { tickets: [], closed: [] }; } }`);
    await expect(syncMain({ root: dir, url: 'https://baton.test', token: 't', transport: scripted({}).transport, sleep: async () => {}, log: () => {} }))
      .rejects.toThrow(/declares versions: "current" but exports no read/);
    const pinnedDir = await scaffold();
    try {
      writeFileSync(join(pinnedDir, '.baton', 'tickets.mjs'), `export default { versions: 'pinned', async tickets() { return { tickets: [], closed: [] }; } }`);
      await expect(syncMain({ root: pinnedDir, url: 'https://baton.test', token: 't', transport: scripted({}).transport, sleep: async () => {}, log: () => {} }))
        .rejects.toThrow(/declares versions: "pinned" but exports no read/);
    } finally {
      rmSync(pinnedDir, { recursive: true, force: true });
    }
  });
});

describe('the sync reads a course floor spelled either way (B-68’s window)', () => {
  /** A scaffolded repository, as the B-88 block's: one ticket, an origin, no course code. */
  const scaffold = async (): Promise<string> => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-b68-'));
    gitInit(dir);
    mkdirSync(join(dir, 'tickets'), { recursive: true });
    writeFileSync(join(dir, 'tickets', 'one.mdx'), '---\nid: T-1\ntitle: One\n---\n');
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://github.com/immediately-run/docs.git'], { stdio: 'ignore' });
    expect(await initMain(['--own'], { root: dir, log: () => {} })).toBe(0);
    commitAll(dir);
    writeFileSync(join(dir, '.baton', 'facts.json'), '[]');
    return dir;
  };
  /** One sync's posted registry, from a transport answering the three calls and keeping the board's body. */
  const registryOf = async (dir: string): Promise<Record<string, unknown>[]> => {
    let board: Record<string, unknown> = {};
    const transport = async (req: Request): Promise<Response> => {
      const path = new URL(req.url).pathname;
      if (path === '/v1/sync/observation') return new Response(JSON.stringify({ sha: null, observation: 1, bars: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (path === '/v1/sync/board') board = await req.json() as Record<string, unknown>;
      return new Response(JSON.stringify({ sha: null }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    expect(await syncMain({ root: dir, url: 'https://baton.test', factsFile: join(dir, '.baton', 'facts.json'), token: 't', transport, log: () => {} })).toBe(0);
    return board.registry as Record<string, unknown>[];
  };
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('a file still carrying min_worker_version keeps its floor, and the new name wins when both are set', async () => {
    dir = await scaffold();
    const settingsFile = join(dir, '.baton', 'baton.json');
    // The old spelling alone: without the window the entry would silently post `version` (3) as
    // its floor, changing rule 9's minimum hands-up on the next sync.
    writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(readFileSync(settingsFile, 'utf8')), courses: [{ id: 'create-pr', version: 3, min_worker_version: 2 }] }));
    commitAll(dir);
    expect(await registryOf(dir)).toMatchObject([{ id: 'create-pr', version: 3, min_runner_version: 2 }]);
    // Both spellings: the new one wins, as the server's own dual read resolves them (courses.ts).
    writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(readFileSync(settingsFile, 'utf8')), courses: [{ id: 'create-pr', version: 3, min_runner_version: 1, min_worker_version: 2 }] }));
    commitAll(dir);
    expect(await registryOf(dir)).toMatchObject([{ id: 'create-pr', version: 3, min_runner_version: 1 }]);
  }, 120_000);
});

describe('S-BTN-157 sync outage retry', () => {
  it.each(['observe', 'readHead', 'post'] as const)('uses the same single jittered wait for an outage at %s', async (stage) => {
    const unavailable = { ok: false, code: 'unavailable' } as const;
    const calls = {
      observe: vi.fn(() => ({ observation: 7 })),
      readHead: vi.fn(() => ({ sha: null })),
      post: vi.fn(() => ({ ok: true } as const)),
    };
    const sleep = vi.fn(async (_ms: number) => {});
    const deps = { ...calls, [stage]: () => unavailable,
      isAncestor: () => false, statusOf: () => null, buildPayload: () => ({}), sleep };
    await expect(syncOnce('a'.repeat(40), deps, { backoff: { first_s: 2, factor: 4, cap_s: 8 } }))
      .resolves.toMatchObject({ outcome: 'failed:unavailable' });
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep.mock.calls[0][0]).toBeGreaterThanOrEqual(1800);
    expect(sleep.mock.calls[0][0]).toBeLessThanOrEqual(2200);
  });
});

describe('syncOnce’s confirm-only re-post (B-183, review round 1)', () => {
  /** `syncOnce` with its ports injected: a head, a payload and an
   * ancestry the test scripts, recording the one board post. */
  const run = async (over: { head: string; next: string; ancestor?: boolean; unconfirmed?: Unconfirmed[] }) => {
    const posts: Record<string, unknown>[] = [];
    const out = await syncOnce(over.next, {
      observe: async () => ({ sha: over.head, observation: 7 }),
      fetchNext: async () => over.next,
      readHead: async () => ({ sha: over.head, unconfirmed: over.unconfirmed ?? [] }),
      post: async (body: Record<string, unknown>) => {
        posts.push(body);
        return { ok: true } as const;
      },
      // `next` is the head, an ancestor of it (the checkout behind), or ahead of it, as scripted.
      isAncestor: async (a: string, b: string) => (over.ancestor ? a !== over.head || b === over.head : a === over.head),
      buildPayload: async () => ({ source: { kind: 'custom', versions: 'current', cli: 't' }, tickets: [{ id: 'T-1', version: 'v1' }], closed: [] }),
      statusOf: () => 'done',
      sleep: async () => {},
    });
    return { out, posts };
  };

  it('a checkout behind the head re-posts the head labelled with the commit its body was read at', async () => {
    const head = 'a'.repeat(40);
    const behind = 'b'.repeat(40);
    const { out, posts } = await run({
      head, next: behind, ancestor: true,
      // Without a confirmation the behind run posts nothing (§7.1); with one it re-posts the head.
      unconfirmed: [{ claim_id: 1, ticket_id: 'docs:T-1', end_reason: 'done', ended_at_sha: behind }],
    });
    expect(out.outcome).toBe('confirmed');
    expect(posts).toHaveLength(1);
    // The body is labelled with the head (R3-1212) but names `read_sha` — the checkout it was
    // read at — so Baton materializes no ticket of it (§4.3): writing the ancestor's reading
    // would roll the cache back.
    expect(posts[0]).toMatchObject({ sha: head, parent_sha: head, read_sha: behind, observation: 7 });
  });

  it('a run at the head names the head as its read, so its refresh carries its tickets', async () => {
    const head = 'a'.repeat(40);
    const { out, posts } = await run({ head, next: head });
    expect(out.outcome).toBe('confirmed');
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ sha: head, parent_sha: head, read_sha: head });
  });

  it('an advancing run posts no read_sha: its body is read at its sha by construction', async () => {
    const head = 'a'.repeat(40);
    const next = 'c'.repeat(40);
    const { out, posts } = await run({ head, next });
    expect(out.outcome).toBe('advanced');
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ sha: next, parent_sha: head });
    expect('read_sha' in posts[0]).toBe(false);
  });
});


describe('splitWords — agent_command splits as sh would, quotes and no substitutions (B-84)', () => {
  /** Every row with `sh: true` is pure quoting, so real `sh` must split it into exactly the same
   * words. Rows without it use `$`, newlines or continuations where sh would substitute, split
   * commands or join — the split's own contract (no substitutions) differs from sh by design, so
   * those rows carry their expected words only. */
  const CASES: readonly { text: string; words: string[]; sh?: boolean }[] = [
    { text: 'opencode run --standalone --auto --model zai/glm "You are the leg agent."', words: ['opencode', 'run', '--standalone', '--auto', '--model', 'zai/glm', 'You are the leg agent.'], sh: true },
    { text: "claude -p 'single quotes keep \"double\" and $dollar'", words: ['claude', '-p', 'single quotes keep "double" and $dollar'], sh: true },
    { text: 'echo a\\ b\tc d', words: ['echo', 'a b', 'c', 'd'], sh: true },
    { text: 'echo   spaced\tout ', words: ['echo', 'spaced', 'out'], sh: true },
    { text: 'echo "escaped \\"inner\\" plus \\\\ and \\$literal"', words: ['echo', 'escaped "inner" plus \\ and $literal'], sh: true },
    { text: 'echo "" x', words: ['echo', '', 'x'], sh: true },
    { text: 'echo "line \\\nspread"', words: ['echo', 'line spread'], sh: true }, // a continuation drops both characters, as in sh
    // No substitutions: $ stays literal however written — the values come as BATON_* environment
    // and the stub's trailing arguments, not through the command string.
    { text: 'echo "$BATON_LEG is the leg, $1 the ticket"', words: ['echo', '$BATON_LEG is the leg, $1 the ticket'] },
    { text: 'echo $BATON_INSTRUCTIONS "$@"', words: ['echo', '$BATON_INSTRUCTIONS', '$@'] },
    { text: 'echo one\ntwo', words: ['echo', 'one', 'two'] },
  ];

  it('the table, and for pure quoting the same words sh itself splits', () => {
    for (const { text, words, sh } of CASES) {
      expect(splitWords(text), text).toEqual(words);
      if (!sh) continue;
      // The row's text as a command tail of pure quoting: sh's own split, arg by arg.
      const out = execFileSync('sh', ['-c', `printf '%s\\n' ${text}`], { encoding: 'utf8' });
      expect(out.trimEnd().split('\n'), text).toEqual(words);
    }
  });

  it('refuses what cannot run without a shell, naming the word and the fix', () => {
    expect(() => splitWords('opencode run < /dev/null')).toThrow(/has '<' as a word.*stdin is already closed/s); // the old workaround, caught on migration
    expect(() => splitWords('echo one && echo two')).toThrow("'&&'");
    expect(() => splitWords('cat ticket.md | wc -l')).toThrow("'|'");
    expect(() => splitWords('echo out > log')).toThrow("'>'");
    expect(() => splitWords("echo 'unterminated")).toThrow(/unterminated single quote/);
    expect(() => splitWords('echo "unterminated')).toThrow(/unterminated double quote/);
    expect(() => splitWords('echo trailing\\')).toThrow(/backslash/);
    expect(splitWords('')).toEqual([]);
    expect(splitWords(' \t ')).toEqual([]);
  });

  it('quoted or escaped shell syntax is a literal argument, not a refusal', () => {
    expect(splitWords("echo '<'")).toEqual(['echo', '<']);
    expect(splitWords('echo \\| and ">"')).toEqual(['echo', '|', 'and', '>']);
  });
});

describe('baton repo init, through the built CLI', () => {
  let root: string;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'baton-init-'));
    gitInit(root);
    baton(root, 'repo', 'init', '--own', '--pin', PIN);
    commitAll(root);
  }, 120_000);
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it.each([
    ['explicit', 5], ['missing', undefined], ['malformed', undefined],
    ['zero', 0], ['fractional', 1.5], ['string', '5'], ['null', null],
  ] as const)('does not scaffold a second review cap and reports a leftover read-only (%s; S-BTN-43, B-428)', async (state, limit) => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-check-review-limit-'));
    try {
      await initMain(['--own', '--pin', PIN], { root: dir, log: () => {} });
      const path = '.baton/courses/create-pr/course.json';
      const retired = '.baton/courses/create-pr/review-defaults.json';
      expect(existsSync(join(dir, retired))).toBe(false);
      const graph = JSON.parse(readFileSync(join(dir, path), 'utf8'));
      graph.legs.review.max_runs = limit;
      const before = state === 'malformed' ? '{' : JSON.stringify(graph);
      const legacy = '{"rounds":5}\n';
      writeFileSync(join(dir, path), before);
      writeFileSync(join(dir, retired), legacy);
      const log: string[] = [];
      expect(await initMain(['--check', '--course', 'create-pr'], { root: dir, log: (line) => log.push(line) })).toBe(1);
      expect(log).toHaveLength(1);
      const expected = state === 'explicit' ? 'it can be deleted'
        : state === 'missing' ? `copy rounds into legs.review.max_runs in ${path} before deleting it`
          : state === 'malformed' ? `cannot read ${path}`
            : `repair legs.review.max_runs in ${path} to an integer of at least 1 before deleting it`;
      expect(log[0]).toContain(`baton: ${retired} is obsolete — ${expected}`);
      if (state === 'malformed') expect(log[0]).toContain('verify or move its review cap before deleting');
      expect(readFileSync(join(dir, path), 'utf8')).toBe(before);
      expect(readFileSync(join(dir, retired), 'utf8')).toBe(legacy);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('checks a fetched source for migration and runs its review with the older runner handoff (S-BTN-43, S-BTN-105, B-428)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-fetched-review-limit-'));
    const upstream = join(dir, 'source');
    const home = join(dir, 'home');
    const course = '.baton/courses/create-pr';
    try {
      gitInit(upstream);
      gitInit(home);
      vi.stubEnv('GIT_CONFIG_COUNT', '1');
      vi.stubEnv('GIT_CONFIG_KEY_0', `url.${upstream}.insteadOf`);
      vi.stubEnv('GIT_CONFIG_VALUE_0', 'https://github.com/fixture/course.git');
      mkdirSync(join(upstream, course, 'legs'), { recursive: true });
      mkdirSync(join(home, course), { recursive: true });
      // B-598: the committed bundles may lag a ticket PR; build the stub from this checkout.
      await writeStub(builtIn('create-pr')!, 'review', join(upstream, course, 'legs/review.mjs'));
      const graph = JSON.parse(readFileSync(join(ROOT, '.baton/courses/standard-create-pr/course.json'), 'utf8'));
      const agent = join(dir, 'agent.sh');
      writeFileSync(agent, '#!/bin/sh\necho changes\n', { mode: 0o755 });
      const retired = `${course}/review-defaults.json`;
      const legacy = '{"rounds":3}\n';
      writeFileSync(join(home, retired), legacy);
      for (const limit of [8, undefined, 0]) {
        graph.legs.review.max_runs = limit;
        writeFileSync(join(upstream, course, 'course.json'), JSON.stringify(graph));
        const source = `github/fixture/course/${commitAll(upstream)}/create-pr`;
        writeFileSync(join(home, '.baton/baton.json'), JSON.stringify({ agent_command: agent, courses: [{ id: 'create-pr', source }] }));
        const log: string[] = [];
        expect(await initMain(['--check', '--course', 'create-pr'], { root: home, log: (line) => log.push(line) })).toBe(1);
        const expected = limit === 8 ? 'it can be deleted'
          : limit === undefined ? `move rounds into legs.review.max_runs in course.json in ${source}`
            : `repair legs.review.max_runs in course.json in ${source} to an integer of at least 1 and update the source if pinned before deleting it`;
        expect(log[0]).toContain(`baton: ${retired} is obsolete — ${expected}`);
        expect(existsSync(join(home, course, 'course.json'))).toBe(false);
        expect(readFileSync(join(home, retired), 'utf8')).toBe(legacy);
        if (limit !== 8) continue;

        const sha = commitAll(home);
        const loaded = await loadCourse(home, sha, 'create-pr');
        try {
          const context = sourceContext(loaded);
          expect(context).not.toHaveProperty('graph');
          expect(context).toMatchObject({ fetched_course: { blobs: { 'course.json': expect.any(String) } } });
          for (const run of [3, 8]) {
            const ctx = { ...context, ticket: { id: 'A-1' }, checkout: home, snapshot: { sha }, leg: 'review', run };
            const result = spawnSync(process.execPath, [join(ROOT, 'src/runner/legProcess.mjs'), 'run', loaded.scripts.get('review')!], {
              input: `${JSON.stringify([ctx])}\n`, encoding: 'utf8', timeout: 15_000,
            });
            expect(result.status, result.stdout || result.stderr).toBe(0);
            expect(JSON.parse(result.stdout.trim().split('\n').at(-1)!).result).toMatchObject({
              verdict: 'changes', next: run === 3 ? 'fix' : 'adjudicate',
            });
          }
        } finally {
          dropCourse(loaded.scratch);
        }
      }
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  // B-281's `--check`, re-scoped to B-139 by the owner (2026-11-26): a sourced home holds only
  // overrides, so the check reports any other file there — against the source it names — and
  // compares the committed `standard-<id>` source trees with what this checkout builds.
  it('checks sourced homes read-only: overrides pass, a home copy is reported as differing or identical (S-BTN-105)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-check-stubs-'));
    try {
      baton(dir, 'repo', 'init', '--override', 'implement');
      baton(dir, 'repo', 'init', '--course', 'decision');
      const legs = join(dir, '.baton/courses/create-pr/legs');
      writeFileSync(join(legs, 'implement.run.mjs'), 'throw new Error("check must not load overrides");\n');
      expect(baton(dir, 'repo', 'init', '--check')).toContain('2 sourced courses hold no home copies (1 override, yours, not compared)');
      const changed = 'throw new Error("check must not load stubs");\n';
      writeFileSync(join(legs, 'implement.mjs'), changed);
      await writeStub(builtIn('create-pr')!, 'run-tests', join(legs, 'run-tests.mjs'));

      const log: string[] = [];
      const workflow = join(dir, '.github/workflows/baton-sync.yml');
      const workflowBefore = readFileSync(workflow);
      const settings = join(dir, '.baton/baton.json');
      const settingsBefore = readFileSync(settings);
      expect(await initMain(['--check'], { root: dir, log: (line) => log.push(line) })).toBe(1);
      expect(log).toEqual([
        `baton: .baton/courses/create-pr/legs/implement.mjs differs from ${sourceOf('create-pr')}`,
        `baton: .baton/courses/create-pr/legs/run-tests.mjs is an identical copy of ${sourceOf('create-pr')} — the sync refuses it; \`baton repo init --prune\` removes it`,
      ]);
      expect(readFileSync(join(legs, 'implement.mjs'), 'utf8')).toBe(changed);
      expect(readFileSync(workflow)).toEqual(workflowBefore);
      expect(readFileSync(settings)).toEqual(settingsBefore);
      expect(baton(dir, 'repo', 'init', '--check', '--course', 'decision')).toContain('1 sourced course holds no home copies');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('checks the committed standard-<id> source trees against what this checkout builds (S-BTN-105)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-check-trees-'));
    try {
      const tree = join(dir, '.baton/courses/standard-decision');
      await writeStandardSources(dir);
      const count = readdirSync(join(dir, '.baton/courses')).filter((d) => d.startsWith('standard-')).length;
      mkdirSync(join(dir, '.baton/courses/standard-nonesuch'));
      const log: string[] = [];
      const check = () => initMain(['--check'], { root: dir, log: (line) => log.push(line) });
      expect(await check()).toBe(1);
      expect(log).toEqual(['baton: .baton/courses/standard-nonesuch names no standard course this CLI builds']);
      rmSync(join(dir, '.baton/courses/standard-nonesuch'), { recursive: true });
      log.length = 0;
      expect(await check()).toBe(0);
      expect(log).toEqual([`baton: ${count} standard course source trees match this checkout's build`]);

      writeFileSync(join(tree, 'course.json'), '{}\n');
      rmSync(join(tree, 'sync.mjs'));
      writeFileSync(join(tree, 'legs/extra.mjs'), '');
      log.length = 0;
      expect(await check()).toBe(1);
      expect(log).toEqual([
        "baton: .baton/courses/standard-decision/course.json differs from this checkout's build",
        'baton: .baton/courses/standard-decision/legs/extra.mjs is not part of the source this checkout builds',
        'baton: .baton/courses/standard-decision/sync.mjs is missing (this checkout builds it)',
      ]);
      expect(readFileSync(join(tree, 'course.json'), 'utf8')).toBe('{}\n');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('reports a create-pr tree that has not adopted the inference needs (S-BTN-105, S-BTN-64)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-check-needs-'));
    try {
      const tree = join(dir, '.baton/courses/standard-create-pr');
      await writeStandardSources(dir);
      const log: string[] = [];
      const check = () => initMain(['--check'], { root: dir, log: (line) => log.push(line) });
      expect(await check()).toBe(0);
      const file = join(tree, 'course.json');
      const { capability_types: _types, ...before } = JSON.parse(readFileSync(file, 'utf8'));
      for (const leg of ['implement', 'review', 'fix', 'merge']) delete before.legs[leg].requires;
      writeFileSync(file, JSON.stringify(before, null, 2));
      log.length = 0;
      expect(await check()).toBe(1);
      expect(log).toEqual(["baton: .baton/courses/standard-create-pr/course.json differs from this checkout's build"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('checks the course bundle in a gate worktree with linked dependencies (S-BTN-105, S-BTN-232)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-linked-stubs-'));
    const tree = join(dir, 'tree');
    try {
      execFileSync('git', ['-C', ROOT, 'worktree', 'add', '-q', '--detach', tree, 'HEAD']);
      try {
        symlinkSync(join(ROOT, 'node_modules'), join(tree, 'node_modules'), 'dir');
        await writeStandardSources(tree);
        const out = execFileSync(process.execPath, [join(tree, 'cli', 'baton.mjs'), 'repo', 'init', '--check', '--course', 'create-pr'], {
          cwd: tree, encoding: 'utf8', env: { ...process.env, BATON_HOME: tree },
        });
        expect(out).toContain("1 standard course source tree matches this checkout's build");
      } finally {
        rmSync(join(tree, 'node_modules'), { force: true });
        execFileSync('git', ['-C', ROOT, 'worktree', 'remove', '--force', tree]);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('asks for the pinned CLI instead of claiming drift against a different commit (S-BTN-105)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-check-pin-'));
    try {
      mkdirSync(join(dir, '.baton'));
      const source = `github/${OTHER_PIN.replace('@', '/')}/create-pr`;
      writeFileSync(join(dir, '.baton/baton.json'), JSON.stringify({ courses: [{ id: 'create-pr', version: 1, source }] }));
      const log: string[] = [];
      expect(await initMain(['--check'], { root: dir, log: (line) => log.push(line) })).toBe(1);
      expect(log).toEqual([`baton: cannot check create-pr against ${source} — use the CLI at that pin if it supports --check; older pins cannot be checked until upgraded`]);
      expect(existsSync(join(dir, '.baton/courses'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses to write or check pinned stubs from modified CLI build inputs (S-BTN-105)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-check-inputs-'));
    try {
      const checkout = join(dir, 'cli');
      const home = join(dir, 'home');
      execFileSync('git', ['clone', '-q', '--shared', ROOT, checkout]);
      execFileSync('git', ['-C', checkout, 'remote', 'set-url', 'origin', `https://github.com/${SELF.slug}.git`]);
      symlinkSync(join(ROOT, 'node_modules'), join(checkout, 'node_modules'), 'dir');
      mkdirSync(home);
      const run = (...args: string[]) => spawnSync('node', [join(checkout, 'cli/baton.mjs'), 'repo', 'init', ...args], {
        cwd: home, encoding: 'utf8', env: { ...process.env, BATON_HOME: home },
      });
      expect(run('--course', 'decision').status).toBe(0);
      expect(run('--check').stdout).toContain('1 sourced course holds no home copies');
      const settings = join(home, '.baton/baton.json');
      const before = readFileSync(settings, 'utf8');
      const runtime = join(checkout, 'src/defaults/stub-runtime.ts');
      writeFileSync(runtime, readFileSync(runtime, 'utf8').replaceAll('BATON_INSTRUCTIONS', 'EXAMPLE_INSTRUCTIONS'));
      const refuses = () => {
        for (const args of [['--course', 'decision', '--force', '--pin', PIN], ['--check']]) {
          const result = run(...args);
          expect(result.stderr).toContain('CLI checkout has modified build inputs');
          expect(result.status).toBe(2); // CLI usage/error exit, not a reported drift finding.
        }
      };
      refuses();
      execFileSync('git', ['-C', checkout, 'update-index', '--assume-unchanged', 'src/defaults/stub-runtime.ts']);
      expect(execFileSync('git', ['-C', checkout, 'status', '--porcelain', '--', 'src/defaults/stub-runtime.ts'], { encoding: 'utf8' })).toBe('');
      refuses();
      execFileSync('npm', ['run', 'build:cli'], { cwd: checkout, stdio: 'pipe', timeout: 30_000 });
      expect(JSON.parse(readFileSync(join(checkout, 'dist/build.json'), 'utf8'))).toMatchObject({ commit: SELF.sha, dirty: true });
      expect(readFileSync(settings, 'utf8')).toBe(before);
      expect(existsSync(join(home, '.baton/courses/decision'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('reports nested names and links in a sourced home even when their target bytes match (S-BTN-105)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-check-paths-'));
    try {
      baton(dir, 'repo', 'init', '--course', 'decision');
      const source = sourceOf('decision');
      const legs = join(dir, '.baton/courses/decision/legs');
      const nested = join(legs, 'z/nested');
      mkdirSync(nested, { recursive: true });
      copyFileSync(join(ROOT, '.baton/courses/standard-decision/legs/prepare.mjs'), join(nested, 'prepare.mjs'));
      const log: string[] = [];
      const check = () => initMain(['--check'], { root: dir, log: (line) => log.push(line) });
      expect(await check()).toBe(1);
      expect(log).toEqual([`baton: .baton/courses/decision/legs/z/nested/prepare.mjs is not an override of ${source}, nor part of it`]);

      rmSync(join(legs, 'z'), { recursive: true });
      const target = join(dir, 'same-bytes.mjs');
      writeFileSync(target, 'export async function run() {}\n');
      symlinkSync(target, join(legs, 'prepare.run.mjs'));
      log.length = 0;
      expect(await check()).toBe(1);
      expect(log).toEqual([`baton: .baton/courses/decision/legs/prepare.run.mjs is not a regular file — not an override of ${source}`]);

      rmSync(join(legs, 'prepare.run.mjs'));
      const moved = join(dir, 'moved-legs');
      renameSync(legs, moved);
      symlinkSync(moved, legs, 'dir');
      log.length = 0;
      expect(await check()).toBe(1);
      expect(log).toEqual([`baton: .baton/courses/decision/legs is not a regular file — not an override of ${source}`]);

      rmSync(legs);
      const course = join(dir, '.baton/courses/decision');
      renameSync(course, join(dir, 'moved-course'));
      symlinkSync(join(dir, 'moved-course'), course, 'dir');
      log.length = 0;
      expect(await check()).toBe(1);
      expect(log).toEqual([`baton: .baton/courses/decision is not a regular directory (pinned to ${source})`]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('writes the settings with every R-BTN-51 course field, the course file, the pinned workflow and the tickets directory', () => {
    const settings = JSON.parse(readFileSync(join(root, '.baton', 'baton.json'), 'utf8'));
    // B-83: a fresh scaffold names a real agent — the opencode command by default, never the
    // bare `echo` stub.
    expect(settings.agent_command).toBe(selectHarness('opencode')?.agentCommand);
    // B-84: the command runs with no shell — it names the BATON_* environment the stub sets
    // (nothing expands), carries no redirection, and splits into the argv the stub spawns.
    expect(settings.agent_command).toContain('BATON_INSTRUCTIONS');
    expect(settings.agent_command).not.toMatch(/[<>|]/);
    expect(splitWords(settings.agent_command).at(0)).toBe('opencode');
    expect(settings).toMatchObject({ default_course: 'create-pr' });
    expect(settings).not.toHaveProperty('items');
    expect(settings.courses).toEqual([{ id: 'create-pr' }]);
    expect(JSON.parse(readFileSync(join(root, '.baton', 'courses', 'create-pr', 'course.json'), 'utf8'))).toMatchObject(JSON.parse(JSON.stringify(CREATE_PR_COURSE)));
    const workflow = readFileSync(join(root, '.github', 'workflows', 'baton-sync.yml'), 'utf8');
    expect(workflow).toBe(syncWorkflow(PIN));
    // The pinned commit is checked out and run: the CLI is not published to a registry.
    expect(workflow).toContain(`repository: ${SELF.slug}\n          ref: ${SELF.sha}\n          path: .baton-cli`);
    // §7.1: the newest main read after the number, one run at a time, off until registered,
    // and a 15-minute backstop; B-89: a busy run retries once after its wait, and its outcome is
    // annotated either way.
    expect(workflow).toContain('node .baton-cli/cli/baton.mjs repo sync --latest main 2>&1 | tee sync.log');
    expect(workflow).toContain('set -o pipefail');
    // The wait plus an `unavailable` backoff is minutes: the step's own bound says so, rather
    // than the job's six hours (B-89 round two, finding 13).
    expect(workflow).toContain('      - id: sync\n        timeout-minutes: 10\n');
    expect(workflow).toContain('if: $' + '{{ !cancelled() }}');
    // Round two, finding 10: the grep is not anchored, so it reads a prefixed or a traced copy
    // as well as `tee`'s own, and it demands the sha the outcome line names.
    expect(workflow).toContain("grep -oE 'baton: [a-z][a-z:-]* at [0-9a-f]' sync.log");
    expect(workflow).not.toContain("grep -oE '^baton:");
    expect(workflow).toContain('concurrency:\n  group: baton-sync\n  cancel-in-progress: false');
    expect(workflow).toContain("if: vars.BATON_ENABLED == 'true'");
    expect(workflow).toContain("- cron: '*/15 * * * *'");
    expect(workflow).toContain('id-token: write'); // the CLI mints the run's OIDC token itself
    expect(readFileSync(join(root, 'tickets', 'README.md'), 'utf8')).toContain('One `*.md` file per ticket');
    // B-95: the worked example of agent_wrapper ships, unused until named.
    const example = readFileSync(join(root, '.baton', 'leg-wrapper.example'), 'utf8');
    expect(example).toContain('mkdir -p .baton/logs');
    expect(example).toContain('| tee ".baton/logs/${ticket}-${leg}.log"');
    expect(settings.agent_wrapper).toBeUndefined();
  });

  it('without --pin, pins the CLI checkout it runs from to its commit; a pin that is not owner/name@commit is refused', () => {
    const other = mkdtempSync(join(tmpdir(), 'baton-init-'));
    try {
      baton(other, 'repo', 'init');
      const sha = execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
      expect(readFileSync(join(other, '.github', 'workflows', 'baton-sync.yml'), 'utf8')).toContain(`ref: ${sha}\n`);
      expect(() => syncWorkflow('latest')).toThrow('owner/name@<commit sha>');
      expect(() => syncWorkflow('immediately-run/baton@main')).toThrow('owner/name@<commit sha>');
      expect(() => syncWorkflow('immediately-run/baton@abc1234')).toThrow('all 40 hex characters'); // actions/checkout cannot fetch a short sha
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  }, 120_000);

  it('--agent names the harness whose command agent_command is (printed for the unfamiliar); --agent-command names one outright — the bare echo only explicitly (B-83)', () => {
    /** One scaffold with `flags`; its settings' agent_command, and everything init said. */
    const scaffold = (...flags: string[]): { dir: string; command: string; said: string } => {
      const dir = mkdtempSync(join(tmpdir(), 'baton-agent-'));
      gitInit(dir);
      const said = baton(dir, 'repo', 'init', '--own', '--pin', PIN, ...flags);
      const command = (JSON.parse(readFileSync(join(dir, '.baton', 'baton.json'), 'utf8')) as { agent_command: string }).agent_command;
      return { dir, command, said };
    };
    const run = (s: { dir: string; command: string; said: string }): string => s.command;
    // The default is opencode's validated command — model pinned, the briefing naming the
    // BATON_* environment (no shell expands it, B-84) — and init prints it for the unfamiliar.
    const def = scaffold();
    try {
      expect(def.command).toBe(selectHarness('opencode')?.agentCommand);
      expect(def.command).toContain('--model zai-coding-plan/glm-5.3');
      expect(def.command).toContain('BATON_INSTRUCTIONS');
      expect(def.command).not.toMatch(/[<>|]/); // no redirection: the stub closes stdin itself
      expect(def.said).toContain(def.command);
    } finally {
      rmSync(def.dir, { recursive: true, force: true });
    }
    const cc = scaffold('--agent', 'claude-code');
    try {
      expect(cc.command).toBe(selectHarness('claude-code')?.agentCommand);
      expect(cc.command).toContain('--permission-mode bypassPermissions');
      expect(cc.said).toContain(cc.command);
    } finally {
      rmSync(cc.dir, { recursive: true, force: true });
    }
    const own = scaffold('--agent-command', 'my-agent --flag');
    try {
      expect(own.command).toBe('my-agent --flag');
    } finally {
      rmSync(own.dir, { recursive: true, force: true });
    }
    // The no-op stub is named explicitly or not at all.
    const stub = scaffold('--agent-command', 'echo');
    try {
      expect(run(stub)).toBe('echo');
    } finally {
      rmSync(stub.dir, { recursive: true, force: true });
    }
    // A scaffold from before B-83 (agent_command "echo"): re-running init replaces the stub
    // with the chosen harness's command, loudly; an explicit --agent switches harnesses; a
    // repository's own command is kept, as its own.
    const old = scaffold('--agent-command', 'echo');
    try {
      const command = (): string => (JSON.parse(readFileSync(join(old.dir, '.baton', 'baton.json'), 'utf8')) as { agent_command: string }).agent_command;
      const replaced = baton(old.dir, 'repo', 'init', '--own', '--pin', PIN);
      expect(command()).toBe(selectHarness('opencode')?.agentCommand);
      expect(replaced).toContain('no-op stub');
      expect(replaced).toContain(selectHarness('opencode')?.agentCommand);
      baton(old.dir, 'repo', 'init', '--own', '--pin', PIN, '--agent', 'claude-code');
      expect(command()).toBe(selectHarness('claude-code')?.agentCommand);
      baton(old.dir, 'repo', 'init', '--own', '--pin', PIN, '--agent-command', 'mine');
      expect(command()).toBe('mine');
      const kept = baton(old.dir, 'repo', 'init', '--own', '--pin', PIN);
      expect(command()).toBe('mine');
      expect(kept).toContain('kept .baton/baton.json');
    } finally {
      rmSync(old.dir, { recursive: true, force: true });
    }
  }, 240_000);

  it('each leg stub imports only Node built-ins, so a scratch copy runs as the runner loads it', async () => {
    // A stub and its instructions per leg (R-BTN-131); the runner and the kit read only the .mjs.
    const files = readdirSync(join(root, '.baton', 'courses', 'create-pr', 'legs')).sort();
    const legNames = ['adjudicate', 'fix', 'implement', 'merge', 'reconcile', 'review', 'review-resolution', 'run-tests'];
    expect(files).toEqual(legNames.flatMap((l) => [`${l}.md`, `${l}.mjs`]).sort());
    const legs = files.filter((f) => f.endsWith('.mjs'));
    for (const leg of legs) {
      const text = readFileSync(join(root, '.baton', 'courses', 'create-pr', 'legs', leg), 'utf8');
      const specifiers = [...text.matchAll(/^import .* from ["']([^"']+)["']/gm)].map((m) => m[1]);
      expect(specifiers.every((s) => s.startsWith('node:')), `${leg}: ${specifiers.join(', ')}`).toBe(true);
    }
    // The runner copies each script alone into a scratch directory (src/runner/home.ts). The
    // scaffold's agent_command is B-83's real opencode command — which must not run mid-test —
    // so the settings name a no-op, committed at the snapshot the stub reads.
    // B-94 (review round 1): every git and gh call the generated stub makes is bounded and
    // non-interactive — the same bounded command helper the close uses.
    for (const leg of legs) {
      const text2 = readFileSync(join(root, '.baton', 'courses', 'create-pr', 'legs', leg), 'utf8');
      expect(text2, leg).toContain('timeout: opts.timeoutMs ?? CLOSE_TIMEOUT_MS');
      expect(text2, leg).toContain('killSignal');
      expect(text2, leg).toContain('GIT_TERMINAL_PROMPT');
    }
    const settingsFile = join(root, '.baton', 'baton.json');
    const scaffolded = readFileSync(settingsFile, 'utf8');
    const scratch = mkdtempSync(join(tmpdir(), 'baton-legs-'));
    // A gh the verification reads, answering the file beside it: the settings name the no-op
    // agent `true` at the snapshot — exit 0, no PR — so the stub's word for its outcome is gh's.
    const fakeBin = mkdtempSync(join(tmpdir(), 'baton-fakegh-'));
    const answer = join(fakeBin, 'answer');
    writeFileSync(join(fakeBin, 'gh'), '#!/bin/sh\ncat "$(dirname "$0")/answer"\n');
    chmodSync(join(fakeBin, 'gh'), 0o755);
    const path = process.env.PATH;
    process.env.PATH = `${fakeBin}:${path}`;
    try {
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(scaffolded), agent_command: 'true' }));
      const snapshot = { sha: commitAll(root) };
      copyFileSync(join(root, '.baton', 'courses', 'create-pr', 'legs', 'implement.mjs'), join(scratch, 'implement.mjs'));
      const stub = await load(join(scratch, 'implement.mjs'));
      expect(typeof stub.close).toBe('function');
      const ctx = { ticket: { id: 'A-1' }, checkout: root, snapshot };
      // An open PR on a branch the pattern maps to A-1: the stub returns its position.
      writeFileSync(answer, JSON.stringify([{ number: 9, head: { ref: 'claude/A-1-kit', sha: '0123456789abcdef0123456789abcdef01234567', repo: { id: 1 } }, base: { ref: 'main', repo: { id: 1 } } }]));
      expect(await stub.run(ctx)).toEqual({ reached: 'pr-open', next: 'run-tests' });
      // No such PR: the leg fails naming the pattern it looked for, not trusting exit 0 (B-81).
      writeFileSync(answer, '[]');
      await expect(stub.run(ctx)).rejects.toThrow('no open PR on a branch matching claude/A-1-* for ticket A-1 exists in the checkout’s repository');
      // B-256 (S-BTN-231): the failure says what an agent that exited 0 last said — nothing, here — and an
      // agent that explained itself (2026-11-16's "already delivered" legs) is quoted, both streams.
      const quiet = await stub.run(ctx).catch((error: Error) => error.message);
      expect(quiet).toMatch(/or the leg fails here; the agent printed nothing\n/);
      expect(failureDetail(quiet, [])).toMatch(/^the implement agent exited 0, but no open PR on a branch matching claude\/A-1-\*/);
      expect(failureDetail(quiet, [])).not.toContain('the agent printed nothing');
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(scaffolded), agent_command: 'sh -c "echo working; echo A-1 is already delivered on main, so no PR; echo provider said: insufficient balance >&2"' }));
      const explained = { ...ctx, snapshot: { sha: commitAll(root) } };
      // Exact diagnostic text needs a controlled environment: the stream masker can redact
      // even a one-character suffix if it could start one of the host's configured literals.
      const diagnostic = execFileSync(process.execPath, ['--input-type=module', '-e', `
        const { run } = await import(${JSON.stringify(pathToFileURL(join(scratch, 'implement.mjs')).href)});
        try { await run(${JSON.stringify(explained)}); }
        catch (error) { process.stdout.write(error.message); }
      `], { encoding: 'utf8', env: { PATH: process.env.PATH } });
      expect(diagnostic).toMatch(/no open PR on a branch matching claude\/A-1-\*[^\n]*; last stderr:\n {2}provider said: insufficient balance; last stdout:\n {2}working\n {2}A-1 is already delivered on main, so no PR\n/);
      expect(failureDetail(diagnostic, [])).toMatch(/^the implement agent exited 0, but no open PR .* \| A-1 is already delivered on main, so no PR$/);
      // A forge that cannot be read fails the leg naming that, too.
      writeFileSync(join(fakeBin, 'gh'), '#!/bin/sh\necho "no git remotes found" >&2\nexit 1\n');
      await expect(stub.run(ctx)).rejects.toMatchObject({ type: 'error.transient', message: expect.stringContaining('the checkout’s repository (exit 1: no git remotes found)') });
    } finally {
      process.env.PATH = path;
      rmSync(scratch, { recursive: true, force: true });
      rmSync(fakeBin, { recursive: true, force: true });
      writeFileSync(settingsFile, scaffolded);
      commitAll(root);
    }
  });

  it.each([false, true])('S-BTN-376: implement recovers unpushed work without claiming a PR (agent push fails: %s)', async (agentPushFails) => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-recover-pr-'));
    const checkout = join(dir, 'checkout');
    const remote = join(dir, 'remote.git');
    const branch = 'old/A-1-work';
    const ref = `refs/heads/${branch}`;
    const attempts = join(dir, 'attempts');
    const reject = join(dir, 'reject');
    const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    const git = (...args: string[]) => execFileSync(realGit, args, { encoding: 'utf8' }).trim();
    const co = (...args: string[]) => git('-C', checkout, ...args);
    try {
      git('init', '-q', '--bare', '-b', 'main', remote);
      git('clone', '-q', '--no-local', root, checkout);
      co('config', 'user.email', 'agent@example.invalid');
      co('config', 'user.name', 'Agent');
      co('remote', 'set-url', 'origin', remote);
      const settings = join(checkout, '.baton', 'baton.json');
      const config = JSON.parse(readFileSync(settings, 'utf8'));
      config.agent_command = agentPushFails
        ? 'sh -c "git commit --allow-empty -qm work && git push origin HEAD"'
        : 'sh -c "git commit --allow-empty -qm work; echo no PR"';
      config.courses.find((entry: { id: string }) => entry.id === 'create-pr').previous_branch_pattern = 'old/{ticket}-*';
      writeFileSync(settings, JSON.stringify(config));
      const snapshot = { sha: commitAll(checkout) };
      co('push', '-q', 'origin', 'HEAD:refs/heads/main');
      co('switch', '-qc', branch);
      writeFileSync(join(dir, 'gh'), '#!/bin/sh\necho "[]"\n', { mode: 0o755 });
      writeFileSync(join(dir, 'git'), `#!/bin/sh
if [ "$1" = push ]; then
  printf '%s\\n' "$*" >> ${JSON.stringify(attempts)}
  if [ "$2" = origin ] || [ -f ${JSON.stringify(reject)} ]; then
    echo ' ! [remote rejected] HEAD -> ${branch} (fatal error in commit_refs_rules)' >&2
    exit 1
  fi
fi
exec ${JSON.stringify(realGit)} "$@"
`, { mode: 0o755 });
      vi.stubEnv('PATH', `${dir}:${process.env.PATH}`);
      const stub = await load(join(checkout, '.baton', 'courses', 'create-pr', 'legs', 'implement.mjs'));
      const ctx = { ticket: { id: 'A-1' }, checkout, snapshot };
      writeFileSync(reject, '');
      const err = await stub.run(ctx).catch((e: unknown) => e);
      const head = co('rev-parse', 'HEAD');
      expect(err).toMatchObject({ type: 'error.transient', message: `${head} on ${branch}: git push failed: fatal error in commit_refs_rules` });
      const readAttempts = () => readFileSync(attempts, 'utf8').trim().split('\n');
      const agentAttempt = agentPushFails ? ['push origin HEAD'] : [];
      expect(readAttempts()).toEqual([...agentAttempt, ...Array(3).fill(`push --no-follow-tags origin ${head}:${ref}`)]);
      expect(co('ls-remote', 'origin', ref)).toBe('');
      rmSync(reject);
      const recovered = stub.run(ctx);
      if (agentPushFails) {
        await expect(recovered).rejects.toThrow(/the agent exited with code 1;.*\n.*fatal error in commit_refs_rules/);
      } else {
        await expect(recovered).rejects.toMatchObject({ type: 'error.contract-output', message: expect.stringContaining('no open PR') });
      }
      const recoveredHead = co('rev-parse', 'HEAD');
      expect(co('ls-remote', 'origin', ref)).toBe(`${recoveredHead}\t${ref}`);
      const afterRecovery = readAttempts();
      expect(afterRecovery.slice(3 + agentAttempt.length)).toEqual([...agentAttempt, `push --no-follow-tags origin ${recoveredHead}:${ref}`]);

      co('switch', '-qc', 'old/A-2-work');
      await expect(stub.run(ctx)).rejects.toThrow(agentPushFails ? 'the agent exited with code 1' : 'no open PR');
      expect(readAttempts()).toEqual([...afterRecovery, ...agentAttempt]);
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('S-BTN-230, S-BTN-115: create-pr reads red CI, its successful retry and the posted verdict on Gitea without gh', async () => {
    const settingsFile = join(root, '.baton', 'baton.json');
    const scaffolded = readFileSync(settingsFile, 'utf8');
    const bin = mkdtempSync(join(tmpdir(), 'baton-no-gh-'));
    const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    writeFileSync(join(bin, 'git'), `#!/bin/sh\nexec ${JSON.stringify(realGit)} "$@"\n`, { mode: 0o755 });
    writeFileSync(join(bin, 'agent'), `#!/bin/bash
if [ "$BATON_LEG" = fix ]; then
  instructions=$(< "$BATON_INSTRUCTIONS")
  [[ "$instructions" == *"registered forge's web UI"* ]] || exit 1
  [[ "$instructions" != *"gh pr checks"* ]] || exit 1
fi
exit 0
`, { mode: 0o755 });
    const page = 'https://tea.example/o/r/pulls/9';
    const fetchFake = vi.fn<typeof fetch>();
    let exists = false, fork = true, green = false, merged = false, reused = false, permission = 200;
    const branch = 'claude/A-1-kit';
    const posted: unknown[] = [];
    const pr = () => ({ number: 9, state: merged ? 'closed' : 'open', merged, html_url: page,
      head: { label: branch, ref: merged ? 'refs/pull/9/head' : branch, sha: 'a'.repeat(40), repo_id: fork ? 18 : 17 }, base: { repo_id: 17 } });
    fetchFake.mockImplementation(async (url, init) => {
      expect(new Headers(init?.headers).get('Authorization')).toBe('token fake');
      const u = new URL(String(url));
      if (u.pathname === '/api/v1/repos/o/home/pulls') return Response.json([]);
      if (u.pathname.endsWith('/issues/9/comments')) {
        expect(u.search).toBe(''); // Gitea 1.24 returns the entire discussion.
        if (init?.method === 'POST') {
          posted.push({ id: 12, body: JSON.parse(String(init.body)).body, user: { id: 34, login: 'collaborator' }, created_at: '2026-11-22T22:00:00Z' });
          return Response.json({ id: 12 });
        }
        return Response.json([...Array.from({ length: 51 }, () => ({})), ...posted]);
      }
      if (u.pathname.endsWith('/pulls/9/commits') || u.pathname.endsWith('/pulls/9/reviews')) return Response.json([]);
      if (u.pathname.endsWith('/status')) return Response.json({ statuses: [{ status: green ? 'success' : 'failure' }] });
      if (u.pathname.endsWith('/collaborators/collaborator/permission')) return permission === 200
        ? Response.json({ permission: 'write', user: { id: 34 } })
        : Response.json({ message: 'token does not have the required scope' }, { status: permission });
      expect(u.pathname).toBe('/api/v1/repos/o/r/pulls');
      if (!exists) return Response.json([]);
      if (u.searchParams.get('page') === '1') return Response.json([{ ...pr(), number: 8, html_url: page.replace(/9$/, '8'), head: { ...pr().head, label: 'unrelated' } }], {
        headers: { Link: '<https://other.example/never-follow>; rel="next"' },
      });
      return Response.json([pr(), ...(reused ? [{ ...pr(), number: 10, html_url: page.replace(/9$/, '10') }] : [])]);
    });
    try {
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(scaffolded), agent_command: 'agent' }));
      const snapshot = { sha: commitAll(root) };
      vi.stubEnv('PATH', bin);
      vi.stubEnv('GITEA_TOKEN', 'fake');
      vi.stubGlobal('fetch', fetchFake);
      const ctx = { ticket: { id: 'A-1' }, checkout: root, snapshot, forge_home: { forge: 'gitea' as const, path: 'o/r', webBase: 'https://tea.example/o/r' }, scope: ['o/r'] };
      const stub = await load(join(root, '.baton', 'courses', 'create-pr', 'legs', 'implement.mjs'));
      await expect(stub.run(ctx)).rejects.toThrow(/no open PR/);
      exists = true;
      await expect(stub.run(ctx)).rejects.toThrow(/no open PR/);
      const [ticket] = ticketsMarkdown([{ path: 'A-1.md', text: '---\nid: A-1\nrepos: o/r\n---\n' }]).tickets;
      const owns = (p: Pick<PrFact, 'number' | 'head' | 'repository' | 'sameRepository'>) => ticketOwns(ticket, p, ['claude/{ticket}-*'], 'o/home');
      const lines: string[] = [];
      const facts = () => forgeReader({ owns, log: (line) => lines.push(line), pushers: [] })(ctx.forge_home).facts({ tickets: ['A-1'] });
      const place = async (evidence?: string) => stationsPr({ repository: 'o/home', tickets: [ticket], facts: await facts(), closed: new Set(), graph: CREATE_PR_COURSE,
        baton: { legs: evidence ? [{ leg: 'review', ticket: 'A-1', evidence, claim_nonce: 'fixture-claim', reached: 'reviewed' }] : [] },
      }).stations['A-1'];
      expect(await place()).toMatchObject({ station: 'filed' });
      expect(ticketOwns({ ...ticket, course: { prs: [page] } }, (await facts()).find((f) => f.number === 9)!, ['claude/{ticket}-*'], 'o/home')).toBe(true);
      const explicit = join(bin, 'A-1-explicit.md');
      writeFileSync(explicit, `---\nid: A-1\nprs: [${page}]\n---\n`);
      expect(await stub.run({ ...ctx, ticket: { ...ctx.ticket, file: explicit } })).toEqual({ reached: 'pr-open', next: 'run-tests' });
      fork = false;
      expect(await stub.run(ctx)).toEqual({ reached: 'pr-open', next: 'run-tests' });
      expect(await place()).toMatchObject({ next_leg: 'fix' });
      const fix = await load(join(root, '.baton', 'courses', 'create-pr', 'legs', 'fix.mjs'));
      const ticketFile = join(bin, 'A-1.md');
      writeFileSync(ticketFile, '---\nid: A-1\nrepos: o/r\n---\n');
      expect(await fix.run({ ...ctx, forge_home: { forge: 'gitea', path: 'o/home', webBase: 'https://tea.example/o/home' },
        forge_repositories: [{ forge: 'gitea', path: 'o/r', web_base: 'https://tea.example/o/r' }],
        ticket: { ...ctx.ticket, file: ticketFile }, claim: { station: 'pr-open' } })).toEqual({ reached: 'fixed', next: 'review', suspend: true });
      green = true;
      expect(await place()).toMatchObject({ next_leg: 'review' });
      const review = await load(join(root, '.baton', 'courses', 'create-pr', 'legs', 'review.mjs'));
      await expect(review.close({ ...ctx, leg: 'review' }, { verdict: 'approve', pr: page })).resolves.toBe(`${page}#issuecomment-12`);
      await expect(review.close({ ...ctx, leg: 'review' }, { verdict: 'approve', pr: page.replace('tea.example', 'other.example') })).rejects.toThrow(/registered forge repository/);
      // B-469, B-568: a review that left the checkout detached names its PR in reviewedHeads; close writes there.
      await expect(prClose({ ...ctx, leg: 'review' }, { verdict: 'approve', reviewedHeads: [{ pr: page, head: 'a'.repeat(40) }] }, (cmd) => {
        throw new Error(`unexpected command ${cmd}`);
      })).resolves.toBe(`${page}#issuecomment-12`);
      expect(await place(`${page}#issuecomment-12`)).toMatchObject({ station: 'reviewed', next_leg: 'merge' });
      permission = 403;
      expect(await place(`${page}#issuecomment-12`)).toMatchObject({ next_leg: 'review' });
      expect(lines).toEqual([expect.stringContaining('baton.pushers-degraded')]);
      permission = 503;
      await expect(place()).rejects.toThrow('push permission read failed (503)');
      permission = 200;
      merged = true;
      expect(await place()).toMatchObject({ station: 'merged' });
      await expect(prClose({ ...ctx, leg: 'conclude' }, {}, (cmd, args) => {
        if (cmd === 'git' && args[0] === 'branch') return branch;
        throw new Error(`unexpected command ${cmd}`);
      })).resolves.toBe(`${page}#issuecomment-12`);
      reused = true;
      await expect(prClose({ ...ctx, leg: 'conclude' }, { pr: page })).resolves.toBe(`${page}#issuecomment-12`);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      writeFileSync(settingsFile, scaffolded);
      commitAll(root);
      rmSync(bin, { recursive: true, force: true });
    }
  });

  it('the merge stub reports merged only when the forge shows the ticket\'s PR merged: an agent that exits 0 with the PR open fails the leg (R-BTN-131, S-BTN-231)', async () => {
    const settingsFile = join(root, '.baton', 'baton.json');
    const scaffolded = readFileSync(settingsFile, 'utf8');
    // A gh answering PR lists from the files beside it and repo metadata for delivery.
    const fakeBin = mkdtempSync(join(tmpdir(), 'baton-fakegh-'));
    writeFileSync(join(fakeBin, 'gh'), `#!/bin/sh
case "$*" in
  "api repos/{owner}/{repo}")
    if [ -f "$(dirname "$0")/default-branch-down" ]; then
      echo 'gh: default branch request timed out' >&2
      exit 1
    fi
    echo '{"default_branch":"main"}' ;;
  *"state=open"*) cat "$(dirname "$0")/open" ;;
  *"state=all"*) cat "$(dirname "$0")/merged" ;;
  *) exit 1 ;;
esac
`);
    chmodSync(join(fakeBin, 'gh'), 0o755);
    const path = process.env.PATH;
    process.env.PATH = `${fakeBin}:${path}`;
    const origin = join(fakeBin, 'origin.git');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
    execFileSync('git', ['-C', root, 'remote', 'add', 'origin', origin]);
    try {
      // The agent names the PR but leaves it open, returning success; the check fails.
      const agent = join(fakeBin, 'agent');
      const address = 'https://github.com/example/project/pull/9';
      writeFileSync(agent, `#!/bin/sh\necho '${address}'\nseq 30 | sed 's/^/harness-line-/' >&2\n`, { mode: 0o755 });
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(scaffolded), agent_command: agent }));
      const ticketText = '---\nid: A-1\nstatus: in-progress\n---\n';
      writeFileSync(join(root, 'tickets', 'A-1.md'), ticketText);
      const snapshot = { sha: commitAll(root) };
      execFileSync('git', ['-C', root, 'push', '-q', 'origin', 'HEAD:refs/heads/main']);
      const stubPath = join(root, '.baton', 'courses', 'create-pr', 'legs', 'merge.mjs');
      const stub = await load(stubPath);
      const ctx = { ticket: { id: 'A-1' }, leg: 'merge', checkout: root, snapshot };
      const open = (ref: string) => writeFileSync(join(fakeBin, 'open'), JSON.stringify([{ number: 9, head: { ref, sha: '0123456789abcdef0123456789abcdef01234567', repo: { id: 1 } }, base: { ref: 'main', repo: { id: 1 } } }]));
      open('claude/A-1-kit');
      writeFileSync(join(fakeBin, 'merged'), '[]');
      // Exact diagnostic text must not depend on which literal prefixes the host masks.
      const readFailure = (env: NodeJS.ProcessEnv = {}) => execFileSync(process.execPath, ['--input-type=module', '-e', `
        const { run } = await import(${JSON.stringify(pathToFileURL(stubPath).href)});
        try { await run(${JSON.stringify(ctx)}); }
        catch (error) { process.stdout.write(error.message); }
      `], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
      const diagnostic = readFailure();
      expect(diagnostic).toMatch(/the merge agent exited 0, but A-1 has a PR still open — not merged: #9 \(claude\/A-1-kit\)[^\n]*; last stderr:\n {2}harness-line-11\n[\s\S]*harness-line-30; last stdout:\n/);
      expect(failureDetail(diagnostic, [])?.split(' | ')).toEqual([
        expect.stringContaining('A-1 has a PR still open — not merged: #9 (claude/A-1-kit)'), address,
      ]);
      await expect(stub.run(ctx)).rejects.toMatchObject({ type: 'error.blocked' });

      // Both raw parts exceed the limit. Each fake secret starts before its cut and ends after it.
      const findingSecret = 'FINDING_SENSITIVE_VALUE';
      const answerSecret = 'ANSWER_SENSITIVE_VALUE';
      const findingPrefix = 'the merge agent exited 0, but A-1 has a PR still open — not merged: #9 (';
      const branchStart = 'claude/A-1-'.padEnd(90 - findingPrefix.length, 'f');
      open(`${branchStart}${findingSecret}${'f'.repeat(150)}`);
      writeFileSync(agent, `#!/bin/sh\necho 'answer:${'a'.repeat(83)}${answerSecret}${'a'.repeat(210)}'\n`);
      // The runner is deliberately not given the literals: the stub must redact before cutting.
      const detail = failureDetail(readFailure({ FINDING_SECRET: findingSecret, ANSWER_SECRET: answerSecret }), []);
      const finding = `${findingPrefix}${branchStart}***`;
      const answer = `answer:${'a'.repeat(83)}***`;
      expect(detail).toBe(`${finding.padEnd(98, 'f')}… | ${answer.padEnd(97, 'a')}…`);
      expect(detail?.length).toBeLessThanOrEqual(200);

      rmSync(join(fakeBin, 'open'));
      await expect(stub.run(ctx)).rejects.toMatchObject({ type: 'error.transient', message: expect.stringContaining('could not be read') });
      // Merged, none open: the position.
      writeFileSync(join(fakeBin, 'open'), '[]');
      writeFileSync(join(fakeBin, 'merged'), JSON.stringify([{ number: 9, head: { ref: 'claude/A-1-kit', sha: '0123456789abcdef0123456789abcdef01234567', repo: { id: 1 } },
        base: { ref: 'main', repo: { id: 1 } }, state: 'closed', merged_at: '2026-11-01T00:00:00Z', merge_commit_sha: snapshot.sha }]));
      const down = join(fakeBin, 'default-branch-down');
      writeFileSync(down, '');
      await expect(stub.run(ctx)).rejects.toMatchObject({
        type: 'error.transient',
        message: expect.stringMatching(/^could not read the default branch .* to verify the merge: exit 1: gh: default branch request timed out$/),
      });
      rmSync(down);
      const result = await stub.run(ctx);
      expect(result).toEqual({ reached: 'merged', next: null });
      await stub.close(ctx, result);
      expect(execFileSync('git', ['-C', root, 'ls-remote', 'origin', 'refs/heads/main'], { encoding: 'utf8' }).trim()).toBe(`${snapshot.sha}\trefs/heads/main`);
      expect(execFileSync('git', ['-C', root, 'ls-tree', '-r', 'HEAD', 'tickets'], { encoding: 'utf8' })).not.toContain('tickets/archive/');
      expect(readFileSync(join(root, 'tickets', 'A-1.md'), 'utf8')).toBe(ticketText);
      // Nothing merged and nothing open: no merge to report.
      writeFileSync(join(fakeBin, 'merged'), '[]');
      await expect(stub.run(ctx)).rejects.toThrow(/no merged PR on a branch matching claude\/A-1-\* for ticket A-1/);
    } finally {
      process.env.PATH = path;
      execFileSync('git', ['-C', root, 'remote', 'remove', 'origin']);
      rmSync(fakeBin, { recursive: true, force: true });
      writeFileSync(settingsFile, scaffolded);
      rmSync(join(root, 'tickets', 'A-1.md'), { force: true });
      commitAll(root);
    }
  });

  it('the implement stub takes a delivered answer only for a commit on the default branch: delivered, confirm next, the commit its evidence (B-257, S-BTN-232)', async () => {
    const g = (...a: string[]) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const origin = mkdtempSync(join(tmpdir(), 'baton-delivered-origin-'));
    const settingsFile = join(root, '.baton', 'baton.json');
    const scaffolded = readFileSync(settingsFile, 'utf8');
    const main = g('rev-parse', 'HEAD');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { stdio: 'ignore' });
    g('remote', 'add', 'origin', origin);
    try {
      g('push', '-q', 'origin', 'HEAD:refs/heads/main');
      // A commit on a side branch only: not delivered, whatever the agent says.
      g('checkout', '-q', '-b', 'claude/A-1-side');
      writeFileSync(join(root, 'side.txt'), 'side\n');
      const side = commitAll(root);
      g('push', '-q', 'origin', 'HEAD:refs/heads/claude/A-1-side');
      g('checkout', '-q', 'main');
      // The agent: `echo` prints its words, the ticket, the leg and the checkout after them — the
      // last line opens with `delivered <sha>`, the rest is its evidence.
      const stubFor = async (sha: string) => {
        writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(scaffolded), agent_command: `echo delivered ${sha.slice(0, 9)} vitest 47 passed` }));
        const snapshot = { sha: commitAll(root) };
        g('push', '-q', 'origin', 'HEAD:refs/heads/main');
        const stub = await load(join(root, '.baton', 'courses', 'create-pr', 'legs', 'implement.mjs'));
        return { stub, ctx: { ticket: { id: 'A-1' }, leg: 'implement', checkout: root, snapshot, default_branch: 'main' } };
      };
      const { stub, ctx } = await stubFor(main);
      const result = await stub.run(ctx);
      expect(result).toMatchObject({ suspend: true, reached: 'delivered', next: 'confirm', delivered: main });
      expect(result.detail).toMatch(new RegExp(`^delivered at ${main.slice(0, 10)}: vitest 47 passed A-1 implement `));
      // The runner's own reading of it: a suspension at an outcome of implement, confirm queued.
      expect(decide(result, graphOf(CREATE_PR_COURSE), 'implement', 'filed')).toMatchObject({ kind: 'suspend', reached: 'delivered', next: 'confirm', detail: result.detail });
      // Its close pushes nothing and names the commit as the end's evidence.
      expect(await stub.close(ctx, result)).toBe(main);
      // A commit not on main refuses the answer: the leg fails, naming it.
      const off = await stubFor(side);
      await expect(off.stub.run(off.ctx)).rejects.toThrow(`the implement agent answered delivered at ${side.slice(0, 9)}, which is not on main — refused`);
    } finally {
      writeFileSync(settingsFile, scaffolded);
      g('checkout', '-q', 'main');
      g('reset', '-q', '--hard', main);
      g('branch', '-q', '-D', 'claude/A-1-side');
      g('remote', 'remove', 'origin');
      rmSync(origin, { recursive: true, force: true });
    }
  });

  it('S-BTN-309 / B-442: the implement stub returns a typed dependency verdict without a PR, ref, or closing marker', async () => {
    const checkout = mkdtempSync(join(tmpdir(), 'baton-implement-dependency-'));
    try {
      gitInit(checkout);
      mkdirSync(join(checkout, '.baton'));
      const agent = join(checkout, 'agent.mjs');
      writeFileSync(join(checkout, '.baton', 'baton.json'), JSON.stringify({ agent_command: `node ${JSON.stringify(agent)}` }));
      writeFileSync(agent, `console.log('dependency B-167 Default branch lacks the parser')\n`);
      const sha = commitAll(checkout);
      const stub = await load(join(root, '.baton/courses/create-pr/legs/implement.mjs'));
      const ctx = { checkout, ticket: { id: 'B-166' }, leg: 'implement', snapshot: { sha }, claim: { station: 'filed' } };
      const refs = () => execFileSync('git', ['for-each-ref'], { cwd: checkout, encoding: 'utf8' });
      const before = refs();
      const result = await stub.run(ctx);
      expect(decide(result, graphOf(CREATE_PR_COURSE), 'implement', 'filed')).toMatchObject({
        kind: 'suspend', reached: 'filed', next: 'implement',
        outputs: [{ name: 'implement-dependency', schema: 'std:ticket-dependency@1', value: { ticket: 'B-167', evidence: 'Default branch lacks the parser' } }],
      });
      expect(await stub.close(ctx, result)).toBeNull();
      expect(refs()).toBe(before);
      const decision_answers = [{ decision: 'implement-dependency-1', answer: 'go-on', label: 'Go on without B-167', answered_by: 'owner' }];
      writeFileSync(agent, `import { readFileSync } from 'node:fs';
if (!readFileSync(process.env.BATON_INSTRUCTIONS, 'utf8').includes('"option":"Go on without B-167","answered_by":"owner"')) throw new Error('answer was not passed');
console.log('dependency B-167 Reworded evidence');\n`);
      await expect(stub.run({ ...ctx, decision_answers })).rejects.toThrow('the owner already answered go on without B-167');
      writeFileSync(agent, `console.log('dependency other:B-167 Default branch lacks the parser')\n`);
      await expect(stub.run(ctx)).rejects.toThrow('report qualified ticket other:B-167 in prose');
      writeFileSync(agent, `console.log('dependency B-167 ' + 'x'.repeat(201))\n`);
      await expect(stub.run(ctx)).rejects.toThrow('evidence: must match');
      writeFileSync(agent, `import { execFileSync } from 'node:child_process';
execFileSync('git', ['branch', 'claude/B-166-wip']);
console.log('dependency B-167 Default branch lacks the parser');\n`);
      await expect(stub.run(ctx)).rejects.toThrow('local checkout HEAD, branch refs or origin changed');
    } finally {
      rmSync(checkout, { recursive: true, force: true });
    }
  });

  it('S-BTN-375: the implement stub distinguishes an unread forge from a mapped PR', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-dependency-read-'));
    const checkout = join(dir, 'checkout');
    const remote = join(dir, 'remote');
    const gh = join(dir, 'gh');
    const url = 'https://github.com/o/r.git';
    const g = (...args: string[]) => execFileSync('git', ['-C', checkout, ...args], { stdio: 'pipe' });
    try {
      gitInit(checkout);
      execFileSync('git', ['init', '-q', '--bare', remote]);
      g('remote', 'add', 'origin', url);
      g('config', `url.${remote}.insteadOf`, url);
      // Only rewrite ls-remote's transport; the verifier still sees GitHub coordinates.
      const git = join(dir, 'git');
      writeFileSync(git, `#!/bin/sh\nif [ "$1" = remote ] && [ "$2" = get-url ]; then echo '${url}'; exit 0; fi\nPATH="$BATON_TEST_ORIGINAL_PATH" exec git "$@"\n`, { mode: 0o755 });
      mkdirSync(join(checkout, '.baton'));
      writeFileSync(join(checkout, '.baton', 'baton.json'), JSON.stringify({ agent_command: 'echo dependency B-167 Missing parser' }));
      const sha = commitAll(checkout);
      const stub = await load(join(root, '.baton/courses/create-pr/legs/implement.mjs'));
      const ctx = { checkout, ticket: { id: 'B-166' }, leg: 'implement', snapshot: { sha }, claim: { station: 'filed' } };
      vi.stubEnv('BATON_TEST_ORIGINAL_PATH', process.env.PATH);
      vi.stubEnv('PATH', `${dir}:${process.env.PATH}`);
      vi.stubEnv('GH_TOKEN', '');
      vi.stubEnv('GITHUB_TOKEN', '');
      vi.stubEnv('BATON_FAKE_SECRET', 'synthetic-echoed-secret');
      // This name is not recognized by the default policy, and the 200-character bound
      // would remove part of the value before the runner could match it as a literal.
      const vendorValue = `synthetic-vendor-prefix\n${'v'.repeat(250)}`;
      vi.stubEnv('BATON_TEST_VENDOR', vendorValue);
      vi.stubEnv('BATON_LEG_MASK_ENV', JSON.stringify(['BATON_TEST_VENDOR']));
      writeFileSync(gh, `#!/bin/sh\nprintf '%s\\n' "gh: $BATON_FAKE_SECRET" 'Bad Gateway (HTTP 502)' "$BATON_TEST_VENDOR" '${'x'.repeat(250)}' >&2\nexit 1\n`, { mode: 0o755 });
      await expect(stub.run(ctx)).rejects.toMatchObject({
        type: 'error.transient',
        message: expect.stringMatching(/^cannot accept dependency verdict: could not read PRs in o\/r: exit 1: gh: \*\*\* Bad Gateway \(HTTP 502\) \*\*\* x{1,199}…$/),
      });
      const reply = [{ number: 42, state: 'closed', head: { ref: 'claude/B-166-deleted', sha, repo: { id: 1 } }, base: { repo: { id: 1 } }, updated_at: new Date().toISOString() }];
      writeFileSync(gh, `#!/bin/sh\necho '${JSON.stringify(reply)}'\n`);
      await expect(stub.run(ctx)).rejects.toMatchObject({
        type: 'error.contract-output', message: expect.stringContaining('a mapped PR exists in o/r'),
      });

      const token = 'synthetic-rest-credential';
      vi.stubEnv('GH_TOKEN', token);
      const fetchRest = vi.fn<typeof fetch>(async () => Response.json({ message: `Upstream unavailable for ${token}\n${vendorValue}\n${'x'.repeat(250)}` }, { status: 502 }));
      vi.stubGlobal('fetch', fetchRest);
      await expect(stub.run(ctx)).rejects.toMatchObject({
        type: 'error.transient',
        message: expect.stringMatching(/^cannot accept dependency verdict: could not read PRs in o\/r: github answered 502 at \/repos\/o\/r\/pulls: Upstream unavailable for \*\*\* \*\*\* x{1,199}…$/),
      });
      expect(fetchRest).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/api\.github\.com\/repos\/o\/r\/pulls\?/), expect.anything());
      fetchRest.mockRejectedValueOnce(new TypeError('fetch failed', {
        cause: Object.assign(new Error(`connection timed out for ${token}`), { code: 'ETIMEDOUT' }),
      }));
      await expect(stub.run(ctx)).rejects.toMatchObject({
        type: 'error.transient',
        message: 'cannot accept dependency verdict: could not read PRs in o/r: github was not reached: fetch failed (ETIMEDOUT: connection timed out for ***)',
      });
      fetchRest.mockResolvedValueOnce(Response.json(reply));
      await expect(stub.run(ctx)).rejects.toMatchObject({
        type: 'error.contract-output', message: expect.stringMatching(/^cannot accept dependency verdict: a mapped PR exists in o\/r;/),
      });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('S-BTN-72: implement can post a person need without a PR or default-branch declaration', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-need-handoff-'));
    const checkout = join(dir, 'checkout');
    const remote = join(dir, 'remote');
    const g = (...args: string[]) => execFileSync('git', ['-C', checkout, ...args], { stdio: 'ignore' });
    try {
      gitInit(checkout);
      execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
      g('remote', 'add', 'origin', remote);
      mkdirSync(join(checkout, '.baton'));
      const agent = join(dir, 'agent.mjs');
      writeFileSync(agent, 'console.log("need-declared person:Sign the form")\n');
      writeFileSync(join(checkout, '.baton', 'baton.json'), JSON.stringify({ agent_command: `node ${JSON.stringify(agent)}` }));
      const path = 'A-1.md';
      const initial = '---\nid: A-1\n---\n';
      writeFileSync(join(checkout, path), initial);
      const sha = commitAll(checkout);
      g('push', '-q', 'origin', 'main');
      const stub = await load(join(ROOT, '.baton/courses/create-pr/legs/implement.mjs'));
      const ctx = { checkout, ticket: { id: 'A-1', path }, leg: 'implement', snapshot: { sha }, claim: { station: 'filed' }, default_branch: 'main', can_interact: true };
      await expect(stub.run(ctx)).rejects.toThrow('requires a new declaration on the default branch');
      const current = makeLeg({ course: 'create-pr', leg: 'implement', reads: 'prs',
        spec: { verify: 'pr', position: { reached: 'pr-open', next: 'run-tests' } },
        overridePath: '.baton/courses/create-pr/legs/implement.run.mjs', shipped: { instructions: null } });
      writeFileSync(agent, 'console.log("need person:Sign the form")\n');
      const posted = await current.run({ ...ctx, can_interact: false });
      expect(posted).toMatchObject({ suspend: true, reached: 'filed', next: 'implement', needs: [{ kind: 'person', text: 'Sign the form' }] });
      expect(await current.close({ ...ctx, claim: { nonce: 'test' } }, posted as Parameters<typeof current.close>[1])).toBeNull();
      writeFileSync(agent, 'console.log("need-declared person:Sign the form")\n');
      writeFileSync(join(checkout, path), '---\nid: A-1\nneeds: [person:Sign the form]\n---\n');
      commitAll(checkout);
      g('push', '-q', 'origin', 'main');
      g('switch', '-q', '--detach', sha);
      const result = await stub.run(ctx);
      expect(decide(result, graphOf(CREATE_PR_COURSE), 'implement', 'filed')).toMatchObject({ kind: 'suspend', reached: 'filed', next: 'implement' });
      expect(await stub.close(ctx, result)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runs the gate on the candidate and quotes the course diff when leaving it to a person (B-110, S-BTN-447)', async () => {
    const g = (...a: string[]) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const origin = mkdtempSync(join(tmpdir(), 'baton-gate-origin-'));
    const bin = mkdtempSync(join(tmpdir(), 'baton-gate-bin-'));
    const clone = mkdtempSync(join(tmpdir(), 'baton-gate-clone-'));
    const courseFile = join(root, '.baton', 'courses', 'create-pr', 'course.json');
    const courseBefore = readFileSync(courseFile, 'utf8');
    const path = process.env.PATH;
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { stdio: 'ignore' });
    g('remote', 'add', 'origin', origin);
    const main = g('rev-parse', 'HEAD');
    try {
      g('push', '-q', 'origin', 'HEAD:refs/heads/main');
      // The PR branch: a fixture gate that fails loudly while its marker file is absent.
      g('checkout', '-q', '-b', 'claude/A-1-gate');
      writeFileSync(join(root, 'gate.mjs'), 'import { existsSync } from "node:fs";\nimport { fileURLToPath } from "node:url";\nif (!existsSync(fileURLToPath(new URL("./gate.txt", import.meta.url)))) { console.error("the gate refuses"); process.exit(1); }\nconsole.log("the gate is green");\n');
      writeFileSync(join(root, 'package.json'), `${JSON.stringify({ name: 'scaffold-gate', scripts: { test: 'node gate.mjs', verify: 'node gate.mjs' } }, null, 2)}\n`);
      const tested = commitAll(root);
      g('push', '-q', 'origin', 'HEAD:refs/heads/claude/A-1-gate');
      // The home checkout sits on main, which has no gate at all: the stub must test the PR's head.
      g('checkout', '-q', 'main');
      const stub = await load(join(root, '.baton', 'courses', 'create-pr', 'legs', 'run-tests.mjs'));
      const ctx = (station: string, sha = main) => ({ ticket: { id: 'A-1' }, checkout: root, snapshot: { sha }, claim: { station, nonce: 'n1' } });
      // Red at pr-open — the implement → run-tests → fix edge: the station it ran from, fix
      // queued, the script and its last lines named for the marker. No agent runs: the scaffold's
      // agent_command is the real opencode command, and nothing of it executed.
      const red = await stub.run(ctx('pr-open'));
      expect(red).toMatchObject({ reached: 'pr-open', next: 'fix', tests: 'red', script: 'test', branch: 'claude/A-1-gate', tested });
      expect(red.tail).toContain('npm run test exited 1; its last lines:');
      expect(red.tail).toContain('the gate refuses');
      // The marker: an empty-tree commit on the tested head, its trailers the gate's record and
      // its red body naming the script (finding 19) — made without touching the home checkout.
      expect(g('rev-parse', 'HEAD')).toBe(main);
      expect(g('rev-parse', `${red.marker}^`)).toBe(tested);
      expect(g('rev-parse', `${red.marker}^{tree}`)).toBe(g('rev-parse', `${tested}^{tree}`));
      const message = g('show', '-s', '--format=%B', red.marker);
      expect(message).toContain('npm run test exited 1');
      expect(message).not.toContain('<the course');
      expect(message.trim().split('\n').slice(-5)).toEqual(['Baton-Tests: red', `Baton-Tested: ${tested}`, `Baton-Tested-Base: ${main}`,
        `Baton-Tested-Tree: ${g('rev-parse', `${tested}^{tree}`)}`, 'Baton-Claim: n1']);
      // The close pushes it to the branch it tested; its sha is the leg's evidence.
      expect(await stub.close(ctx('pr-open'), red)).toBe(red.marker);
      expect(execFileSync('git', ['-C', origin, 'rev-parse', 'refs/heads/claude/A-1-gate'], { encoding: 'utf8' }).trim()).toBe(red.marker);
      // The fix lands on the branch (after the marker): green at reviewed, merge queued.
      g('fetch', '-q', 'origin');
      g('checkout', '-q', '-B', 'claude/A-1-gate', 'origin/claude/A-1-gate');
      writeFileSync(join(root, 'gate.txt'), 'ok\n');
      const fixed = commitAll(root);
      g('push', '-q', 'origin', 'HEAD:refs/heads/claude/A-1-gate');
      g('checkout', '-q', 'main');
      expect(await stub.run(ctx('reviewed'))).toMatchObject({ reached: 'reviewed', next: 'merge', tests: 'green', tested: fixed });
      // S-BTN-447: the merge leg quotes the tested candidate, not its checkout or the PR body.
      // The default branch moved without conflict, so neither parent has the candidate's tree.
      g('checkout', '-q', '--detach', main);
      writeFileSync(join(root, 'base-only.txt'), 'Present only on the default branch\n');
      const base = commitAll(root);
      g('push', '-q', 'origin', 'HEAD:refs/heads/main');
      g('checkout', '-q', 'claude/A-1-gate');
      const courseWithChange = JSON.parse(courseBefore);
      const cap = courseWithChange.legs.review.max_runs;
      courseWithChange.legs.review.max_runs = cap + 1;
      writeFileSync(courseFile, JSON.stringify(courseWithChange));
      const changedCourse = commitAll(root);
      g('push', '-q', 'origin', 'HEAD:refs/heads/claude/A-1-gate');
      g('checkout', '-q', 'main');
      const preMerge = await stub.run(ctx('reviewed'));
      expect(preMerge).toMatchObject({ reached: 'reviewed', next: 'merge', tests: 'green', tested: changedCourse });
      const marker = await stub.close(ctx('reviewed'), preMerge);
      expect(marker).toBe(preMerge.marker);
      const previous_attempts = [{ legs: [{ leg: 'run-tests', from: 'reviewed', reached: 'reviewed', evidence: marker, outcome: 'finished' }] }];
      const courseMerge = await load(join(root, '.baton', 'courses', 'create-pr', 'legs', 'merge.mjs'));
      // Another host's runner has only what the refs reach, not the gate's scratch merge.
      const tree = /^Baton-Tested-Tree: (\w+)$/m.exec(g('show', '-s', '--format=%B', marker))![1];
      execFileSync('git', ['clone', '-q', '--no-local', origin, clone], { stdio: 'ignore' });
      expect(g('cat-file', '-t', tree)).toBe('tree');
      expect(spawnSync('git', ['-C', clone, 'cat-file', '-e', tree]).status).not.toBe(0);
      const refs = g('ls-remote', '--heads', 'origin');
      vi.stubEnv('GH_TOKEN', 'test-token');
      const repo = `${'a'.repeat(39)}/${'b'.repeat(100)}`;
      for (const [number, anchor, checkout] of [[42, '#issuecomment-7745218650', clone], [123456789, '#issuecomment-9007199254740991', root]] as const) {
        const home = { forge: 'github', path: repo, webBase: `https://github.com/${repo}` };
        const commentUrl = `${home.webBase}/pull/${number}${anchor}`;
        const post = vi.fn(async (_body: string) => Response.json({ html_url: commentUrl }));
        vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
          const { pathname } = new URL(url);
          if (pathname === `/repos/${repo}/pulls`) return Response.json([{ number, state: 'open',
            head: { ref: 'claude/A-1-gate', sha: marker, repo: { id: 1 } }, base: { ref: 'main', repo: { id: 1 } } }]);
          if (pathname === `/repos/${repo}`) return Response.json({ default_branch: 'main' });
          if (pathname === `/repos/${repo}/commits/${marker}/check-runs`) return Response.json({ check_runs: [{ conclusion: 'success' }] });
          if (pathname === `/repos/${repo}/issues/${number}/comments` && init?.method === 'POST') return post(JSON.parse(String(init.body)).body);
          throw new Error(`unexpected forge request: ${url}`);
        }));
        const handoff = await courseMerge.run({ ...ctx('reviewed'), checkout, forge_home: home, previous_attempts }).catch((error: unknown) => error);
        expect(handoff).toMatchObject({ type: 'error.blocked', message: expect.stringContaining(commentUrl) });
        expect(failureDetail(handoff.message, [])).toBe(number === 42 ? commentUrl :
          `Person must land .baton/ changes. Course diff: open home PR #${number} and append ${anchor}`);
        expect(post).toHaveBeenCalledExactlyOnceWith(
          `Baton left this PR open: a person must land this .baton/ change after required checks pass.\n\nBase: \`${base}\`; PR head: \`${marker}\`\n\n` +
          `## Resolved course diff\n\n\`\`\`text\ncreate-pr.legs.review.max_runs: ${cap} -> ${cap + 1}\n\`\`\``,
        );
        expect(g('ls-remote', '--heads', 'origin')).toBe(refs);
      }
      g('push', '-q', 'origin', `--force-with-lease=refs/heads/main:${base}`, `${main}:refs/heads/main`);
      g('push', '-q', 'origin', `--force-with-lease=refs/heads/claude/A-1-gate:${marker}`, `${fixed}:refs/heads/claude/A-1-gate`);
      // The course file at the snapshot names another script — `test_script`, default `test`.
      writeFileSync(courseFile, `${JSON.stringify({ ...JSON.parse(courseBefore), test_script: 'verify' }, null, 2)}\n`);
      const other = commitAll(root);
      expect(await stub.run(ctx('reviewed', other))).toMatchObject({ tests: 'green', script: 'verify' });
      // Failures told apart (finding 14), through a stand-in npm on PATH: an exit is red, named;
      // a kill the gate did not send, or npm that cannot start, is no verdict at all.
      execFileSync('ln', ['-s', execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim(), join(bin, 'git')]);
      process.env.PATH = bin;
      await expect(stub.run(ctx('reviewed'))).rejects.toMatchObject({ type: 'error.spec', message: expect.stringMatching(/npm run test .*ENOENT.*no verdict, no marker/) });
      writeFileSync(join(bin, 'npm'), '#!/bin/sh\necho "two failed"\nexit 2\n');
      chmodSync(join(bin, 'npm'), 0o755);
      const exited = await stub.run(ctx('reviewed'));
      expect(exited).toMatchObject({ tests: 'red', next: 'fix' });
      expect(exited.tail).toBe('npm run test exited 2; its last lines:\ntwo failed');
      writeFileSync(join(bin, 'npm'), '#!/bin/sh\nkill -TERM $$\n');
      await expect(stub.run(ctx('reviewed'))).rejects.toThrow('npm run test was killed by SIGTERM, which the gate did not send');
      // B-230: a run that never reached the tests is no verdict either — the shell's 127 and 126
      // (B-167's every gate: `vitest: not found`) and npm's missing script fail the leg, naming it.
      writeFileSync(join(bin, 'npm'), '#!/bin/sh\necho "sh: 1: vitest: not found" >&2\nexit 127\n');
      await expect(stub.run(ctx('reviewed'))).rejects.toThrow(/npm run test exited 127, a command its script names could not be run \(not found, or not executable\) — the tests never ran: no verdict, no marker; its last lines:\nsh: 1: vitest: not found/);
      writeFileSync(join(bin, 'npm'), '#!/bin/sh\nexit 126\n');
      await expect(stub.run(ctx('reviewed'))).rejects.toThrow('npm run test exited 126, a command its script names could not be run');
      writeFileSync(join(bin, 'npm'), '#!/bin/sh\necho "npm error Missing script: \\"test\\"" >&2\nexit 1\n');
      await expect(stub.run(ctx('reviewed'))).rejects.toThrow('npm run test has no such script in package.json — the tests never ran');
      process.env.PATH = path;
      // B-230: dependencies declared and none installed — neither the tested tree nor the home
      // checkout has node_modules — is no verdict, before npm runs at all.
      g('checkout', '-q', 'claude/A-1-gate');
      writeFileSync(join(root, 'package.json'), `${JSON.stringify({ name: 'scaffold-gate', scripts: { test: 'node gate.mjs' }, devDependencies: { vitest: '1.0.0' } }, null, 2)}\n`);
      commitAll(root);
      g('push', '-q', 'origin', 'HEAD:refs/heads/claude/A-1-gate');
      g('checkout', '-q', 'main');
      expect(existsSync(join(root, 'node_modules'))).toBe(false);
      await expect(stub.run(ctx('reviewed'))).rejects.toThrow('npm run test cannot run: claude/A-1-gate declares dependencies and neither the tested tree nor the home checkout has node_modules');
      // The gate runs only from its graph's stations, and only on a branch it can reach.
      await expect(stub.run(ctx('filed'))).rejects.toThrow('the run-tests gate runs at pr-open, reviewed or adjudicated, not "filed"');
      await expect(stub.run({ ticket: { id: 'A-1' }, checkout: root, snapshot: { sha: main } })).rejects.toThrow('the run-tests gate runs at pr-open, reviewed or adjudicated, not null');
      await expect(stub.run({ ...ctx('pr-open'), ticket: { id: 'A-2' } })).rejects.toThrow('no mapped PR branch in the home repository for A-2');
      // B-255 (S-BTN-230): no PR branch at home and a ticket whose repos: names another
      // repository — its PRs are there, gated by their own CI: nothing runs, no marker, the claim
      // suspends at its station with the round queued, and the close pushes nothing.
      const ticketFile = join(bin, 'A-2.md');
      writeFileSync(ticketFile, '---\nid: A-2\ntitle: In the monorepo\nrepos: [acme/monorepo]\n---\n');
      const deferred = await stub.run({ ...ctx('pr-open'), ticket: { id: 'A-2', file: ticketFile } });
      expect(deferred).toEqual({ reached: 'pr-open', next: 'review', suspend: true, tests: 'ci', repositories: ['acme/monorepo'] });
      expect(await stub.close(ctx('pr-open'), deferred)).toBeNull();
      // S-BTN-389: only the explicit waiver for this exact set of live heads can pass.
      const home = { forge: 'github', path: 'example/home', webBase: 'https://github.com/example/home' };
      const pulls = [1, 2].map((number) => ({ number, state: 'open', head: { ref: `claude/A-1-${number}`, sha: tested, repo: { id: 1 } }, base: { repo: { id: 1 } } }));
      vi.stubGlobal('fetch', vi.fn(async () => Response.json(pulls)));
      vi.stubEnv('GH_TOKEN', 'test-token');
      const gateCtx = { ...ctx('pr-open'), forge_home: home, has_decide: true };
      const ask = await stub.run(gateCtx);
      const heads = pulls.map(({ number }) => `example/home#${number}@${tested}`);
      expect(ask).toMatchObject({ reached: 'pr-open', next: 'decide', suspend: true, outputs: [{ name: 'gate-question', value: { heads } }] });
      expect(await stub.close(gateCtx, ask)).toBeNull();
      const digest = createHash('sha256').update(JSON.stringify(heads)).digest('hex');
      const after = (station: string, option: string, ref = `question:gate-question:1:${digest}`) => ({ ...gateCtx, claim: { station },
        snapshot: { sha: main, path: [{ leg: 'decide', reached: station }] },
        inputs: [{ name: 'answer', from_leg: 'decide', schema: 'std:decision@1', value: { option, ref } }] });
      // B-427: no gate runs at fixed, and only the first-review gate can honor a waiver.
      await expect(stub.run(after('fixed', 'waive-tests'))).rejects.toThrow('the run-tests gate runs at pr-open, reviewed or adjudicated');
      expect(await stub.run(after('reviewed', 'waive-tests'))).toMatchObject({ reached: 'reviewed', next: 'decide', outputs: [{ name: 'gate-unavailable' }] });
      expect(await stub.run(after('reviewed', 'retest', 'question:gate-question:1'))).toMatchObject({ reached: 'reviewed', next: 'decide' });
      expect(await stub.run(after('adjudicated', 'accept', 'question:gate-question:1'))).toMatchObject({ reached: 'adjudicated', next: 'decide' });
      const merge = await load(join(root, '.baton', 'courses', 'create-pr', 'legs', 'merge.mjs'));
      const mergeCtx = after('adjudicated', 'waive-tests');

      // The whole inline value must fit, including the repository name on each head.
      const longRepo = 'example-org/long-but-valid-repository-name-for-a-config-repository';
      const unavailable = await stub.run({ ...gateCtx, forge_home: { ...home, path: longRepo, webBase: `https://github.com/${longRepo}` } });
      expect(unavailable).toMatchObject({ next: 'decide', suspend: true, outputs: [{ name: 'gate-unavailable', schema: 'std:owner-question@1' }] });
      expect(validate(unavailable.outputs[0].value, unavailable.outputs[0].schema, stdSchema)).toEqual([]);

      // S-BTN-230: a home waiver never substitutes for the live checks on a non-draft sibling.
      writeFileSync(ticketFile, '---\nid: A-1\nrepos: [example/code]\n---\n');
      const withSibling = <T extends ReturnType<typeof after>>(context: T) => ({ ...context, ticket: { id: 'A-1', file: ticketFile } });
      const sibling = { ...pulls[0], number: 7, head: { ...pulls[0].head, sha: fixed } };
      let conclusions: (string | null)[] = ['failure', null];
      const checks = vi.fn(async (url: string) => {
        const { pathname } = new URL(url);
        if (pathname === '/repos/example/home/pulls') return Response.json(pulls);
        if (pathname === '/repos/example/code/pulls') return Response.json([sibling]);
        if (pathname === `/repos/example/code/commits/${fixed}/check-runs`) {
          return Response.json({ check_runs: conclusions.map((conclusion) => ({ conclusion })) });
        }
        throw new Error(`unexpected forge request: ${url}`);
      });
      vi.stubGlobal('fetch', checks);
      const waived = withSibling(after('pr-open', 'waive-tests'));
      const waivedMerge = { ...withSibling(mergeCtx), leg: 'merge' };
      expect(await stub.run(waived)).toMatchObject({ next: 'fix', tests: 'waived' });
      const redPreflight = await merge.run(waivedMerge);
      expect(redPreflight).toMatchObject({ next: 'decide', suspend: true, outputs: [{ name: 'merge-question' }] });
      expect(await merge.close(waivedMerge, redPreflight)).toBeNull();
      for (const pending of [['success', null], []]) {
        conclusions = pending;
        expect(await stub.run(waived)).toMatchObject({ next: null, suspend: true, tests: 'waived' });
        const pendingPreflight = await merge.run(waivedMerge);
        expect(pendingPreflight).toMatchObject({ next: 'decide', suspend: true, outputs: [{ name: 'merge-question' }] });
        expect(await merge.close(waivedMerge, pendingPreflight)).toBeNull();
      }
      conclusions = ['success', 'neutral', 'skipped'];
      expect(await stub.run(waived)).toMatchObject({ next: 'review', tests: 'waived' });
      expect(await stub.run(withSibling(mergeCtx))).toMatchObject({ next: 'decide', outputs: [{ name: 'gate-unavailable' }] });
      vi.stubGlobal('fetch', vi.fn(async () => Response.json(pulls)));

      pulls[1].head.sha = main;
      expect(await stub.run(after('pr-open', 'waive-tests'))).toMatchObject({ next: 'decide', outputs: [{ name: 'gate-question', value: { heads: [heads[0], `example/home#2@${main}`] } }] });
      const askedAgain = await merge.run(mergeCtx);
      expect(askedAgain).toMatchObject({ reached: 'adjudicated', next: 'decide', outputs: [{ name: 'merge-question' }] });
      expect(await merge.close(mergeCtx, askedAgain)).toBeNull();
      pulls.splice(0, 1);
      // A single PR goes down the normal candidate path, not through the waiver.
      await expect(stub.run(after('reviewed', 'waive-tests'))).rejects.toThrow(/claude\/A-1-2/);
      // No worktree is left behind.
      expect(g('worktree', 'list').split('\n')).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      process.env.PATH = path;
      g('checkout', '-q', 'main');
      g('reset', '-q', '--hard', main);
      g('branch', '-q', '-D', 'claude/A-1-gate');
      g('remote', 'remove', 'origin');
      rmSync(origin, { recursive: true, force: true });
      rmSync(bin, { recursive: true, force: true });
      rmSync(clone, { recursive: true, force: true });
      writeFileSync(courseFile, courseBefore);
    }
  }, 120_000);

  it('B-231: from the gate\'s red a fix that pushed nothing fails the leg; one that pushed reaches fixed; from reviewed nothing changes', async () => {
    const g = (...a: string[]) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const origin = mkdtempSync(join(tmpdir(), 'baton-fix-origin-'));
    const scratch = mkdtempSync(join(tmpdir(), 'baton-fix-legs-'));
    const settingsFile = join(root, '.baton', 'baton.json');
    const scaffolded = readFileSync(settingsFile, 'utf8');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { stdio: 'ignore' });
    g('remote', 'add', 'origin', origin);
    const main = g('rev-parse', 'HEAD');
    try {
      // The agent: `true` pushes nothing; push.sh adds a commit to the PR branch and pushes it.
      writeFileSync(join(root, 'push.sh'), '#!/bin/sh\ngit -C "$(dirname "$0")" commit -q --allow-empty -m fix && git -C "$(dirname "$0")" push -q origin HEAD:refs/heads/claude/A-1-fix\n');
      chmodSync(join(root, 'push.sh'), 0o755);
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(scaffolded), agent_command: 'true' }));
      const quiet = { sha: commitAll(root) };
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(scaffolded), agent_command: 'node -e \'console.log("Done.")\'' }));
      const saidDone = { sha: commitAll(root) };
      const question = 'Which of these fixes should we ship?';
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(scaffolded), agent_command: `node -e 'console.log("needs-person ${question}")'` }));
      const asking = { sha: commitAll(root) };
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(scaffolded), agent_command: join(root, 'push.sh') }));
      const pushing = { sha: commitAll(root) };
      g('push', '-q', 'origin', 'HEAD:refs/heads/main');
      g('push', '-q', 'origin', 'HEAD:refs/heads/claude/A-1-fix');
      copyFileSync(join(root, '.baton', 'courses', 'create-pr', 'legs', 'fix.mjs'), join(scratch, 'fix.mjs'));
      const stub = await load(join(scratch, 'fix.mjs'));
      const ctx = (station: string, snapshot: { sha: string }) => ({ ticket: { id: 'A-1' }, checkout: root, snapshot, claim: { station, nonce: 'n1' } });
      const head = g('rev-parse', 'HEAD');
      const remoteHead = () => execFileSync('git', ['-C', origin, 'rev-parse', 'refs/heads/claude/A-1-fix'], { encoding: 'utf8' }).trim();
      // From the gate's red, at fixed or pr-open: the agent exited 0 and pushed nothing — no fix.
      await expect(stub.run(ctx('fixed', quiet))).rejects.toThrow(`the fix leg pushed nothing: claude/A-1-fix at ${head.slice(0, 10)} has no fix beyond preparation`);
      await expect(stub.run(ctx('pr-open', quiet))).rejects.toThrow('the fix leg pushed nothing');
      const noPush = await stub.run(ctx('fixed', saidDone)).catch((error: Error) => error.message);
      expect(failureDetail(noPush, [])).toBe(`the fix leg pushed nothing: claude/A-1-fix at ${head.slice(0, 10)} has no fix beyond preparation — no position (B-231) | Done.`);
      // S-BTN-391: a final question interrupts even a red-head fix that could not push.
      const asked = await stub.run(ctx('fixed', asking)).catch((error: unknown) => error);
      expect((asked as Error).message).toBe(question);
      expect(asked).toHaveProperty('type', 'error.needs-person');
      expect(remoteHead()).toBe(head);
      // From a review's changes, a fix may answer the findings without a push: unchanged (B-110).
      expect(await stub.run(ctx('reviewed', quiet))).toEqual({ reached: 'fixed', next: 'review', suspend: true, fixHead: head });
      // A fix that pushed reaches fixed.
      const fixed = await stub.run(ctx('fixed', pushing));
      const pushed = remoteHead();
      expect(fixed).toEqual({ reached: 'fixed', next: 'review', suspend: true, fixHead: pushed });
      expect(pushed).not.toBe(head);
      // B-255: a ticket whose repos: names another repository may be red on that repository's
      // CI, and its fix may push there alone — where this check cannot see — so it is not made.
      const ticketFile = join(scratch, 'A-1.md');
      writeFileSync(ticketFile, '---\nid: A-1\ntitle: Also in the monorepo\nrepos: [acme/monorepo]\n---\n');
      expect(await stub.run({ ...ctx('fixed', quiet), ticket: { id: 'A-1', file: ticketFile } })).toEqual({ reached: 'fixed', next: 'review', suspend: true, fixHead: pushed });
      // …but `repos:` naming the home itself is no other repository (2026-11-26: nearly every Baton
      // ticket names `baton`, and a fix that pushed nothing looped with its gate for 30 runs).
      g('switch', '-q', 'main');
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(scaffolded), agent_command: 'true', repos: { home: 'acme/home' } }));
      const homeNamed = { sha: commitAll(root) };
      writeFileSync(ticketFile, '---\nid: A-1\ntitle: Names its home\nrepos: [home]\n---\n');
      await expect(stub.run({ ...ctx('fixed', homeNamed), ticket: { id: 'A-1', home: 'home', file: ticketFile } })).rejects.toThrow('the fix leg pushed nothing');
      writeFileSync(ticketFile, '---\nid: A-1\ntitle: Names its home and another\nrepos: [home, acme/monorepo]\n---\n');
      expect(await stub.run({ ...ctx('fixed', homeNamed), ticket: { id: 'A-1', home: 'home', file: ticketFile } })).toEqual({ reached: 'fixed', next: 'review', suspend: true, fixHead: pushed });
    } finally {
      g('switch', '-q', 'main');
      g('reset', '-q', '--hard', main);
      g('remote', 'remove', 'origin');
      if (g('branch', '--list', 'claude/A-1-fix')) g('branch', '-D', 'claude/A-1-fix');
      rmSync(origin, { recursive: true, force: true });
      rmSync(scratch, { recursive: true, force: true });
      rmSync(join(root, 'push.sh'), { force: true });
      writeFileSync(settingsFile, scaffolded);
    }
  }, 120_000);

  it('the stubs run the agent_command baton.json names at the claim’s snapshot, arguments and all; the review returns its verdict', async () => {
    const agent = join(root, 'agent.sh');
    writeFileSync(agent, '#!/bin/sh\necho "$1 $2 $3 $4" > "$(dirname "$0")/agent.args"\necho "reviewing"\necho "$VERDICT"\n');
    chmodSync(agent, 0o755);
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    try {
      // Committed after init: the stub reads it at the snapshot, and the command may carry arguments.
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: `${agent} --flag` }));
      const snapshot = { sha: commitAll(root) };
      // An uncommitted edit — a branch under review choosing its reviewer — is never read.
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: 'echo approve' }));
      const file = join(root, '.baton', 'courses', 'create-pr', 'legs', 'review.mjs');
      process.env.VERDICT = 'changes';
      expect(await (await load(file)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot })).toEqual({ reached: 'reviewed', next: 'fix', verdict: 'changes' });
      expect(readFileSync(join(root, 'agent.args'), 'utf8').trim()).toBe(`--flag A-1 review ${root}`);
      // B-110 round 1, finding 6: the last round (the file's max_runs, 3) — or a fourth the owner
      // granted — asking for changes queues the owner's adjudicate and suspends there, never a
      // fix the owner did not ask for; earlier rounds still queue the fix.
      expect(await (await load(file)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot, run: 2 })).toEqual({ reached: 'reviewed', next: 'fix', verdict: 'changes' });
      expect(await (await load(file)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot, run: 3 })).toEqual({ suspend: true, reached: 'reviewed', next: 'adjudicate', verdict: 'changes' });
      expect(await (await load(file)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot, run: 4 })).toEqual({ suspend: true, reached: 'reviewed', next: 'adjudicate', verdict: 'changes' });
      expect(decide({ suspend: true, reached: 'reviewed', next: 'adjudicate', verdict: 'changes' }, graphOf(CREATE_PR_COURSE), 'review', 'fixed')).toMatchObject({ kind: 'suspend', reached: 'reviewed', next: 'adjudicate' });
      process.env.VERDICT = 'approve';
      expect(await (await load(file)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot })).toEqual({ reached: 'reviewed', next: 'run-tests', verdict: 'approve' });
      expect(await (await load(file)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot, run: 3 })).toEqual({ reached: 'reviewed', next: 'run-tests', verdict: 'approve' });
      process.env.VERDICT = 'maybe';
      await expect((await load(file)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot })).rejects.toThrow('no verdict');
      await expect((await load(file)).run({ ticket: { id: 'A-1' }, checkout: root })).rejects.toThrow('no snapshot');
      // The fix stub queues the gate, whose green marker stands before every review round (B-110).
      expect(await (await load(join(root, '.baton', 'courses', 'create-pr', 'legs', 'fix.mjs'))).run({ ticket: { id: 'A-1' }, checkout: root, snapshot })).toEqual({ reached: 'fixed', next: 'review', suspend: true });
    } finally {
      delete process.env.VERDICT;
      writeFileSync(settingsFile, before);
      commitAll(root);
    }
  });

  it('S-BTN-43: an owner question suspends, but mixed blockers and an answered question become changes', async () => {
    const agent = join(root, 'owner-review.sh');
    writeFileSync(agent, '#!/bin/sh\nprintf "Owner-Question: %s\\nowner\\n" "$OWNER_REVIEW"\n');
    chmodSync(agent, 0o755);
    const settings = join(root, '.baton', 'baton.json');
    const before = readFileSync(settings, 'utf8');
    const question = { finding: 'Optional scope', question: 'Include the input?', options: ['Keep scope', 'Include input'], recommended: 1 };
    try {
      writeFileSync(settings, JSON.stringify({ ...JSON.parse(before), agent_command: agent }));
      const ctx = { ticket: { id: 'A-1' }, checkout: root, snapshot: { sha: commitAll(root) } };
      const review = await load(join(root, '.baton', 'courses', 'create-pr', 'legs', 'review.mjs'));
      process.env.OWNER_REVIEW = JSON.stringify({ ...question, ordinary_blockers: 0 });
      expect(await review.run(ctx)).toEqual({ verdict: 'owner', reached: 'reviewed', next: 'decide', suspend: true,
        outputs: [{ name: 'review-question', schema: 'std:review-question@1', value: question }] });
      const { reviewQuestionDecision } = await import('../../src/defaults/review-question');
      const prior = reviewQuestionDecision(1, question, null);
      const decision_answers = [{ decision: prior.id, answer: prior.options![1].id }];
      expect(await review.run({ ...ctx, run: 2, decision_answers })).toEqual({ verdict: 'changes', reached: 'reviewed', next: 'fix' });
      process.env.OWNER_REVIEW = JSON.stringify({ ...question, finding: 'A different finding', ordinary_blockers: 0 });
      expect(await review.run({ ...ctx, run: 2, decision_answers })).toMatchObject({ verdict: 'owner', suspend: true });
      process.env.OWNER_REVIEW = JSON.stringify({ ...question, ordinary_blockers: 1 });
      expect(await review.run(ctx)).toEqual({ verdict: 'changes', reached: 'reviewed', next: 'fix' });
      process.env.OWNER_REVIEW = JSON.stringify({ ...question, ordinary_blockers: 0, recommended: 2 });
      await expect(review.run(ctx)).rejects.toThrow('recommended');
    } finally {
      delete process.env.OWNER_REVIEW;
      writeFileSync(settings, before);
      rmSync(agent, { force: true });
      commitAll(root);
    }
  });

  it('uses the course in force for the adjudication bound in both scaffolded and checked-in review stubs (S-BTN-43, B-324)', async () => {
    const courseDir = join('.baton', 'courses', 'create-pr');
    const courseFile = join(root, courseDir, 'course.json');
    const defaultsFile = join(root, courseDir, 'review-defaults.json');
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(courseFile, 'utf8');
    expect(existsSync(defaultsFile)).toBe(false);
    const settings = readFileSync(settingsFile, 'utf8');
    const shipped = JSON.parse(readFileSync(join(ROOT, courseDir, 'course.json'), 'utf8'));
    const bound = 8;
    shipped.legs.review.max_runs = bound;
    const scratch = mkdtempSync(join(tmpdir(), 'baton-review-legs-'));
    try {
      const agent = join(scratch, 'agent.sh');
      writeFileSync(agent, '#!/bin/sh\necho changes\n', { mode: 0o755 });
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(settings), agent_command: agent }));
      writeFileSync(courseFile, JSON.stringify(shipped));
      const snapshot = { sha: commitAll(root) };
      const omitted = structuredClone(shipped);
      delete omitted.legs.review.max_runs;
      writeFileSync(courseFile, JSON.stringify(omitted));
      const withoutLimit = { sha: commitAll(root) };
      const ctx = { ticket: { id: 'A-1' }, checkout: root, snapshot };
      const changes = { reached: 'reviewed', next: 'fix', verdict: 'changes' };
      const adjudicate = { ...changes, suspend: true, next: 'adjudicate' };
      for (const [name, repo] of [['scaffolded', root], ['checked-in', ROOT]] as const) {
        for (const leg of readdirSync(join(repo, courseDir, 'legs')).filter((f) => f.endsWith('.mjs'))) {
          expect(readFileSync(join(repo, courseDir, 'legs', leg), 'utf8'), `${name} ${leg}`).not.toMatch(/\b(?:max_runs\s*:|DEFAULT_CREATE_PR_REVIEW_ROUNDS\s*=)\s*\d/);
        }
        const file = join(scratch, `${name}.mjs`);
        // B-598: the committed bundles may lag a ticket PR; run the stub this checkout builds.
        if (name === 'checked-in') await writeStub(builtIn('create-pr')!, 'review', file);
        else copyFileSync(join(repo, courseDir, 'legs', 'review.mjs'), file);
        const stub = await load(file);
        expect(await stub.run({ ...ctx, run: 3 }), name).toEqual(changes);
        expect(await stub.run({ ...ctx, run: bound - 1 }), name).toEqual(changes);
        expect(await stub.run({ ...ctx, run: bound }), name).toEqual(adjudicate);
        await expect(stub.run({ ...ctx, snapshot: withoutLimit, run: 3 }), name).rejects.toThrow(`${courseDir}/course.json omits legs.review.max_runs`);
        for (const graph of [shipped, graphOf(shipped)]) {
          expect(await stub.run({ ...ctx, sourced_course: true, snapshot: withoutLimit, graph, run: 3 }), name).toEqual(changes);
          expect(await stub.run({ ...ctx, sourced_course: true, snapshot: withoutLimit, graph, run: 8 }), name).toEqual(adjudicate);
        }
      }
    } finally {
      writeFileSync(courseFile, before);
      writeFileSync(settingsFile, settings);
      commitAll(root);
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  it.each([
    { round: 3, limit: 8, dirtyLimit: 3, next: 'fix' },
    { round: 8, limit: 8, dirtyLimit: 9, next: 'adjudicate' },
    { round: 3, limit: null, dirtyLimit: 8, next: null },
  ])('sync reads the committed review limit ($limit, round $round) (S-BTN-43, B-395, B-428)', async ({ round, limit, dirtyLimit, next }) => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-review-snapshot-'));
    try {
      const checkout = join(dir, 'home');
      gitInit(checkout);
      const agent = join(dir, 'agent.sh');
      writeFileSync(agent, '#!/bin/sh\necho changes\n', { mode: 0o755 });
      await initMain(['--own', '--agent-command', agent], { root: checkout, log: () => {} });
      const courseDir = join(checkout, '.baton', 'courses', 'create-pr');
      const courseFile = join(courseDir, 'course.json');
      const defaultsFile = join(courseDir, 'review-defaults.json');
      const graph = JSON.parse(readFileSync(courseFile, 'utf8'));
      delete graph.legs.review.max_runs;
      if (limit != null) graph.legs.review.max_runs = limit;
      writeFileSync(courseFile, JSON.stringify(graph));
      expect(existsSync(defaultsFile)).toBe(false);
      // Even a committed legacy limit must not rescue a course that omits its own.
      if (limit == null) writeFileSync(defaultsFile, JSON.stringify({ rounds: 5 }));
      writeFileSync(join(checkout, 'tickets', 'A-1.md'), '---\nid: A-1\ntitle: Test review routing\nstatus: available\n---\n');
      const sha = commitAll(checkout);
      graph.legs.review.max_runs = dirtyLimit;
      writeFileSync(courseFile, JSON.stringify(graph));

      const url = 'https://github.com/o/home/pull/1';
      const pushes = Array.from({ length: round }, (_, i) => 20 * i);
      const reviews = pushes.map((at, i) => ({ author: 'reviewer', state: 'CHANGES_REQUESTED', submittedAt: at + 10, url: `${url}#issuecomment-${i + 1}` }));
      const facts = join(dir, 'facts.json');
      writeFileSync(facts, JSON.stringify([{ number: 1, head: 'claude/A-1-test', state: 'open', pushedAt: pushes.at(-1), pushes, checks: [], reviews, url }]));
      const legs = reviews.toReversed().map((r) => ({ ticket: 'A-1', leg: 'review', reached: 'reviewed', evidence: r.url }));
      const posted: unknown[] = [];
      const transport: Transport = async (req) => {
        const path = new URL(req.url).pathname;
        if (path.endsWith('/observation')) return Response.json({ sha: null, observation: 1, legs });
        if (path.endsWith('/head')) return Response.json({ sha: null });
        posted.push(await req.json());
        return Response.json({ outcome: 'accepted' });
      };
      const sync = () => syncMain({ root: checkout, url: 'https://baton.test', factsFile: facts, token: 'test', transport, log: () => {} });
      if (limit === null) {
        await expect(sync()).rejects.toThrow(`.baton/courses/create-pr/course.json at ${sha} omits legs.review.max_runs`);
        expect(posted).toEqual([]);
        return;
      }
      expect(await sync()).toBe(0);
      const stub = await load(join(courseDir, 'legs', 'review.mjs'));
      const routed = await stub.run({ ticket: { id: 'A-1' }, checkout, snapshot: { sha }, run: round });
      expect(routed).toEqual({ ...(next === 'adjudicate' ? { suspend: true } : {}), reached: 'reviewed', next, verdict: 'changes' });
      expect(posted).toMatchObject([{
        sha,
        registry: [{ course: { legs: { review: { max_runs: limit } } } }],
        stations: { 'A-1': { station: routed.reached, next_leg: routed.next } },
      }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('sync, signed review and comparison replay agree on graph-only updates (S-BTN-43, S-BTN-219, S-BTN-48, B-324)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-signed-review-'));
    const scratch = mkdtempSync(join(tmpdir(), 'baton-signed-fixtures-'));
    try {
      gitInit(dir);
      const git = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
      const key = join(scratch, 'owner');
      execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key]);
      const public_key = readFileSync(`${key}.pub`, 'utf8').trim();
      const fingerprint = execFileSync('ssh-keygen', ['-lf', `${key}.pub`], { encoding: 'utf8' }).split(' ')[1];
      const sign = (message: string) => {
        git('add', '-A');
        git('-c', 'gpg.format=ssh', '-c', `user.signingkey=${key}`, 'commit', '-S', '-qm', message);
        return git('rev-parse', 'HEAD');
      };
      const agent = join(scratch, 'agent.sh');
      writeFileSync(agent, '#!/bin/sh\necho changes\n', { mode: 0o755 });
      await initMain(['--own', '--agent-command', agent], { root: dir, log: () => {} });
      const settingsFile = join(dir, '.baton', 'baton.json');
      const settings = JSON.parse(readFileSync(settingsFile, 'utf8'));
      delete settings.courses[0].source;
      writeFileSync(settingsFile, JSON.stringify(settings));
      const courseDir = join('.baton', 'courses', 'create-pr');
      const courseFile = join(dir, courseDir, 'course.json');
      const graph = JSON.parse(readFileSync(courseFile, 'utf8'));
      const original = sign('scaffold');
      graph.legs.review.max_runs = 8;
      writeFileSync(courseFile, JSON.stringify(graph));
      const updated = sign('change only the graph');
      const facts = join(scratch, 'facts.json');
      writeFileSync(facts, '[]');
      const posted: Record<string, any>[] = [];
      const transport: Transport = async (req) => {
        const path = new URL(req.url).pathname;
        if (path.endsWith('/observation')) return Response.json({ sha: null, observation: 1, signing_keys: [{ public_key, fingerprint }], require_signed_control: true });
        if (path.endsWith('/head')) return Response.json({ sha: null });
        posted.push(await req.json() as Record<string, unknown>);
        return Response.json({ outcome: 'accepted' });
      };
      expect(await syncMain({ root: dir, url: 'https://baton.test', factsFile: facts, token: 'test', transport, log: () => {} })).toBe(0);
      expect(posted[0]).toMatchObject({
        registry: [{ course: { legs: { review: { max_runs: 8 } } } }],
        control: { groups: { course: { read: original, key: fingerprint } } },
      });
      const stub = await load(join(dir, courseDir, 'legs', 'review.mjs'));
      const ctx = { ticket: { id: 'A-1' }, checkout: dir, snapshot: { sha: updated }, signed_control: { course: posted[0].control.groups.course.read } };
      expect(await stub.run({ ...ctx, run: 3 })).toMatchObject({ next: 'fix' });
      expect(await stub.run({ ...ctx, run: 8 })).toMatchObject({ suspend: true, next: 'adjudicate' });

      git('update-ref', 'refs/baton/test/default', updated);
      const bearer = join(scratch, 'replay.key');
      writeFileSync(bearer, `bak_${'0'.repeat(16)}_${'0'.repeat(64)}`);
      const report = join(scratch, 'report.json');
      const code = await replayMain(['test:A-1', 'review', '-i', bearer, '--home', dir, '--report', report, '--against', updated], {
        transport: async () => Response.json({ default_branch: 'main', runs: [{ run: 3, claim: 1, started_at: 1, snapshot_sha: original, course: 'create-pr', inputs: [] }] }),
        log: () => {},
      });
      expect(code).toBe(0);
      expect(JSON.parse(readFileSync(report, 'utf8'))).toMatchObject({
        checked_out_at: original,
        ran: { ok: true, result: { suspend: true, next: 'adjudicate' } },
        against: { same: false, ran: { ok: true, result: { next: 'fix' } } },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(scratch, { recursive: true, force: true });
    }
  }, 120_000);

  it('the stub runs BATON_AGENT_COMMAND — what baton run --harness chose — when the snapshot’s settings name no agent_command; the settings win; neither names the fix (B-83)', async () => {
    const agent = join(root, 'agent.sh');
    writeFileSync(agent, '#!/bin/sh\necho "$1 $2 $3" > "$(dirname "$0")/agent.args"\n');
    chmodSync(agent, 0o755);
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    const fix = join(root, '.baton', 'courses', 'create-pr', 'legs', 'fix.mjs');
    const args = join(root, 'agent.args');
    try {
      // The settings name no agent_command: the environment's command runs the leg.
      const noCommand = { ...JSON.parse(before) } as { agent_command?: string };
      delete noCommand.agent_command;
      writeFileSync(settingsFile, JSON.stringify(noCommand));
      const snapshot = { sha: commitAll(root) };
      process.env.BATON_AGENT_COMMAND = agent;
      try {
        expect(await (await load(fix)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot })).toEqual({ reached: 'fixed', next: 'review', suspend: true });
        expect(readFileSync(args, 'utf8').trim()).toBe(`A-1 fix ${root}`);
      } finally {
        delete process.env.BATON_AGENT_COMMAND;
      }
      // The snapshot's own naming is authoritative: an environment command that would fail
      // never runs, because the settings' command does.
      writeFileSync(args, '');
      writeFileSync(settingsFile, JSON.stringify({ ...noCommand, agent_command: agent }));
      const named = { sha: commitAll(root) };
      process.env.BATON_AGENT_COMMAND = '/nonexistent-baton-agent';
      try {
        expect(await (await load(fix)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot: named })).toEqual({ reached: 'fixed', next: 'review', suspend: true });
        expect(readFileSync(args, 'utf8').trim()).toBe(`A-1 fix ${root}`);
      } finally {
        delete process.env.BATON_AGENT_COMMAND;
      }
      // Neither names one: the leg fails saying how to name one.
      writeFileSync(settingsFile, JSON.stringify(noCommand));
      const none = { sha: commitAll(root) };
      await expect((await load(fix)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot: none })).rejects.toThrow('names no agent_command');
      await expect((await load(fix)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot: none })).rejects.toThrow('baton repo init --agent opencode');
    } finally {
      writeFileSync(settingsFile, before);
      rmSync(args, { force: true });
      commitAll(root);
    }
  });

  it('the stub spawns its agent with no shell and never an open stdin pipe — the environment that hangs real harness CLIs (B-84)', async () => {
    // The hang itself, reproduced without the harness: execFile leaves the child's stdin an
    // open pipe the stub never writes and never closes — 'ignore' for fd 0 is not honoured —
    // and an agent that reads stdin blocks on it forever, zero output, the claim burning until
    // reap. That is B-84's `opencode run` hang (v2.1.2, macOS, the bun binary), root cause
    // found building this: the old stub's execFile(sh, -c) held the pipe open; the shell was
    // never the culprit, which is why `--standalone` changed nothing and only the manual
    // `< /dev/null` worked. A stdin reader under it, alone and through sh -c as the old stub
    // ran it, must not return:
    const never = <T>(p: Promise<T>, ms: number): Promise<T | 'hung'> =>
      Promise.race([p, new Promise<'hung'>((r) => setTimeout(() => r('hung'), ms))]);
    const hung: ReturnType<typeof execFile>[] = [];
    const open = (file: string, args: string[]): Promise<'hung' | 'returned'> => {
      const child = execFile(file, args, () => {});
      hung.push(child);
      return new Promise((resolve) => child.on('exit', () => resolve('returned'))); // the child's death alone must not settle it
    };
    try {
      expect(await never(open('cat', []), 2_000), 'execFile alone leaves stdin an open pipe: cat never ends').toBe('hung');
      expect(await never(open('sh', ['-c', 'cat']), 2_000), 'the old stub\'s own spawn, through sh -c, hangs the same').toBe('hung');
    } finally {
      for (const c of hung) c.kill('SIGKILL');
    }
    // The stub's own spawn, then: its agent runs with no sh between (the agent's parent is the
    // stub's node, not a shell), reads stdin to EOF at once (an open pipe would hang the cat in
    // the agent below — and with it the whole leg), and a quoted agent_command word arrives as
    // one argument beside the appended ticket, leg and checkout.
    const agent = join(root, 'stdin-agent.sh');
    writeFileSync(agent, [
      '#!/bin/sh',
      '{',
      '  echo "parent=$(ps -o comm= -p $PPID)"',
      '  echo "argc=$#"',
      '  i=1; for a in "$@"; do echo "arg$i=$a"; i=$((i+1)); done',
      "  echo \"stdin-bytes=$(cat | wc -c | tr -d ' ')\"",
      '} > "$(dirname "$0")/stdin.facts"',
      'echo done',
      '',
    ].join('\n'));
    chmodSync(agent, 0o755);
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    const implement = join(root, '.baton', 'courses', 'create-pr', 'legs', 'implement.mjs');
    const guard = <T>(p: Promise<T>): Promise<T> =>
      Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('the stub never returned — its agent hung, on an open stdin pipe?')), 20_000))]);
    // B-81: the stub verifies its PR on the forge before returning pr-open, so the run below
    // needs a gh answering an open PR on a branch the pattern maps to B-1 — the same scripted
    // gh the verification's own test uses; the spawn facts it reads are the agent's, not gh's.
    const fakeBin = mkdtempSync(join(tmpdir(), 'baton-fakegh-'));
    writeFileSync(join(fakeBin, 'gh'), '#!/bin/sh\ncat "$(dirname "$0")/answer"\n');
    writeFileSync(join(fakeBin, 'answer'), JSON.stringify([{ number: 4, head: { ref: 'claude/B-1-kit', sha: '0123456789abcdef0123456789abcdef01234567', repo: { id: 1 } }, base: { ref: 'main', repo: { id: 1 } } }]));
    chmodSync(join(fakeBin, 'gh'), 0o755);
    const path = process.env.PATH;
    process.env.PATH = `${fakeBin}:${path}`;
    try {
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: `${agent} --flag 'quoted arg'` }));
      const snapshot = { sha: commitAll(root) };
      expect(await guard((await load(implement)).run({ ticket: { id: 'B-1' }, checkout: root, snapshot }))).toEqual({ reached: 'pr-open', next: 'run-tests' });
      const facts = readFileSync(join(root, 'stdin.facts'), 'utf8');
      expect(facts).toContain('argc=5');
      expect(facts).toContain(`arg1=--flag\narg2=quoted arg\narg3=B-1\narg4=implement\narg5=${root}\n`);
      expect(facts).toContain('stdin-bytes=0'); // read to EOF, instantly: stdin was not an open pipe
      const parent = /parent=(.*)/.exec(facts)?.[1]?.trim() ?? '';
      expect(parent, 'no shell stands between the stub and its agent').not.toMatch(/^(\/usr\/bin\/|\/bin\/)?(ba|da|z)?sh\d?$/);
    } finally {
      process.env.PATH = path;
      rmSync(fakeBin, { recursive: true, force: true });
      writeFileSync(settingsFile, before);
      rmSync(join(root, 'stdin.facts'), { force: true });
      rmSync(agent, { force: true });
      commitAll(root);
    }
  }, 60_000);

  it('a release stops the agent at once: the stub TERMs it on ctx.signal and the leg rejects as stopped, inside the immediate-stop window (B-227)', async () => {
    const agent = join(root, 'slow-agent.sh');
    writeFileSync(agent, '#!/bin/sh\nsleep 60\necho done\n');
    chmodSync(agent, 0o755);
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    const implement = join(root, '.baton', 'courses', 'create-pr', 'legs', 'implement.mjs');
    try {
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: agent }));
      const snapshot = { sha: commitAll(root) };
      const stop = new AbortController();
      const started = Date.now();
      const leg = (await load(implement)).run({ ticket: { id: 'B-1' }, checkout: root, snapshot, signal: stop.signal });
      setTimeout(() => stop.abort('release'), 500);
      await expect(leg).rejects.toThrow('the agent was stopped: release');
      expect(Date.now() - started).toBeLessThan(10_000);
    } finally {
      writeFileSync(settingsFile, before);
      rmSync(agent, { force: true });
      commitAll(root);
    }
  }, 30_000);

  // B-108 — the stub concludes for an agent that will not exit or never ends. The owner's
  // numbers (idle 15 minutes across every activity signal, ceiling 5 hours) are pinned below;
  // every test here shrinks them in the scaffold's own copy of the stub, exactly the way a
  // course raises or lowers them in its.
  /** The signals a quiet agent is concluded on: B-407's process tree joins them where /proc is read. */
  const QUIET = ['stdout', 'wrapper-log', ...(existsSync('/proc/self/stat') ? ['processes'] : [])];
  /** One stub file's bounds, shrunk; the returned closure restores the file's text. */
  const shrinkBounds = (file: string, idle: number, ceiling: number): (() => void) => {
    const before = readFileSync(file, 'utf8');
    writeFileSync(file, before.replace(/(AGENT_IDLE_MS = )[\d.e]+/, `$1${idle}`).replace(/(LEG_CEILING_MS = )[\d.e]+/, `$1${ceiling}`));
    return () => writeFileSync(file, before);
  };
  /** Whether the pid a stubborn agent parked in `file` is gone — the conclusion's kill. */
  const agentGone = async (file: string): Promise<boolean> => {
    const pid = Number(readFileSync(file, 'utf8').trim());
    for (let i = 0; i < 400; i++) {
      try {
        process.kill(pid, 0);
      } catch {
        return true;
      }
      await new Promise((r) => setTimeout(r, 10));
    }
    return false;
  };

  it('the stubs carry the owner’s bounds — 15 minutes of idle across every signal, 5 hours of ceiling — as their named constants (B-108)', () => {
    for (const leg of ['implement', 'review', 'fix', 'adjudicate', 'merge']) {
      const stub = stubSourceOf(root, 'create-pr', leg);
      expect(Number(new RegExp(`AGENT_IDLE_MS = ([\\d.e]+)`).exec(stub)?.[1]), leg).toBe(900_000);
      expect(Number(new RegExp(`LEG_CEILING_MS = ([\\d.e]+)`).exec(stub)?.[1]), leg).toBe(18_000_000);
      expect(stub).toContain('quiet_signals');
      expect(stub).toContain('agent_concluded_absolute');
    }
  });

  it('the stub concludes an agent gone quiet on every signal past the idle bound — killed, its received stdout its output, the cause with the quiet signals recorded (B-108)', async () => {
    const agent = join(root, 'never-exits.sh');
    writeFileSync(agent, '#!/bin/sh\necho "gate green, pushing"\necho $$ > "$(dirname "$0")/agent.pid"\nfor i in 1 2 3 4 5 6 7 8; do sleep 5; done\n');
    chmodSync(agent, 0o755);
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    const fix = join(root, '.baton', 'courses', 'create-pr', 'legs', 'fix.mjs');
    const restore = shrinkBounds(fix, 1000, 60_000);
    try {
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: agent }));
      const snapshot = { sha: commitAll(root) };
      const started = Date.now();
      expect(await (await load(fix)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot })).toEqual({
        reached: 'fixed', next: 'review', suspend: true,
        conclusion: { cause: 'agent_concluded_idle', idle_ms: 1000, quiet_signals: QUIET },
      });
      // Minutes, not the five hours of the B-86 incident — and no server change anywhere.
      expect(Date.now() - started).toBeLessThan(15_000);
      expect(await agentGone(join(root, 'agent.pid')), 'the conclusion SIGKILLs the agent: the stub is its parent').toBe(true);
    } finally {
      restore();
      writeFileSync(settingsFile, before);
      rmSync(join(root, 'agent.pid'), { force: true });
      rmSync(agent, { force: true });
      commitAll(root);
    }
  }, 60_000);

  it('an agent silent on stdout but live in its harness store is never concluded on idle — the db was the true signal that night (B-108)', async () => {
    // The command names the harness, so the stub watches its store — no session id, keyed by
    // the checkout. The fake opencode prints nothing on stdout the whole run (the trap: an
    // idle stream is not an idle agent) and keeps writing its session store.
    const bin = mkdtempSync(join(tmpdir(), 'baton-b108-bin-'));
    const data = mkdtempSync(join(tmpdir(), 'baton-b108-data-'));
    const agent = join(bin, 'opencode');
    writeFileSync(agent, [
      '#!/bin/sh',
      'echo $$ > "$XDG_DATA_HOME/agent.pid"',
      'mkdir -p "$XDG_DATA_HOME/opencode"',
      ': >> "$XDG_DATA_HOME/opencode/opencode.db-wal"',
      'for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 43 44 45 46 47 48 49 50 51 52 53 54 55 56 57 58 59 60; do',
      '  printf "session write %s\\n" "$(date +%s)" >> "$XDG_DATA_HOME/opencode/opencode.db-wal"',
      '  sleep 0.15',
      'done',
      '',
    ].join('\n'));
    chmodSync(agent, 0o755);
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    const fix = join(root, '.baton', 'courses', 'create-pr', 'legs', 'fix.mjs');
    const restore = shrinkBounds(fix, 800, 60_000);
    const path = process.env.PATH;
    const dataHome = process.env.XDG_DATA_HOME;
    process.env.XDG_DATA_HOME = data;
    process.env.PATH = `${bin}:${path}`;
    try {
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: 'opencode' }));
      const snapshot = { sha: commitAll(root) };
      const stop = new AbortController();
      const started = Date.now();
      const leg = (await load(fix)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot, signal: stop.signal });
      // Three times the idle bound: a stdout-only reader would have concluded at 0.8 s.
      setTimeout(() => stop.abort('release'), 2_600);
      await expect(leg, 'the live store vetoes the idle conclusion, however quiet stdout is').rejects.toThrow('the agent was stopped: release');
      expect(Date.now() - started).toBeGreaterThanOrEqual(2_400);
      expect(readFileSync(join(data, 'opencode', 'opencode.db-wal'), 'utf8')).toContain('session write');
    } finally {
      restore();
      if (dataHome == null) delete process.env.XDG_DATA_HOME;
      else process.env.XDG_DATA_HOME = dataHome;
      if (path == null) delete process.env.PATH;
      else process.env.PATH = path;
      writeFileSync(settingsFile, before);
      rmSync(bin, { recursive: true, force: true });
      rmSync(data, { recursive: true, force: true });
      commitAll(root);
    }
  }, 60_000);

  it.each(['wide store', 'punctuated checkout', 'long checkout', 'symlinked checkout', 'explicit project key'])('S-BTN-337: Claude Code is live on store writes alone (%s, B-375)', async (mode) => {
    const dir = mkdtempSync(join(realpathSync(tmpdir()), 'baton-b375-'));
    const checkout = join(dir, mode === 'long checkout' ? 'a'.repeat(210) : mode === 'punctuated checkout' ? 'a_b.c d' : 'home');
    const launchPath = mode === 'symlinked checkout' ? join(dir, 'alias') : checkout;
    const projects = join(dir, 'config', 'projects');
    const key = checkout.replace(/[^a-zA-Z0-9]/g, '-');
    const override = mode === 'explicit project key' ? 'explicit_project.key' : undefined;
    const project = join(projects, override ?? (mode === 'long checkout' ? `${key.slice(0, 200)}-binaryhash` : key));
    const agent = join(dir, 'claude');
    const fix = join(root, '.baton', 'courses', 'create-pr', 'legs', 'fix.mjs');
    const restore = shrinkBounds(fix, 800, 8_000);
    const configDir = process.env.CLAUDE_CONFIG_DIR;
    const projectDirName = process.env.CLAUDE_CODE_PROJECT_DIR_NAME;
    process.env.CLAUDE_CONFIG_DIR = dirname(projects);
    if (override == null) delete process.env.CLAUDE_CODE_PROJECT_DIR_NAME;
    else process.env.CLAUDE_CODE_PROJECT_DIR_NAME = override;
    try {
      // Only the store can keep this agent alive, regardless of procfs or sampling jitter.
      writeFileSync(fix, readFileSync(fix, 'utf8').replace(/CPU_ACTIVE_SHARE = [\d.]+/, 'CPU_ACTIVE_SHARE = 1e9'));
      if (mode === 'wide store') {
        mkdirSync(project, { recursive: true });
        for (let i = 0; i < 600; i++) writeFileSync(join(project, `${i}.jsonl`), '');
      }
      // Pick the actual listing's last entry, not a filename assumed to sort last.
      const session = mode === 'wide store' ? readdirSync(project).at(-1)! : 'session.jsonl';
      const agentProject = mode === 'symlinked checkout'
        ? "join(process.env.CLAUDE_CONFIG_DIR, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'))"
        : mode === 'explicit project key'
          ? "join(process.env.CLAUDE_CONFIG_DIR, 'projects', process.env.CLAUDE_CODE_PROJECT_DIR_NAME)"
          : JSON.stringify(project);
      writeFileSync(agent, `#!${process.execPath}
const { appendFileSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');
const project = ${agentProject};
mkdirSync(project, { recursive: true });
let n = 0;
const timer = setInterval(() => {
  appendFileSync(join(project, ${JSON.stringify(session)}), 'write\\n');
  if (++n === 20) clearInterval(timer);
}, 100);
`, { mode: 0o755 });
      gitInit(checkout);
      if (launchPath !== checkout) symlinkSync(checkout, launchPath, 'dir');
      mkdirSync(join(checkout, '.baton'), { recursive: true });
      writeFileSync(join(checkout, '.baton', 'baton.json'), JSON.stringify({ agent_command: `${JSON.stringify(agent)} -p --model sonnet` }));
      const snapshot = { sha: commitAll(checkout) };
      if (mode === 'long checkout') expect(builtinAgentActivityPaths(agent, checkout)).toEqual([]);
      expect(await (await load(fix)).run({ ticket: { id: 'A-1' }, checkout: launchPath, snapshot })).toEqual({ reached: 'fixed', next: 'review', suspend: true });
      expect(readFileSync(join(project, session), 'utf8')).toBe('write\n'.repeat(20));
      if (mode === 'long checkout') {
        const second = join(projects, `${key.slice(0, 200)}-otherhash`);
        mkdirSync(second);
        mkdirSync(join(projects, `${key.slice(0, 200)}unrelated`));
        expect(builtinAgentActivityPaths(agent, checkout).sort()).toEqual([project, second].sort());
      }
    } finally {
      restore();
      if (configDir == null) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = configDir;
      if (projectDirName == null) delete process.env.CLAUDE_CODE_PROJECT_DIR_NAME;
      else process.env.CLAUDE_CODE_PROJECT_DIR_NAME = projectDirName;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it.skipIf(!existsSync('/proc/self/stat'))('S-BTN-337: a tool the agent runs keeps the wait up while it works — silent on stdout, the store and the log, but burning CPU under the agent (B-407)', async () => {
    // The 2026-11-28 shape: a fix agent's tool call ran the test suite with its output sent to a
    // file, and the stub concluded it idle mid-suite. Here a grandchild of the stub spins, silent.
    const agent = join(root, 'busy-tool.sh');
    const spinner = join(root, 'spinner.pid');
    writeFileSync(agent, `#!/bin/sh\n${JSON.stringify(process.execPath)} -e 'for (;;) {}' &\necho $! > ${JSON.stringify(spinner)}\nwait\n`);
    chmodSync(agent, 0o755);
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    const fix = join(root, '.baton', 'courses', 'create-pr', 'legs', 'fix.mjs');
    const restore = shrinkBounds(fix, 800, 60_000);
    try {
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: agent }));
      const snapshot = { sha: commitAll(root) };
      const stop = new AbortController();
      const started = Date.now();
      const leg = (await load(fix)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot, signal: stop.signal });
      // Three times the idle bound: without the process tree, every signal reads quiet at 0.8 s.
      setTimeout(() => stop.abort('release'), 2_600);
      await expect(leg, 'the working process tree vetoes the idle conclusion').rejects.toThrow('the agent was stopped: release');
      expect(Date.now() - started).toBeGreaterThanOrEqual(2_400);
    } finally {
      try { process.kill(Number(readFileSync(spinner, 'utf8').trim()), 'SIGKILL'); } catch { /* gone */ }
      restore();
      writeFileSync(settingsFile, before);
      for (const f of [agent, spinner]) rmSync(f, { force: true });
      commitAll(root);
    }
  }, 60_000);

  it('S-BTN-337: treeCpuMs sums a process and its descendants, own and reaped CPU, and is null with no /proc to read (B-407)', () => {
    const proc = mkdtempSync(join(tmpdir(), 'baton-b407-proc-'));
    try {
      // pid 10 → 11 → 12, and 20 a stranger; the command names carry spaces and parentheses.
      const stat = (pid: number, comm: string, ppid: number, ut: number, st: number, cut: number, cst: number) => {
        mkdirSync(join(proc, String(pid)));
        writeFileSync(join(proc, String(pid), 'stat'), `${pid} (${comm}) S ${ppid} 1 1 0 -1 0 0 0 0 0 ${ut} ${st} ${cut} ${cst} 20 0 1 0\n`);
      };
      stat(10, 'sh', 1, 1, 1, 0, 0);
      stat(11, 'node (tests) x', 10, 300, 50, 40, 10);
      stat(12, 'vitest', 11, 100, 0, 0, 0);
      stat(20, 'other', 1, 9999, 0, 0, 0);
      mkdirSync(join(proc, 'self'));
      expect(treeCpuMs(10, proc)).toBe(5020);
      expect(treeCpuMs(12, proc)).toBe(1000);
      expect(treeCpuMs(99, proc), 'a pid not running is not a tree').toBeNull();
      expect(treeCpuMs(undefined, proc)).toBeNull();
      expect(treeCpuMs(10, join(proc, 'missing'))).toBeNull();
    } finally {
      rmSync(proc, { recursive: true, force: true });
    }
  });

  it('a wrapper’s log keeps the wait up when the stub cannot see the pipe — its mtime is streamed activity (B-108)', async () => {
    // The wrapper swallows the agent's stdout into .baton/logs/<ticket>-<leg>.log and keeps the
    // log moving on its own cadence: the stub's stdout is silent the whole run, and only the
    // log's mtime says the leg is alive.
    const agent = join(root, 'silent-agent.sh');
    writeFileSync(agent, '#!/bin/sh\nfor i in 1 2 3 4 5 6 7 8; do sleep 5; done\n');
    const wrapper = join(root, 'log-wrapper.sh');
    writeFileSync(wrapper, [
      '#!/bin/sh',
      'command_line="$*"',
      'while [ $# -gt 3 ]; do shift; done',
      'ticket="$1"; leg="$2"; checkout="$3"',
      'mkdir -p "$checkout/.baton/logs"',
      'log="$checkout/.baton/logs/${ticket}-${leg}.log"',
      'i=0; while [ $i -lt 40 ]; do printf "wrapper tick %s\\n" "$(date +%s)" >> "$log"; i=$((i + 1)); sleep 0.2; done &',
      '$command_line >> "$log" 2>&1',
      '',
    ].join('\n'));
    chmodSync(agent, 0o755);
    chmodSync(wrapper, 0o755);
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    const fix = join(root, '.baton', 'courses', 'create-pr', 'legs', 'fix.mjs');
    const restore = shrinkBounds(fix, 800, 60_000);
    const envWrapper = process.env.BATON_AGENT_WRAPPER;
    try {
      delete process.env.BATON_AGENT_WRAPPER;
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: agent, agent_wrapper: wrapper }));
      const snapshot = { sha: commitAll(root) };
      const stop = new AbortController();
      const started = Date.now();
      const leg = (await load(fix)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot, signal: stop.signal });
      setTimeout(() => stop.abort('release'), 2_600);
      await expect(leg, 'the log\'s moving mtime vetoes the idle conclusion').rejects.toThrow('the agent was stopped: release');
      expect(Date.now() - started).toBeGreaterThanOrEqual(2_400);
      expect(readFileSync(join(root, '.baton', 'logs', 'A-1-fix.log'), 'utf8')).toContain('wrapper tick');
    } finally {
      restore();
      if (envWrapper == null) delete process.env.BATON_AGENT_WRAPPER;
      else process.env.BATON_AGENT_WRAPPER = envWrapper;
      writeFileSync(settingsFile, before);
      for (const f of ['silent-agent.sh', 'log-wrapper.sh']) rmSync(join(root, f), { force: true });
      rmSync(join(root, '.baton', 'logs'), { recursive: true, force: true });
      commitAll(root);
    }
  }, 60_000);

  it('an agent printing at a slow cadence is never concluded on idle, however long it runs (B-108)', async () => {
    const agent = join(root, 'slow-cadence.sh');
    writeFileSync(agent, '#!/bin/sh\nfor i in 1 2 3 4 5 6 7 8 9 10; do echo "tick $(date +%s)"; sleep 0.4; done\n');
    chmodSync(agent, 0o755);
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    const fix = join(root, '.baton', 'courses', 'create-pr', 'legs', 'fix.mjs');
    const restore = shrinkBounds(fix, 900, 60_000);
    try {
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: agent }));
      const snapshot = { sha: commitAll(root) };
      const stop = new AbortController();
      const started = Date.now();
      const leg = (await load(fix)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot, signal: stop.signal });
      setTimeout(() => stop.abort('release'), 3_000);
      await expect(leg, 'each line refreshes the stdout signal; the bound never sees silence').rejects.toThrow('the agent was stopped: release');
      expect(Date.now() - started).toBeGreaterThanOrEqual(2_800);
    } finally {
      restore();
      writeFileSync(settingsFile, before);
      rmSync(agent, { force: true });
      commitAll(root);
    }
  }, 60_000);

  it('a chatty agent that never converges ends at the leg’s ceiling, recorded agent_concluded_absolute, its received output judged by the same checks (B-108)', async () => {
    // It printed its verdict and kept working — never idle, so only the ceiling ends it, and
    // the review reads the verdict out of the output it received by the same last-line scan.
    const agent = join(root, 'never-converges.sh');
    writeFileSync(agent, '#!/bin/sh\necho changes\nfor i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30; do echo "still working $(date +%s)"; sleep 0.1; done\n');
    chmodSync(agent, 0o755);
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    const review = join(root, '.baton', 'courses', 'create-pr', 'legs', 'review.mjs');
    const restore = shrinkBounds(review, 800, 2_200);
    try {
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: agent }));
      const snapshot = { sha: commitAll(root) };
      const started = Date.now();
      expect(await (await load(review)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot })).toEqual({
        reached: 'reviewed', next: 'fix', verdict: 'changes',
        conclusion: { cause: 'agent_concluded_absolute', ceiling_ms: 2_200 },
      });
      expect(Date.now() - started).toBeLessThan(15_000);
    } finally {
      restore();
      writeFileSync(settingsFile, before);
      rmSync(agent, { force: true });
      commitAll(root);
    }
  }, 60_000);

  it.each([false, true])('S-BTN-337: the ceiling drains a queued answer (inherited pipes: %s, B-375)', async (inherited) => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-b375-drain-'));
    const agent = join(dir, 'agent.mjs');
    const send = join(dir, 'send');
    const queued = join(dir, 'queued');
    const release = join(dir, 'release');
    const closed = join(dir, 'closed');
    const descendant = `const { existsSync, writeFileSync } = require('node:fs');
const limit = Date.now() + 5000;
const timer = setInterval(() => {
  if (Date.now() < limit && !existsSync(${JSON.stringify(release)})) return;
  clearInterval(timer);
  writeFileSync(${JSON.stringify(closed)}, 'closing');
}, 10);`;
    writeFileSync(agent, `import { spawn } from 'node:child_process';
import { existsSync, writeFileSync, writeSync } from 'node:fs';
${inherited ? `spawn(process.execPath, ['-e', ${JSON.stringify(descendant)}], { stdio: 'inherit' }).unref();` : ''}
writeSync(1, 'changes\\n');
let sent = false;
const timer = setInterval(() => {
  if (sent || !existsSync(${JSON.stringify(send)})) return;
  sent = true;
  writeSync(1, 'the final verdict\\napprove\\n');
  writeFileSync(${JSON.stringify(queued)}, 'queued');
}, 5);
setTimeout(() => clearInterval(timer), 5000);
`);
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    const review = join(root, '.baton', 'courses', 'create-pr', 'legs', 'review.mjs');
    const restore = shrinkBounds(review, 1_000, 750);
    const kill = ChildProcess.prototype.kill;
    const pause = new Int32Array(new SharedArrayBuffer(4));
    const hook = vi.spyOn(ChildProcess.prototype, 'kill').mockImplementation(function (this: ChildProcess, signal) {
      if (signal === 'SIGKILL' && this.spawnargs.includes(agent)) {
        // Put bytes on the real pipe before SIGKILL, without letting the stub read them yet.
        writeFileSync(send, 'send');
        const until = Date.now() + 1_500;
        while (!existsSync(queued) && Date.now() < until) Atomics.wait(pause, 0, 0, 5);
      }
      return kill.call(this, signal);
    });
    try {
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: `${JSON.stringify(process.execPath)} ${JSON.stringify(agent)}` }));
      const snapshot = { sha: commitAll(root) };
      expect(await (await load(review)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot })).toEqual({
        reached: 'reviewed', next: 'run-tests', verdict: 'approve',
        conclusion: { cause: 'agent_concluded_absolute', ceiling_ms: 750 },
      });
      expect(existsSync(queued)).toBe(true);
      expect(existsSync(closed), 'conclusion does not wait for inherited pipes to close').toBe(false);
    } finally {
      hook.mockRestore();
      if (inherited && existsSync(queued)) {
        writeFileSync(release, 'release');
        await vi.waitFor(() => expect(existsSync(closed)).toBe(true), { timeout: 5000 });
      }
      restore();
      writeFileSync(settingsFile, before);
      rmSync(dir, { recursive: true, force: true });
      commitAll(root);
    }
  }, 30_000);

  it('the ask-leg contract over concluded output: the last received line is the answer, or the leg fails naming what it read (B-108)', async () => {
    const quiet = join(root, 'answered-then-quiet.sh');
    const quietAgent = '#!/bin/sh\necho "reviewed the round"\necho approve\nfor i in 1 2 3 4 5 6 7 8; do sleep 5; done\n';
    const noAnswer = join(root, 'prose-then-quiet.sh');
    const noAnswerAgent = '#!/bin/sh\necho "the verdict is coming"\nfor i in 1 2 3 4 5 6 7 8; do sleep 5; done\n';
    writeFileSync(quiet, quietAgent);
    writeFileSync(noAnswer, noAnswerAgent);
    chmodSync(quiet, 0o755);
    chmodSync(noAnswer, 0o755);
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    const review = join(root, '.baton', 'courses', 'create-pr', 'legs', 'review.mjs');
    const restore = shrinkBounds(review, 900, 60_000);
    try {
      // An answer the received text still ends with (backwards past nothing): the round stands.
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: quiet }));
      const snapshot = { sha: commitAll(root) };
      expect(await (await load(review)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot })).toEqual({
        reached: 'reviewed', next: 'run-tests', verdict: 'approve',
        conclusion: { cause: 'agent_concluded_idle', idle_ms: 900, quiet_signals: QUIET },
      });
      // No line the reader would take: the concluded leg fails as any failed attempt would,
      // naming the last line it received.
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: noAnswer }));
      const none = { sha: commitAll(root) };
      await expect((await load(review)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot: none }))
        .rejects.toThrow(/the review agent printed no verdict [^\n]*\| the verdict is coming$/);
    } finally {
      restore();
      writeFileSync(settingsFile, before);
      for (const f of [quiet, noAnswer]) rmSync(f, { force: true });
      commitAll(root);
    }
  }, 60_000);

  it('the B-86 shape replayed end to end: the work done, the PR open, every signal quiet — the stub concludes and the forge verify still gates pr-open (B-108)', async () => {
    const agent = join(root, 'b-86.sh');
    writeFileSync(agent, [
      '#!/bin/sh',
      '# the incident\'s shape: everything a finished leg does, then no exit',
      'echo "baton: pushed and opened the PR"',
      'echo "ticket record written"',
      'echo $$ > "$(dirname "$0")/agent.pid"',
      'for i in 1 2 3 4 5 6 7 8; do sleep 5; done',
      '',
    ].join('\n'));
    chmodSync(agent, 0o755);
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    const implement = join(root, '.baton', 'courses', 'create-pr', 'legs', 'implement.mjs');
    const restore = shrinkBounds(implement, 1_000, 60_000);
    // B-81: the stub verifies its PR on the forge before returning pr-open — the same scripted
    // gh the spawn-contract test uses; the conclusion changes nothing about the gate.
    const fakeBin = mkdtempSync(join(tmpdir(), 'baton-fakegh-'));
    writeFileSync(join(fakeBin, 'gh'), '#!/bin/sh\ncat "$(dirname "$0")/answer"\n');
    writeFileSync(join(fakeBin, 'answer'), JSON.stringify([{ number: 7, head: { ref: 'claude/B-1-b108', sha: '0123456789abcdef0123456789abcdef01234567', repo: { id: 1 } }, base: { ref: 'main', repo: { id: 1 } } }]));
    chmodSync(join(fakeBin, 'gh'), 0o755);
    const path = process.env.PATH;
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    process.env.PATH = `${fakeBin}:${path}`;
    try {
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: agent }));
      const snapshot = { sha: commitAll(root) };
      const started = Date.now();
      expect(await (await load(implement)).run({ ticket: { id: 'B-1' }, checkout: root, snapshot })).toEqual({
        reached: 'pr-open', next: 'run-tests',
        conclusion: { cause: 'agent_concluded_idle', idle_ms: 1_000, quiet_signals: QUIET },
      });
      expect(Date.now() - started).toBeLessThan(15_000);
      expect(await agentGone(join(root, 'agent.pid'))).toBe(true);
      // The one line an operator reads when a leg ends this way, on the stub's own stderr.
      expect(err.mock.calls.map((c) => String(c[0])).join('')).toContain('the agent agent_concluded_idle');
    } finally {
      err.mockRestore();
      process.env.PATH = path;
      restore();
      writeFileSync(settingsFile, before);
      rmSync(fakeBin, { recursive: true, force: true });
      rmSync(join(root, 'agent.pid'), { force: true });
      rmSync(agent, { force: true });
      commitAll(root);
    }
  }, 60_000);

  it.each(['implement', 'fix'])('%s: a joinable run survives idle, but stops on release or the hard ceiling without using partial output (S-BTN-222)', async (leg) => {
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    const stub = join(root, '.baton', 'courses', 'create-pr', 'legs', `${leg}.mjs`);
    const restore = shrinkBounds(stub, 500, 2_500);
    const pidFile = join(root, 'asking.pid');
    const agent = join(root, 'asking.mjs');
    writeFileSync(agent, `import { writeFileSync } from 'node:fs';
console.log('work pushed, awaiting owner');
writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
setInterval(() => {}, 60_000);
`);
    try {
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: `"${process.execPath}" "${agent}"` }));
      const snapshot = { sha: commitAll(root) };
      const run = (await load(stub)).run;
      const ctx = { ticket: { id: 'B-1' }, checkout: root, snapshot, can_interact: true };
      const abort = new AbortController();
      // Release well after the idle cutoff, but before the ceiling. A stub that incorrectly
      // takes the quiet path would settle before the release, not with the release reason.
      const release = setTimeout(() => abort.abort('leg-timeout'), 1_250);
      try {
        await expect(run({ ...ctx, signal: abort.signal })).rejects.toThrow('the agent was stopped: leg-timeout');
      } finally {
        clearTimeout(release);
      }
      expect(await agentGone(pidFile)).toBe(true);
      rmSync(pidFile);
      await expect(run(ctx)).rejects.toThrow('the agent was stopped: the leg reached its hard ceiling');
      expect(await agentGone(pidFile)).toBe(true);
    } finally {
      restore();
      writeFileSync(settingsFile, before);
      rmSync(agent, { force: true });
      rmSync(pidFile, { force: true });
      commitAll(root);
    }
  }, 30_000);

  it('a joinable run fails at the ceiling even when a descendant holds the exited wrapper’s pipes (S-BTN-222)', async () => {
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    const stub = join(root, '.baton', 'courses', 'create-pr', 'legs', 'implement.mjs');
    const restore = shrinkBounds(stub, 500, 1_500);
    const wrapper = join(root, 'pipe-wrapper.mjs');
    const release = join(root, 'pipe-release');
    const closed = join(root, 'pipe-closing');
    const pidFile = join(root, 'pipe-wrapper.pid');
    const descendant = `
import { existsSync, writeFileSync } from 'node:fs';
const limit = Date.now() + 5000;
const watch = setInterval(() => {
  if (Date.now() < limit && !existsSync(${JSON.stringify(release)})) return;
  clearInterval(watch);
  writeFileSync(${JSON.stringify(closed)}, 'closing');
}, 25);`;
    writeFileSync(wrapper, `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
spawn(process.execPath, ['--input-type=module', '-e', ${JSON.stringify(descendant)}], { stdio: 'inherit' }).unref();
writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
`);
    try {
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: `"${process.execPath}" "${wrapper}"` }));
      const snapshot = { sha: commitAll(root) };
      const run = (await load(stub)).run;
      await expect(run({ ticket: { id: 'B-1' }, checkout: root, snapshot, can_interact: true }))
        .rejects.toThrow('the agent was stopped: the leg reached its hard ceiling');
      expect(await agentGone(pidFile)).toBe(true);
      expect(existsSync(closed), 'failure does not wait for inherited pipes to close').toBe(false);
    } finally {
      if (existsSync(pidFile)) {
        writeFileSync(release, 'release');
        await vi.waitFor(() => expect(existsSync(closed)).toBe(true), { timeout: 5000 });
      }
      restore();
      writeFileSync(settingsFile, before);
      for (const file of [wrapper, release, closed, pidFile]) rmSync(file, { force: true });
      commitAll(root);
    }
  }, 30_000);

  it('the stub prepends the agent_wrapper — the host’s BATON_AGENT_WRAPPER over the file — and the example wrapper passes the answer through with a byte-identical log (B-95)', async () => {
    // A wrapper sees the whole leg command as its arguments. Here it hands them to a reporter
    // (a node script, so nothing in a shell re-splits them), then runs the agent as its own
    // contract says and answers as the agent does.
    const wrapper = join(root, 'wrapper.sh');
    writeFileSync(join(root, 'report.mjs'), "import { writeFileSync } from 'node:fs';\nwriteFileSync(new URL('wrapper.args', import.meta.url), process.argv.slice(2).map((a, i) => `arg${i + 1}=${a}`).join('\\n') + '\\n');\n");
    writeFileSync(wrapper, [
      '#!/bin/sh',
      `"${process.execPath}" "$(dirname "$0")/report.mjs" "$@"`,
      'echo "from the host wrapper" >> "$(dirname "$0")/wrapper.ran"',
      // Its own flags end where the agent's argv begins: `--its-flag <value>`, or nothing.
      '[ "$1" = --its-flag ] && shift 2',
      'exec "$@"',
      '',
    ].join('\n'));
    chmodSync(wrapper, 0o755);
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    const review = join(root, '.baton', 'courses', 'create-pr', 'legs', 'review.mjs');
    let unsetRemote: (() => void) | null = null;
    let fakeGh: string | null = null;
    const path = process.env.PATH;
    // A forge token sends the forge client to the REST API instead of the fake gh: a runner's
    // leg sandbox has one, so the test unsets it and restores it after.
    const tokens = { GH_TOKEN: process.env.GH_TOKEN, GITHUB_TOKEN: process.env.GITHUB_TOKEN };
    try {
      delete process.env.GH_TOKEN;
      delete process.env.GITHUB_TOKEN;
      delete process.env.BATON_AGENT_WRAPPER;
      // B-81: the stub verifies its PR on the forge before returning, so the review needs a gh
      // answering an open PR on a branch the pattern maps to A-1.
      execFileSync('git', ['-C', root, 'remote', 'add', 'origin', 'https://github.com/o/r.git'], { stdio: 'ignore' });
      const fakeBin = mkdtempSync(join(tmpdir(), 'baton-fakegh-'));
      fakeGh = fakeBin;
      writeFileSync(join(fakeBin, 'gh'), '#!/bin/sh\ncat "$(dirname "$0")/answer"\n');
      writeFileSync(join(fakeBin, 'answer'), JSON.stringify([{ number: 5, head: { ref: 'claude/A-1-wrapper', sha: '0123456789abcdef0123456789abcdef01234567', repo: { id: 1 } }, base: { ref: 'main', repo: { id: 1 } } }]));
      chmodSync(join(fakeBin, 'gh'), 0o755);
      process.env.PATH = `${fakeBin}:${path}`;
      unsetRemote = () => execFileSync('git', ['-C', root, 'remote', 'remove', 'origin'], { stdio: 'ignore' });
      // Unset, today's argv: the agent alone, its own words, the ticket, the leg and the checkout.
      // B-434: the review names the open PR head it reviewed (the fake gh's PR #5).
      const reviewedHeads = [{ pr: 'https://github.com/o/r/pull/5', head: '0123456789abcdef0123456789abcdef01234567' }];
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: "/bin/sh -c 'echo approve'" }));
      let snapshot = { sha: commitAll(root) };
      expect(await (await load(review)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot })).toEqual({ reached: 'reviewed', next: 'run-tests', verdict: 'approve', reviewedHeads });
      expect(existsSync(join(root, 'wrapper.ran'))).toBe(false);
      // With the setting: the wrapper's words go in front, split as sh would — quotes carry, so a
      // word holding a space arrives whole.
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: "/bin/sh -c 'echo approve'", agent_wrapper: `'${wrapper}'` }));
      snapshot = { sha: commitAll(root) };
      expect(await (await load(review)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot })).toEqual({ reached: 'reviewed', next: 'run-tests', verdict: 'approve', reviewedHeads });
      expect(readFileSync(join(root, 'wrapper.args'), 'utf8')).toBe(`arg1=/bin/sh\narg2=-c\narg3=echo approve\narg4=A-1\narg5=review\narg6=${root}\n`);
      // A wrapper's own arguments, quoted as sh would carry them, come before the agent's words.
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: "/bin/sh -c 'echo approve'", agent_wrapper: `${wrapper} --its-flag 'its arg'` }));
      snapshot = { sha: commitAll(root) };
      expect(await (await load(review)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot })).toEqual({ reached: 'reviewed', next: 'run-tests', verdict: 'approve', reviewedHeads });
      expect(readFileSync(join(root, 'wrapper.args'), 'utf8')).toBe(`arg1=--its-flag\narg2=its arg\narg3=/bin/sh\narg4=-c\narg5=echo approve\narg6=A-1\narg7=review\narg8=${root}\n`);
      // The host's environment wins over the file, and is read from the host, not the snapshot.
      const hostWrapper = join(root, 'host-wrapper.sh');
      writeFileSync(hostWrapper, '#!/bin/sh\necho "from the host wrapper" >> "$(dirname "$0")/host.ran"\nexec "$@"\n');
      chmodSync(hostWrapper, 0o755);
      process.env.BATON_AGENT_WRAPPER = hostWrapper;
      expect(await (await load(review)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot })).toEqual({ reached: 'reviewed', next: 'run-tests', verdict: 'approve', reviewedHeads });
      expect(readFileSync(join(root, 'host.ran'), 'utf8')).toBe('from the host wrapper\n');
      // The example init ships: named as the wrapper, it logs the agent's stdout byte for byte —
      // the answer line last, intact — and hands the same stdout on.
      const example = join(root, '.baton', 'leg-wrapper.example');
      chmodSync(example, 0o755);
      delete process.env.BATON_AGENT_WRAPPER;
      const [bin, ...args] = splitWords(selectHarness('opencode')!.agentCommand);
      expect(bin).toBe('opencode');
      const agent = join(root, 'noisy-agent.sh');
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: [agent, ...args].map((arg) => JSON.stringify(arg)).join(' '), agent_wrapper: example }));
      writeFileSync(agent, `#!/bin/sh\nshift ${args.length}\necho "working on $1"\nprintf 'last line, with a trailing space \\n'\necho changes\n`);
      chmodSync(join(root, 'noisy-agent.sh'), 0o755);
      snapshot = { sha: commitAll(root) };
      expect(await (await load(review)).run({ ticket: { id: 'B-2' }, checkout: root, snapshot })).toEqual({ reached: 'reviewed', next: 'fix', verdict: 'changes' });
      expect(readFileSync(join(root, '.baton', 'logs', 'B-2-review.log'), 'utf8')).toBe('working on B-2\nlast line, with a trailing space \nchanges\n');
      // A file wrapper that is not a command fails the leg naming the setting.
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: 'echo approve', agent_wrapper: '  ' }));
      const blank = { sha: commitAll(root) };
      await expect((await load(review)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot: blank })).rejects.toThrow("agent_wrapper is not a command");
    } finally {
      if (path == null) delete process.env.PATH;
      else process.env.PATH = path;
      for (const [k, v] of Object.entries(tokens)) if (v == null) delete process.env[k]; else process.env[k] = v;
      unsetRemote?.();
      if (fakeGh) rmSync(fakeGh, { recursive: true, force: true });
      // A host's wrapper is the host's: this process's environment is never left saying so.
      delete process.env.BATON_AGENT_WRAPPER;
      writeFileSync(settingsFile, before);
      for (const f of ['wrapper.sh', 'report.mjs', 'wrapper.args', 'wrapper.ran', 'host-wrapper.sh', 'host.ran', 'noisy-agent.sh']) rmSync(join(root, f), { force: true });
      rmSync(join(root, '.baton', 'logs'), { recursive: true, force: true });
      rmSync(join(root, '.baton', 'leg-wrapper.example'), { force: true });
      commitAll(root);
    }
  }, 60_000);

  it('the stub mirrors the agent\'s two streams to its stderr under BATON_VERBOSE, and keeps the agent\'s last stderr line in a failure (2026-10-24)', async () => {
    const agent = join(root, 'noisy.sh');
    writeFileSync(agent, '#!/bin/sh\necho "line one"\necho "to stderr" >&2\necho "line two"\necho done\n');
    chmodSync(agent, 0o755);
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    const fix = join(root, '.baton', 'courses', 'create-pr', 'legs', 'fix.mjs');
    const wrote: string[] = [];
    const err = vi.spyOn(process.stderr, 'write').mockImplementation((c) => { wrote.push(String(c)); return true; });
    try {
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: agent }));
      const snapshot = { sha: commitAll(root) };
      process.env.BATON_VERBOSE = '1';
      try {
        expect(await (await load(fix)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot })).toEqual({ reached: 'fixed', next: 'review', suspend: true });
        expect(wrote.join('')).toContain('agent_command: ' + agent);
        expect(wrote.join('')).toContain('line one\n');
        expect(wrote.join('')).toContain('to stderr\n');
      } finally {
        delete process.env.BATON_VERBOSE;
      }
      // Without the flag the streams are silent; the answer protocol is untouched either way.
      wrote.length = 0;
      expect(await (await load(fix)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot })).toEqual({ reached: 'fixed', next: 'review', suspend: true });
      expect(wrote.join('')).not.toContain('line one');
      // A failing agent's last stderr line names why it died.
      writeFileSync(agent, '#!/bin/sh\necho "boom: no quota left" >&2\nexit 3\n');
      const failedCtx = { ticket: { id: 'A-1' }, checkout: root, snapshot: { sha: commitAll(root) } };
      const readFailure = () => execFileSync(process.execPath, ['--input-type=module', '-e', `
        const { run } = await import(${JSON.stringify(pathToFileURL(fix).href)});
        try { await run(${JSON.stringify(failedCtx)}); }
        catch (error) { process.stdout.write(error.message); }
      `], { encoding: 'utf8', env: { PATH: process.env.PATH } });
      const diagnostic = readFailure();
      expect(diagnostic).toMatch(/exited with code 3; last stderr:\n {2}boom: no quota left\n/);
      expect(failureDetail(diagnostic, [])).toBe('the agent exited with code 3');
      writeFileSync(agent, '#!/bin/sh\necho working\necho "No fix written."\nexit 3\n');
      expect(failureDetail(readFailure(), [])).toBe('the agent exited with code 3 | No fix written.');
    } finally {
      err.mockRestore();
      writeFileSync(settingsFile, before);
      rmSync(agent, { force: true });
      commitAll(root);
    }
  });

  it('the stub hands the agent its instructions in a temp file it removes; deleted instructions run with none; any other failure — the temp dir, the probe — stops the leg', async () => {
    const agent = join(root, 'agent.sh');
    writeFileSync(agent, '#!/bin/sh\necho "$BATON_INSTRUCTIONS" > "$(dirname "$0")/agent.instr"\ntest -z "$BATON_INSTRUCTIONS" || head -1 "$BATON_INSTRUCTIONS" >> "$(dirname "$0")/agent.instr"\n');
    chmodSync(agent, 0o755);
    const settingsFile = join(root, '.baton', 'baton.json');
    const instructions = join(root, '.baton', 'courses', 'create-pr', 'legs', 'fix.md');
    const before = readFileSync(settingsFile, 'utf8');
    const text = readFileSync(instructions, 'utf8');
    const fix = join(root, '.baton', 'courses', 'create-pr', 'legs', 'fix.mjs');
    const tmp = process.env.TMPDIR;
    try {
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: agent }));
      let snapshot = { sha: commitAll(root) };
      await (await load(fix)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot });
      const [file, title] = readFileSync(join(root, 'agent.instr'), 'utf8').trim().split('\n');
      expect(title).toMatch(/^# create-pr · fix — /);
      expect(existsSync(file)).toBe(false); // removed once the agent finished
      // A temp directory that cannot be made fails the leg rather than run it without instructions.
      process.env.TMPDIR = join(root, 'no-such-dir');
      await expect((await load(fix)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot })).rejects.toThrow(/ENOENT/);
      if (tmp == null) delete process.env.TMPDIR;
      else process.env.TMPDIR = tmp;
      // The probe itself failing — not the path missing — stops the leg too.
      const fakeBin = mkdtempSync(join(tmpdir(), 'baton-fakegit-'));
      const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
      writeFileSync(join(fakeBin, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = ls-tree ] && exit 128; done\nexec ${realGit} "$@"\n`);
      chmodSync(join(fakeBin, 'git'), 0o755);
      const path = process.env.PATH;
      process.env.PATH = `${fakeBin}:${path}`;
      try {
        await expect((await load(fix)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot })).rejects.toThrow(/ls-tree/);
      } finally {
        process.env.PATH = path;
        rmSync(fakeBin, { recursive: true, force: true });
      }
      // The repository deleted the instructions: the agent runs with none.
      rmSync(instructions);
      snapshot = { sha: commitAll(root) };
      await (await load(fix)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot });
      expect(readFileSync(join(root, 'agent.instr'), 'utf8').trim()).toBe('');
    } finally {
      if (tmp == null) delete process.env.TMPDIR;
      else process.env.TMPDIR = tmp;
      writeFileSync(settingsFile, before);
      writeFileSync(instructions, text);
      rmSync(join(root, 'agent.instr'), { force: true });
      commitAll(root);
    }
  });

  it('re-running init keeps the repository’s files and rewrites only the workflow (the pin); --force overwrites the course, never the rest of baton.json', () => {
    const settingsFile = join(root, '.baton', 'baton.json');
    const stub = join(root, '.baton', 'courses', 'create-pr', 'legs', 'merge.mjs');
    const settings = readFileSync(settingsFile, 'utf8');
    const stubText = readFileSync(stub, 'utf8');
    try {
      writeFileSync(settingsFile, settings.replace('"repos": {}', '"repos": { "docs": "o/docs" }'));
      writeFileSync(stub, `${stubText}\n// edited by hand\n`);
      const workflowFile = join(root, '.github', 'workflows', 'baton-sync.yml');
      writeFileSync(workflowFile, 'an older pin\n');
      expect(baton(root, 'repo', 'init')).toContain('kept .baton/baton.json');
      expect(readFileSync(settingsFile, 'utf8')).toContain('"docs": "o/docs"');
      expect(readFileSync(stub, 'utf8')).toContain('// edited by hand');
      expect(readFileSync(workflowFile, 'utf8')).toContain(`ref: ${SELF.sha}`);
      // --force rewrites the course's files and its own entry; the repository's settings stay.
      const edited = JSON.parse(readFileSync(settingsFile, 'utf8'));
      writeFileSync(settingsFile, JSON.stringify({ ...edited, agent_command: 'my-agent', courses: [{ ...edited.courses[0], version: 9 }, { id: 'bug-report', version: 1 }] }));
      baton(root, 'repo', 'init', '--own', '--pin', PIN, '--force');
      const forced = JSON.parse(readFileSync(settingsFile, 'utf8'));
      expect(forced).toMatchObject({ repos: { docs: 'o/docs' }, agent_command: 'my-agent', default_course: 'create-pr' });
      expect(forced.courses.map((c: { id: string; version: number }) => [c.id, c.version])).toEqual([['create-pr', undefined], ['bug-report', 1]]);
      expect(readFileSync(stub, 'utf8')).not.toContain('// edited by hand');
    } finally {
      writeFileSync(settingsFile, settings);
      baton(root, 'repo', 'init', '--own', '--pin', PIN, '--force');
      commitAll(root);
    }
  }, 120_000);

  it('--eject tickets writes a standalone source that answers what the default answers, and edits take', async () => {
    baton(root, 'repo', 'init', '--eject', 'tickets');
    writeFileSync(join(root, 'tickets', 'a.md'), '---\nid: A-1\ntitle: A\norder: 2\n---\n');
    execFileSync('mkdir', ['-p', join(root, 'tickets', 'archive')]);
    // A done ticket archived in a subdirectory still closes its dependents' dependency.
    writeFileSync(join(root, 'tickets', 'archive', 'b.md'), '---\nid: B-1\nstatus: done\n---\n');
    const ctx = { root, settings: { items: 'tickets', default_course: 'create-pr' } };
    const files = ['README.md', 'a.md', 'archive/b.md'].map((f) => ({ path: f, text: readFileSync(join(root, 'tickets', f), 'utf8') }));
    const ejected = await load(join(root, '.baton', 'tickets.mjs'));
    const out = await ejected.default.tickets(ctx);
    // The ejected source answers what the default answers, versions included (B-183: each
    // ticket's version is its file's blob id at the commit).
    expect(out).toEqual(stampMarkdownVersions(root, ticketsMarkdown(files, ctx.settings), ctx.settings.items));
    expect(out.closed).toEqual([{ id: 'B-1', as: 'done' }]);
    // Nothing is committed yet: a ticket whose file the commit does not hold carries NO version
    // field — a present-but-empty one fails §12.3's grammar and the whole post with it (review
    // round 1); it is posted with no version and the row stores ''.
    expect(out.tickets.every((t: { version?: string }) => t.version === undefined)).toBe(true);
    expect(ejected.default.versions).toBe('pinned');
    expect(await ejected.default.read('A-1', { version: 'f'.repeat(40), checkout: root })).toEqual({ version: 'f'.repeat(40), ticket: null });
    // A second eject would overwrite edits: refused without --force.
    expect(() => baton(root, 'repo', 'init', '--eject', 'tickets')).toThrow();
    baton(root, 'repo', 'init', '--eject', 'tickets', '--force');
    const text = readFileSync(join(root, '.baton', 'tickets.mjs'), 'utf8');
    expect([...text.matchAll(/^import .* from ["']([^"']+)["']/gm)].every((m) => m[1].startsWith('node:'))).toBe(true);
  }, 120_000);

  it('--eject stations writes a standalone function returning {stations, markers, course_data}, the default’s answer — for a course that names no source', async () => {
    const settingsFile = join(root, '.baton', 'baton.json');
    // A sourced course is placed by its source's function: ejecting it is refused (B-33).
    const settings = JSON.parse(readFileSync(settingsFile, 'utf8'));
    writeFileSync(settingsFile, JSON.stringify({ ...settings, courses: settings.courses.map(({ source: _source, ...c }: { source?: string }) => c) }, null, 2));
    baton(root, 'repo', 'init', '--eject', 'stations');
    const tickets = ticketsMarkdown([{ path: 'a.md', text: '---\nid: A-1\n---\n' }]).tickets;
    const facts: PrFact[] = [{ number: 1, head: 'claude/A-1-x', state: 'open', pushedAt: 1, checks: [], reviews: [] }];
    const ctx = { tickets, facts, closed: new Set<string>(), done: new Set<string>(), branchPatterns: ['claude/{ticket}-*'] };
    const ejected = await load(join(root, '.baton', 'courses', 'create-pr', 'sync.mjs'));
    const out = await ejected.default.stations(ctx);
    expect(out).toEqual(stationsPr(ctx));
    expect(out.stations['A-1']).toMatchObject({ station: 'pr-open', next_leg: 'review' });
    expect(() => baton(root, 'repo', 'init', '--eject', 'nope')).toThrow();
  }, 120_000);
});

describe('prClose', () => {
  /** A bare origin with one commit, and a clone of it — a close's marker is pushed to the
   *  default branch the sync reads (B-96 review round 1), so it needs a remote to push to. */
  const withOrigin = (): { root: string; bare: string; dir: string } => {
    const root = mkdtempSync(join(tmpdir(), 'baton-close-'));
    const bare = join(root, 'origin.git');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
    const seed = join(root, 'seed');
    execFileSync('git', ['clone', '-q', bare, seed], { stdio: 'ignore' });
    const g = (...a: string[]) => execFileSync('git', ['-C', seed, ...a], { encoding: 'utf8', stdio: 'ignore' });
    g('config', 'user.email', 't@t');
    g('config', 'user.name', 't');
    mkdirSync(join(seed, '.baton'), { recursive: true });
    mkdirSync(join(seed, 'tickets'), { recursive: true });
    writeFileSync(join(seed, 'tickets', 'a-1.md'), '---\nid: A-1\ntitle: Specify the export format\ncourse: create-spec\n---\n\nWrite down what an export file must contain.\n\n## converse\n\nThe design conversation.\n\n## address\n\nThe findings answered.\n');
    g('add', '-A');
    g('commit', '--allow-empty', '-qm', 'base');
    g('push', '-q', 'origin', 'main');
    const dir = join(root, 'clone');
    execFileSync('git', ['clone', '-q', bare, dir], { stdio: 'ignore' });
    execFileSync('git', ['-C', dir, 'config', 'user.email', 't@t'], { stdio: 'ignore' });
    execFileSync('git', ['-C', dir, 'config', 'user.name', 't'], { stdio: 'ignore' });
    execFileSync('mkdir', ['-p', join(dir, '.baton')]);
    return { root, bare, dir };
  };

  it('a marker leg writes its line on the default branch, from a checkout left on a PR branch: HEAD and the tree untouched', async () => {
    const { root, bare, dir } = withOrigin();
    try {
      // The checkout is on a PR's branch, as a create-spec leg's often is — the branch the
      // conversation or an earlier implement left behind.
      execFileSync('git', ['-C', dir, 'checkout', '-q', '-b', 'claude/spec-A-1'], { stdio: 'ignore' });
      const headBefore = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
      const defaultBefore = execFileSync('git', ['-C', bare, 'rev-parse', 'main'], { encoding: 'utf8' }).trim();
      // The claim's id is repository-qualified; the close's commit names the ticket as its file does.
      const sha = await prClose({ checkout: dir, ticket: { id: 'docs:A-1', home: 'docs', path: 'tickets/a-1.md' }, leg: 'converse', claim: { nonce: 'n1' } }, { reached: 'requested', next: 'converse' });
      // The close's commit is on the default branch — what a sync reads — and HEAD never moved.
      expect(execFileSync('git', ['-C', bare, 'rev-parse', 'main'], { encoding: 'utf8' }).trim()).toBe(sha);
      expect(sha).not.toBe(defaultBefore);
      expect(execFileSync('git', ['-C', bare, 'show', 'main:tickets/a-1.md'], { encoding: 'utf8' })).toBe('---\nid: A-1\ntitle: Specify the export format\ncourse: create-spec\nstation: requested\nnext_leg: converse\nclaim: n1\n---\n\nWrite down what an export file must contain.\n\n## converse\n\nThe design conversation.\n\n## address\n\nThe findings answered.\n');
      expect(execFileSync('git', ['-C', bare, 'log', '-1', '--format=%s'], { encoding: 'utf8' })).toBe('baton:close A-1 converse\n');
      expect(execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()).toBe(headBefore);
      // The checkout's own working tree still carries no machine state: it read the default branch.
      expect(readFileSync(join(dir, 'tickets', 'a-1.md'), 'utf8')).not.toContain('station:');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('a marker close works from a LINKED WORKTREE, where .git is a file: the temp index is git’s own path (round 3)', async () => {
    const { root, bare, dir } = withOrigin();
    const wt = join(root, 'wt');
    try {
      // A linked worktree of the same repository: `dir` is a real clone; `wt` shares its git dir
      // through a .git FILE, so `<checkout>/.git/…` is ENOTDIR there.
      execFileSync('git', ['-C', dir, 'worktree', 'add', '-q', '-b', 'claude/wt-spec', wt], { stdio: 'ignore' });
      const sha = await prClose({ checkout: wt, ticket: { id: 'A-1', path: 'tickets/a-1.md' }, leg: 'converse', claim: { nonce: 'wt' } }, { reached: 'requested', next: 'converse' });
      expect(execFileSync('git', ['-C', bare, 'rev-parse', 'main'], { encoding: 'utf8' }).trim()).toBe(sha);
      expect(execFileSync('git', ['-C', bare, 'show', 'main:tickets/a-1.md'], { encoding: 'utf8' })).toContain('claim: wt');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('a marker close that races another push rewrites the line over the fresh default and keeps both', async () => {
    const { root, dir } = withOrigin();
    const second = join(root, 'second');
    try {
      execFileSync('git', ['clone', '-q', root + '/origin.git', second], { stdio: 'ignore' });
      // A fresh clone has no identity of its own: CI has none globally, and its commit must
      // succeed wherever this runs.
      execFileSync('git', ['-C', second, 'config', 'user.email', 't@t'], { stdio: 'ignore' });
      execFileSync('git', ['-C', second, 'config', 'user.name', 't'], { stdio: 'ignore' });
      // The other close lands between this one's fetch and its push: the first push is refused,
      // and the retry re-reads the default branch and appends over the line it found there.
      let refused = 0;
      const racing = (cmd: 'git' | 'gh', args: string[], cwd: string, opts?: { env?: Record<string, string>; input?: string }) => {
        // A push that would be refused once: the competing clone has already pushed.
        if (args[0] === 'push' && refused === 0) {
          refused++;
          execFileSync('git', ['-C', second, 'pull', '-q', '--rebase'], { stdio: 'ignore' });
          writeFileSync(join(second, 'tickets', 'z-9.md'), '---\nid: Z-9\ntitle: The other ticket\ncourse: create-spec\nstation: requested\nnext_leg: converse\nclaim: other\n---\n\n## converse\n\nIts conversation.\n');
          execFileSync('git', ['-C', second, 'add', 'tickets/z-9.md'], { stdio: 'ignore' });
          execFileSync('git', ['-C', second, 'commit', '-q', '--no-gpg-sign', '-m', 'baton:close Z-9 converse'], { stdio: 'ignore' });
          execFileSync('git', ['-C', second, 'push', '-q', 'origin', 'main'], { stdio: 'ignore' });
        }
        return execFileSync(cmd, args, {
          cwd, encoding: 'utf8',
          ...(opts?.input != null ? { input: opts.input } : { stdio: ['ignore', 'pipe', 'pipe'] }),
          ...(opts?.env ? { env: { ...process.env, ...opts.env } } : {}),
        }).trim();
      };
      await prClose({ checkout: dir, ticket: { id: 'A-1', path: 'tickets/a-1.md' }, leg: 'converse', claim: { nonce: 'mine' } }, { reached: 'requested', next: 'converse' }, racing);
      // Both tickets, each with its own state once: per-ticket files, and no duplicate from the retry.
      expect(execFileSync('git', ['-C', root + '/origin.git', 'show', 'main:tickets/a-1.md'], { encoding: 'utf8' })).toContain('claim: mine');
      expect(execFileSync('git', ['-C', root + '/origin.git', 'show', 'main:tickets/z-9.md'], { encoding: 'utf8' })).toContain('claim: other');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('a marker close whose push the remote declines fails the leg rather than returning an unpushed marker', async () => {
    const { root, dir } = withOrigin();
    try {
      execFileSync('git', ['-C', dir, 'remote', 'set-url', 'origin', join(root, 'nowhere.git')], { stdio: 'ignore' });
      await expect(prClose({ checkout: dir, ticket: { id: 'A-1', path: 'tickets/a-1.md' }, leg: 'converse' }, { reached: 'requested', next: 'converse' })).rejects.toThrow(/git (push|fetch)/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('an ordinary PR-course leg (implement) writes no marker and pushes nothing — its PR is its evidence', async () => {
    const { root, bare, dir } = withOrigin();
    try {
      const before = execFileSync('git', ['-C', bare, 'rev-parse', 'main'], { encoding: 'utf8' }).trim();
      const sha = await prClose({ checkout: dir, ticket: { id: 'docs:A-1', home: 'docs' }, leg: 'implement', claim: { nonce: 'n1' } }, { reached: 'pr-open', next: 'review' });
      // Its evidence is the head it ran on, unchanged: no baton: commit on the branch and none
      // on the default branch (round 1: a pushed marker here would move the head past the one
      // `verify: 'pr'` checked, a change no course asked for).
      expect(sha).toBe(execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim());
      expect(() => readFileSync(join(dir, '.baton', 'markers.jsonl'), 'utf8')).toThrow();
      expect(execFileSync('git', ['-C', bare, 'rev-parse', 'main'], { encoding: 'utf8' }).trim()).toBe(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('S-BTN-388: an ordinary PR close with outputs never calls the forge', async () => {
    const head = 'a'.repeat(40);
    const ctx = { checkout: '/co', ticket: { id: 'A-1' }, leg: 'implement', run_id: 'r_test', claim: { nonce: 'n1' } };
    const result = {
      reached: 'pr-open', pr: 'https://github.com/o/r/pull/7',
      outputs: [{ name: 'pr', schema: 'std:url@1', value: { url: 'https://github.com/o/r/pull/7' } }],
    };
    await expect(prClose(ctx, result, (cmd, args) => {
      expect([cmd, ...args]).toEqual(['git', 'rev-parse', 'HEAD']);
      return head;
    })).resolves.toBe(head);
  });

  it('the review writes the verdict line on the checkout branch’s PR and returns the comment’s URL; no verdict throws', async () => {
    const calls: { cmd: string; args: string[]; cwd: string }[] = [];
    const run: Exec = (cmd, args, cwd) => {
      calls.push({ cmd, args, cwd });
      if (cmd === 'git') return args[0] === 'remote' ? 'https://github.com/o/r.git' : 'work/A-1';
      if (args[3].includes('/pulls?')) return JSON.stringify([{ number: 7, head: { ref: 'work/A-1', sha: 'a'.repeat(40), repo: { id: 1 } }, base: { repo: { id: 1 } } }]);
      return JSON.stringify({ html_url: `https://github.com/o/${args[3].includes('/site/') ? 'site' : 'r'}/pull/7#issuecomment-1` });
    };
    const ctx = { checkout: '/co', ticket: { id: 'A-1' }, leg: 'review', run_id: 'r_test', claim: { nonce: 'n2' } };
    const outputs = [{ name: 'pr', schema: 'std:url@1', value: { url: 'https://github.com/o/r/pull/7' } }];
    expect(await prClose(ctx, { reached: 'reviewed', verdict: 'changes', outputs }, run)).toBe('https://github.com/o/r/pull/7#issuecomment-1');
    const [list, post] = calls.filter((c) => c.cmd === 'gh');
    expect(list.args).toEqual(['api', '--hostname', 'github.com', 'repos/o/r/pulls?state=open&head=o%3Awork%2FA-1&per_page=100&page=1']);
    expect(post.args.slice(0, 7)).toEqual(['api', '--hostname', 'github.com', 'repos/o/r/issues/7/comments', '-X', 'POST', '-f']);
    expect(post.args[7]).toBe(`body=${verdictLine('changes')}\nbaton: A-1 review, claim n2`);
    await expect(prClose(ctx, { reached: 'reviewed' }, run)).rejects.toThrow('no verdict');
    calls.length = 0;
    await prClose(ctx, { verdict: 'approve', pr: 'https://github.com/o/site/pull/7' }, run);
    expect(calls[0].args.slice(0, 4)).toEqual(['api', '--hostname', 'github.com', 'repos/o/site/issues/7/comments']);
    await expect(prClose(ctx, { verdict: 'approve', pr: 'o/site#7' }, run)).rejects.toThrow('named no PR URL to write on');
  });

  /** The comment body prClose posts for `leg`, as a review fact the station functions read. */
  const posted = async (leg: string, result: Record<string, unknown>, at: number) => {
    let body = '';
    const url = await prClose({ checkout: '/co', ticket: { id: 'A-1' }, leg }, { pr: 'https://github.com/o/r/pull/7', ...result }, (_cmd, args) => {
      body = args[7].slice('body='.length);
      return JSON.stringify({ html_url: `https://github.com/o/r/pull/7#issuecomment-${at}` });
    });
    return { author: 'baton', state: 'COMMENTED' as const, submittedAt: at, body, url: url ?? undefined };
  };

  it('adjudicate and conclude write the lines the station functions read; a missing adjudication throws', async () => {
    const changes = await posted('review', { verdict: 'changes' }, 10);
    const pr = (reviews: PrFact['reviews']): PrFact => ({ number: 7, head: 'claude/A-1-x', state: 'open', pushedAt: 1, pushes: [1, 20, 40], checks: ['success'], reviews });
    // create-pr: three rounds of changes spend the rounds. The adjudication line the close still
    // writes is no answer there (B-110 round 1, finding 3): a line on the forge is anyone's to
    // write, so the third round's blockers wait on the owner's answer through Baton.
    const rounds = [changes, await posted('review', { verdict: 'changes' }, 30), await posted('review', { verdict: 'changes' }, 50)];
    for (const answer of ['merge', 'owner'] as const) {
      const adjudicated = await posted('adjudicate', { adjudication: answer }, 60);
      expect(adjudicated.body.split('\n')[0]).toBe(`<!-- baton:adjudicated ${answer} -->`);
      const placed = stationsPr({ tickets: [ticketsMarkdown([{ path: 'tickets/a1.md', text: '---\nid: A-1\ntitle: A\n---\n' }]).tickets[0]], facts: [pr([...rounds, adjudicated])], closed: new Set(), graph: CREATE_PR_COURSE,
        baton: { legs: rounds.map((r) => ({ leg: 'review', ticket: 'A-1', evidence: r.url!, claim_nonce: 'fixture-claim', reached: 'reviewed' })) },
      }).stations['A-1'];
      expect(placed).toMatchObject({ station: 'reviewed', next: [{ leg: 'adjudicate', state: 'waiting', waiting_on: 'owner' }] });
    }
    await expect(prClose({ checkout: '/co', ticket: { id: 'A-1' }, leg: 'adjudicate' }, { adjudication: 'maybe' }, () => '')).rejects.toThrow('neither merge nor owner');
    // review-pr: the conclusion line after a changes verdict ends the ticket at `concluded`.
    const concluded = await posted('conclude', { reached: 'concluded' }, 30);
    expect(concluded.body.split('\n')[0]).toBe('<!-- baton:concluded -->');
    const ticket = ticketsMarkdown([{ path: 'tickets/r1.md', text: '---\nid: A-1\ntitle: R\ncourse: review-pr\nprs: [7]\n---\n' }]).tickets[0];
    expect(stationsReviewPr({ tickets: [ticket], facts: [{ ...pr([changes, concluded]), state: 'closed' }], closed: new Set() }).stations['A-1']).toMatchObject({ station: 'concluded', next: [] });
  });
});

describe('githubFacts (R-BTN-96’s GitHub adapter) against a recorded GitHub', () => {
  let dir: string;
  const calls: string[] = [];
  /** The fixture `serve` stubbed, and the fetch it stubbed: a reading through it is read twice. */
  let served: { routes: Record<string, unknown>; opts: { checksForbidden?: string[] }; fetch: unknown } | null = null;
  /** A recorded api.github.com (test/githubFake.ts): REST routes, and GraphQL's answers from them. */
  const serve = (routes: Record<string, unknown>, opts: { checksForbidden?: string[] } = {}) => {
    const fetch = githubFake(routes, calls, opts);
    served = { routes, opts, fetch };
    vi.stubGlobal('fetch', fetch);
  };
  /** B-517: a reading of a served fixture is read again over REST alone — as through a forge gate
   *  that admits no GraphQL — and gives the same facts. `calls` keeps the first reading's requests.
   *  Only a REST reading refused at its budget, which GraphQL kept inside, is spared the comparison. */
  const githubFacts: typeof readGithubFacts = async (...args) => {
    const fixture = served != null && globalThis.fetch === served.fetch ? served : null;
    const facts = await readGithubFacts(...args);
    if (fixture == null) return facts;
    vi.stubGlobal('fetch', githubFake(fixture.routes, [], { ...fixture.opts, graphql: false }));
    try {
      const rest = await readGithubFacts(args[0], () => {}, ...(args.slice(2) as [typeof args[2]]));
      expect(rest).toEqual(facts);
    } catch (e) {
      if (!String(e).includes('requests — refusing')) throw e;
    } finally {
      vi.stubGlobal('fetch', fixture.fetch);
    }
    return facts;
  };
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'baton-facts-'));
    gitInit(dir);
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://github.com/o/r.git']);
    process.env.GITHUB_TOKEN = 'ghs_facts0000000000000000000000000000'; // token-length: the sync masks it in errors (B-504)
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.GITHUB_TOKEN;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    calls.length = 0;
    served = null;
    vi.unstubAllEnvs();
  });
  const pr = (number: number, head: string, state: string, merged = false) => ({ number, head: { ref: head, sha: `s${number}`, repo: { id: 17 } }, base: { repo: { id: 17 } }, state, merged_at: merged ? '2026-10-01T00:00:00Z' : null, html_url: `https://github.com/o/r/pull/${number}` });
  const who = (author_association: string, body: string, at: string, login = 'x') => ({ user: { login }, author_association, body, created_at: at, updated_at: at, submitted_at: at, state: 'COMMENTED' });
  /** R-BTN-139: what the forge says `login` may do in `repo` — the read that decides a verdict's author. */
  const may = (repo: string, login: string, permission: string) => ({ [`/repos/${repo}/collaborators/${login}/permission`]: { permission } });

  it('uses GitHub ref activity, not the committer, to identify a current-head push (S-BTN-309)', async () => {
    const at = '2026-10-04T00:00:00Z';
    const ref = 'refs/heads/work/A-1';
    const pull = { ...pr(1, 'work/A-1', 'open'), user: { login: 'author' }, mergeable: false,
      head: { ref: 'work/A-1', sha: 's1', repo: { id: 1 } }, base: { ref: 'main', repo: { id: 1 } } };
    serve({
      '/repos/o/r': { default_branch: 'main' },
      '/repos/o/r/pulls?state=all': [pull],
      '/repos/o/r/commits/s1/check-runs': { check_runs: [] },
      '/repos/o/r/pulls/1/commits': [{ sha: 's1', committer: { login: 'not-the-pusher' }, commit: { committer: { date: '2026-10-01T00:00:00Z' } } }],
      '/repos/o/r/pulls/1/reviews': [],
      '/repos/o/r/issues/1/comments': [who('MEMBER', '<!-- baton:verdict approve -->', '2026-10-05T00:00:00Z')],
      [`/repos/o/r/activity?ref=${encodeURIComponent(ref)}&direction=desc`]: [{ ref, after: 's1', actor: { login: 'pushed-branch' }, timestamp: at, activity_type: 'push' }],
      ...may('o/r', 'x', 'write'), ...may('o/r', 'author', 'write'),
    });
    const [fact] = await githubFacts(dir, () => {}, () => true, [], { outside: { sha: null, observed_at: Date.parse('2026-10-06T00:00:00Z'),
      head_accepted_at: null, runner_pushers: ['runner'], positions: {}, verdict_refs: {}, claim_prs: {}, claim_shas: {}, merge_refs: {} } });
    expect(fact.headPush).toEqual({ actor: 'pushed-branch', at: Date.parse(at), changesWork: false });
    expect(fact.mergeability).toBe('conflict');
    expect(fact.pushedAt).toBe(Date.parse('2026-10-01T00:00:00Z'));
  });

  it('S-BTN-309: only unedited pusher comments and native review states drive decisions', async () => {
    const change = who('MEMBER', '<!-- baton:verdict changes -->', '2026-10-04T00:00:00Z');
    const edits = ['<!-- baton:verdict approve -->', '<!-- baton:adjudicated merge -->', '<!-- baton:concluded -->']
      .map((body) => ({ ...change, body, updated_at: '2026-10-05T00:00:00Z' }));
    serve({
      '/repos/o/r/pulls?state=all': [pr(1, 'claude/A-1-x', 'open')],
      '/repos/o/r/pulls/1/reviews': [change, { ...change, state: 'APPROVED' }],
      '/repos/o/r/issues/1/comments': [change, ...edits, { ...change, updated_at: undefined },
        { ...change, created_at: 'invalid', updated_at: 'invalid' }, { ...change, user: { login: 'outsider' } }],
      ...may('o/r', 'x', 'write'), ...may('o/r', 'outsider', 'read'),
    });
    const [fact] = await githubFacts(dir, () => {}, () => true);
    expect(fact.reviews.map((r) => [verdictOf(r), r.body])).toEqual([[null, ''], ['approve', ''], ['changes', change.body]]);
  });

  it('S-BTN-48: successive observations post beyond a full historical output prefix', () => {
    const confirmation = [{ type: 'std:git.evidence@1', ticket: 'A-1', value: {} }];
    const outputs = Array.from({ length: 101 }, (_, i) => ({ type: 'std:git.output@1', ticket: 'A-1', ref: `ref-${i}`, value: {} }));
    const first = syncAttestations([], confirmation, outputs, 1);
    const second = syncAttestations([], confirmation, outputs, 2);
    expect(first).toHaveLength(100);
    expect(first).not.toContain(outputs.at(-1));
    expect(second).toEqual([...confirmation, ...outputs.slice(99)]);
  });

  it('pages the PR list, reads detail only for PRs a live ticket owns — closed unmerged ones too — and keeps verdicts from people with a say', async () => {
    serve({
      '/repos/o/r/pulls?state=all': [[pr(1, 'claude/A-1-x', 'open'), pr(2, 'claude/Z-9-old', 'closed', true)], '/repos/o/r/pulls?state=all&page=2'],
      '/repos/o/r/pulls?state=all&page=2': [pr(3, 'claude/A-1-y', 'closed')],
      '/repos/o/r/commits/s1/check-runs': { check_runs: [{ conclusion: 'success' }, { conclusion: null }] },
      '/repos/o/r/pulls/1/commits': [{ commit: { committer: { date: '2026-10-02T00:00:00Z' } } }, { commit: { committer: { date: '2026-10-03T00:00:00Z' } } }],
      '/repos/o/r/pulls/1/reviews': [],
      '/repos/o/r/issues/1/comments': [who('NONE', '<!-- baton:verdict approve -->', '2026-10-04T00:00:00Z'), who('MEMBER', '<!-- baton:verdict changes -->', '2026-10-05T00:00:00Z')],
      '/repos/o/r/commits/s3/check-runs': { check_runs: [] },
      '/repos/o/r/pulls/3/commits': [],
      '/repos/o/r/pulls/3/reviews': [],
      '/repos/o/r/issues/3/comments': [who('MEMBER', '<!-- baton:concluded -->', '2026-10-06T00:00:00Z')],
      ...may('o/r', 'x', 'write'),
    });
    const facts = await githubFacts(dir, () => {}, (p) => p.head.startsWith('claude/A-1-'));
    expect(facts.map((f) => [f.number, f.state])).toEqual([[1, 'open'], [2, 'merged'], [3, 'closed']]);
    // The owned open PR: its checks, every commit's date, and the member's verdict alone.
    expect(facts[0]).toMatchObject({ checks: ['success', null], pushes: [Date.parse('2026-10-02T00:00:00Z'), Date.parse('2026-10-03T00:00:00Z')], pushedAt: Date.parse('2026-10-03T00:00:00Z') });
    expect(facts[0].reviews.map((r) => r.body)).toEqual(['<!-- baton:verdict changes -->']);
    // The closed unmerged PR a live ticket owns is read: review-pr concludes on it (R-BTN-131).
    expect(facts[2].reviews.map((r) => r.body)).toEqual(['<!-- baton:concluded -->']);
    // The unowned merged PR costs nothing beyond the list.
    // The author's permission is read once for both PRs; the NONE author's never (R-BTN-139).
    // B-517: both owned PRs' detail in one request of the shared document.
    expect(calls).toEqual(['/repos/o/r/pulls?state=all', '/repos/o/r/pulls?state=all&page=2', 'graphql o/r 1,3', '/repos/o/r/collaborators/x/permission']);
  });

  it('S-BTN-473: a check the arena ignores is in no fact, and its name is read only where a check holds or fails the PR', async () => {
    const checks = (n: number, ...runs: [string, string | null][]) => ({
      [`/repos/o/r/commits/s${n}/check-runs`]: { check_runs: runs.map(([name, conclusion]) => ({ name, conclusion })) },
      [`/repos/o/r/pulls/${n}/commits`]: [], [`/repos/o/r/pulls/${n}/reviews`]: [], [`/repos/o/r/issues/${n}/comments`]: [],
    });
    serve({
      '/repos/o/r/pulls?state=all': [1, 2, 3, 4, 5].map((n) => pr(n, `claude/A-1-${n}`, 'open')),
      ...checks(1, ['test', 'success'], ['review-gate', null]),
      ...checks(2, ['test', null], ['review-gate', 'failure']),
      ...checks(3, ['test', 'success'], ['lint', 'skipped']),
      ...checks(4, ['review-gate', null]),
      ...checks(5, ['test', 'failure'], ['Review-Gate', null]),
      [`/repos/o/r/commits/${'a'.repeat(40)}/check-runs`]: { check_runs: [{ name: 'test', conclusion: 'success' }, { name: 'review-gate', conclusion: null }] },
    });
    let headChecks: ((oid: string) => Promise<(string | null)[]>) | undefined;
    const facts = await githubFacts(dir, () => {}, () => true, [], { ignoredChecks: new Set(['review-gate']), homeChecks: (read) => { headChecks ??= read; } });
    expect(facts.map((f) => f.checks)).toEqual([['success'], [null], ['success', 'skipped'], [], ['failure', null]]);
    expect(calls).toEqual(['/repos/o/r/pulls?state=all', 'graphql o/r 1,2,3,4,5',
      '/repos/o/r/commits/s1/check-runs', '/repos/o/r/commits/s2/check-runs', '/repos/o/r/commits/s4/check-runs', '/repos/o/r/commits/s5/check-runs']);
    // The default branch's own checks, which a shared red waits for, are read the same way.
    expect(await headChecks!('a'.repeat(40))).toEqual(['success']);
    calls.length = 0;
    const all = await githubFacts(dir, () => {}, () => true);
    expect(all.map((f) => f.checks)).toEqual([['success', null], [null, 'failure'], ['success', 'skipped'], [null], ['failure', null]]);
    expect(calls).toEqual(['/repos/o/r/pulls?state=all', 'graphql o/r 1,2,3,4,5']);
  });

  it('reads each other repository a live ticket names, and only those, tagging every fact with its repository (B-29)', async () => {
    serve({
      '/repos/o/r/pulls?state=all': [],
      '/repos/o/site/pulls?state=all': [pr(7, 'claude/A-1-x', 'open'), pr(8, 'claude/Z-9-x', 'open')],
      '/repos/o/site/commits/s7/check-runs': { check_runs: [] },
      '/repos/o/site/pulls/7/commits': [],
      '/repos/o/site/pulls/7/reviews': [],
      '/repos/o/site/issues/7/comments': [who('MEMBER', '<!-- baton:verdict approve -->', '2026-10-05T00:00:00Z')],
      ...may('o/site', 'x', 'write'),
    });
    const facts = await githubFacts(dir, () => {}, (p) => p.repository === 'o/site' && p.head.startsWith('claude/A-1-'), [{ repository: 'o/site', tickets: ['A-1'] }, { repository: 'O/R', tickets: ['A-1'] }]);
    expect(facts.map((f) => [f.repository, f.number])).toEqual([['o/site', 7], ['o/site', 8]]);
    expect(facts[0].reviews.map((r) => r.body)).toEqual(['<!-- baton:verdict approve -->']);
    // The home in another case is no sibling; the unowned sibling PR costs nothing beyond the list.
    expect(calls).toEqual(['/repos/o/r/pulls?state=all', '/repos/o/site/pulls?state=all', 'graphql o/site 7', '/repos/o/site/collaborators/x/permission']);
  });

  it('a private repository a fine-grained token reads: check suites refused, the checks are the head\'s workflow runs; any other error still fails, naming its path (B-226)', async () => {
    const routes = {
      '/repos/o/r/pulls?state=all': [],
      '/repos/o/priv/pulls?state=all': [pr(7, 'claude/A-1-x', 'open'), pr(9, 'claude/A-1-y', 'open')],
      '/repos/o/priv/commits/s7/check-runs': { check_runs: [{ conclusion: 'success' }] },
      '/repos/o/priv/actions/runs?head_sha=s7': { workflow_runs: [{ status: 'completed', conclusion: 'success' }, { status: 'in_progress', conclusion: null }] },
      '/repos/o/priv/actions/runs?head_sha=s9': { workflow_runs: [{ status: 'completed', conclusion: 'failure' }] },
      '/repos/o/priv/pulls/7/commits': [{ sha: 'c1', commit: { committer: { date: '2026-10-02T00:00:00Z' }, message: 'x' } }],
      '/repos/o/priv/pulls/7/reviews': [],
      '/repos/o/priv/issues/7/comments': [who('MEMBER', '<!-- baton:verdict approve -->', '2026-10-05T00:00:00Z')],
      ...may('o/priv', 'x', 'write'),
    };
    serve(routes, { checksForbidden: ['o/priv'] });
    const lines: string[] = [];
    const facts = await githubFacts(dir, (l) => lines.push(l), (p) => p.repository === 'o/priv', [{ repository: 'o/priv', tickets: ['A-1'] }]);
    // Commits and verdicts still come from their lists; the checks come from Actions.
    expect(facts.map((f) => [f.number, f.checks])).toEqual([[7, ['success', null]], [9, ['failure']]]);
    expect(facts[0]).toMatchObject({ pushedAt: Date.parse('2026-10-02T00:00:00Z') });
    expect(facts[0].reviews.map((r) => r.body)).toEqual(['<!-- baton:verdict approve -->']);
    expect(lines.filter((l) => l.includes('workflow runs'))).toEqual(['baton: o/priv: this token cannot read check runs (a fine-grained token holds no Checks) — its PRs\' checks are their heads\' workflow runs (B-226)']);
    expect(calls).toEqual(['/repos/o/r/pulls?state=all', '/repos/o/priv/pulls?state=all', 'graphql o/priv 7,9', '/repos/o/priv/actions/runs?head_sha=s7', '/repos/o/priv/collaborators/x/permission', '/repos/o/priv/actions/runs?head_sha=s9']);
    // No Actions: read either: the sync fails, naming both permissions.
    const noActions = githubFake({ ...routes, '/repos/o/priv/actions/runs?head_sha=s7': undefined }, [], { checksForbidden: ['o/priv'] });
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => (url.includes('/actions/runs') ? new Response('{}', { status: 403 }) : noActions(url, init)));
    await expect(githubFacts(dir, () => {}, () => true, [{ repository: 'o/priv', tickets: ['A-1'] }])).rejects.toThrow(/neither the head's check runs .* nor its workflow runs \(give it Actions: read\)/);
    // A permission failure on commits is not a reason to use the Actions fallback: over GraphQL,
    // an error at any other path fails the sync naming it; over REST, the commits' 403 does.
    const other = githubFake(routes);
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => url.endsWith('/graphql')
      ? Response.json({ data: { repository: { p0: null } }, errors: [{ type: 'FORBIDDEN', path: ['repository', 'p0', 'commits'], message: 'Resource not accessible' }] })
      : other(url, init));
    await expect(githubFacts(dir, () => {}, () => true, [{ repository: 'o/priv', tickets: ['A-1'] }])).rejects.toThrow('Resource not accessible (at repository.p0.commits)');
    const restOnly = githubFake(routes, [], { graphql: false });
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => url.includes('/pulls/7/commits') ? new Response('{}', { status: 403 }) : restOnly(url, init));
    await expect(githubFacts(dir, () => {}, () => true, [{ repository: 'o/priv', tickets: ['A-1'] }])).rejects.toThrow('/repos/o/priv/pulls/7/commits?per_page=100: 403');
  });

  it('reads the checks of open PRs only: a merged or closed PR has none, and costs no request for them', async () => {
    const detail = (n: number) => ({
      [`/repos/o/priv/actions/runs?head_sha=s${n}`]: { workflow_runs: [{ status: 'completed', conclusion: 'success' }] },
      [`/repos/o/priv/pulls/${n}/commits`]: [{ sha: `c${n}`, commit: { committer: { date: '2026-10-02T00:00:00Z' }, message: 'x' } }],
      [`/repos/o/priv/pulls/${n}/reviews`]: [],
      [`/repos/o/priv/issues/${n}/comments`]: [who('MEMBER', '<!-- baton:verdict approve -->', '2026-10-05T00:00:00Z')],
    });
    serve({
      '/repos/o/r/pulls?state=all': [],
      '/repos/o/priv/pulls?state=all': [pr(7, 'claude/A-1-x', 'open'), { ...pr(8, 'claude/A-1-y', 'closed'), merged_at: '2026-10-06T00:00:00Z' }, pr(9, 'claude/A-1-z', 'closed')],
      ...detail(7), ...detail(8), ...detail(9), ...may('o/priv', 'x', 'write'),
    }, { checksForbidden: ['o/priv'] });
    const facts = await githubFacts(dir, () => {}, (p) => p.repository === 'o/priv', [{ repository: 'o/priv', tickets: ['A-1'] }]);
    expect(facts.map((f) => [f.number, f.state, f.checks])).toEqual([[7, 'open', ['success']], [8, 'merged', []], [9, 'closed', []]]);
    // Their verdicts and commits still count: a merged PR's reviews place its ticket.
    expect(facts.map((f) => [f.reviews.length, f.pushedAt])).toEqual(Array(3).fill([1, Date.parse('2026-10-02T00:00:00Z')]));
    expect(calls.filter((c) => c.includes('/actions/runs') || c.includes('/check-runs'))).toEqual(['/repos/o/priv/actions/runs?head_sha=s7']);
  });

  it('a plain-git home is never read: only the repositories tickets name in repos:, and with none no request and no token (B-182, S-BTN-106)', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'baton-plain-'));
    try {
      gitInit(plain);
      execFileSync('git', ['-C', plain, 'remote', 'add', 'origin', 'ssh://git@localhost/srv/git/home.git']);
      serve({
        '/repos/acme/mono/pulls?state=all': [pr(7, 'claude/A-1-x', 'open')],
        '/repos/acme/mono/commits/s7/check-runs': { check_runs: [] },
        '/repos/acme/mono/pulls/7/commits': [],
        '/repos/acme/mono/pulls/7/reviews': [],
        '/repos/acme/mono/issues/7/comments': [who('MEMBER', '<!-- baton:verdict approve -->', '2026-10-05T00:00:00Z')],
        ...may('acme/mono', 'x', 'write'),
      });
      const lines: string[] = [];
      const facts = await githubFacts(plain, (l) => lines.push(l), (p) => p.repository === 'acme/mono' && p.head.startsWith('claude/A-1-'), [{ repository: 'acme/mono', tickets: ['A-1'] }]);
      expect(facts.map((f) => [f.repository, f.number])).toEqual([['acme/mono', 7]]);
      expect(facts[0].reviews.map((r) => r.body)).toEqual(['<!-- baton:verdict approve -->']);
      // The home is not asked for: its origin names no GitHub repository.
      expect(calls).toEqual(['/repos/acme/mono/pulls?state=all', 'graphql acme/mono 7', '/repos/acme/mono/collaborators/x/permission']);
      expect(lines[0]).toContain('plain git repository');
      // No repos: at all — nothing to read, so neither a request nor a token is needed.
      calls.length = 0;
      delete process.env.GITHUB_TOKEN;
      try {
        expect(await githubFacts(plain, () => {}, () => true)).toEqual([]);
      } finally {
        process.env.GITHUB_TOKEN = 't';
      }
      expect(calls).toEqual([]);
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it('tells a plain git remote from a forge one (B-182)', () => {
    for (const u of ['/srv/git/home.git', './home.git', '../home', '~/home.git', 'file:///srv/home.git', 'C:\\git\\home', 'ssh://git@localhost/srv/home.git', 'ssh://peter@laptop.local:2222/~/home.git']) expect([u, plainGitRemote(u)]).toEqual([u, true]);
    for (const u of ['https://github.com/o/r.git', 'git@github.com:o/r.git', 'ssh://git@github.com/o/r.git', 'https://gitlab.example.com/g/r.git', 'http://local_proxy@127.0.0.1:1234/git/o/r']) expect([u, plainGitRemote(u)]).toEqual([u, false]);
  });

  /** `pages` pages of 100 open PRs in `repo`, every one on a ticket's branch. */
  const paged = (routes: Record<string, unknown>, repo: string, pages: number) => {
    for (let k = 0; k < pages; k++) {
      const key = `/repos/${repo}/pulls?state=all${k ? `&page=${k + 1}` : ''}`;
      const prs = Array.from({ length: 100 }, (_, i) => pr(k * 100 + i + 1, `claude/A-${k * 100 + i + 1}-x`, 'open'));
      routes[key] = k + 1 < pages ? [prs, `/repos/${repo}/pulls?state=all&page=${k + 2}`] : prs;
    }
    return routes;
  };

  it('refuses before the request budget is spent, rather than truncate or starve the next runs', async () => {
    // 50 pages of 100 owned PRs: 50 list requests plus a detail request per 25 PRs, over 200.
    serve(paged({}, 'o/r', 50));
    await expect(githubFacts(dir, () => {}, () => true)).rejects.toThrow('more than 200 requests');
  });

  it('the home and the repositories a ticket names share the one budget; an unreadable one fails the sync naming its tickets (B-29)', async () => {
    // 30 list pages and 3000 / 25 detail requests apiece, over 200 together.
    const routes = paged(paged({}, 'o/r', 30), 'o/site', 30);
    serve(routes);
    const owns = () => true;
    expect((await githubFacts(dir, () => {}, owns)).length).toBe(3000); // the home alone fits
    await expect(githubFacts(dir, () => {}, owns, [{ repository: 'o/site', tickets: ['A-1'] }])).rejects.toThrow('more than 200 requests');
    // A repository the token cannot read (or a typo) stops the sync, and says which ticket named it.
    serve({ '/repos/o/r/pulls?state=all': [] });
    await expect(githubFacts(dir, () => {}, () => true, [{ repository: 'o/private', tickets: ['A-1', 'B-2'] }]))
      .rejects.toThrow("GitHub https://api.github.com/repos/o/private/pulls?state=all&per_page=100: 404 — o/private is named in repos: by A-1, B-2; the sync's token cannot read it, or it does not exist");
    // Only the list's 403 or 404 says so: a failure reading a listed PR's detail is passed through as it is.
    const lists = githubFake({ '/repos/o/r/pulls?state=all': [], '/repos/o/site/pulls?state=all': [pr(7, 'claude/A-1-x', 'open')] });
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => (url.endsWith('/graphql') ? new Response('{}', { status: 400, headers: { 'retry-after': '1' } }) : lists(url, init)));
    const detail = githubFacts(dir, () => {}, () => true, [{ repository: 'o/site', tickets: ['A-1'] }]);
    await expect(detail).rejects.toThrow('GitHub https://api.github.com/graphql BatonPrDetail (o/site): 400');
    await expect(detail).rejects.not.toThrow('named in repos:');
    // A rate-limit 403 on the list is the token's budget, not the repository: passed through too.
    vi.stubGlobal('fetch', async (url: string) => url.includes('/repos/o/r/')
      ? new Response('[]')
      : new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0' } }));
    const limited = githubFacts(dir, () => {}, () => true, [{ repository: 'o/site', tickets: ['A-1'] }]);
    await expect(limited).rejects.toThrow('GitHub https://api.github.com/repos/o/site/pulls?state=all&per_page=100: 403 (rate limited)');
    await expect(limited).rejects.not.toThrow('named in repos:');
  });

  it('reads the owned PRs\' detail 25 to a request and leaves unowned detail unread (S-BTN-106, B-517)', async () => {
    const owned = Array.from({ length: 30 }, (_, i) => pr(i + 1, `claude/A-${i + 1}-x`, 'open'));
    const routes: Record<string, unknown> = { '/repos/o/r/pulls?state=all': [...owned, pr(99, 'feature/other', 'open')] };
    routes['/repos/o/r/commits/s1/check-runs'] = { check_runs: [{ conclusion: 'success' }, { conclusion: 'timed_out' }, { conclusion: null }] };
    routes['/repos/o/r/pulls/1/commits'] = [{ commit: { committer: { date: '2026-10-02T00:00:00Z' } } }];
    routes['/repos/o/r/pulls/1/reviews'] = [{ ...who('COLLABORATOR', '<!-- baton:verdict approve -->', '2026-10-03T00:00:00Z'), state: 'APPROVED' }, who('CONTRIBUTOR', 'drive-by', '2026-10-03T01:00:00Z', 'y')];
    routes['/repos/o/r/issues/1/comments'] = [who('OWNER', '<!-- baton:verdict changes -->', '2026-10-04T00:00:00Z')];
    Object.assign(routes, may('o/r', 'x', 'admin'), may('o/r', 'y', 'read'));
    serve(routes);
    const facts = await githubFacts(dir, () => {}, (p) => p.head.startsWith('claude/'));
    // The list, two detail requests (25 and 5 PRs), and the two authors' permissions.
    expect(calls).toEqual(['/repos/o/r/pulls?state=all', `graphql o/r ${owned.slice(0, 25).map((p) => p.number)}`, '/repos/o/r/collaborators/x/permission',
      '/repos/o/r/collaborators/y/permission', `graphql o/r ${owned.slice(25).map((p) => p.number)}`]);
    expect(facts).toHaveLength(31);
    expect(facts[0]).toEqual({
      number: 1, head: 'claude/A-1-x', state: 'open', repository: 'o/r', sameRepository: true, url: 'https://github.com/o/r/pull/1', commits: expect.any(Array),
      checks: ['success', 'timed_out', null], pushes: [Date.parse('2026-10-02T00:00:00Z')], pushedAt: Date.parse('2026-10-02T00:00:00Z'),
      reviews: [
        { author: 'x', state: 'APPROVED', submittedAt: Date.parse('2026-10-03T00:00:00Z'), body: '' },
        { author: 'x', state: 'COMMENTED', submittedAt: Date.parse('2026-10-04T00:00:00Z'), body: '<!-- baton:verdict changes -->' },
      ],
    });
    // An owned PR with no checks, commits or reviews; an unowned PR from the list alone.
    expect(facts[1]).toMatchObject({ checks: [], pushes: [], pushedAt: 0, reviews: [] });
    expect(facts[30]).toEqual({ number: 99, head: 'feature/other', state: 'open', sameRepository: true, pushedAt: 0, checks: [], reviews: [], repository: 'o/r', url: 'https://github.com/o/r/pull/99' });
  });

  it('pages comments and reads checks at the listed head SHA (S-BTN-106)', async () => {
    const many = Array.from({ length: 150 }, (_, i) => who('MEMBER', `c${i}`, '2026-10-05T00:00:00Z'));
    serve({
      '/repos/o/r/pulls?state=all': [pr(1, 'claude/A-1-x', 'open')],
      '/repos/o/r/issues/1/comments': [many.slice(0, 100), '/repositories/123/issues/1/comments?per_page=100&page=2'],
      '/repos/o/r/issues/1/comments?page=2': many.slice(100),
      '/repos/o/r/commits/s1/check-runs': { check_runs: [{ conclusion: 'failure' }] },
      ...may('o/r', 'x', 'write'),
    });
    const [fact] = await githubFacts(dir, () => {}, () => true);
    expect(fact.reviews.map((r) => r.body)).toEqual(many.map((c) => c.body));
    expect(calls.filter((c) => c.includes('comments'))).toEqual(['graphql o/r comments 1 after 100']);
    expect(fact.checks).toEqual(['failure']);
  });

  it.each([405, 501])('falls back after one GraphQL %i and reads the large board within the higher quota, but not the Actions budget (S-BTN-396)', async (status) => {
    // docs' board as measured on 2026-10-18 (B-35): list pages per repository, and the owned PRs.
    const pages = [8, 5, 4, 4, 3, 3, 3, 2, 2, 2, ...Array(25).fill(1)]; // 35 repositories, 61 pages
    const ownedIn = [10, 6, 5, 4, 3, 3, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1]; // 49 owned PRs in 16 repositories
    const routes: Record<string, unknown> = {};
    const repos = pages.map((_, k) => (k === 0 ? 'o/r' : `o/s${k}`));
    repos.forEach((repo, k) => {
      for (let p = 0; p < pages[k]; p++) {
        const key = `/repos/${repo}/pulls?state=all${p ? `&page=${p + 1}` : ''}`;
        const prs = Array.from({ length: p + 1 < pages[k] ? 100 : 40 }, (_, i) => {
          const n = p * 100 + i + 1;
          return pr(n, n <= (ownedIn[k] ?? 0) ? `claude/R3-${k}${n}-x` : `old/${n}`, n <= (ownedIn[k] ?? 0) ? 'open' : 'closed', true);
        });
        routes[key] = p + 1 < pages[k] ? [prs, `/repos/${repo}/pulls?state=all&page=${p + 2}`] : prs;
      }
    });
    const readBoard = () => githubFacts(dir, () => {}, (p) => p.head.startsWith('claude/'), repos.slice(1).map((repository) => ({ repository, tickets: ['R3-1'] })));
    const size = pages.reduce((total, count) => total + (count - 1) * 100 + 40, 0);
    // B-517: the list pages and one detail request per repository that owns a PR.
    serve(routes);
    expect(await readBoard()).toHaveLength(size);
    expect(calls).toHaveLength(61 + 16);
    const refuseGraphql = (fake: ReturnType<typeof githubFake>) => async (url: string, init?: { body?: string }) => {
      if (url.endsWith('/graphql')) {
        calls.push('graphql refused');
        return new Response(null, { status });
      }
      return fake(url, init);
    };
    // Behind a gate that refuses GraphQL, an Actions token refuses it...
    calls.length = 0;
    vi.stubGlobal('fetch', refuseGraphql(githubFake(routes, calls)));
    await expect(readBoard()).rejects.toThrow('more than 200 requests');
    expect(calls).toHaveLength(200);
    expect(calls.filter((call) => call.startsWith('graphql'))).toEqual(['graphql refused']);
    // ...and a higher-quota token reads it.
    calls.length = 0;
    const fake = refuseGraphql(githubFake(routes, calls));
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
      const res = await fake(url, init);
      res.headers.set('x-ratelimit-resource', 'core');
      res.headers.set('x-ratelimit-limit', '5000');
      return res;
    });
    const facts = await readBoard();
    expect(facts).toHaveLength(size);
    expect(facts.filter((f) => f.commits != null)).toHaveLength(49);
    expect(calls).toHaveLength(1 + 61 + 49 * 4);
    expect(calls.filter((call) => call.startsWith('graphql'))).toEqual(['graphql refused']);
  });

  it('restarts a PR over REST when the gate refuses a later GraphQL comment page (S-BTN-396)', async () => {
    const many = Array.from({ length: 101 }, (_, i) => who('MEMBER', `c${i}`, '2026-10-05T00:00:00Z'));
    const fake = githubFake({
      '/repos/o/r/pulls?state=all': [pr(1, 'claude/A-1-x', 'open'), pr(2, 'claude/A-2-x', 'open')],
      '/repos/o/r/issues/1/comments': [many.slice(0, 100), '/repos/o/r/issues/1/comments?per_page=100&page=2'],
      '/repos/o/r/issues/1/comments?page=2': many.slice(100),
      ...may('o/r', 'x', 'write'),
    }, calls);
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
      if (url.endsWith('/graphql') && init?.body?.includes('BatonPrComments')) {
        calls.push('graphql comments refused');
        return new Response(null, { status: 405 });
      }
      return fake(url, init);
    });
    const facts = await githubFacts(dir, () => {}, () => true);
    expect(facts[0].reviews.map((review) => review.body)).toEqual(many.map((comment) => comment.body));
    expect(calls.filter((call) => call.startsWith('graphql'))).toEqual(['graphql o/r 1,2', 'graphql comments refused']);
    expect(calls).toContain('/repos/o/r/issues/2/comments');
  });

  it.each([
    [403, { 'x-ratelimit-remaining': '0' }],
    [403, { 'retry-after': '1' }],
    [429, {}],
    [503, { 'retry-after': '1', 'x-ratelimit-remaining': '0' }],
  ] as const)('does not retry or fall back on a GraphQL rate limit (%i, S-BTN-396, S-BTN-451)', async (status, headers) => {
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url);
      if (url.endsWith('/graphql')) return new Response(null, { status, headers });
      return Response.json([pr(1, 'claude/A-1-x', 'open')]);
    });
    await expect(githubFacts(dir, () => {}, () => true)).rejects.toThrow(`BatonPrDetail (o/r): ${status}`);
    expect(calls).toHaveLength(2);
  });

  it.each(['GET', 'POST'] as const)('re-reads the routed token on a %s retry (S-BTN-451, R-BTN-369)', async (method) => {
    const tokenFile = join(dir, 'fixture-token');
    const first = 'fixture-original-token';
    const rotated = 'fixture-rotated-token';
    writeFileSync(tokenFile, first);
    vi.stubEnv('BATON_GITHUB_API_URL', 'https://gate.example/api/v3');
    vi.stubEnv('BATON_GITHUB_TOKEN_FILE', tokenFile);
    const auth: (string | null)[] = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      if (init?.method !== method) return Response.json([pr(1, 'claude/A-1-x', 'open')]);
      auth.push(new Headers(init.headers).get('authorization'));
      if (auth.length === 1) {
        writeFileSync(tokenFile, rotated);
        return new Response(null, { status: 502 });
      }
      if (auth.at(-1) !== `Bearer ${rotated}`) return new Response(null, { status: 401 });
      if (method === 'GET') return Response.json([pr(1, 'claude/A-1-x', 'open')]);
      return Response.json({ errors: [{ message: `rejected token ${rotated}` }] });
    });
    const facts = githubFacts(dir, () => {}, () => method === 'POST');
    if (method === 'GET') await expect(facts).resolves.toHaveLength(1);
    else {
      await expect(facts).rejects.toThrow('rejected token');
      await expect(facts).rejects.not.toThrow(rotated);
    }
    expect(auth).toEqual([`Bearer ${first}`, `Bearer ${rotated}`]);
  });

  it('does not retry or fall back on a non-timeout fetch error (S-BTN-451)', async () => {
    const failure = new TypeError('fetch failed', { cause: Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' }) });
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith('/graphql')) throw failure;
      return Response.json([pr(1, 'claude/A-1-x', 'open')]);
    });
    vi.stubGlobal('fetch', fetchImpl);
    await expect(githubFacts(dir, () => {}, () => true)).rejects.toBe(failure);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it.each([
    [502, false],
    [500, true], [502, true], [503, true], [504, true],
    ['truncated', false], ['timeout', false], ['connect timeout', false],
  ] as const)('posts one sync after GraphQL %s (exhausts with Retry-After: %s, S-BTN-451)', async (fault, exhausts) => {
    const root = mkdtempSync(join(tmpdir(), 'baton-retry-sync-'));
    try {
      gitInit(root);
      execFileSync('git', ['-C', root, 'remote', 'add', 'origin', 'https://github.com/o/r.git']);
      mkdirSync(join(root, 'tickets'));
      writeFileSync(join(root, 'tickets', 'one.mdx'), '---\nid: A-1\ntitle: One\n---\n');
      expect(await initMain([], { root, log: () => {} })).toBe(0);
      commitAll(root);
      const fake = githubFake({ '/repos/o/r/pulls?state=all': [pr(1, 'claude/A-1-x', 'open')] }, calls);
      const bodies: string[] = [];
      vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
        if (url.endsWith('/graphql')) {
          bodies.push(init?.body ?? '');
          if (exhausts || bodies.length === 1) {
            if (fault === 'timeout') throw new DOMException('timed out', 'TimeoutError');
            if (fault === 'connect timeout') throw new TypeError('fetch failed', {
              cause: Object.assign(new Error('Connect Timeout Error'), { code: 'UND_ERR_CONNECT_TIMEOUT' }),
            });
            if (fault === 'truncated') return new Response('{"data":');
            return new Response(null, { status: fault, headers: exhausts ? { 'retry-after': '1' } : {} });
          }
        }
        return fake(url, init);
      });
      const routes: string[] = [];
      const log: string[] = [];
      const code = await syncMain({ root, url: 'https://baton.test', token: 't', log: (line) => log.push(line), transport: async (req) => {
        const path = new URL(req.url).pathname;
        routes.push(path);
        return Response.json(path === '/v1/sync/observation' ? { sha: null, observation: 1 } : { sha: null });
      } });
      expect(code, log.join('\n')).toBe(0);
      expect(routes).toEqual(['/v1/sync/observation', '/v1/sync/head', '/v1/sync/board']);
      expect(bodies).toHaveLength(exhausts ? 3 : 2);
      expect(new Set(bodies).size).toBe(1);
      const reason = fault === 'truncated' ? '200 unreadable JSON' : fault === 'connect timeout' ? 'timeout' : String(fault);
      const retries = log.filter((line) => line.includes('— retry '));
      expect(retries).toHaveLength(bodies.length - 1);
      retries.forEach((line, i) => expect(line).toContain(`BatonPrDetail (o/r): ${reason} — retry ${i + 1}/2`));
      expect(calls.includes('/repos/o/r/pulls/1/commits')).toBe(exhausts);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('uses REST for only the failed batch and retries an unreadable REST page (S-BTN-451)', async () => {
    const prs = Array.from({ length: 26 }, (_, i) => pr(i + 1, `claude/A-${i + 1}-x`, 'open'));
    const fake = githubFake({ '/repos/o/r/pulls?state=all': prs }, calls);
    let graphql = 0;
    let rest = 0;
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
      if (url.endsWith('/graphql') && ++graphql <= 3) return new Response(null, { status: 504 });
      if (url.includes('/pulls/1/commits') && ++rest === 1) return new Response('[');
      return fake(url, init);
    });
    expect(await githubFacts(dir, () => {}, () => true)).toHaveLength(26);
    expect(graphql).toBe(4);
    expect(rest).toBe(2);
    expect(calls).toContain('graphql o/r 26');
    expect(calls).not.toContain('/repos/o/r/pulls/26/commits');
  });

  it('charges failed reads and retries to the same budget (S-BTN-451)', async () => {
    const fake = githubFake(paged({}, 'o/r', 40), calls);
    let wireRequests = 0;
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
      if (++wireRequests === 200) return new Response(null, { status: 500 });
      return fake(url, init);
    });
    // Forty list pages and exactly 160 detail batches normally fit in the budget.
    await expect(githubFacts(dir, () => {}, () => true)).rejects.toThrow('more than 200 requests');
    expect(wireRequests).toBe(200);
  });

  it('reads over REST in full each connection that overflows: commits, reviews and the head\'s check runs (B-35)', async () => {
    const at = (i: number) => new Date(Date.parse('2026-10-01T00:00:00Z') + i * 60_000).toISOString();
    const commits = Array.from({ length: 150 }, (_, i) => ({ commit: { committer: { date: at(i) } } }));
    const reviews = Array.from({ length: 150 }, (_, i) => ({ ...who('MEMBER', `r${i}`, at(i)), state: i % 2 ? 'APPROVED' : 'CHANGES_REQUESTED' }));
    const runs = Array.from({ length: 150 }, (_, i) => ({ conclusion: i === 149 ? 'failure' : 'success' }));
    serve({
      '/repos/o/r/pulls?state=all': [pr(1, 'claude/A-1-x', 'open')],
      '/repos/o/r/pulls/1/commits': [commits.slice(0, 100), '/repos/o/r/pulls/1/commits?page=2'],
      '/repos/o/r/pulls/1/commits?page=2': commits.slice(100),
      '/repos/o/r/pulls/1/reviews': [reviews.slice(0, 100), '/repos/o/r/pulls/1/reviews?page=2'],
      '/repos/o/r/pulls/1/reviews?page=2': reviews.slice(100),
      '/repos/o/r/commits/s1/check-runs': [{ check_runs: runs.slice(0, 100) }, '/repos/o/r/commits/s1/check-runs?page=2'],
      '/repos/o/r/commits/s1/check-runs?page=2': { check_runs: runs.slice(100) },
      ...may('o/r', 'x', 'write'),
    });
    const [fact] = await githubFacts(dir, () => {}, () => true);
    expect(fact.pushes).toHaveLength(150);
    expect(fact.pushedAt).toBe(Date.parse(at(149)));
    expect(fact.reviews).toEqual(reviews.map((r) => ({ author: 'x', state: r.state, submittedAt: Date.parse(r.submitted_at), body: '' })));
    expect(fact.checks).toHaveLength(150);
    expect(fact.checks.at(-1)).toBe('failure');
    expect(calls.slice().sort()).toEqual([
      '/repos/o/r/collaborators/x/permission',
      '/repos/o/r/commits/s1/check-runs', '/repos/o/r/commits/s1/check-runs?page=2',
      '/repos/o/r/pulls/1/commits', '/repos/o/r/pulls/1/commits?page=2',
      '/repos/o/r/pulls/1/reviews', '/repos/o/r/pulls/1/reviews?page=2',
      '/repos/o/r/pulls?state=all',
      'graphql o/r 1',
    ]);
  });

  it('reads the branch\'s commits from the same lists — trees, parents, messages — for the gate the station function counts against Baton\'s record (B-110)', async () => {
    // The gate's markers live as empty-tree commits on the PR's branch; the adapter reads each
    // commit's tree, first parent and message from the commits list it already reads, so the
    // gate arrives with the PR facts. Which marker counts is the station function's: only the
    // evidence Baton recorded for a run-tests leg of the ticket (round 1, finding 3).
    const at = (s: string) => `2026-10-0${s}T00:00:00Z`;
    const sha = (c: string) => c.repeat(40);
    const commit = (c: string, parent: string | null, tree: string, message: string, day: string) => ({ sha: sha(c), parents: parent ? [{ sha: sha(parent) }] : [], commit: { message, tree: { sha: sha(tree) }, committer: { date: at(day) } } });
    serve({
      '/repos/o/r/pulls?state=all': [pr(1, 'claude/A-1-x', 'open')],
      '/repos/o/r/pulls/1/commits': [
        commit('a', null, '1', 'the work', '1'),
        commit('b', 'a', '1', `baton: tests red for A-1\n\nnpm run test exited 1\n\nBaton-Tests: red\nBaton-Tested: ${sha('a')}\nBaton-Claim: n1`, '2'),
        commit('c', 'b', '2', 'the fix', '3'),
        commit('d', 'c', '2', `baton: tests green for A-1\n\nBaton-Tests: green\nBaton-Tested: ${sha('c')}\nBaton-Claim: n2`, '4'),
        // A content commit carrying the trailers: a push, whatever it says (finding 18).
        commit('e', 'd', '3', `sneaky\n\nBaton-Tests: green\nBaton-Tested: ${sha('d')}\nBaton-Claim: n2`, '5'),
      ],
      '/repos/o/r/pulls/1/reviews': [],
      '/repos/o/r/issues/1/comments': [],
      ...may('o/r', 'x', 'write'),
    });
    const [fact] = await githubFacts(dir, () => {}, () => true);
    expect(fact.commits?.map((c) => [c.sha, c.parent, c.empty])).toEqual([
      [sha('a'), null, false], [sha('b'), sha('a'), true], [sha('c'), sha('b'), false], [sha('d'), sha('c'), true], [sha('e'), sha('d'), false],
    ]);
    expect(fact.url).toBe('https://github.com/o/r/pull/1');
    // The station function reads them back against Baton's record: the forged marker is an ordinary
    // push, and a fix goes to review regardless of its marker.
    const ticket = ticketsMarkdown([{ path: 'tickets/a1.md', text: '---\nid: A-1\ntitle: A\n---\n' }]).tickets[0];
    const legs = [{ ticket: 'A-1', leg: 'run-tests', claim_nonce: 'n1', evidence: sha('b') }, { ticket: 'A-1', leg: 'run-tests', claim_nonce: 'n2', evidence: sha('d') }];
    const placed = stationsPr({ tickets: [ticket], facts: [fact], closed: new Set(), graph: CREATE_PR_COURSE, baton: { legs } }).stations['A-1'];
    expect(placed).toMatchObject({ station: 'fixed', next_leg: 'review' });
    // Without it, the green head reads green.
    const clean = { ...fact, commits: fact.commits!.slice(0, 4) };
    expect(stationsPr({ tickets: [ticket], facts: [clean], closed: new Set(), graph: CREATE_PR_COURSE, baton: { legs } }).stations['A-1']).toMatchObject({
      station: 'fixed', next_leg: 'review', path: [
        { leg: 'implement', reached: 'pr-open' }, { leg: 'run-tests', reached: 'pr-open' },
        { leg: 'fix', reached: 'fixed' },
      ],
    });
  });

  it('S-BTN-106: searches by author, hydrates each result and refuses incomplete searches', async () => {
    vi.stubEnv('BATON_PR_AUTHOR', 'worker');
    const endpoint = '/search/issues?q=repo%3Ao%2Fr+is%3Apr+author%3Aworker&sort=created&order=desc';
    const pull = pr(7, 'claude/A-1-x', 'closed', true);
    serve({ [endpoint]: { total_count: 1, incomplete_results: false, items: [{ number: 7 }] }, '/repos/o/r/pulls/7': pull });
    expect(await githubFacts(dir, () => {}, () => false)).toEqual([{
      number: 7, head: 'claude/A-1-x', state: 'merged', pushedAt: 0, checks: [], reviews: [], sameRepository: true, repository: 'o/r', url: pull.html_url,
    }]);
    const pulls = Array.from({ length: 200 }, (_, i) => pr(i + 1, `old/${i + 1}`, 'closed', true));
    const search = (items: typeof pulls) => ({ total_count: 200, incomplete_results: false, items: items.map(({ number }) => ({ number })) });
    calls.length = 0;
    serve({
      [endpoint]: [search(pulls.slice(0, 100)), `${endpoint}&page=2`],
      [`${endpoint}&page=2`]: search(pulls.slice(100)),
      '/repos/o/r/pulls?state=all': [pulls.slice(0, 100), '/repositories/123/pulls?state=all&page=2'],
      '/repos/o/r/pulls?state=all&page=2': pulls.slice(100),
    });
    expect((await githubFacts(dir, () => {}, () => false)).map(({ number }) => number)).toEqual(pulls.map(({ number }) => number));
    expect(calls).toHaveLength(4);
    serve({ [endpoint]: { total_count: 1001, incomplete_results: false, items: [] } });
    await expect(githubFacts(dir, () => {}, () => false)).rejects.toThrow('refusing a truncated reading');
  });

  it('reads verdicts from anyone who can push, without treating them as recorded rounds (R-BTN-139, B-119)', async () => {
    // baton#108, 2026-10-26: the owner's private membership reads as CONTRIBUTOR to the sync's
    // token, and the verdict was dropped — no create-pr ticket ever reached reviewed from git.
    const routes = {
      '/repos/o/r/pulls?state=all': [pr(1, 'claude/A-1-x', 'open')],
      '/repos/o/r/pulls/1/commits': [{ commit: { committer: { date: '2026-10-01T00:00:00Z' } } }, { commit: { committer: { date: '2026-10-03T00:00:00Z' } } }],
      '/repos/o/r/pulls/1/reviews': [],
      '/repos/o/r/issues/1/comments': [
        who('CONTRIBUTOR', '<!-- baton:verdict changes -->', '2026-10-02T00:00:00Z', 'owner'),
        who('COLLABORATOR', '<!-- baton:verdict approve -->', '2026-10-02T01:00:00Z', 'reader'),
        who('CONTRIBUTOR', '<!-- baton:verdict approve -->', '2026-10-02T02:00:00Z', 'gone'),
        who('FIRST_TIMER', '<!-- baton:verdict approve -->', '2026-10-02T03:00:00Z', 'new'),
        who('CONTRIBUTOR', 'and another thing', '2026-10-02T04:00:00Z', 'owner'),
      ],
      ...may('o/r', 'owner', 'write'),
      ...may('o/r', 'reader', 'read'),
    };
    serve(routes);
    const facts = await githubFacts(dir, () => {}, () => true);
    // The writer's two comments; not the read-only collaborator's, not a non-collaborator's (404),
    // and the first-timer is never asked. One read per author.
    expect(facts[0].reviews.map((r) => [r.author, r.body])).toEqual([['owner', '<!-- baton:verdict changes -->'], ['owner', 'and another thing']]);
    expect(calls.filter((c) => c.includes('/collaborators/'))).toEqual(['/repos/o/r/collaborators/owner/permission', '/repos/o/r/collaborators/reader/permission', '/repos/o/r/collaborators/gone/permission']);
    // Permission makes the verdict a trusted forge fact, not a recorded create-pr review.
    const ticket = ticketsMarkdown([{ path: 'tickets/a1.md', text: '---\nid: A-1\ntitle: A\n---\n' }]).tickets[0];
    expect(stationsPr({ tickets: [ticket], facts, closed: new Set(), graph: CREATE_PR_COURSE }).stations['A-1']).toMatchObject({ station: 'pr-open' });

    // A token that cannot read permissions (403, no rate limit) fails closed: no verdict counts,
    // said once, and the run goes on.
    const lines: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => (url.includes('/collaborators/') ? new Response('{}', { status: 403 }) : githubFake(routes)(url, init)));
    expect((await githubFacts(dir, (l) => lines.push(l), () => true))[0].reviews).toEqual([]);
    expect(lines.filter((l) => l.includes('cannot read collaborator permissions'))).toHaveLength(1);
    // Any other failure aborts the run: nothing partial is posted.
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => (url.includes('/collaborators/') ? new Response('{}', { status: 502 }) : githubFake(routes)(url, init)));
    await expect(githubFacts(dir, () => {}, () => true)).rejects.toThrow('/repos/o/r/collaborators/owner/permission: 502');
  });
});

// B-28 (R-BTN-131): the standard courses beside create-pr — each scaffolded by `init --course`,
// joining the first in baton.json; the leg stubs hand the agent the leg's instructions read at the
// snapshot; the marker courses' stubs return their positions; `pr` is no longer scaffolded, and a
// repository still on it keeps its files when init only moves the pin.
describe('baton repo init --course, the standard courses (R-BTN-131)', () => {
  let root: string;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'baton-courses-'));
    gitInit(root);
    baton(root, 'repo', 'init', '--own', '--pin', PIN);
    for (const c of ['bug-report', 'decision', 'review-pr', 'draft-ticket', 'spec-to-tickets', 'create-spec']) baton(root, 'repo', 'init', '--own', '--course', c, '--pin', PIN);
    commitAll(root);
  }, 240_000);
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('a second course joins the first: its entry is added to baton.json, the default stays, its files are written', () => {
    const settings = JSON.parse(readFileSync(join(root, '.baton', 'baton.json'), 'utf8'));
    expect(settings.default_course).toBe('create-pr');
    expect(settings.courses.map((c: { id: string }) => c.id)).toEqual(['create-pr', 'bug-report', 'decision', 'review-pr', 'draft-ticket', 'spec-to-tickets', 'create-spec']);
    expect(settings.courses[1]).toEqual({ id: 'bug-report' });
    expect(settings.courses[5]).toEqual({ id: 'spec-to-tickets' });
    for (const [course, legs] of [['bug-report', 6], ['decision', 2], ['review-pr', 3], ['draft-ticket', 3], ['spec-to-tickets', 3]] as const) {
      expect(readdirSync(join(root, '.baton', 'courses', course, 'legs')).length, course).toBe(legs * 2);
    }
    expect(JSON.parse(readFileSync(join(root, '.baton', 'courses', 'bug-report', 'course.json'), 'utf8')).start).toBe('reported');
  });

  it('S-BTN-231: an invalid answer with a JSON-escapable secret is masked in the diagnostic and detail', () => {
    const agent = join(root, 'invalid-answer.sh');
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    const review = join(root, '.baton', 'courses', 'review-pr', 'legs', 'review.mjs');
    const secret = 'fixture"quoted\\secret';
    try {
      writeFileSync(agent, '#!/bin/sh\nprintf "invalid answer: %s\\n" "$FIXTURE_SECRET"\n', { mode: 0o755 });
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: agent }));
      const ctx = { ticket: { id: 'R-1' }, checkout: root, snapshot: { sha: commitAll(root) } };
      const diagnostic = execFileSync(process.execPath, ['--input-type=module', '-e', `
        const { run } = await import(${JSON.stringify(pathToFileURL(review).href)});
        try { await run(${JSON.stringify(ctx)}); }
        catch (error) {
          if (error.type !== 'error.contract-output') throw error;
          process.stdout.write(error.message);
        }
      `], { encoding: 'utf8', env: { PATH: process.env.PATH, FIXTURE_SECRET: secret } });
      expect(failureDetail(diagnostic, [])).toBe('the review agent printed no verdict (approve or changes) as its last line | invalid answer: ***');
      expect(diagnostic).toContain('last stdout:\n  invalid answer: ***');
      expect(diagnostic).not.toContain(secret);
      expect(diagnostic).not.toContain(JSON.stringify(secret).slice(1, -1));
    } finally {
      writeFileSync(settingsFile, before);
      rmSync(agent, { force: true });
      commitAll(root);
    }
  });

  it('a stub hands its agent the instructions read at the snapshot, the course, the leg and the ticket file; an outcome leg checks the last line', async () => {
    const agent = join(root, 'agent.sh');
    writeFileSync(agent, '#!/bin/sh\nhead -n 1 "$BATON_INSTRUCTIONS" > "$(dirname "$0")/agent.seen"\necho "$BATON_COURSE $BATON_LEG $BATON_TICKET_FILE" >> "$(dirname "$0")/agent.seen"\necho "$OUTCOME"\n');
    chmodSync(agent, 0o755);
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    const instructions = join(root, '.baton', 'courses', 'bug-report', 'legs', 'dedupe.md');
    const shipped = readFileSync(instructions, 'utf8');
    try {
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before), agent_command: agent }));
      const snapshot = { sha: commitAll(root) };
      // An uncommitted edit to the instructions is never what the agent reads.
      writeFileSync(instructions, '# rewritten by a branch\n');
      const stub = await load(join(root, '.baton', 'courses', 'bug-report', 'legs', 'dedupe.mjs'));
      process.env.OUTCOME = 'duplicate';
      expect(await stub.run({ ticket: { id: 'B-1', path: 'tickets/B-1.md' }, checkout: root, snapshot })).toEqual({ reached: 'duplicate', next: 'fold' });
      expect(readFileSync(join(root, 'agent.seen'), 'utf8')).toBe('# bug-report · dedupe — is the cause already ticketed?\nbug-report dedupe tickets/B-1.md\n');
      process.env.OUTCOME = 'new-cause';
      expect(await stub.run({ ticket: { id: 'B-1' }, checkout: root, snapshot })).toEqual({ reached: 'new-cause', next: 'file' });
      process.env.OUTCOME = 'maybe';
      await expect(stub.run({ ticket: { id: 'B-1' }, checkout: root, snapshot })).rejects.toThrow('the dedupe agent printed no outcome (new-cause or duplicate) as its last line | maybe');
      // A PR course's commenting leg may name the PR after its answer (B-29); anything else after it is refused.
      const review = await load(join(root, '.baton', 'courses', 'review-pr', 'legs', 'review.mjs'));
      process.env.OUTCOME = 'approve https://github.com/o/site/pull/7';
      expect(await review.run({ ticket: { id: 'R-1' }, checkout: root, snapshot })).toEqual({ reached: 'approved', next: null, verdict: 'approve', pr: 'https://github.com/o/site/pull/7' });
      process.env.OUTCOME = 'changes';
      expect(await review.run({ ticket: { id: 'R-1' }, checkout: root, snapshot })).toEqual({ suspend: true, reached: 'changes-requested', next: 'review', verdict: 'changes' });
      process.env.OUTCOME = 'approve o/site#7';
      await expect(review.run({ ticket: { id: 'R-1' }, checkout: root, snapshot })).rejects.toThrow('the review agent\'s last line names no PR URL after its verdict');
      // B-85: prose around the verdict no longer loses the round (B-80's review). The verdict line
      // is read wherever it sits; a summary after it is the agent's, and names no PR.
      for (const [prose, expected] of [
        ['I reviewed the diff and found nothing blocking.\napprove', {}],
        ['approve\n\nI read every hunk of the diff; details above.', {}],
        ['approve https://github.com/o/site/pull/7\nRound 1: the diff is sound, merging is safe.', { pr: 'https://github.com/o/site/pull/7' }],
        ['I read the diff.\napprove https://github.com/o/site/pull/7\n\n', { pr: 'https://github.com/o/site/pull/7' }],
      ] as const) {
        process.env.OUTCOME = prose;
        expect(await review.run({ ticket: { id: 'R-1' }, checkout: root, snapshot }), prose).toEqual({ reached: 'approved', next: null, verdict: 'approve', ...expected });
      }
      process.env.OUTCOME = 'changes https://github.com/o/site/pull/7\nI left two blocking notes above.';
      expect(await review.run({ ticket: { id: 'R-1' }, checkout: root, snapshot })).toEqual({ suspend: true, reached: 'changes-requested', next: 'review', verdict: 'changes', pr: 'https://github.com/o/site/pull/7' });
      // A value word mid-line only is not an answer: a stray mention never stands for a verdict.
      process.env.OUTCOME = 'My verdict: approve';
      await expect(review.run({ ticket: { id: 'R-1' }, checkout: root, snapshot })).rejects.toThrow('the review agent printed no verdict (approve or changes) as its last line | My verdict: approve');
      // A leg with no answer names its PR by a last line that is a URL alone; any other last line names none.
      const conclude = await load(join(root, '.baton', 'courses', 'review-pr', 'legs', 'conclude.mjs'));
      process.env.OUTCOME = 'https://github.com/o/site/pull/7';
      expect(await conclude.run({ ticket: { id: 'R-1' }, checkout: root, snapshot })).toEqual({ reached: 'concluded', next: null, pr: 'https://github.com/o/site/pull/7' });
      process.env.OUTCOME = 'summary posted';
      expect(await conclude.run({ ticket: { id: 'R-1' }, checkout: root, snapshot })).toEqual({ reached: 'concluded', next: null });
    } finally {
      delete process.env.OUTCOME;
      writeFileSync(instructions, shipped);
      writeFileSync(settingsFile, before);
      commitAll(root);
    }
  });

  it('the course test kit passes on each scaffolded course: its file, its stubs, one generic run to its end', () => {
    for (const c of ['create-pr', 'review-pr', 'create-spec', 'bug-report', 'draft-ticket', 'decision', 'spec-to-tickets']) {
      expect(baton(root, 'test-course', root, c, '--base', 'none'), c).toContain('✓ no violations');
    }
  }, 240_000);

  it('--course pr is refused, naming create-pr; an unknown course names the choices', () => {
    expect(() => baton(root, 'repo', 'init', '--course', 'pr', '--pin', PIN)).toThrow(/renamed create-pr/);
    expect(() => baton(root, 'repo', 'init', '--course', 'chore', '--pin', PIN)).toThrow(/scaffolds create-pr, review-pr, bug-report, draft-ticket, decision, build-app, create-spec, spec-to-tickets/);
  });

  it('S-BTN-73: forcing an existing own create-pr upgrades its graph, seeds the arena\'s inference type and preserves explicit ones', () => {
    const legacy = mkdtempSync(join(tmpdir(), 'baton-legacy-create-pr-'));
    try {
      gitInit(legacy);
      const settingsFile = join(legacy, '.baton', 'baton.json');
      const graph = join(legacy, '.baton', 'courses', 'create-pr', 'course.json');
      const settings = { default_course: 'create-pr', courses: [{ id: 'create-pr', version: 5 }] };
      const vpn = { description: 'arena tunnel', values: '^[a-z]+$' };
      const legacyGraph = JSON.stringify({ ...CREATE_PR_COURSE, capability_types: { inference: { description: 'legacy', values: '^[a-z-]+$', from: 'executor' } } });
      mkdirSync(dirname(graph), { recursive: true });
      writeFileSync(graph, legacyGraph);

      const incompatible = JSON.stringify({ ...settings, capability_types: { inference: { description: 'kept', values: '^local$' } } });
      writeFileSync(settingsFile, incompatible);
      const init = () => baton(legacy, 'repo', 'init', '--course', 'create-pr', '--own', '--force');
      expect(init).toThrow(/update capability_types in .baton\/baton.json/);
      expect(readFileSync(settingsFile, 'utf8')).toBe(incompatible);
      expect(readFileSync(graph, 'utf8')).toBe(legacyGraph);
      expect(existsSync(join(legacy, '.github'))).toBe(false);

      writeFileSync(settingsFile, JSON.stringify({ ...settings, capability_types: { vpn } }));
      init();
      const upgraded = JSON.parse(readFileSync(settingsFile, 'utf8'));
      expect(upgraded.capability_types).toMatchObject({ vpn, inference: { from: 'executor' } });
      // B-551 stage 1: the course file keeps its own declaration, the same as the arena's, which
      // the sync accepts beside it.
      const course = JSON.parse(readFileSync(graph, 'utf8'));
      expect(course.capability_types.inference).toEqual(upgraded.capability_types.inference);
      expect(validateCourse(splitCourseFile(course).graph, parseCapabilityTypes(upgraded.capability_types))).toEqual([]);

      // An arena defining inference otherwise is kept, and the install refused: the sync would
      // refuse the course's differing declaration.
      const inference = { description: 'arena-owned inference', values: '^[a-z-]+$' };
      const other = JSON.stringify({ ...upgraded, capability_types: { inference, vpn } });
      writeFileSync(settingsFile, other);
      expect(init).toThrow(/differs from the arena declaration/);
      expect(readFileSync(settingsFile, 'utf8')).toBe(other);
    } finally {
      rmSync(legacy, { recursive: true, force: true });
    }
  }, 120_000);

  it('S-BTN-73: seeding the arena\'s inference type is refused while another listed course declares a type it lacks', () => {
    const home = mkdtempSync(join(tmpdir(), 'baton-seed-other-course-'));
    try {
      gitInit(home);
      const settingsFile = join(home, '.baton', 'baton.json');
      const gpu = { description: 'a GPU class', values: '^a100$' };
      // An own course declaring its own type, as stage 1 allows while the arena declares none.
      const gpuJobs = {
        ...CREATE_PR_COURSE,
        capability_types: { ...CREATE_PR_COURSE.capability_types, gpu },
        legs: { ...CREATE_PR_COURSE.legs, review: { ...CREATE_PR_COURSE.legs.review, requires: { capabilities: ['inference:review', 'gpu:a100'] } } },
      };
      expect(validateCourse(gpuJobs)).toEqual([]);
      const courseFile = join(home, '.baton', 'courses', 'gpu-jobs', 'course.json');
      mkdirSync(dirname(courseFile), { recursive: true });
      writeFileSync(courseFile, JSON.stringify(gpuJobs, null, 2));
      const settings = JSON.stringify({ default_course: 'gpu-jobs', courses: [{ id: 'gpu-jobs', version: 1 }] });
      writeFileSync(settingsFile, settings);

      // Declaring {inference} alone would leave gpu-jobs' `gpu` undeclared: every later sync refused.
      const init = () => baton(home, 'repo', 'init', '--course', 'create-pr');
      expect(init).toThrow(/course gpu-jobs would then be refused at sync \(capability_types\.gpu: "gpu" differs from the arena declaration/);
      expect(readFileSync(settingsFile, 'utf8')).toBe(settings);
      expect(existsSync(join(home, '.baton', 'courses', 'create-pr'))).toBe(false);

      // Once the arena declares gpu, the seed joins it and both courses are accepted.
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(settings), capability_types: { gpu } }));
      init();
      const seeded = JSON.parse(readFileSync(settingsFile, 'utf8'));
      expect(seeded.capability_types).toEqual({ ...CREATE_PR_CAPABILITY_TYPES, gpu });
      expect(validateCourse(gpuJobs, parseCapabilityTypes(seeded.capability_types))).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 120_000);

  it('a repository still on pr: init with no --course moves the pin and keeps every file', () => {
    const legacy = mkdtempSync(join(tmpdir(), 'baton-legacy-'));
    try {
      gitInit(legacy);
      execFileSync('mkdir', ['-p', join(legacy, '.baton', 'courses', 'pr')]);
      const settings = { default_course: 'pr', courses: [{ id: 'pr', version: 1 }] };
      writeFileSync(join(legacy, '.baton', 'baton.json'), JSON.stringify(settings));
      writeFileSync(join(legacy, '.baton', 'courses', 'pr', 'course.json'), '{"kept":true}');
      const out = baton(legacy, 'repo', 'init', '--pin', OTHER_PIN);
      expect(out).toMatch(/course pr is now create-pr — its files are kept/);
      expect(JSON.parse(readFileSync(join(legacy, '.baton', 'baton.json'), 'utf8'))).toEqual(settings);
      expect(readFileSync(join(legacy, '.baton', 'courses', 'pr', 'course.json'), 'utf8')).toBe('{"kept":true}');
      expect(readFileSync(join(legacy, '.github', 'workflows', 'baton-sync.yml'), 'utf8')).toContain('ref: abababababababababababababababababababab');
      expect(readdirSync(join(legacy, '.baton', 'courses'))).toEqual(['pr']);
    } finally {
      rmSync(legacy, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('a repository still on pr beside a sourced course (B-33)', () => {
  it('init with no --course refuses a --pin its sources do not name, and otherwise moves their sources with the pin', () => {
    const legacy = mkdtempSync(join(tmpdir(), 'baton-legacy-'));
    try {
      gitInit(legacy);
      baton(legacy, 'repo', 'init', '--course', 'create-pr');
      const settingsFile = join(legacy, '.baton', 'baton.json');
      const { capability_types, ...settings } = JSON.parse(readFileSync(settingsFile, 'utf8'));
      const old = `github/${SELF.slug}/${'3'.repeat(40)}/create-pr`;
      // `pr` is the default, as a repository scaffolded before create-pr keeps it; create-pr's source is older.
      writeFileSync(settingsFile, JSON.stringify({ ...settings, default_course: 'pr', courses: [{ id: 'pr', version: 1 }, { ...settings.courses[0], source: old }] }, null, 2));
      const before = readFileSync(settingsFile, 'utf8');
      const workflow = readFileSync(join(legacy, '.github', 'workflows', 'baton-sync.yml'), 'utf8');
      expect(() => baton(legacy, 'repo', 'init', '--pin', OTHER_PIN)).toThrow(`--pin names immediately-run/baton@${'ab'.repeat(5)}`);
      expect(readFileSync(settingsFile, 'utf8')).toBe(before);
      expect(readFileSync(join(legacy, '.github', 'workflows', 'baton-sync.yml'), 'utf8')).toBe(workflow);
      const script = join(legacy, '.baton', 'courses', 'create-pr', 'legs', 'review.mjs');
      mkdirSync(join(legacy, '.baton', 'courses', 'create-pr', 'legs'), { recursive: true });
      writeFileSync(script, '// an older release\n');
      expect(baton(legacy, 'repo', 'init')).toContain(`create-pr now from ${SELF.sha.slice(0, 10)}`);
      const moved = JSON.parse(readFileSync(settingsFile, 'utf8'));
      expect(moved).toMatchObject({ default_course: 'pr', courses: [{ id: 'pr' }, { id: 'create-pr', source: sourceOf('create-pr') }] });
      expect(moved.capability_types).toEqual(capability_types);
      expect(readFileSync(script, 'utf8')).toBe('// an older release\n');
    } finally {
      rmSync(legacy, { recursive: true, force: true });
    }
  }, 120_000);
});

// B-33 (R-BTN-131, R-BTN-51): a course named by its source runs the source's graph exactly, and
// a repository replaces only the run of the legs it implements differently.
describe('course sources and leg overrides (B-33)', () => {
  let root: string;
  const legs = () => join(root, '.baton', 'courses', 'create-pr', 'legs');
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'baton-override-'));
    gitInit(root);
    baton(root, 'repo', 'init', '--own', '--pin', PIN, '--override', 'review');
    commitAll(root);
  }, 120_000);
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('--override seeds legs/<leg>.run.mjs calling the course’s own run; a leg the course lacks is refused before anything is written', () => {
    const seeded = readFileSync(join(legs(), 'review.run.mjs'), 'utf8');
    expect(seeded).toContain('export async function run(ctx, standard) {\n  return standard(ctx);\n}');
    expect(seeded).toContain('where `answer` is the verdict: approve or changes');
    expect(() => baton(root, 'repo', 'init', '--pin', PIN, '--override', 'deploy')).toThrow(/--override deploy: create-pr has no such leg — its legs are implement, run-tests, review, review-resolution, fix, adjudicate, merge/);
    expect(existsSync(join(legs(), 'deploy.run.mjs'))).toBe(false);
  });

  it('--force rewrites Baton’s files — the leg scripts, the course file — never the repository’s instructions or overrides', () => {
    const stub = join(legs(), 'merge.mjs');
    const md = join(legs(), 'merge.md');
    const override = join(legs(), 'review.run.mjs');
    const before = [stub, md, override].map((f) => readFileSync(f, 'utf8'));
    try {
      writeFileSync(stub, `${before[0]}\n// edited\n`);
      writeFileSync(md, `${before[1]}\n<!-- ours -->\n`);
      writeFileSync(override, `${before[2]}\n// ours\n`);
      baton(root, 'repo', 'init', '--pin', PIN, '--course', 'create-pr', '--own', '--force', '--override', 'review');
      expect(readFileSync(stub, 'utf8')).not.toContain('// edited');
      expect(readFileSync(md, 'utf8')).toContain('<!-- ours -->');
      expect(readFileSync(override, 'utf8')).toContain('// ours');
    } finally {
      [stub, md, override].forEach((f, i) => writeFileSync(f, before[i]));
    }
  }, 120_000);

  it('init moves a course’s source to this CLI’s commit and leaves the course’s files alone: the upgrade arrives through the source (B-139)', () => {
    // The owner's ruling on #333 (2026-11-26), "hands off": a sourced course comes from its
    // pinned source, so init rewrites none of its local files — not the course file, not a leg
    // script, not an instruction. Moving the pin is the carry-over.
    const settingsFile = join(root, '.baton', 'baton.json');
    const stub = join(legs(), 'fix.mjs');
    const graph = join(legs(), '..', 'course.json');
    const instructions = ['implement', 'fix'].map((leg) => join(legs(), `${leg}.md`));
    const override = join(legs(), 'review.run.mjs');
    const before = [stub, graph, override, ...instructions].map((file) => readFileSync(file, 'utf8'));
    const settings = JSON.parse(readFileSync(settingsFile, 'utf8'));
    const old = `github/${SELF.slug}/${'1'.repeat(40)}/create-pr`;
    writeFileSync(settingsFile, JSON.stringify({ ...settings, agent_command: 'mine', courses: [{ ...settings.courses[0], source: old, version: 1 }] }, null, 2));
    writeFileSync(stub, '// an older release\n');
    const legacy = JSON.parse(before[1]);
    for (const leg of Object.values(legacy.legs) as Record<string, unknown>[]) {
      delete leg.max_duration;
      delete leg.autonomous;
    }
    writeFileSync(graph, JSON.stringify(legacy));
    for (const file of instructions) writeFileSync(file, '<!-- home-owned instructions -->\n');
    writeFileSync(override, '// ours\nexport async function run(ctx, standard) { return standard(ctx); }\n');
    const local = () => [stub, graph, override, ...instructions].map((file) => readFileSync(file, 'utf8'));
    const untouched = local();
    try {
      expect(baton(root, 'repo', 'init', '--pin', PIN)).toContain(`create-pr now from ${SELF.sha.slice(0, 10)}`);
      const moved = JSON.parse(readFileSync(settingsFile, 'utf8'));
      expect(moved).toMatchObject({ agent_command: 'mine', courses: [{ id: 'create-pr', version: 1, source: sourceOf('create-pr') }] });
      expect(local()).toEqual(untouched);

      // Through the source: the course in force is the source's graph and leg script, with the
      // home's instructions and run override laid over the source's as overrides.
      commitAll(root);
      const shown = baton(root, 'course', 'show', 'create-pr');
      const parts = shown.split(/^--- (.+) ---\n/m);
      const blocks = new Map(parts.slice(1).flatMap((part, k, all) => (k % 2 ? [] : [[part, all[k + 1].trimEnd()] as const])));
      const block = (name: string) => blocks.get(name);
      // The source's graph is its committed bundle at SELF.sha. Since B-598 a ticket PR that
      // changes CREATE_PR_COURSE leaves that bundle for the refresh PR, so compare with the
      // committed bundle rather than the code's current constant.
      const committed = JSON.parse(readFileSync(join(ROOT, '.baton', 'courses', 'standard-create-pr', 'course.json'), 'utf8'));
      expect(splitCourseFile(JSON.parse(block('course.json')!)).graph).toEqual(splitCourseFile(committed).graph);
      expect(block('legs/fix.mjs')).not.toContain('// an older release');
      expect(block('legs/fix.mjs')).toContain('.baton/courses/create-pr/legs/fix.run.mjs'); // the current leg script, bundled
      expect(block('legs/fix.md')).toContain('Ask the owner only when blocked');
      expect(block('home override: legs/fix.md')).toBe('<!-- home-owned instructions -->');
      expect(block('home override: legs/review.run.mjs')).toContain('// ours');

      // init moves the settings entry with the source (its version, B-258); what else the home
      // owns it carries over itself — its agent's briefing, taken from a scratch home's defaults —
      // and a home-owned instruction keeps the source's standard text it wants. init keeps all of it, and still writes none of the course's files.
      const fresh = mkdtempSync(join(tmpdir(), 'baton-create-pr-v2-'));
      try {
        gitInit(fresh);
        baton(fresh, 'repo', 'init', '--course', 'create-pr');
        const defaults = JSON.parse(readFileSync(join(fresh, '.baton', 'baton.json'), 'utf8'));
        delete moved.courses[0].version;
        moved.agent_command += ` ${defaults.agent_command.slice(defaults.agent_command.indexOf(' "You are a Baton leg agent.'))}`;
        writeFileSync(settingsFile, JSON.stringify(moved));
        for (const file of instructions) {
          // The standard text is the source's, as the course shows it; the home owns its copy.
          const standard = `${block(`legs/${file.split('/').at(-1)!}`)!}\n`;
          writeFileSync(file, readFileSync(file, 'utf8') + standard);
        }
        const carried = local();
        baton(root, 'repo', 'init', '--pin', PIN);
        expect(JSON.parse(readFileSync(settingsFile, 'utf8'))).toMatchObject({
          agent_command: expect.stringMatching(/^mine .*harness's question tool/),
          courses: [{ id: 'create-pr', source: sourceOf('create-pr') }],
        });
        expect(local()).toEqual(carried);
        for (const file of instructions) {
          expect(readFileSync(file, 'utf8')).toMatch(/^<!-- home-owned instructions -->[\s\S]*Ask the owner only when blocked/);
        }
      } finally {
        rmSync(fresh, { recursive: true, force: true });
      }
    } finally {
      writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`);
      [stub, graph, override, ...instructions].forEach((file, i) => writeFileSync(file, before[i]));
      commitAll(root);
    }
  }, 180_000);

  it('the leg script runs the override at the claim’s snapshot, keeping its own close; one only in the working tree is not run; one with no run fails the leg', async () => {
    const agent = join(root, 'agent.sh');
    writeFileSync(agent, '#!/bin/sh\necho "$VERDICT"\n');
    chmodSync(agent, 0o755);
    const settingsFile = join(root, '.baton', 'baton.json');
    const override = join(legs(), 'review.run.mjs');
    const before = [readFileSync(settingsFile, 'utf8'), readFileSync(override, 'utf8')];
    const script = join(legs(), 'review.mjs');
    try {
      writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(before[0]), agent_command: agent }));
      process.env.VERDICT = 'changes';
      // A snapshot with no override runs the course's own run — even with one in the working tree.
      rmSync(override);
      const plain = { sha: commitAll(root) };
      writeFileSync(override, 'export async function run() { throw new Error("from the working tree"); }\n');
      expect(await (await load(script)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot: plain, leg: 'review' })).toEqual({ reached: 'reviewed', next: 'fix', verdict: 'changes' });
      // The override at the snapshot: its own work, then the course's run, its verdict kept.
      writeFileSync(override, `import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
export async function run(ctx, standard) {
  writeFileSync(join(ctx.checkout, 'override.ran'), ctx.leg);
  return { ...(await standard(ctx)), reached: 'reviewed' };
}
export async function close() { throw new Error('override close must not run'); }
`);
      const snapshot = { sha: commitAll(root) };
      rmSync(join(root, 'override.ran'), { force: true });
      const stub = await load(script);
      expect(await stub.run({ ticket: { id: 'A-1' }, checkout: root, snapshot, leg: 'review' })).toEqual({ reached: 'reviewed', next: 'fix', verdict: 'changes' });
      expect(readFileSync(join(root, 'override.ran'), 'utf8')).toBe('review');
      // The PR close still owns verification, even when the override exports a close.
      await expect(stub.close({ ticket: { id: 'A-1' }, checkout: root, leg: 'review' }, {
        reached: 'reviewed', next: 'fix', verdict: 'changes', pr: 'not a PR URL',
      })).rejects.toThrow('the review leg named no PR URL to write on');
      // An override exporting no run fails the leg, naming the file.
      writeFileSync(override, 'export const nothing = 1;\n');
      const broken = { sha: commitAll(root) };
      await expect((await load(script)).run({ ticket: { id: 'A-1' }, checkout: root, snapshot: broken, leg: 'review' })).rejects.toThrow('.baton/courses/create-pr/legs/review.run.mjs exports no run(ctx, standard)');
    } finally {
      delete process.env.VERDICT;
      writeFileSync(settingsFile, before[0]);
      writeFileSync(override, before[1]);
      commitAll(root);
    }
  }, 120_000);

  it('a --pin other than this CLI’s repository at its commit is refused before anything is written while a course names a source; with none, the pin moves', () => {
    const workflowFile = join(root, '.github', 'workflows', 'baton-sync.yml');
    const settingsFile = join(root, '.baton', 'baton.json');
    const workflow = readFileSync(workflowFile, 'utf8');
    const ownSettings = readFileSync(settingsFile, 'utf8');
    const parsedSettings = JSON.parse(ownSettings);
    const settings = JSON.stringify({ ...parsedSettings, courses: parsedSettings.courses.map((c: { id: string }) => ({ ...c, source: sourceOf(c.id) })) });
    writeFileSync(settingsFile, settings);
    expect(() => baton(root, 'repo', 'init', '--pin', OTHER_PIN)).toThrow(`--pin names immediately-run/baton@${'ab'.repeat(5)}, but this CLI is ${SELF.slug}@${SELF.sha.slice(0, 10)}, which the courses' sources name`);
    // A refused init reports no change it did not make.
    let said = '';
    try {
      baton(root, 'repo', 'init', '--course', 'bug-report', '--pin', OTHER_PIN);
    } catch (e) {
      said = String((e as { stdout?: unknown }).stdout);
    }
    expect(said).not.toContain('lists course bug-report');
    // Another repository at this very commit — a fork's pin — is refused just the same.
    expect(() => baton(root, 'repo', 'init', '--pin', `Fork-Owner/baton@${SELF.sha}`)).toThrow(`--pin names Fork-Owner/baton@${SELF.sha.slice(0, 10)}`);
    expect(readFileSync(workflowFile, 'utf8')).toBe(workflow);
    expect(readFileSync(settingsFile, 'utf8')).toBe(settings);
    try {
      // A repository whose courses name no source: its sync checks none, so its pin moves freely.
      const parsed = JSON.parse(settings);
      writeFileSync(settingsFile, JSON.stringify({ ...parsed, courses: parsed.courses.map(({ source: _s, ...c }: { source?: string }) => c) }, null, 2));
      baton(root, 'repo', 'init', '--pin', OTHER_PIN);
      expect(readFileSync(workflowFile, 'utf8')).toContain(`ref: ${'ab'.repeat(20)}`);
    } finally {
      writeFileSync(settingsFile, ownSettings);
      writeFileSync(workflowFile, workflow);
    }
  }, 120_000);

  it('--override replaces an older leg script, which could not load the override, even on a course with no source', () => {
    const settingsFile = join(root, '.baton', 'baton.json');
    const settings = readFileSync(settingsFile, 'utf8');
    const script = join(legs(), 'review.mjs');
    const original = readFileSync(script);
    try {
      const parsed = JSON.parse(settings);
      writeFileSync(settingsFile, JSON.stringify({ ...parsed, courses: parsed.courses.map(({ source: _s, ...c }: { source?: string }) => c) }, null, 2));
      writeFileSync(script, 'export async function run() { return null; } // a leg script from before overrides\n');
      baton(root, 'repo', 'init', '--pin', PIN, '--override', 'review');
      expect(readFileSync(script, 'utf8')).toContain('.baton/courses/create-pr/legs/review.run.mjs');
    } finally {
      writeFileSync(settingsFile, settings);
      writeFileSync(script, original);
      commitAll(root);
    }
  }, 120_000);

  it('init moves every course from this CLI’s repository: a second course’s source moves without rewriting its scripts', () => {
    const settingsFile = join(root, '.baton', 'baton.json');
    const before = readFileSync(settingsFile, 'utf8');
    try {
      baton(root, 'repo', 'init', '--pin', PIN, '--course', 'bug-report');
      const two = JSON.parse(readFileSync(settingsFile, 'utf8'));
      const old = (c: string) => `github/${SELF.slug}/${'2'.repeat(40)}/${c}`;
      // A third entry whose source names another course than its id: the sync refuses it; init leaves it.
      const stray = { id: 'docs-pr', version: 1, source: old('create-pr') };
      writeFileSync(settingsFile, JSON.stringify({ ...two, courses: [...two.courses.map((c: { id: string }) => ({ ...c, source: old(c.id) })), stray] }, null, 2));
      const trace = join(root, '.baton', 'courses', 'bug-report', 'legs', 'trace.mjs');
      mkdirSync(join(root, '.baton', 'courses', 'bug-report', 'legs'), { recursive: true });
      writeFileSync(trace, '// an older release\n');
      expect(baton(root, 'repo', 'init', '--pin', PIN, '--course', 'create-pr')).toContain(`create-pr, bug-report now from ${SELF.sha.slice(0, 10)}`);
      expect(JSON.parse(readFileSync(settingsFile, 'utf8')).courses.map((c: { source: string }) => c.source)).toEqual([sourceOf('create-pr'), sourceOf('bug-report'), old('create-pr')]);
      expect(readFileSync(trace, 'utf8')).toBe('// an older release\n');
    } finally {
      writeFileSync(settingsFile, before);
      rmSync(join(root, '.baton', 'courses', 'bug-report'), { recursive: true, force: true });
      commitAll(root);
    }
  }, 180_000);

  it('an override whose position is no edge is refused by the runner’s decision, before close writes anything', async () => {
    const override = join(legs(), 'review.run.mjs');
    const before = readFileSync(override, 'utf8');
    try {
      writeFileSync(override, "export async function run() { return { reached: 'merged', next: null, verdict: 'approve' }; }\n");
      const snapshot = { sha: commitAll(root) };
      const result = await (await load(join(legs(), 'review.mjs'))).run({ ticket: { id: 'A-1' }, checkout: root, snapshot, leg: 'review' });
      // The runner decides on the result before it calls close (runner.ts): a script bug suspends.
      expect(decide(result, graphOf(CREATE_PR_COURSE), 'review', 'pr-open')).toMatchObject({ bug: true, why: "reached merged, which is not an outcome of review (reviewed)", reached: 'pr-open', next: 'review' });
    } finally {
      writeFileSync(override, before);
      commitAll(root);
    }
  }, 120_000);

  it('the course test kit passes a course with an override, and fails one that exports no run or overrides no leg', () => {
    expect(baton(root, 'test-course', root, 'create-pr', '--base', 'none')).toContain('✓ no violations');
    const extra = join(legs(), 'deploy.run.mjs');
    const override = join(legs(), 'review.run.mjs');
    const before = readFileSync(override, 'utf8');
    try {
      writeFileSync(override, 'export const nothing = 1;\n');
      writeFileSync(extra, 'export async function run(ctx, standard) { return standard(ctx); }\n');
      let out = '';
      try {
        baton(root, 'test-course', root, 'create-pr', '--base', 'none');
      } catch (e) {
        out = String((e as { stdout?: unknown }).stdout);
      }
      expect(out).toContain('✗ legs-scripts: legs/review.run.mjs exports no run(ctx, standard)');
      expect(out).toContain('✗ legs-scripts: legs/deploy.run.mjs overrides no leg of the course');
    } finally {
      writeFileSync(override, before);
      rmSync(extra, { force: true });
    }
  }, 120_000);

  it('the kit fails a start leg that returns its position for a no-op agent with no PR (B-81), and passes the standard one', () => {
    // The scaffolded stub above — the standard one — already passed the same run in the test
    // before: its implement fails the no-op leg naming what it looked for.
    const script = join(legs(), 'implement.mjs');
    const before = readFileSync(script, 'utf8');
    try {
      writeFileSync(script, 'export async function run() { return { reached: "pr-open", next: "review" }; }\nexport async function handoff() { return null; }\nexport const close = () => "";\n');
      let out = '';
      try {
        baton(root, 'test-course', root, 'create-pr', '--base', 'none');
      } catch (e) {
        out = String((e as { stdout?: unknown }).stdout);
      }
      expect(out).toContain('✗ no-op: legs/implement.mjs returned {"reached":"pr-open","next":"review"} for an agent_command that exits 0 with no PR — the course opens PRs, so its start leg must verify one on the forge before returning its position, failing the leg naming what it looked for (B-81)');
    } finally {
      writeFileSync(script, before);
    }
  }, 120_000);
});

describe('courseSchemas: the sync posts a course\'s schemas (R-BTN-108, R-BTN-134)', () => {
  it('reads <course dir>/schemas/<name>@<n>.json as <course>:<name>@<n>, with the SHA-256 of its bytes', () => {
    const root = mkdtempSync(join(tmpdir(), 'baton-schemas-'));
    try {
      expect(courseSchemas(root, 'roadmap-pr')).toEqual({});
      const dir = join(root, '.baton', 'courses', 'roadmap-pr', 'schemas');
      mkdirSync(dir, { recursive: true });
      const text = '{ "type": "object" }\n';
      writeFileSync(join(dir, 'findings@2.json'), text);
      writeFileSync(join(dir, 'README.md'), 'not a schema');
      writeFileSync(join(dir, 'findings.json'), '{}');
      expect(courseSchemas(root, 'roadmap-pr')).toEqual({ schemas: [{ id: 'roadmap-pr:findings@2', digest: createHash('sha256').update(text).digest('hex'), schema: { type: 'object' } }] });
      writeFileSync(join(dir, 'broken@1.json'), '{');
      expect(() => courseSchemas(root, 'roadmap-pr')).toThrow(/schemas\/broken@1\.json is not JSON/);
      // The old location, `.baton/schemas/<course>/`, is read no more (B-52): a repository that
      // still keeps schemas there posts none of them.
      const old = join(root, '.baton', 'schemas', 'roadmap-pr');
      mkdirSync(old, { recursive: true });
      writeFileSync(join(old, 'left@1.json'), '{ "type": "object" }\n');
      rmSync(join(dir, 'broken@1.json'));
      expect(courseSchemas(root, 'roadmap-pr')).toEqual({ schemas: [{ id: 'roadmap-pr:findings@2', digest: createHash('sha256').update(text).digest('hex'), schema: { type: 'object' } }] });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('readBoard resolves qualified dependencies against their boards (B-113)', () => {
  /** A repository whose one ticket waits on `baton:T-9`, `baton` named in the repos map. */
  const scaffold = async (): Promise<string> => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-b113-'));
    gitInit(dir);
    mkdirSync(join(dir, 'tickets'), { recursive: true });
    writeFileSync(join(dir, 'tickets', 'one.mdx'), '---\nid: T-1\ntitle: One\ndepends_on:\n  - baton:T-9\n---\n');
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://github.com/immediately-run/docs.git'], { stdio: 'ignore' });
    expect(await initMain([], { root: dir, log: () => {} })).toBe(0);
    // The repos map names the dependency's repository, as fieldhouse's will name baton.
    const settings = join(dir, '.baton', 'baton.json');
    const json = JSON.parse(readFileSync(settings, 'utf8')) as Record<string, unknown>;
    writeFileSync(settings, JSON.stringify({ ...json, repos: { baton: 'immediately-run/baton' } }, null, 2));
    commitAll(dir);
    return dir;
  };
  /** A transport answering the sync's four calls, remembering the dependencies asked for and the
   *  stations posted; `done` decides the dependency's standing on its own board. */
  const answering = (done: boolean): { transport: Transport; asked: string[][]; tickets: () => Record<string, unknown>[]; stations: () => Record<string, { next: { leg: string; state: string; waiting_on?: string }[] }> } => {
    const asked: string[][] = [];
    let posted: Record<string, { next: { leg: string; state: string; waiting_on?: string }[] }> = {};
    let tickets: Record<string, unknown>[] = [];
    let observation = 0;
    const transport: Transport = async (req) => {
      const path = new URL(req.url).pathname;
      const body = path.endsWith('/observation') || path.endsWith('/dependencies') || path.endsWith('/board')
        ? JSON.parse(await req.clone().text() || '{}') as Record<string, unknown> : {};
      const answer = path === '/v1/sync/observation' ? { sha: null, observation: ++observation }
        : path === '/v1/sync/head' ? { sha: null }
        : path === '/v1/sync/dependencies' ? { dependencies: (body.ids as string[]).map((t) => ({ ticket: t, done })) }
        : { ok: true, upserted: 1, deleted: 0, confirmed: 0, stale_released: 0 };
      if (path === '/v1/sync/dependencies') asked.push(body.ids as string[]);
      if (path === '/v1/sync/board') {
        posted = (body as { stations: typeof posted }).stations;
        tickets = body.tickets as typeof tickets;
      }
      return new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    return { transport, asked, tickets: () => tickets, stations: () => posted };
  };
  let dir: string;
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = undefined as unknown as string; });

  it('S-BTN-72: the Markdown source posts only open dependencies bound to the start leg', async () => {
    dir = await scaffold();
    const waiting = answering(false);
    const facts = join(dir, 'facts.json');
    writeFileSync(facts, '[]');
    const args = parseSyncArgs(['--root', dir, '--url', 'https://baton.test', '--facts', facts, '--token', 't1'], {});
    expect(await syncMain({ ...args, transport: waiting.transport, log: () => {} })).toBe(0);
    expect(waiting.asked).toEqual([['baton:T-9']]);
    expect(waiting.stations()['T-1'].next).toEqual([{ leg: 'implement', state: 'ready', waiting_on: null }]);
    expect(waiting.tickets()).toMatchObject([{ id: 'T-1', depends_on: [], depends_at: [{ ticket: 'baton:T-9', leg: 'implement', done: true }] }]);
    // The source stops posting the edge once the target is done.
    const ready = answering(true);
    expect(await syncMain({ ...args, transport: ready.transport, log: () => {} })).toBe(0);
    expect(ready.tickets()).toMatchObject([{ id: 'T-1', depends_at: [] }]);
    expect(ready.stations()['T-1'].next).toEqual([{ leg: 'implement', state: 'ready', waiting_on: null }]);
  }, 30_000);

  it('a ticket with no qualified dependency asks for none', async () => {
    dir = mkdtempSync(join(tmpdir(), 'baton-b113-'));
    gitInit(dir);
    mkdirSync(join(dir, 'tickets'), { recursive: true });
    writeFileSync(join(dir, 'tickets', 'one.mdx'), '---\nid: T-1\ntitle: One\n---\n');
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://github.com/immediately-run/docs.git'], { stdio: 'ignore' });
    expect(await initMain([], { root: dir, log: () => {} })).toBe(0);
    commitAll(dir);
    const none = answering(true);
    const facts = join(dir, 'facts.json');
    writeFileSync(facts, '[]');
    const args = parseSyncArgs(['--root', dir, '--url', 'https://baton.test', '--facts', facts, '--token', 't1'], {});
    expect(await syncMain({ ...args, transport: none.transport, log: () => {} })).toBe(0);
    expect(none.asked).toEqual([]);
    expect(none.stations()['T-1'].next).toEqual([{ leg: 'implement', state: 'ready', waiting_on: null }]);
  }, 30_000);

  it('S-BTN-241: a completed foreign whole-ticket wait still reaches board acceptance', async () => {
    dir = await scaffold();
    writeFileSync(join(dir, 'tickets', 'one.mdx'), '---\nid: T-1\ntitle: One\nwaits_for: [baton:T-9]\n---\n');
    commitAll(dir);
    const done = answering(true);
    const facts = join(dir, 'facts.json');
    writeFileSync(facts, '[]');
    const args = parseSyncArgs(['--root', dir, '--url', 'https://baton.test', '--facts', facts, '--token', 't1'], {});
    expect(await syncMain({ ...args, transport: done.transport, log: () => {} })).toBe(0);
    expect(done.asked).toEqual([['baton:T-9']]);
    expect(done.tickets()).toMatchObject([{ id: 'T-1', depends_on: [], depends_at: [{ ticket: 'baton:T-9', done: true }] }]);
    expect(done.stations()['T-1'].next).toEqual([{ leg: 'implement', state: 'ready', waiting_on: null }]);
  }, 30_000);

  it('a self-qualified dependency — the checkout\'s own id, `.git` and all — reads as its local id, never asked of the read (round 1)', async () => {
    // Round 1's case: the map named the own repository with a `.git` suffix (or not at all), so
    // `docs:T-9` posted by docs was sent to the read — which refused it as another
    // repository's, failing the whole run for a spelling §3.1 permits.
    dir = mkdtempSync(join(tmpdir(), 'baton-b113-'));
    gitInit(dir);
    mkdirSync(join(dir, 'tickets'), { recursive: true });
    writeFileSync(join(dir, 'tickets', 'one.mdx'), '---\nid: T-1\ntitle: One\ndepends_on:\n  - docs:T-9\n---\n');
    writeFileSync(join(dir, 'tickets', 'T-9.mdx'), '---\nid: T-9\ntitle: Nine\n---\n');
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://github.com/immediately-run/docs.git'], { stdio: 'ignore' });
    expect(await initMain([], { root: dir, log: () => {} })).toBe(0);
    const settings = join(dir, '.baton', 'baton.json');
    const json = JSON.parse(readFileSync(settings, 'utf8')) as Record<string, unknown>;
    writeFileSync(settings, JSON.stringify({ ...json, repos: { docs: 'immediately-run/docs.git' } }, null, 2));
    commitAll(dir);
    const facts = join(dir, 'facts.json');
    writeFileSync(facts, '[]');
    const args = parseSyncArgs(['--root', dir, '--url', 'https://baton.test', '--facts', facts, '--token', 't1'], {});
    // T-9 live and open: the local rule holds the leg, and the read is asked nothing.
    const open = answering(false);
    expect(await syncMain({ ...args, transport: open.transport, log: () => {} })).toBe(0);
    expect(open.asked).toEqual([]);
    expect(open.tickets()).toContainEqual(expect.objectContaining({ id: 'T-1', depends_at: [{ ticket: 'docs:T-9', leg: 'implement', done: true }] }));
    expect(open.stations()['T-1'].next).toEqual([{ leg: 'implement', state: 'ready', waiting_on: null }]);
    // T-9 closed done in this checkout's own reading: its qualified spelling is done here — the
    // read's answer (still not done, one post behind) is never asked for.
    writeFileSync(join(dir, 'tickets', 'T-9.mdx'), '---\nid: T-9\ntitle: Nine\nstatus: done\n---\n');
    commitAll(dir);
    const done = answering(false);
    expect(await syncMain({ ...args, transport: done.transport, log: () => {} })).toBe(0);
    expect(done.asked).toEqual([]);
    expect(done.stations()['T-1'].next).toEqual([{ leg: 'implement', state: 'ready', waiting_on: null }]);
  }, 30_000);
});

// S-BTN-309: an ordinary base merge is not implementation work; an edited merge can be.
it('compares the full push to the tree from just merging the base', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'baton-push-test-'));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (file: string, content: string) => { writeFileSync(join(cwd, file), content); git('add', file); };
  try {
    git('init', '-b', 'main');
    git('commit', '--allow-empty', '-m', 'initial');
    git('branch', 'work');
    write('base', 'new base content');
    git('commit', '-m', 'base change');
    git('switch', 'work');
    write('implementation', 'first draft');
    git('commit', '-m', 'implementation');
    const before = git('rev-parse', 'HEAD');
    git('merge', '--no-ff', 'main', '-m', 'base only');
    expect(changedBeyondBase(git, before, 'HEAD', 'main')).toBe(false);
    const merged = git('rev-parse', 'HEAD');
    git('commit', '--allow-empty', '-m', 'no tree change');
    expect(changedBeyondBase(git, merged, 'HEAD', 'main')).toBe(false);
    write('implementation', 'fix after the merge, in the same push');
    git('commit', '-m', 'fix');
    expect(changedBeyondBase(git, before, 'HEAD', 'main')).toBe(true);
    git('switch', '-c', 'edited-merge', before);
    git('merge', '--no-ff', '--no-commit', 'main');
    write('implementation', 'fix in the merge itself');
    git('commit', '-m', 'base plus fix');
    expect(changedBeyondBase(git, before, 'HEAD', 'main')).toBe(true);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

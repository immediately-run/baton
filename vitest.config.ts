// vitest.config.ts — Baton under test on both hosts (BATON_SPEC §13a R-BTN-29, S-BTN-31): the
// `cloudflare` project runs every test in the Workers runtime; the `local` project runs every
// integration scenario again against the local Node host (R-BTN-55), plus the tests only Node
// can run. The test signing keys are made here, per run, and exist only in these bindings:
// wrangler.toml has no BATON_TEST_BINDINGS, so the deployed Worker never trusts them, and a
// local start refuses them (src/local/main.ts).
import { defineConfig, type Plugin } from 'vitest/config';
import { JUnitReporter, type Reporter } from 'vitest/node';
import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { exportJWK, generateKeyPair } from 'jose';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname, matchesGlob } from 'node:path';
import { GATE_FILES, GATE_REPORT } from './src/defaults/gate-failures.ts';
import { makeKey } from './test/lib/sshKeys.ts';
import type { Config } from './src/core/ports.ts';
import nodeTestProject from './tsconfig.test-node.json' with { type: 'json' };

/** The test credentials (R-BTN-13): tokens, their hashes and their policy — the shapes the
 *  TOKEN_HASHES and CREDENTIALS Worker secrets take in production (R3-1208). The `test`
 *  credential exists only here, and only it may send test_harness (R-BTN-32). */
export const TEST_TOKENS = { 'vm-a': 'tok-vm-a', mac: 'tok-mac', test: 'tok-test', 'vm-b': 'tok-vm-b' };
// B-104: the holdings the runner tests declare too — a seed credential's allow-list is its
// grant, so rule 4's H = declared ∩ allow-list needs them listed here.
const VENUE = ['agent-venue', 'authentication', 'llm-call', 'create-pr', 'drivable-browser', 'mcp-chrome', 'none',
  'key:anthropic', 'key:zai', 'key:opencode-go', 'key:deepinfra', 'dependency:claude-code', 'dependency:opencode-v2', 'capability:code-generation-llm', 'capability:review-llm',
  'inference:codegen-implement', 'inference:review'];
const CREDENTIALS = {
  'vm-a': { hostname: 'vm-a', allowed_capabilities: VENUE },
  'vm-b': { hostname: 'vm-b', allowed_capabilities: VENUE },
  mac: { hostname: 'owner-mac', allowed_capabilities: [...VENUE, 'human-operator'] },
  test: { hostname: 'harness', allowed_capabilities: [...VENUE, 'human-operator'] },
  // A credential whose token hash was removed: revoked.
  gone: { hostname: 'vm-gone', allowed_capabilities: VENUE },
};
const sha = (t: string) => createHash('sha256').update(t).digest('hex');

async function testKeys() {
  const { publicKey, privateKey } = await generateKeyPair('ES256', { extractable: true });
  const pub = { ...(await exportJWK(publicKey)), kid: 'baton-test', alg: 'ES256', use: 'sig' };
  const priv = { ...(await exportJWK(privateKey)), kid: 'baton-test', alg: 'ES256' };
  return { jwks: JSON.stringify({ keys: [pub] }), priv: JSON.stringify(priv) };
}

/** wrangler.toml's top-level `[vars]`: the production Worker's settings, which the local
 *  project's host takes too, so both hosts run with the same values. The block runs to the next
 *  section header or to the end of the file — since B-224 removed `[env.staging]`, it is last. */
function wranglerVars(): Record<string, string> {
  const toml = readFileSync(resolve(import.meta.dirname, 'wrangler.toml'), 'utf8');
  const block = /^\[vars\]\n([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(toml)?.[1] ?? '';
  // Basic strings ("…") and TOML literal strings ('…', for JSON values).
  return Object.fromEntries([...block.matchAll(/^([A-Z_]+) = (?:"([^"]*)"|'([^']*)')$/gm)].map((m) => [m[1], m[2] ?? m[3]]));
}

/** The tests' own repositories: the seed production ran until 2026-12-02 (`docs`, then
 *  `baton`), without `owner_keys`. The tests are written against these two, not against whatever
 *  arenas the deployed instance serves; `test/unit/seed-owners.test.ts` checks `wrangler.toml`'s
 *  own seed. */
const TEST_SEED = [
  { id: 'docs', github: 'immediately-run/docs', default_branch: 'main',
    sync_workflow: '.github/workflows/baton-sync.yml', cut_over: false,
    transcript_repos: ['immediately-run/claude-sessions', 'immediately-run-worker/session-transcripts'] },
  { id: 'baton', github: 'immediately-run/baton', default_branch: 'main', sync_workflow: '.github/workflows/baton-sync.yml', cut_over: true },
];

/** §13a: tests run on an instance whose repositories have no owners — a test's own owner key is
 *  the one it registers (B-91's seed makes an installed deployment's repository owned from its
 *  first start; B-91's own test runs `wrangler.toml`'s entry). Two groups of vars are the tests' own: the seed (with no
 *  `owner_keys`, `TEST_SEED`), and the Access audience and owner a test signs as (`owner@example.com`;
 *  R-BTN-16) — `wrangler.toml` carries no Access setting (R3-1208's restatement sets none), so
 *  these and the team beside them come from `bindings` too. Every other var `wrangler.toml`
 *  sets is the instance's own. */
function testVars(vars: Record<string, string>): Record<string, string> {
  const out = { ...vars };
  out.BATON_REPOSITORIES = JSON.stringify(TEST_SEED);
  out.BATON_RECOVERY_REPOSITORY = ''; // No arena forwards incidents from a test host.
  out.ACCESS_AUD = 'baton-test-aud';
  out.OWNER_EMAILS = 'owner@example.com';
  return out;
}

/** Schema migrations and the dashboard's built files load as text, as wrangler's Text rule
 *  bundles them. A stylesheet is re-id'd first — as `.js`, whose bytes it still are — because
 *  Vitest empties every CSS module it is not told to process: the file is data the front
 *  serves, never style a test run applies. */
const textModules: Plugin = {
  name: 'baton-text-modules',
  enforce: 'pre',
  resolveId(source, importer) {
    if (!source.endsWith('.css') || !importer || source.startsWith('baton-text:')) return null;
    return `baton-text:${resolve(dirname(importer), source)}.js`;
  },
  load(id) {
    const virtual = /^baton-text:(.*)\.js$/.exec(id)?.[1];
    const plain = id.split('?')[0];
    const file = virtual ?? (/\.(sql|html)$/.test(plain) || /[\\/]dashboard[\\/]dist[\\/]app\.js$/.test(plain) ? plain : null);
    if (!file) return null;
    return `export default ${JSON.stringify(readFileSync(file, 'utf8'))};`;
  },
};

/** The repository scripts' own tests, beside them (B-180: scripts/link-spec-refs.test.mjs,
 *  scripts/lib/stripFrontmatter.test.mjs): Node only, they read the checkout. */
const SCRIPT_TESTS = ['scripts/**/*.test.mjs'];

/** The tests only the local project runs: they need Node (the request queue, the file scan,
 *  the runner's leg child processes). It also runs every integration scenario */
const NODE_ONLY = nodeTestProject.files;
/** R3-1258 (§15): `npm run test:load` — the envelope mix on the local host alone (G-BTN-77);
 *  the Cloudflare budgets are read on production (B-224), never from a staging run. It runs
 *  only when that script asks (`BATON_LOAD_TEST=1`), never in `npm test` or CI's suite: its
 *  assertions are latency budgets, which a shared CI machine misses by its own load (22 of 200
 *  claims over 500 ms on this PR's run), and a suite that fails on the machine's weather is no
 *  check of the code. */
const LOAD_TEST = ['test/load/**'];
const RUN_LOAD_TEST = process.env.BATON_LOAD_TEST === '1';
const host = (name: string) => ({ '#host': resolve(import.meta.dirname, `test/hosts/${name}.ts`) });

/** The test SSH keys (R-BTN-13 as amended, R3-1239): one of each type, made per run, seeded
 *  through BATON_KEYS as production seeds its own; their private halves exist only in the
 *  TEST_SSH_KEYS binding the harness signs with. */
const sshKeys = await Promise.all([
  makeKey('ssh-ed25519', 'vm-ed'),
  makeKey('ecdsa-sha2-nistp256', 'vm-p256'),
  makeKey('sk-ssh-ed25519@openssh.com', 'vm-sk-ed'),
  makeKey('sk-ecdsa-sha2-nistp256@openssh.com', 'vm-sk-p256'),
]);

const keys = await testKeys();
/** R-BTN-113 (B-459): a leg-join signing key made per run, in BATON_LEG_JOIN_KEYS's shape — the
 *  binding a deployment's owner sets as a Worker secret. It exists only in these bindings;
 *  wrangler.toml names no such key. */
const legJoinKey = { ...generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' }), kid: 'baton-test-join' };
const bindings = {
  BATON_TEST_BINDINGS: 'true',
  TEST_FIDO_ATTESTERS: Buffer.concat([Buffer.of(4), Buffer.from(sshKeys[1].privateJwk.x!, 'base64url'), Buffer.from(sshKeys[1].privateJwk.y!, 'base64url')]).toString('base64'),
  // B-254 (R-BTN-197, S-BTN-227): under the test bindings this run's Baton plays one whose code
  // serves `min` 0.1.4 — a Baton that has dropped what 0.1.3 sends — so the scenario's old
  // clients are refused and the suite's own requests (the hosts' `call` names baton/0.1.5) are
  // served. The code's MIN_CLIENT is a constant no deploy or setting raises; a test binding
  // (§13a, like BATON_TEST_BINDINGS itself) is the only word for it, and no deploy sets it.
  TEST_MIN_CLIENT: '0.1.4',
  TEST_MIN_DIBBER: '0.1.0',
  TEST_OIDC_JWKS: keys.jwks,
  TEST_ACCESS_JWKS: keys.jwks,
  TEST_SIGNING_JWK: keys.priv,
  BATON_LEG_JOIN_KEYS: JSON.stringify([legJoinKey]),
  ACCESS_TEAM_DOMAIN: 'baton-test.cloudflareaccess.com',
  ACCESS_AUD: 'baton-test-aud',
  OWNER_EMAILS: 'owner@example.com',
  TOKEN_HASHES: JSON.stringify(Object.fromEntries(Object.entries(TEST_TOKENS).map(([id, t]) => [id, sha(t)]))),
  CREDENTIALS: JSON.stringify(CREDENTIALS),
  BATON_KEYS: JSON.stringify(sshKeys.map((k) => ({ key: k.publicKey, name: k.name, allowed_capabilities: VENUE }))),
  TEST_SSH_KEYS: JSON.stringify(sshKeys),
  // R-BTN-73: the GitHub App's webhook secret, the run's own.
  // R-BTN-93/94 (R3-1262): the GitLab issuer the deployment trusts, and its key set under the test bindings.
  BATON_FORGE_SECRETS: JSON.stringify({
    lab: { forge: 'gitlab', gitlab_issuer: 'https://gitlab.test' },
    'hook-lab': { forge: 'gitlab', webhook: 'hook-lab-test-secret' },
    'hook-tea': { forge: 'gitea', webhook: 'hook-tea-test-secret' },
    'hook-gh': { forge: 'github', webhook: 'hook-gh-test-secret', webhook_sources: [
      { forge: 'github', host: 'code.test:443', webhook: 'code-test-secret' },
      { forge: 'gitea', host: 'tea.test', webhook: 'other-forge-test-secret' },
    ] },
  }),
  TEST_GITLAB_JWKS: keys.jwks,
  BATON_PROVENANCE_IDENTITIES: JSON.stringify({ [['immediately-run', 'docs'].join('/')]: { human: 1001, owner_agent: 1002 } }),
  BATON_GITHUB_WEBHOOK_SECRET: `test-webhook-${createHash('sha256').update(String(Math.random())).digest('hex').slice(0, 16)}`,
};

/** A run-tests gate shares its host with other sandboxes, where a test that takes 1 s alone can pass
 *  vitest's default 5 s. A red gate for that sends a ticket to `fix` with nothing to fix. No
 *  assertion reads this: a hung test fails later, not never. */
const testTimeout = 30_000;

const gateFailuresPath = process.env[GATE_REPORT];
const gateFiles: string[] = JSON.parse(process.env[GATE_FILES] || '[]');
const includeGateFiles = (patterns: string[]) => gateFiles.length
  ? gateFiles.filter((file) => patterns.some((pattern) => matchesGlob(file, pattern))) : patterns;
const gateReporter: Reporter = {
  onTestRunEnd(modules, errors, reason) {
    if (!gateFailuresPath || errors.length || reason !== 'failed' || modules.some((m) => m.errors().length)) return;
    const failures = modules.flatMap((m) => [...m.children.allTests('failed')].flatMap((t) => {
      const result = t.result();
      if (result.state !== 'failed') return [];
      const name = `${m.project.name}: ${t.fullName}`;
      return result.errors.map((e) => ({ file: m.relativeModuleId, name,
        fingerprint: sha(JSON.stringify([e.name, e.message?.replaceAll(import.meta.dirname, '<checkout>')])) }));
    }));
    if (failures.length) writeFileSync(gateFailuresPath, JSON.stringify(failures), { flag: 'wx' });
  },
};

const reportFile = process.env.BATON_TEST_REPORT;
// Vitest's JUnit report only enumerates test cases. Do not offer a partial verdict on a
// run with an unhandled error as well as a reported timeout.
function gateReport(outputFile: string): Reporter {
  const junit = new JUnitReporter({ outputFile, addFileAttribute: true, includeConsoleOutput: false });
  let context: Parameters<JUnitReporter['onInit']>[0];
  return {
    async onTestRunEnd(modules, errors, reason) {
      if (errors.length || reason === 'interrupted') return;
      await junit.onInit(context);
      await junit.onTestRunEnd(modules);
      // Compare hosts even when the XML stays on the runner. Preserve repeated
      // names, distinguish projects and ignore worker order. Diagnostic only.
      const cases: string[] = [];
      const skipped: string[] = [];
      for (const module of modules) {
        for (const test of module.children.allTests()) {
          const id = [module.project.name, module.relativeModuleId, test.fullName];
          cases.push(JSON.stringify(id));
          const result = test.result();
          if (result.state === 'skipped') skipped.push(JSON.stringify([...id, test.options.mode, result.note]));
        }
      }
      console.log(`Baton suite v1: cases=${cases.length}:${sha(cases.sort().join('\n'))} skipped=${skipped.length}:${sha(skipped.sort().join('\n'))}`);
    },
    onInit(ctx) { context = ctx; },
  };
}

export default defineConfig({
  test: {
    // Gate suites share the host with other claims. Leave standalone and CI
    // runs unchanged; the CLI's --maxWorkers can override the trial.
    ...(gateFailuresPath ? { maxWorkers: 2 } : {}),
    ...(reportFile || gateFailuresPath ? { reporters: ['default',
      ...(reportFile ? [gateReport(reportFile)] : []), ...(gateFailuresPath ? [gateReporter] : []),
    ] } : {}),
    projects: [
      {
        // B-91: `testVars` — the same vars, no seeded owner keys, and the test Access audience
        // and owner. The bindings come last: miniflare's merge lets the second argument win, as
        // the local project's spread does.
        plugins: [cloudflareTest(async () => ({
          wrangler: { configPath: './wrangler.toml' },
          miniflare: { serviceBindings: { BATON_RECOVERY_OBSERVER: () => new Response(null, { status: 503 }) },
            bindings: { ...testVars(wranglerVars()), ...bindings }, r2Buckets: ['BATON_EVENT_ARCHIVE'] },
        }))],
        resolve: { alias: host('cloudflare') },
        test: {
          name: 'cloudflare',
          testTimeout,
          // Worker startup and storage teardown share the same bounded budget as a test.
          hookTimeout: testTimeout,
          globalSetup: ['./test/global-setup.ts'],
          setupFiles: ['./test/setup.ts'],
          include: includeGateFiles(['test/**/*.test.ts']),
          exclude: [...NODE_ONLY, ...LOAD_TEST, 'test/ui/**', 'test/unit/local-event-archive.test.ts'],
        },
      },
      {
        plugins: [textModules],
        resolve: { alias: host('local') },
        test: {
          name: 'local',
          testTimeout,
          environment: 'node',
          globalSetup: ['./test/global-setup.ts'],
          setupFiles: ['./test/setup.ts'],
          include: includeGateFiles(['test/integration/**/*.test.ts', 'test/unit/runner-protocol.test.ts', 'test/unit/local-event-archive.test.ts', ...(RUN_LOAD_TEST ? LOAD_TEST : []), ...NODE_ONLY, ...SCRIPT_TESTS]),
          provide: { localConfig: { ...testVars(wranglerVars()), ...bindings } as Config },
        },
      },
      {
        // B-193: the dashboard's own tests — React in a DOM (jsdom), @testing-library/react,
        // and the source gate (Decision 6a), which reads the checkout from Node. Nothing here
        // runs in the Workers runtime or against the local host: the client speaks HTTP only,
        // and these tests never do.
        oxc: { jsx: { runtime: 'automatic' } },
        test: {
          name: 'ui',
          testTimeout,
          environment: 'jsdom',
          include: includeGateFiles(['test/ui/**/*.test.{ts,tsx}']),
        },
      },
    ],
  },
});

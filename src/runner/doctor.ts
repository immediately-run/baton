import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { parseArgs as parseDoctorArgs, stripVTControlCharacters } from 'node:util';
import { DEFAULT_URL } from '../client/config.mjs';
import { clientVersion, workingTreeOf } from '../client/version.mjs';
import { signingKey } from '../client/sign.mjs';
import { checkBearerTransport, loopbackHostname } from '../client/transport.mjs';
import { parseApiKeyLine } from '../core/auth';
import { isCapabilityName } from '../core/validate';
import { compareVersions, parseClientVersions, parseVersion } from '../shared/versions.mjs';
import { runnerHome } from '../defaults/homes';
import { splitWords } from '../defaults/agent-words';
import { forgeClient, inferForge, publicHost } from '../defaults/forges';
import { hostOf } from '../defaults/forges/remote';
import { fromRemote } from '../defaults/forges/targets';
import { remoteUrl } from '../defaults/remote-slug';
import { resolveSyncAuth, resolveSyncOrigin } from '../defaults/sync';
import { envAuth } from './api';
import { LEG_PROCESS, loadExecutor, type Handle } from './executor';
import { homeScope } from './home';
import { startObserved } from './lifecycle';
import { hostRunnerConfig, hostMaskEnv, namedAgentCommand, parseRunArgs, runnerExecutorSource } from './main';
import { maskLegOutput, namesASecret, runnerConfigPath, secretValues } from './mask';

const GUIDE = 'docs/runbooks/baton-doctor.mdx';
const USAGE = 'Usage: baton doctor [--role admin|owner|runner|sync] [--json] [-i KEY] [--url URL] [--home DIR] [--repository ID]\n';
type Row = { check: string; status: 'pass' | 'fail' | 'unchecked' | 'warn'; detail?: string; fix?: string };
type Add = (check: string, ok: boolean | undefined, detail?: string, fix?: string) => void;

/** Null when the child exited 0 (with the expected answer, when one is given), otherwise what
 *  happened, worded without the child's output, which can carry a credential (R-BTN-144). */
function failure(file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, expected?: string, timeout = 60_000) {
  return new Promise<string | null>((resolve) => {
    execFile(file, args, { cwd, env, timeout, killSignal: 'SIGKILL' }, (error, stdout) => {
      const code: unknown = error?.code;
      if (!error) resolve(expected === undefined || stripVTControlCharacters(stdout).trim() === expected ? null : 'gave another answer');
      else if (code === 'ENOENT') resolve('is not installed or not on PATH');
      else if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') resolve('gave another answer');
      else if (error.killed) resolve(`timed out after ${timeout / 1000}s`);
      else if (typeof code === 'number') resolve(`exited with code ${code}`);
      else resolve(error.signal ? `was stopped by ${error.signal}` : 'could not be started');
    }).stdin?.end();
  });
}

const command = async (...args: Parameters<typeof failure>) => await failure(...args) === null;

/** Use the gate's forge transport. The result is advisory: no PR is changed and a host that
 * cannot promote a draft can still run gates for ready PRs. */
async function draftReadinessRow(home: string, env: NodeJS.ProcessEnv, fetchImpl: typeof fetch): Promise<Row> {
  const check = 'GitHub draft readiness';
  try {
    const remote = remoteUrl(home);
    const target = remote && fromRemote(remote, false, env);
    if (!target || target.forge !== 'github') return { check, status: 'unchecked', detail: 'origin names no known GitHub repository' };
    const forge = forgeClient(target, { env, fetchImpl, checkout: home, run: (file, args, cwd) =>
      execFileSync(file, args, { cwd, env: { ...env, GH_PROMPT_DISABLED: '1' }, timeout: 30_000,
        killSignal: 'SIGKILL', encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) });
    const route = await forge.probeDraftReady?.();
    if (route) return { check, status: 'pass', detail: route === 'graphql' ? 'GraphQL readiness probe passed' : 'forge advertises the REST route' };
  } catch { /* Do not report child output or the forge's refusal. */ }
  return { check, status: 'warn', detail: 'cannot confirm draft promotion on this host; ready PRs can still be gated' };
}

/** The `gh api` read of the checkout's own repository, from the same `origin` the dry-run push
 *  uses, or why there is none: no forge path, a forge `gh` does not serve, or a host (an SSH
 *  alias, a self-hosted forge) `gh` holds no login for. */
async function originRead(home: string, env: NodeJS.ProcessEnv): Promise<{ args: string[] } | { none: string }> {
  const none = 'origin names no repository gh can read';
  const [path] = homeScope(home);
  const named = path ? hostOf(remoteUrl(home) ?? '') : null;
  if (!named) return { none };
  // GitHub's own host for SSH over port 443.
  const host = named === 'ssh.github.com' ? publicHost('github') : named;
  const forge = inferForge(host);
  if (forge && forge !== 'github') return { none };
  // A git proxy on this machine stands for the forge gh defaults to.
  const local = loopbackHostname(host.replace(/:\d+$/, ''));
  if (!forge && !local && (await failure('gh', ['auth', 'token', '--hostname', host], home, env))?.startsWith('exited')) {
    return { none: "gh has no login for origin's host" };
  }
  return { args: ['api', ...(local ? [] : ['--hostname', host]), '--silent', `repos/${path}`] };
}

async function probe<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([run(controller.signal), new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new Error('probe timed out')); }, 30_000);
    })]);
  } finally { clearTimeout(timer); }
}

/** The harness program a command names, by path or bare name. Any other is a custom command,
 *  never named in the report. */
function knownAgent(configured: string): 'claude' | 'opencode' | undefined {
  try {
    const name = basename(splitWords(configured)[0] ?? '');
    return name === 'claude' || name === 'opencode' ? name : undefined;
  } catch { return undefined; }
}

/** The checkout's `agent_command` wins over `--harness` (B-83). Said when the operator named a
 *  harness and a leg would run another program. */
function replacedHarness(options: ReturnType<typeof parseRunArgs>, home: string): string | undefined {
  const named = namedAgentCommand(home);
  const runs = knownAgent(named);
  if (!named || runs === knownAgent(options.harness.agentCommand)) return undefined;
  return `a leg runs ${runs ?? 'a custom command'}, from the checkout's agent_command, not --harness ${options.harness.name}`;
}

function promptProbeArgs(configured: string) {
  const agent = knownAgent(configured);
  if (!agent) return undefined;
  const [file, ...args] = splitWords(configured);
  // Never run an arbitrary checkout command with the operator's environment.
  if (file !== agent) return undefined;
  const expected = 'ready';
  const modelFlag = args.findIndex((arg) => arg === '--model' || arg.startsWith('--model=') || (file === 'opencode' && arg === '-m'));
  const model = modelFlag < 0 ? undefined : args[modelFlag].startsWith('--model=') ? args[modelFlag].slice(8) : args[modelFlag + 1];
  if (modelFlag >= 0 && (!model || !/^[A-Za-z0-9][A-Za-z0-9._:/@-]*$/.test(model))) return undefined;
  return { file, expected, args: [...(file === 'claude' ? ['-p'] : ['run', '--standalone']), ...(model ? ['--model', model] : []), `Answer with the single word: ${expected}`] };
}

async function runnerChecks(add: Add, options: ReturnType<typeof parseRunArgs>, home: string, scratch: string,
  env: NodeJS.ProcessEnv, hostConfig: ReturnType<typeof hostRunnerConfig>, capabilities: string[],
  agentTimeoutMs?: number) {
  const { checks } = hostConfig;
  const failures: { file: string; status: number | null }[] = [];
  const executor = await probe(() => loadExecutor(runnerExecutorSource(options, hostConfig), {
    log: () => {}, wrapper: LEG_PROCESS, node: process.execPath,
    authenticationFailure: (file, status) => { failures.push({ file, status }); },
  })).catch(() => undefined);
  add('executor pin', !!executor, undefined, `Verify the bundle and its sha256 pin; see ${GUIDE}`);
  // `--capabilities` narrows what the runner will declare, so a granted name outside it is not this
  // run's to prove. What the executor provides is stated beside the declaration, never narrowed.
  const selected = new Set(capabilities.filter((name) => !options.capabilities || options.capabilities.includes(name) || executor?.provides.includes(name)));
  const hostNames = new Set([...selected].filter((name) => !executor?.provides.includes(name)));
  await checks?.refresh(() => performance.now(), true, hostNames);
  for (const name of selected) {
    let ok: boolean | undefined;
    let detail: string | undefined;
    let fix: string | undefined;
    failures.length = 0;
    if (executor?.provides.includes(name)) {
      try {
        if (executor.checkProvides) ok = await probe((signal) => executor.checkProvides!(name, signal));
        if (ok === undefined && executor.authenticationHealth && /^(inference|key|gateway):/.test(name)) {
          ok = await probe((signal) => executor.authenticationHealth!([name], signal));
        }
        if (ok === undefined && /^sandbox(?::|$)/.test(name)) {
          let stopped = false;
          const stop = async (handle: Handle, reason: string) => {
            await executor.stop(handle, reason);
            stopped = true;
          };
          const cleanup = startObserved(executor, { brief: { kind: 'leg', session_id: `leg-doctor-${randomUUID()}`, checkout: scratch,
            paths: [], wrapper: LEG_PROCESS, env: {}, scope: [] } }, undefined, (handle) => stop(handle, 'not-ready'))
            .then((handle) => stop(handle, 'doctor'));
          try { await probe(() => cleanup); ok = true; }
          catch {
            ok = false;
            // Start cannot be cancelled; allow a late handle to be stopped as well.
            if (!stopped) await probe(() => cleanup).catch(() => {
              if (!stopped) detail = 'Sandbox cleanup not confirmed; inspect the executor';
            });
          }
        }
      } catch { ok = false; }
      const auth = failures.at(-1);
      if (ok === false && auth) detail = `key file ${auth.file}${auth.status === null ? ' unreadable' : ` (HTTP ${auth.status})`}`;
    }
    if (ok === undefined && checks?.hasCheck(name)) {
      if (!hostNames.has(name)) await checks.refresh(() => performance.now(), true, new Set([name]));
      ok = checks.passes(name);
      fix = `Check the command for this name in runner.json; see ${GUIDE}`;
    } else if (ok === undefined && executor?.source === 'builtin') {
      if (name === 'llm-call') {
        const invocation = promptProbeArgs(namedAgentCommand(home) || options.harness.agentCommand);
        if (invocation) {
          const failed = await failure(invocation.file, invocation.args, scratch, env, invocation.expected, agentTimeoutMs);
          ok = failed === null;
          if (failed) detail = `${invocation.file} ${failed}`;
        } else detail = 'Configure a runner.json check for this agent command';
        fix = `Check that the agent is installed, its login and its model; see ${GUIDE}`;
      }
      if (name === 'create-pr') {
        const gitEnv = { ...env, GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' };
        const read = await originRead(home, gitEnv);
        const forge = 'args' in read ? await command('gh', read.args, home, gitEnv) : undefined;
        add('create-pr: forge login', forge, 'none' in read ? read.none : undefined,
          `Give gh a credential that can read origin's repository, or check create-pr in runner.json; see ${GUIDE}`);
        const push = await command('git', ['push', '--dry-run', '--no-verify', 'origin', `HEAD:refs/baton/doctor-${randomUUID()}`], home, gitEnv);
        add('create-pr: dry-run push', push, undefined, `Check origin and its Git push credential; see ${GUIDE}`);
        ok = push && forge;
      }
    }
    add(`capability ${name}`, ok, detail, fix);
  }
}

function seedMatches(seedFile: string, owners: { repository_id: string; fingerprint: string }[], scratch: string) {
  const seed = JSON.parse(readFileSync(seedFile, 'utf8'));
  if (!Array.isArray(seed) || !seed.length) return false;
  const expected = new Set<string>();
  for (const row of seed) {
    if (typeof row?.id !== 'string' || !Array.isArray(row.owner_keys) || !row.owner_keys.length) return false;
    const actual = new Set(owners.filter((owner) => owner.repository_id === row.id).map((owner) => owner.fingerprint));
    expected.clear();
    for (const key of row.owner_keys) {
      if (typeof key !== 'string' || /[\r\n]/.test(key)) return false;
      const api = parseApiKeyLine(key);
      if (api) { expected.add(api.fingerprint); continue; }
      if (!/^(ssh-|ecdsa-|sk-)/.test(key)) return false;
      const file = join(scratch, 'owner.pub');
      writeFileSync(file, `${key}\n`, { mode: 0o600 });
      expected.add(signingKey(file).fingerprint);
    }
    if (expected.size !== actual.size || [...expected].some((key) => !actual.has(key))) return false;
  }
  return true;
}

export async function doctorMain(argv: string[], fetchImpl = fetch, env = process.env,
  out: (line: string) => void = (line) => { process.stdout.write(`${line}\n`); }, agentTimeoutMs?: number): Promise<number> {
  let flags;
  try {
    flags = parseDoctorArgs({ args: argv, options: {
      role: { type: 'string', default: 'runner' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
      identity: { type: 'string', short: 'i' }, url: { type: 'string' }, repository: { type: 'string' }, home: { type: 'string' },
      hostname: { type: 'string' }, harness: { type: 'string' }, capabilities: { type: 'string' }, config: { type: 'string' },
      executor: { type: 'string' }, 'sync-interval-s': { type: 'string' }, 'seed-file': { type: 'string' }, dev: { type: 'boolean' },
    } }).values;
  } catch { out(USAGE.trim()); return 2; }
  if (flags.help) { out(USAGE.trim()); return 0; }
  const role = flags.role;
  if (!['admin', 'owner', 'runner', 'sync'].includes(role)) { out(USAGE.trim()); return 2; }
  const rows: Row[] = [];
  const add: Add = (check, ok, detail, fix = `See ${GUIDE}`) => rows.push({ check, status: ok === undefined ? 'unchecked' : ok ? 'pass' : 'fail',
    ...(detail ? { detail } : {}), ...(ok === false ? { fix } : {}) });
  let maskEnv: string[] = [];
  const scratch = mkdtempSync(join(tmpdir(), 'baton-doctor-'));
  try {
    const options = parseRunArgs((['url', 'repository', 'home', 'hostname', 'harness', 'capabilities', 'config', 'executor'] as const)
      .flatMap((key) => { const value = flags[key]; return value === undefined ? [] : [`--${key}`, value]; }), env);
    const repository = options.repository;
    const config = options.config ?? runnerConfigPath(env);
    let hostConfig: ReturnType<typeof hostRunnerConfig> = {};
    let home = options.home;
    if (role === 'runner') {
      try {
        home = runnerHome(home, env);
        maskEnv = hostMaskEnv(() => {}, env, config);
        hostConfig = hostRunnerConfig(config, home, env, !!options.config);
        add('runner config', true, flags.harness === undefined ? undefined : replacedHarness(options, home));
        const missing = Object.keys(env).filter((name) => env[name] && namesASecret(name) && !maskEnv.includes(name)).sort();
        add('mask_env', !missing.length, missing.join(', '), `List these names in runner.json mask_env; see ${GUIDE}`);
      } catch { add('runner config', false, undefined, `Check that runner.json is valid and outside the checkout; see ${GUIDE}`); }
    }

    const origin = flags.url ?? env.BATON_URL ?? hostConfig.checks?.origin ?? DEFAULT_URL;
    const path = role === 'owner' ? `/v1/owner/${encodeURIComponent(repository)}/doctor` : `/v1/${role}/doctor`;
    let url: URL | undefined;
    let syncOrigin: ReturnType<typeof resolveSyncOrigin> | undefined;
    try {
      if (role === 'sync') {
        syncOrigin = resolveSyncOrigin(home, flags.url ?? (env.BATON_URL || undefined));
        url = new URL(path, syncOrigin.audience);
      } else {
        const u = new URL(origin);
        if (['http:', 'https:'].includes(u.protocol) && (origin === u.origin || origin === `${u.origin}/`)) url = new URL(path, u);
      }
      if (role === 'runner') url?.searchParams.set('repository', repository);
    } catch { /* Named by the origin row. */ }
    const keyFile = flags.identity ?? env.BATON_KEY_FILE;
    const credentialEnv = { ...env, BATON_KEY_FILE: keyFile };
    // Owner/admin keys retain the same released-CLI guard as the administrative commands.
    const maySign = !['owner', 'admin'].includes(role) || flags.dev || !workingTreeOf();
    const client = clientVersion();
    let signed: Record<string, string> | undefined;
    try {
      if (url && syncOrigin) {
        const auth = await resolveSyncAuth(syncOrigin, { syncKey: flags.identity }, env, fetchImpl);
        signed = await auth('GET', url.href, '', null);
      } else if (maySign && url) signed = envAuth(credentialEnv, (material) => {
        const file = join(scratch, 'identity');
        writeFileSync(file, `${material.trim()}\n`, { mode: 0o600 });
        return file;
      })('GET', url.href, '', null);
    } catch { /* Never print a signing error; a child could echo credential material. */ }
    let headers: Record<string, string> | undefined;
    if (url && signed) {
      try {
        checkBearerTransport(url, new Headers(signed));
        headers = signed;
      } catch {
        add('credential transport', false, undefined, 'Use HTTPS or loopback HTTP for --url or BATON_URL');
      }
    }
    let response: Response | undefined;
    try {
      if (url) response = await fetchImpl(url, { headers: { ...headers, 'Baton-Client': client }, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
    } catch { /* Named by the origin row. */ }
    const served = parseClientVersions(response?.headers.get('Baton-Client-Versions') ?? null);
    const versions = served && parseVersion(served.min) && parseVersion(served.recommended) ? served : null;
    const reachable = !!versions && !!response && !(response.status >= 300 && response.status < 400) && response.status < 500;
    add('origin', reachable, response && `HTTP ${response.status}`, `Check BATON_URL and its network or proxy; see ${GUIDE}`);
    add('CLI version', !!versions && compareVersions(client.replace(/^baton\//, ''), versions.recommended) >= 0,
      versions ? `${client}; recommended ${versions.recommended}` : undefined, `Use the recommended @immediately-run/baton release; see ${GUIDE}`);
    const target = role === 'sync' ? flags.identity ?? (env.BATON_SYNC_KEY ? 'BATON_SYNC_KEY' : env.BATON_SYNC_TOKEN !== undefined ? 'BATON_SYNC_TOKEN' : 'Actions OIDC')
      : keyFile ?? (env.BATON_KEY ? 'BATON_KEY' : env.BATON_TOKEN ? 'BATON_TOKEN' : 'BATON_KEY_FILE');
    const keyFix = role === 'sync' ? 'Check -i KEY, BATON_SYNC_KEY, or the workflow\'s id-token: write permission; for BATON_SYNC_TOKEN, set a trusted --url or BATON_URL (HTTPS or loopback HTTP)'
      : 'Check -i KEY or BATON_KEY_FILE and its signer';
    add('key readable', !!signed, target, maySign ? `${keyFix}; see ${GUIDE}` : 'Run a released CLI (or pass --dev for development)');
    const data = await response?.json().catch(() => null);
    const known = !!headers && response?.status === 200 && !!data && (role === 'runner' ? typeof data.hostname === 'string' && Array.isArray(data.capabilities)
      : role === 'sync' ? data.repository === repository : role === 'owner' ? Array.isArray(data.broken_floors) : !!data.settings && Array.isArray(data.owners));
    add(`${role} key known`, known, response && `HTTP ${response.status}`, `Check the key's role and arena in Baton's registration; see ${GUIDE}`);

    if (role === 'runner') {
      if (known) {
        add('runner hostname', options.hostname === data.hostname, undefined, `Set BATON_HOSTNAME to the grant's hostname; see ${GUIDE}`);
        const ungranted = options.capabilities?.filter((name) => isCapabilityName(name) && !data.capabilities.includes(name));
        if (ungranted?.length) add('runner declaration', false, ungranted.join(', '), `Narrow --capabilities to the grant or ask the owner to update it; see ${GUIDE}`);
      }
      if (!rows.some((row) => row.check === 'runner config' && row.status === 'fail')) {
        await runnerChecks(add, options, home, scratch, env, hostConfig, known ? data.capabilities.filter((name: unknown) => typeof name === 'string' && isCapabilityName(name)) : [], agentTimeoutMs);
        rows.push(await draftReadinessRow(home, env, fetchImpl));
      }
    } else if (known && role === 'owner') {
      const interval = Number(flags['sync-interval-s'] ?? env.BATON_SYNC_INTERVAL_S ?? 900);
      add('sync freshness', interval > 0 && Number.isSafeInteger(interval) && typeof data.sync_age_s === 'number' && data.sync_age_s <= interval,
        Number.isFinite(data.sync_age_s) ? `last post ${Math.floor(data.sync_age_s)}s ago` : undefined,
        `Check the sync schedule (--sync-interval-s) and latest sync run; see ${GUIDE}`);
      add('policy floors', data.broken_floors.length === 0, undefined, 'Run baton owner policy show and check the arena protection report');
      if (data.webhook === 'github-app' || data.webhook === 'forge') {
        const hook = data.webhook === 'github-app' ? '/v1/github/webhook' : `/v1/forges/${encodeURIComponent(repository)}/notify`;
        const res = await fetchImpl(new URL(hook, origin), { method: 'POST', headers: { 'Baton-Client': client, 'Content-Type': 'application/json' },
          body: '{}', redirect: 'manual', signal: AbortSignal.timeout(30_000) }).catch(() => undefined);
        const body = await res?.json().catch(() => null);
        add('webhook probe', res?.status === 401 && body?.code === 'unauthenticated' && !!parseClientVersions(res.headers.get('Baton-Client-Versions')),
          res && `HTTP ${res.status}`, 'See docs/runbooks/register-baton.mdx, step 4');
      }
    } else if (known && role === 'admin') {
      for (const [name, present] of Object.entries(data.settings)) {
        if (/^[A-Z][A-Z0-9_]*$/.test(name)) add(`setting ${name}`, present === true, undefined, 'See docs/runbooks/register-baton.mdx, steps 1-4');
      }
      const seed = flags['seed-file'] ?? env.BATON_SEED_FILE;
      let matches = false;
      try { matches = !!seed && seedMatches(seed, data.owners, scratch); } catch { /* Only name the seed file. */ }
      add('seed owner keys', matches, seed, `Supply --seed-file with the BATON_REPOSITORIES JSON and compare active owners; see ${GUIDE}`);
    }
  } catch { add('preflight', false); }
  finally { rmSync(scratch, { recursive: true, force: true }); }

  const secrets = secretValues(env, maskEnv);
  const safe = (text: string) => Array.from(maskLegOutput(text, secrets), (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? ' ' : c).join('');
  const report = rows.map(({ status, check, detail, fix }) => ({ status, check: safe(check), ...(detail && { detail: safe(detail) }), ...(fix && { fix: safe(fix) }) }));
  if (flags.json) out(JSON.stringify({ version: 1, role, checks: report }));
  else for (const { status, check, detail, fix } of report) out(`${status} ${check}${detail ? `: ${detail}` : ''}${fix ? ` - ${fix}` : ''}`);
  return rows.some((row) => row.status === 'fail') ? 1 : 0;
}

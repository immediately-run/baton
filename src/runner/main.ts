// main.ts — `baton run`'s entry (BATON_SPEC §6.13): parses the flags, refuses to nest (a session
// that carries BATON_PARENT is a leg session — it never claims, advances or ends: the runner
// that started it does), refuses the no-op `echo` agent_command (B-83: a stub for tests, behind
// --test-harness) and hands the legs the `--harness` flag's command when the settings name none,
// wires the API client (the machine's key, or the transition's token),
// the state file, the home checkout and R-BTN-34's bounded fetch, and runs the loop. The pure
// half (`parseRunArgs`, `declareCourses`, `servedCourses`, `envAuth`) is unit-tested in
// test/unit/runner-main.test.ts; the wiring is exercised end-to-end by S-BTN-41 against the
// local host.
import { git, gitBuffer, gitText } from '../defaults/git.mjs';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync, writeSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DEFAULT_URL } from '../client/config.mjs';
import { checkDeclaredCourses, clampLease, GIT_SHA } from '../core/validate';
import { BatonApi, envAuth, withoutRunnerCredentials } from './api';
import { RUNNER_CREDENTIAL_NAMES, takeRunnerCredentials } from './credentials.mjs';
import { HARNESS_ADAPTERS, harnessActivityPaths, harnessName, selectHarness, type HarnessAdapter } from './harness';
import { advanceHome, courseOf, courseSourceAt, dropCourse, ensureSha, FETCH_TIMEOUT_MS, holdHome, inferenceNeeds, legNeeds, loadCourse, readAt, readHead } from './home';
import { supportsHostHarness } from './protocolStamp.mjs';
import { parseSource } from '../defaults/course-source';
import { remoteSlug } from '../defaults/remote-slug';
import { cliBehind, cliPinLines, cliProfile, readCliPin } from './cliPin';
import { Runner, stampLine, withTimestamps, type RunnerOptions } from './runner';
import { LEG_PROCESS as LEG_WRAPPER, loadExecutor } from './executor';
import { HARD_STOP_MS } from './lifecycle';
import { readMaskEnv, runnerConfigPath, secretValues, underBatonDirectory } from './mask';
import { coursePath } from '../defaults/course-tree';
import { resolveSource } from '../defaults/sync';
import { cliSelf, rejectRetiredCourseFields } from '../defaults/repo-source';
import { runnerHome } from '../defaults/homes';
import { RUN_TESTS_TIMEOUT_ENV, RUN_TESTS_TIMEOUT_MS, runTestsBound } from '../defaults/ticket-state';
import { LocalQueue, queueMain, queuePath } from './queue';
import { fileURLToPath } from 'node:url';
import { credentialIdentity, installationRoot, openInstallation } from './installation';
import { callBridge, type CallConnection } from './callBridge';
import { StateFile, type RunnerState } from './state';
import { delegatedBacking } from './upgrade.mjs';
import { capabilityChecks } from './capabilityChecks';
import { runnerCachePath, serveConcurrency, validConcurrency } from './concurrencySocket.mjs';

/** The CLI's wrapper (R-BTN-133), which every executor runs. */

export interface RunArgs {
  config?: string;
  harness: HarnessAdapter;
  hostHarness?: boolean;
  home: string;
  url: string;
  session: string;
  instance?: string;
  importSession?: boolean;
  repository: string;
  hostname: string;
  /** B-86: `--capabilities`, which narrows. Null when the flag is absent — the runner then
   *  declares what the grant allows (`grant.capabilities` on its first answer). */
  capabilities: string[] | null;
  beatEvery: number;
  leaseTimeoutSeconds?: number;
  /** B-718 (R-BTN-72): `--exit-when-idle-s` — exit 0 after this long with nothing to claim. */
  exitWhenIdleSeconds?: number;
  /** B-103: narrows the courses this runner serves to this one, of those its home checkout
   *  declares (R-BTN-131); absent, it serves and declares every one of them. */
  course?: string;
  courseCommit?: string;
  followCourseBranch?: boolean;
  /** B-106 (R-BTN-178): one machine's singleton — a capability mapped to a lock file the runner
   *  holds an exclusive lock on while it declares the capability. `--lock capability=path`,
   *  repeatable; empty when none. */
  locks: Record<string, string>;
  /** B-83: the run is a test harness — the heartbeat says so (R-BTN-32, refused from any
   * credential but the test one), and the bare `echo` agent_command is permitted as the stub
   * it is, for tests. */
  testHarness: boolean;
  /** Verbose logging (B-109's slice of B-23): every line timestamped, the claim's id and
   * nonce beside the ticket, the leg's local command, and the leg child's stderr drained
   * into the log — where the stub reports the agent_command it resolved. */
  verbose: boolean;
  /** R-BTN-107: `--executor` overrides `BATON_EXECUTOR`; the host file and builtin are fallbacks. */
  executor: string;
  executorExplicit: boolean;
  /** R-BTN-4, R-BTN-72 (B-188): `--concurrency <k>` — how many claims the runner holds at once,
   *  1 to 32, default 1 (one claim in the home checkout, as before); each claim beside another
   *  works in a clone of its own. */
  concurrency: number;
  bounds?: { legs?: string[]; maxLegs?: number; until?: number };
  restartWhenBehind: boolean;
}

/** `baton run [--harness opencode|claude-code] [--home <checkout|home name>] [--url <url>] [--session <id>]
 * [--repository <id>] [--hostname <name>] [--capabilities a,b] [--beat-every-ms <ms>]
 * [--course <id>] [--lock <capability>=<path>]… [--test-harness] [--verbose]`.
 * Unknown flags are refused, never dropped. `--capabilities` narrows the grant: without it the
 * runner declares what the grant allows (B-86). `--home` keeps R-BTN-131's meaning for a
 * checkout path; a name resolves to its home's `checkout` (B-121). `--help` prints this,
 * before any credential. */
export function parseRunArgs(argv: string[], env: NodeJS.ProcessEnv = process.env, adapters = HARNESS_ADAPTERS): RunArgs {
  let harness = 'opencode';
  const out: Omit<RunArgs, 'harness'> = {
    home: env.BATON_HOME ?? process.cwd(), url: env.BATON_URL ?? DEFAULT_URL,
    session: env.BATON_SESSION ?? `run-${Math.random().toString(16).slice(2, 10)}`,
    repository: env.BATON_REPOSITORY ?? 'docs', hostname: env.BATON_HOSTNAME ?? hostname(),
    capabilities: null, beatEvery: 2 * 60_000, testHarness: false, verbose: false, locks: {},
    executor: env.BATON_EXECUTOR ?? 'builtin', executorExplicit: env.BATON_EXECUTOR !== undefined,
    concurrency: 1, restartWhenBehind: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--harness') harness = value();
    else if (a === '--host-harness') out.hostHarness = true;
    else if (a === '--test-harness') out.testHarness = true;
    else if (a === '--verbose') out.verbose = true;
    else if (a === '--restart-when-behind') out.restartWhenBehind = true;
    else if (a === '--home') out.home = value();
    else if (a === '--config') out.config = value();
    else if (a === '--url') out.url = value();
    else if (a === '--session') out.session = value();
    else if (a === '--instance') out.instance = value();
    else if (a === '--import-session') out.importSession = true;
    else if (a === '--repository') out.repository = value();
    else if (a === '--hostname') out.hostname = value();
    else if (a === '--course') out.course = value();
    else if (a === '--course-commit') out.courseCommit = value();
    else if (a === '--follow-course-branch') out.followCourseBranch = true;
    else if (a === '--executor') { out.executor = value(); out.executorExplicit = true; }
    else if (a === '--legs') {
      const legs = [...new Set(value().split(',').map((leg) => leg.trim()))];
      if (legs.length > 50 || legs.some((leg) => !/^[a-z][a-z0-9-]{0,39}$/.test(leg))) throw new Error('--legs: 1 to 50 comma-separated leg names');
      (out.bounds ??= {}).legs = legs;
    } else if (a === '--max-legs') {
      const n = Number(value());
      if (!Number.isSafeInteger(n) || n < 1) throw new Error('--max-legs: a positive integer');
      (out.bounds ??= {}).maxLegs = n;
    } else if (a === '--until') {
      const instant = value();
      const until = Date.parse(instant);
      if (!Number.isFinite(until) || !/(?:Z|[+-]\d\d:\d\d)$/i.test(instant)) throw new Error('--until: an ISO timestamp with a time zone');
      (out.bounds ??= {}).until = until;
    }
    else if (a === '--concurrency') {
      const n = Number(value());
      if (!validConcurrency(n) || n === 0) throw new Error('--concurrency: an integer from 1 to 32 (R-BTN-4)');
      out.concurrency = n;
    }
    else if (a === '--capabilities') out.capabilities = value().split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--lock') {
      // R-BTN-178: `--lock <capability>=<path>`, repeatable — the capability is declared only
      // while this process holds the file's exclusive lock.
      const v = value();
      const eq = v.indexOf('=');
      const capability = eq > 0 ? v.slice(0, eq) : '';
      const path = eq > 0 ? v.slice(eq + 1) : '';
      const type = capability.slice(0, capability.indexOf(':'));
      if (!capability.includes(':') || !type || capability.endsWith(':') || !path) throw new Error(`--lock ${v}: <capability>=<path>, the capability an expanded <type>:<value> name`);
      out.locks[capability] = path;
    } else if (a === '--lease-timeout-s') {
      const raw = value();
      const seconds = Number(raw);
      if (!/^\d+$/.test(raw) || clampLease(seconds) !== seconds) {
        throw new Error('--lease-timeout-s: an integer from 900 to 86400');
      }
      out.leaseTimeoutSeconds = seconds;
    } else if (a === '--exit-when-idle-s') {
      const raw = value();
      if (!/^\d+$/.test(raw) || Number(raw) > 86_400) throw new Error('--exit-when-idle-s: an integer from 0 to 86400');
      out.exitWhenIdleSeconds = Number(raw);
    } else if (a === '--beat-every-ms') {
      const n = Number(value());
      if (!Number.isInteger(n) || n < 50) throw new Error('--beat-every-ms: an integer of at least 50 ms');
      out.beatEvery = n;
    } else throw new Error(`${a}: not a flag of baton run`);
  }
  const adapter = selectHarness(harness, adapters);
  if (!adapter) throw new Error(`--harness: ${adapters.map((entry) => entry.name).join(' or ')}`);
  out.courseCommit ??= env.BATON_COURSE_COMMIT;
  if (out.courseCommit !== undefined && !GIT_SHA.test(out.courseCommit)) throw new Error('--course-commit / BATON_COURSE_COMMIT requires a full lowercase commit SHA');
  if (out.courseCommit && out.followCourseBranch) throw new Error('--course-commit and --follow-course-branch are mutually exclusive');
  return { ...out, harness: adapter };
}

/** B-86: `baton run --help` (and `-h`) — the usage `parseRunArgs` reads, and what the ticket's
 * What-to-build 2 asks the runner to say: `--capabilities` narrows the grant, it never enables
 * what the grant does not allow, and absent it the runner declares the grant; `--course` narrows
 * the courses served, and absent it the runner serves every course its home declares (B-103).
 * Printed before any credential or network work, and the exit is 0. */
export const RUN_USAGE = [
  'usage: baton runner start (or baton run) [--harness opencode|claude-code|codex] [--host-harness] [--home <checkout|home name>] [--url <url>] [--session <id>]',
  '                      [--instance <name>] [--import-session --session <legacy-id>]',
  '                 [--repository <id>] [--hostname <name>] [--capabilities a,b]',
  '                 [--beat-every-ms <ms>] [--course <id>] [--executor <source>] [--concurrency <k>]',
  '                 [--config FILE] [--test-harness] [--verbose] [--restart-when-behind]',
  '',
  'Runs this machine\'s runner: it heartbeats, claims a ticket of a course its home checkout',
  'declares and runs each claim\'s legs one at a time. --home names a checkout, or a home of',
  '~/.config/baton/homes.json, whose checkout it works (B-121).',
  '',
  '  --capabilities a,b  narrows what the grant allows; it never enables what the grant does not.',
  '                      Absent, the runner declares what the grant allows — no flag is needed to',
  '                      serve the grant. A machine without a browser narrows, e.g. llm-call,create-pr.',
  '  --course <id>       narrows the courses served to this one, of those the home declares.',
  '  --host-harness      use the selected --harness over the arena command; requires compatible stubs.',
  '                      Absent, the runner serves and declares every course the home declares.',
  '  --course-commit SHA pins course files and declarations in the home repository. Also',
  '                      BATON_COURSE_COMMIT; defaults to the CLI commit for its own repository.',
  '  --follow-course-branch  development only: follow home snapshots and allow branch sources,',
  '                          warning at every claim that uses an unpinned course.',
  '  --legs a,b         claims and chains into only these named legs.',
  '  --max-legs <n>     suspends before running more than n legs in one claim (default 8).',
  '  --until <instant>  stops starting legs at this timestamp (ISO with time zone).',
  '  --exit-when-idle-s <s>  exits 0 once Baton has had nothing to claim for this long, 0 to 86400;',
  '                          0 leaves at the first such answer. Absent, the runner keeps asking.',
  '  --beat-every-ms <ms>  heartbeat cadence in milliseconds (minimum 50; default 120000).',
  '  --lease-timeout-s <s>  requested lease in seconds, 900 to 86400. Longer leases delay recovery after host loss.',
  '  --executor <source> how legs run (R-BTN-107): builtin (the default — child processes) or',
  '                      pinned:<dir>@sha256:<digest>, a host bundle loaded only when its digest',
  '                      matches. Also BATON_EXECUTOR; never read from the repository.',
  '  --concurrency <k>   starting claim limit, 1 to 32 (default 1; R-BTN-4):',
  '                      each claim\'s legs run one at a time, claims side by side, each beside',
  '                      another in a clone of the home of its own. The owner\'s grant bounds it',
  '                      (--max-claims). Change it until exit with',
  '                      baton runner concurrency [<n>] [--session <name>] (0 to 32 live).',
  '  --restart-when-behind  exit 75 between claims if this CLI is behind its local tracking ref.',
  '  --lock cap=path     one machine\'s singleton (R-BTN-178), repeatable: the capability is declared',
  '                      only while this runner holds an exclusive lock on the file, and it takes',
  '                      the lock before a claim for, or the advance into, a leg requiring it.',
  '                      Needs util-linux `flock` on PATH (macOS: `brew install flock`).',
].join('\n');

/** B-86: whether the arguments ask for the usage — `--help` or `-h`, anywhere in them. */
export const asksHelp = (argv: string[]): boolean => argv.includes('--help') || argv.includes('-h');

const COURSE_SETTINGS = '.baton/baton.json';
const INTERIM_SETTINGS = 'scripts/data/baton.json';

function parseSettings(text: string): Record<string, unknown> {
  const value = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('expected a JSON object');
  return value;
}

/** A missing settings file is not the same as an unreadable or malformed declaration. */
function settingsOf(home: string, path: string): Record<string, unknown> | null {
  try {
    return parseSettings(readFileSync(join(home, path), 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new Error(`${path}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** The version the home checkout names for every course it declares: `.baton/baton.json`'s
 *  `skills_version` first, then docs' interim `scripts/data/baton.json`; null when neither does. */
const settingsVersion = (batonJson: Record<string, unknown> | null, readInterim: () => Record<string, unknown> | null): number | null => {
  if (typeof batonJson?.skills_version === 'number') return batonJson.skills_version;
  const data = readInterim();
  return typeof data?.skills_version === 'number' ? data.skills_version : null;
};

function explicitCourses(batonJson: Record<string, unknown> | null, versionOf: () => number | null, courseVersion?: (id: string, source: unknown) => unknown): RunnerOptions['courses'] | null {
  if (batonJson?.courses !== undefined) {
    if (!Array.isArray(batonJson.courses)) throw new Error('.baton/baton.json courses must be an array');
    const named: { course: string; version: number | null }[] = [];
    let fallback: number | null | undefined;
    for (const c of batonJson.courses as Record<string, unknown>[]) {
      if (!c || typeof c.id !== 'string' || (c.version !== undefined && typeof c.version !== 'number')) throw new Error('.baton/baton.json courses[] entries must be {id, version?, ...}');
      const version = c.version ?? courseVersion?.(c.id, c.source);
      if (version === undefined && fallback === undefined) fallback = versionOf();
      if (version !== undefined && typeof version !== 'number') throw new Error(`course ${c.id}: version must be a number`);
      named.push({ course: c.id, version: version ?? fallback ?? null });
    }
    const missing = named.filter((c) => c.version == null).map((c) => c.course);
    if (missing.length) throw new Error(`the home checkout names no course version for ${missing.join(', ')} (.baton/baton.json courses[] or skills_version, or scripts/data/baton.json)`);
    return named.map((c) => ({ course: c.course, version: c.version as number }));
  }
  if (typeof batonJson?.course === 'string') {
    const version = versionOf();
    if (version == null) throw new Error('the home checkout names no course version (.baton/baton.json courses[] or skills_version, or scripts/data/baton.json)');
    return [{ course: batonJson.course, version }];
  }
  return null;
}

/** A repository's course declarations for the heartbeat (rule 9): the spec's
 * `.baton/baton.json` `courses: [{id, version}]` (§2c/R-BTN-51) first; docs' interim is the
 * skills_version every course runs at (`{course}` naming one, or the single directory). The
 * runner refuses to guess a version it cannot find — a wrong declaration silences rule 9.
 * B-103: an entry that names no version (`{"courses": [{"id": "create-spec"}]}`) is served at
 * the version the home names — skills_version is every course's version — never at a guess. */
export function declareCourses(home: string, batonJson = settingsOf(home, COURSE_SETTINGS), inferLegacy = true, sha?: string): RunnerOptions['courses'] {
  const read = (path: string) => sha ? settingsAt(home, sha, path) : settingsOf(home, path);
  const versionOf = () => settingsVersion(batonJson, () => read(INTERIM_SETTINGS));
  const versionAt = (id: string) => read(`${coursePath(id)}/course.json`)?.version;
  const explicit = explicitCourses(batonJson, versionOf, versionAt);
  if (explicit !== null) return explicit;
  if (!inferLegacy) return [];
  if (sha) {
    const course = courseOf(home, sha);
    const declared = versionAt(course);
    const version = typeof declared === 'number' ? declared : versionOf();
    if (version == null) throw new Error(`the home checkout names no course version at ${sha}`);
    return [{ course, version }];
  }
  const coursesDir = join(home, '.baton', 'courses');
  if (!existsSync(coursesDir)) throw new Error(`${home} has no .baton/courses`);
  const listed = readdirSync(coursesDir).filter((d) => existsSync(join(coursesDir, d, 'course.json')));
  if (listed.length !== 1) throw new Error(`the home checkout runs ${listed.length} courses and .baton/baton.json names none: ${listed.join(', ')}`);
  const declared = versionAt(listed[0]);
  const version = typeof declared === 'number' ? declared : versionOf();
  if (version == null) throw new Error('the home checkout names no course version (.baton/baton.json courses[] or skills_version, or scripts/data/baton.json)');
  return [{ course: listed[0], version }];
}

function settingsAt(home: string, sha: string, path: string): Record<string, unknown> | null {
  const text = readAt(home, sha, path);
  return text === null ? null : parseSettings(text);
}

async function pinnedCourses(home: string, a: RunArgs, cli: ReturnType<typeof readCliPin>, fetch: () => void, log: (line: string) => void) {
  const self = cliSelf();
  const sameHome = self && remoteSlug(home)?.toLowerCase() === `${self.namespace}/${self.repository}`.toLowerCase();
  const commit = a.courseCommit ?? (sameHome || cli.commit && ensureSha(home, cli.commit, () => {}) ? cli.commit : null);
  const sha = commit ?? readHead(home);
  if (!sha || !ensureSha(home, sha, fetch)) throw new Error(`course commit ${sha || '(unknown)'} is not in the home repository; set --course-commit`);
  const config = await withCourseDefaults(home, settingsAt(home, sha, COURSE_SETTINGS), a.course, false, log, true);
  const courses = selectCourses(declareCourses(home, config, true, sha), a.course, false);
  const pins = courses.map(({ course }) => {
    const source = courseSourceAt(home, sha, course);
    if (!source) {
      if (!commit) throw new Error(`course ${course} is local to this home; set --course-commit to a commit in the home repository (or --follow-course-branch for development)`);
      return `${course} ${sha}`;
    }
    return `${course} ${parseSource(source).ref}`;
  });
  return { sha, courses, pins };
}

/** The courses a runner serves (B-103): every course the home checkout declares, or — when
 * `--course` names one — that one alone, a machine serving a subset of what its home declares.
 * The claim answer names its ticket's `course_id` (and the course's version at the snapshot), so
 * one runner loads each claim's course from the snapshot and serves several courses from one
 * checkout; its only limit is one leg at a time (rule 3, §6.13). The flag is a loud refusal when
 * it names a course the home does not declare — the one thing the runner cannot serve. */
export function servedCourses(home: string, chosen?: string): RunnerOptions['courses'] {
  return selectCourses(declareCourses(home), chosen, false);
}

function selectCourses(declared: RunnerOptions['courses'], chosen: string | undefined, refreshing: boolean): RunnerOptions['courses'] {
  if (chosen == null) return declared;
  const one = declared.find((c) => c.course === chosen);
  if (!one) {
    if (refreshing) return [];
    throw new Error(`--course ${chosen}: the home checkout declares ${declared.map((c) => c.course).join(', ')}`);
  }
  return [one];
}

type HistoryGit = (args: string[]) => string;

function checkoutTips(read: HistoryGit): string[] {
  // A reflog entry retains both sides even across expiry gaps. Read the files backend's
  // HEAD log once, using Git's per-worktree path, rather than looking up N selectors.
  const path = read(['rev-parse', '--path-format=absolute', '--git-path', 'logs/HEAD']).trimEnd();
  try {
    const tips = new Set<string>();
    for (const line of readFileSync(path, 'utf8').split('\n').reverse()) {
      const entry = /^([0-9a-f]{40}|[0-9a-f]{64}) ([0-9a-f]{40}|[0-9a-f]{64}) /.exec(line);
      if (entry) {
        tips.add(entry[2]);
        if (/[1-9a-f]/.test(entry[1])) tips.add(entry[1]);
      }
    }
    return [...tips];
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  // Other ref backends (e.g. reftable) expose the old side via the numeric selector.
  const tips = read(['reflog', 'show', '--no-show-signature', '--format=%H', 'HEAD']).trim().split('\n').filter(Boolean);
  const count = tips.length;
  if (!count) return [];
  for (let n = 1; n < count; n += 1000) {
    const selectors = Array.from({ length: Math.min(1000, count - n) }, (_, i) => `HEAD@{${n + i}}`);
    tips.push(...read(['rev-parse', ...selectors]).trim().split('\n'));
  }
  try {
    tips.push(read(['rev-parse', '--verify', `HEAD@{${count}}`]).trim());
  } catch (e) {
    // A creation entry has a zero old OID, so there is no older tip to resolve.
    if (!(e as { stderr?: string }).stderr?.includes(`log for 'HEAD' only has ${count} entries`)) throw e;
  }
  return [...new Set(tips)];
}

/** Older CLIs left no marker. Use this checkout's retained HEAD transitions as evidence,
 * not ancestry: a merge can include settings this home never saw. */
function hadExplicitCourses(home: string, repository: string): boolean {
  const deadline = performance.now() + FETCH_TIMEOUT_MS;
  let firstBlobError: { error: unknown } | undefined;
  const budget = () => {
    const timeoutMs = Math.floor(deadline - performance.now());
    if (timeoutMs <= 0) {
      if (firstBlobError) throw firstBlobError.error;
      throw new Error('timed out reading course declaration history');
    }
    return timeoutMs;
  };
  const read: HistoryGit = (args) => git(home, args, { timeoutMs: budget() });
  const revisions = checkoutTips(read);
  type SettingsBlob = { oid: string; size: number };
  const resolveBlobs = (tips: string[], path: string): (SettingsBlob | null)[] => {
    if (!tips.length) return [];
    // Resolve tracked links inside each tree without loading the blobs themselves.
    const requests = tips.map((tip) => `${tip}:${path}`);
    const output: Buffer = gitBuffer(home, ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)', '--follow-symlinks'], {
      timeoutMs: budget(), input: `${requests.join('\n')}\n`,
    });
    let offset = 0;
    const blobs = requests.map((request) => {
      const end = output.indexOf(10, offset);
      if (end < 0) throw new Error('incomplete historical settings lookup');
      const line = output.toString('utf8', offset, end);
      offset = end + 1;
      const object = /^([0-9a-f]+) (blob|tree|commit|tag) (\d+)$/.exec(line);
      if (object) return object[2] === 'blob' ? { oid: object[1], size: Number(object[3]) } : null;
      if (line === `${request} missing`) return null;
      const link = /^(?:symlink|dangling|loop|notdir) (\d+)$/.exec(line);
      if (!link) throw new Error('unexpected historical settings lookup result');
      // Git reports a byte count: link targets can contain newlines or non-UTF-8 bytes.
      offset += Number(link[1]);
      if (output[offset++] !== 10) throw new Error('incomplete historical settings link lookup');
      return null;
    });
    if (offset !== output.length) throw new Error('unexpected data after historical settings lookup');
    return blobs;
  };
  const configs = new Map<string, Record<string, unknown> | null>();
  const remember = (oid: string, text: string) => {
    try { configs.set(oid, parseSettings(text)); } catch { configs.set(oid, null); }
  };
  const configAt = (oid: string) => {
    if (!configs.has(oid)) {
      const timeoutMs = budget();
      try {
        remember(oid, git(home, ['cat-file', 'blob', oid], { timeoutMs }));
      } catch (error) {
        // This blob cannot prove explicit mode, but another checkout tip still can.
        firstBlobError ??= { error };
        configs.set(oid, null);
      }
    }
    return configs.get(oid)!;
  };
  const loadBatch = (batch: Map<string, number>, timeoutMs: number) => {
    const output = gitBuffer(home, ['cat-file', '--batch'], { timeoutMs, input: `${[...batch.keys()].join('\n')}\n` });
    let offset = 0;
    for (const [oid, size] of batch) {
      const end = output.indexOf(10, offset);
      if (end < 0 || output.toString('utf8', offset, end) !== `${oid} blob ${size}` || output[end + 1 + size] !== 10) {
        throw new Error('unexpected historical settings blob');
      }
      remember(oid, output.toString('utf8', end + 1, end + 1 + size));
      offset = end + 2 + size;
    }
    if (offset !== output.length) throw new Error('unexpected data after historical settings blobs');
  };
  function* settingsBatches(blobs: (SettingsBlob | null)[]) {
    // Keep each prefetched batch well under Git's output cap. A large blob is read
    // alone, and only if validation has not already succeeded in a newer batch.
    const limit = 1 << 20;
    for (let i = 0; i < blobs.length;) {
      const batch = new Map<string, number>();
      let bytes = 0;
      let end = i;
      for (; end < blobs.length; end++) {
        const blob = blobs[end];
        if (blob === null || configs.has(blob.oid) || batch.has(blob.oid)) continue;
        const cost = blob.size + 128; // Allow for Git's header and delimiters.
        if (bytes + cost > limit) break;
        batch.set(blob.oid, blob.size);
        bytes += cost;
      }
      if (batch.size) {
        const timeoutMs = budget();
        try {
          loadBatch(batch, timeoutMs);
        } catch {
          // Retry a failed batch blob by blob to isolate the unreadable entries.
          for (const oid of batch.keys()) configs.delete(oid);
        }
      }
      if (end === i) end++; // configAt reads this large blob with the usual per-read cap.
      yield blobs.slice(i, end).map((blob, index) => ({
        blob, index: i + index, config: blob === null ? null : configAt(blob.oid),
      }));
      i = end;
    }
  }
  const needsInterim = Symbol('needs interim settings');
  const historicalVersion = (tip: string, id: string, source: unknown) => {
    const path = `${coursePath(id)}/course.json`;
    if (source !== undefined) {
      if (typeof source !== 'string') throw new Error('invalid historical course source');
      parseSource(source);
      // The declaration, not the remote's current availability/version, is the evidence.
      return 1;
    }
    try {
      const [blob] = resolveBlobs([tip], path);
      return blob ? configAt(blob.oid)?.version : undefined;
    } catch (error) {
      firstBlobError ??= { error };
      return undefined;
    }
  };
  const validExplicit = (tip: string, config: Record<string, unknown>, fallback: () => Record<string, unknown> | null) => {
    let pending = false;
    const validSelection = (selection: Record<string, unknown>): boolean => {
      try {
        const declared = explicitCourses(selection, () => settingsVersion(config, fallback), (id, source) => historicalVersion(tip, id, source));
        if (declared === null) return false;
        checkDeclaredCourses(declared.map((course) => ({ ...course, repository })));
        return true;
      } catch (e) {
        if (e === needsInterim) pending = true;
        return false;
      }
    };
    if (!Array.isArray(config.courses) || !config.courses.length) {
      return validSelection(config) || (pending ? needsInterim : false);
    }
    // Like --course, parse only the first matching entry. A bad or unresolved sibling
    // cannot invalidate that selection or prevent checking the remaining selections.
    const names = new Set<string>();
    for (const entry of config.courses) {
      if (typeof entry?.id !== 'string' || names.has(entry.id)) continue;
      names.add(entry.id);
      if (validSelection({ ...config, courses: [entry] })) return true;
    }
    return pending ? needsInterim : false;
  };
  const results = new Map<string, boolean | typeof needsInterim>();
  const checkedPairs = new Set<string>();
  for (const batch of settingsBatches(resolveBlobs(revisions, COURSE_SETTINGS))) {
    const pending: { tip: string; key: string; config: Record<string, unknown> }[] = [];
    for (const { blob, index, config } of batch) {
      if (blob === null || config === null) continue;
      const tip = revisions[index];
      const ownsDefaults = Array.isArray(config.courses) && config.courses.some((c) => typeof c?.id === 'string' && c.version === undefined && c.source === undefined);
      // The same arena config blob can have different course defaults at different tips.
      const key = ownsDefaults ? `${blob.oid}:${tip}` : blob.oid;
      const result = results.get(key) ?? validExplicit(tip, config, () => { throw needsInterim; });
      if (result === true) return true;
      results.set(key, result);
      if (result === needsInterim) pending.push({ tip, key, config });
    }
    // Finish these declarations before reading the next batch of older primary
    // blobs. Only resolve interim paths that the live parser actually needs.
    for (const fallbacks of settingsBatches(resolveBlobs(pending.map(({ tip }) => tip), INTERIM_SETTINGS))) {
      for (const { blob, index, config } of fallbacks) {
        if (blob === null || config === null) continue;
        const entry = pending[index];
        const pair = `${entry.key}:${blob.oid}`;
        if (checkedPairs.has(pair)) continue;
        if (validExplicit(entry.tip, entry.config, () => config) === true) return true;
        checkedPairs.add(pair);
      }
    }
  }
  // Incomplete history cannot justify falling back to directory discovery.
  if (firstBlobError) throw firstBlobError.error;
  return false;
}

async function withCourseDefaults(home: string, config: Record<string, unknown> | null, chosen: string | undefined, refreshing: boolean, log?: (line: string) => void, pinned = false) {
  if (!Array.isArray(config?.courses)) return config;
  const entries = config.courses;
  const selected = chosen === undefined ? entries : entries.filter((entry) => entry?.id === chosen).slice(0, 1);
  if (chosen !== undefined && !selected.length && !refreshing) {
    throw new Error(`--course ${chosen}: the home checkout declares ${entries.map((entry) => entry?.id).filter((id) => typeof id === 'string').join(', ')}`);
  }
  const courses = [];
  for (const entry of selected) {
    if (entry && typeof entry === 'object') rejectRetiredCourseFields(entry, `.baton/baton.json courses[${entry.id}]`);
    if (typeof entry?.id === 'string' && typeof entry.source === 'string') {
      if (pinned && !parseSource(entry.source).pinned) {
        throw new Error(`course ${entry.id} has a branch source; pin the source to a commit (or use --follow-course-branch for development)`);
      }
      if (entry.version === undefined) {
        const cache = join(gitText(home, 'rev-parse', '--absolute-git-dir'), 'baton-sources');
        const { entry: defaults } = await resolveSource(entry.id, entry.source, cache, undefined, log);
        courses.push({ ...entry, version: defaults.version ?? 1 });
        continue;
      }
    }
    courses.push(entry);
  }
  return { ...config, courses };
}

/** Once the home uses explicit declarations, removing them must not revive leftover directories. */
export function courseReader(home: string, repository: string, chosen?: string, log?: (line: string) => void): () => Promise<RunnerOptions['courses']> {
  // Like the runner lock, keep this per checkout and outside the working tree. Record it
  // before a fast-forward can trigger exit 75, even if no empty heartbeat has been sent.
  const marker = join(gitText(home, 'rev-parse', '--absolute-git-dir'), 'baton-explicit-courses');
  let sawExplicit = existsSync(marker);
  let refreshing = false;
  return async () => {
    const config = await withCourseDefaults(home, settingsOf(home, COURSE_SETTINGS), chosen, refreshing, log);
    const explicit = config?.courses !== undefined || typeof config?.course === 'string';
    const fromHistory = !explicit && !sawExplicit && !refreshing && hadExplicitCourses(home, repository);
    const declared = declareCourses(home, config, !sawExplicit && !fromHistory);
    const next = selectCourses(declared, chosen, refreshing);
    checkDeclaredCourses(next.map((course) => ({ ...course, repository })));
    if ((explicit || fromHistory) && !sawExplicit) {
      writeFileSync(marker, '');
      sawExplicit = true;
    }
    refreshing = true;
    return next;
  };
}

/** R-BTN-144 class 7 (B-170): the names `runner.json` `mask_env` lists for this runner's host,
 *  read once at start. A path under a `.baton/` directory is refused: a home's or a course's
 *  settings are repository files (R-BTN-69's rule that a repository cannot configure its host),
 *  and no repository may name what its runner must mask. `BATON_CONFIG` names the file in tests
 *  and in a deployment that keeps its configuration elsewhere; absent, `runner.json` sits at the
 *  default §5.6 gives. A `mask_env` that is not a list of names refuses the runner at start. */
export function hostMaskEnv(log: (line: string) => void, env: NodeJS.ProcessEnv = process.env, path = runnerConfigPath(env)): string[] {
  if (underBatonDirectory(path)) throw new Error(`${path}: runner.json is this host's configuration, never a repository's (it lies under .baton/, R-BTN-144)`);
  const maskEnv = readMaskEnv(path);
  if (maskEnv == null) return [];
  if (maskEnv.length) log(`baton: masking ${maskEnv.length} more name${maskEnv.length === 1 ? '' : 's'} by runner.json's mask_env: ${maskEnv.join(', ')} (R-BTN-144)`);
  return maskEnv;
}

export function hostRunnerConfig(path: string, home: string, env: NodeJS.ProcessEnv, required = false) {
  if (!required && !existsSync(path)) return {};
  const file = realpathSync(path);
  if (underBatonDirectory(path) || underBatonDirectory(file)) throw new Error('runner host configuration must be outside .baton');
  const config: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!config || typeof config !== 'object' || (!('capabilities' in config) && !('executor' in config))) return {};
  const inside = (root: string, candidate: string) => {
    const fromCheckout = relative(root, candidate);
    return !isAbsolute(fromCheckout) && fromCheckout !== '..' && !fromCheckout.startsWith(`..${sep}`);
  };
  if (inside(home, path) || inside(realpathSync(home), file)) throw new Error('runner capability checks and executor must be configured outside the checkout');
  const executor = 'executor' in config ? config.executor : undefined;
  if (executor !== undefined && (typeof executor !== 'string' || !executor.trim())) throw new Error('runner.json executor must be a non-empty source');
  return { executor, checks: 'capabilities' in config ? capabilityChecks(config, dirname(file), env) : undefined };
}

export function runnerExecutorSource(args: Pick<RunArgs, 'executor' | 'executorExplicit'>, config: ReturnType<typeof hostRunnerConfig>): string {
  return args.executorExplicit ? args.executor : config.executor ?? args.executor;
}

/** The one place `~/.cache/immediately-run` is materialised for a cloud key (§6.4). */
function cacheDir(): string {
  const dir = runnerCachePath();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/** `baton queue …` (R-BTN-202, B-248): the host user's orders for the runners on one home. */
export function queueCommand(argv: string[]): number {
  return queueMain(argv, cacheDir(), runnerHome);
}

/** Fetch the branch for reading the home's own declaration or other objects, not for verifying a claim. */
export function fetchMain(home: string, log: (l: string) => void = () => {}, branch = 'main'): boolean {
  try {
    git(home, ['fetch', 'origin', `refs/heads/${branch}`], { stdio: 'ignore', timeoutMs: FETCH_TIMEOUT_MS });
    return true;
  } catch (e) {
    log(`baton: the snapshot fetch failed (${e instanceof Error ? e.message : String(e)})`);
    return false;
  }
}

/** Only idle runners move the shared home towards a newly fetched default branch. */
export function refreshHome(home: string, log: (l: string) => void): boolean {
  let branch: string | undefined;
  try {
    // The local origin/HEAD can still point to the old default after a rename.
    branch = git(home, ['ls-remote', '--symref', 'origin', 'HEAD'], { timeoutMs: FETCH_TIMEOUT_MS })
      .match(/^ref: refs\/heads\/(.+)\tHEAD$/m)?.[1];
  } catch { /* log below and keep the last declaration */ }
  if (!branch) {
    log('baton: keeping the last course declaration: cannot resolve the default branch of origin');
    return false;
  }
  if (!fetchMain(home, log, branch)) return false;
  let stays: string | null;
  try {
    stays = advanceHome(home, 'FETCH_HEAD', branch);
  } catch (e) {
    stays = `the fast-forward failed (${e instanceof Error ? e.message : String(e)})`;
  }
  if (stays) log(`baton: keeping the last course declaration: ${stays}`);
  return stays == null;
}

/** The `agent_command` the home checkout's `.baton/baton.json` names ('' when it names none,
 * has no file, or is not JSON — `declareCourses` names that failure its own way). */
export function namedAgentCommand(home: string): string {
  try {
    const v = (JSON.parse(readFileSync(join(home, '.baton', 'baton.json'), 'utf8')) as { agent_command?: unknown }).agent_command;
    return typeof v === 'string' ? v : '';
  } catch {
    return '';
  }
}

/** Host override is opt-in. The stub resolves the arena command again at the actual snapshot. */
export function effectiveAgentCommand(home: string, a: Pick<RunArgs, 'hostHarness' | 'harness'>): string {
  return (!a.hostHarness && namedAgentCommand(home)) || a.harness.agentCommand;
}

function hostHarnessCourses(home: string, sha: string, command: string, log: (line: string) => void) {
  const checked = new Map<string, boolean>();
  const codex = harnessName(command) === 'codex';
  let lastSha = '';
  return async (courses: RunnerOptions['courses']) => {
    const tip = sha || readHead(home);
    if (tip !== lastSha) { checked.clear(); lastSha = tip; }
    const compatible = [];
    for (const entry of courses) {
      if (!checked.has(entry.course)) {
        let reason: string | undefined = 'its runner legs need host-harness-compatible launchers';
        try {
          const course = await loadCourse(home, tip, entry.course, tip, undefined, sha || undefined);
          try {
            const legs = [...course.graph.legs].filter(([, def]) => !def.person && !def.arrives);
            if (codex && legs.some(([, def]) => def.readsOnly)) reason = 'Codex cannot run reads_only legs';
            else if (legs.every(([leg]) => supportsHostHarness(course.scripts.get(leg)))) reason = undefined;
          } finally { dropCourse(course.scratch); }
        } catch { /* Without a verified launcher, don't declare this course. */ }
        if (reason) log(`baton: --host-harness: not offering ${entry.course}; ${reason}`);
        checked.set(entry.course, !reason);
      }
      if (checked.get(entry.course)) compatible.push(entry);
    }
    return compatible;
  };
}

/** B-94: the line a runner leaves when it stops — the signal and the runner's last state. A
 * runner that has not been built yet (the signal came before its first claim) still leaves a
 * line. Exported so the shutdown hook is tested without a process signal. */
/** B-109: how long the immediate stop waits for a leg child to take its release before its
 * whole group is killed — enough for a stub's graceful wind-down, short of a lease window. */
export { HARD_STOP_MS };

export function stopLine(runner: Pick<Runner, 'lastLine'> | null, signal: string): string {
  return runner ? runner.lastLine(`stopping on ${signal}`) : `the runner stopped on ${signal} before its first claim`;
}

/** B-94: the `exit` hook's line, and the log write it goes to. Injected so the hook is tested
 * directly; production passes its `log`. */
export function exitHook(runner: Pick<Runner, 'lastLine'>, log: (l: string) => void): (code: number | undefined) => void {
  return (code) => log(`baton: the runner is exiting, code ${code ?? '?'} (${runner.lastLine('exiting')})`);
}

/** B-94 (review round 1): a death line must survive `process.exit` — a pipe write is
 * asynchronous and Node flushes nothing on exit, so a runner under a supervisor's pipe could
 * die tracelessly exactly as before. The signal, exit and fatal paths therefore write to fd 1
 * synchronously — or nowhere, if stdout is already gone. */
export const syncLog = (l: string): void => {
  try { writeSync(1, `${l}\n`); } catch { /* stdout is gone; the line cannot be written */ }
};

/** The death paths' logger: synchronous (nothing pending survives `process.exit`) and, under
 * verbose, timestamped like every other line (2026-10-23). */
export const syncLogStamped = (verbose: boolean, l: string): void => syncLog(verbose ? stampLine(l) : l);

/** B-94 (review round 1): the exit hook is process-wide and never unregistered by `runMain`'s
 * return, so a second `runMain` in one process (the tests run four) would stack another
 * permanent listener. One slot: the previous hook comes off before the next goes on. */
let exitHookFn: ((code: number | undefined) => void) | null = null;

type RunMainIO = {
  /** Supplied by the host launcher on its private IPC channel only. */
  custody?: { connection: CallConnection; generation: number; retainedCourses: readonly string[];
    state: RunnerState; path: string; session: string; binding: Record<string, string>;
    ready: (runner: Runner) => Promise<void> };
  log?: (l: string) => void;
  fetch?: (home: string) => void;
  transport?: (req: Request) => Promise<Response>;
  env?: NodeJS.ProcessEnv;
  harnesses?: readonly HarnessAdapter[];
  cliFile?: string;
  /** The CLI already removed these before loading the runner bundle. */
  credentials?: NodeJS.ProcessEnv;
};

export async function runMain(argv: string[], io: RunMainIO = {}): Promise<number> {
  // §6.13: a leg session never claims — the runner that started it does. A nested `baton run`
  // is exactly that session trying, so it is refused before anything else. BATON_PARENT is the
  // runner's name for it.
  const parent = process.env.BATON_PARENT;
  if (parent) {
    process.stderr.write(`baton: this session carries BATON_PARENT=${parent}: a leg session never claims (§6.13)\n`);
    return 1;
  }
  // B-86: `--help` answers the usage and returns before any credential or network work — a
  // machine asking what the flags mean needs no key and no Baton.
  if (asksHelp(argv)) {
    (io.log ?? ((l: string) => process.stdout.write(`${l}\n`)))(RUN_USAGE);
    return 0;
  }
  const a = parseRunArgs(argv, process.env, io.harnesses);
  if (a.hostHarness && a.testHarness) throw new Error('--host-harness and --test-harness are mutually exclusive');
  if (a.importSession && (!a.instance || !argv.includes('--session'))) throw new Error('--import-session requires --instance and an explicit --session');
  // Direct callers have no CLI bootstrap; capture before their first child too.
  const credentials = io.credentials ?? takeRunnerCredentials();
  let startup: Awaited<ReturnType<typeof prepareRunner>> | undefined;
  try {
    startup = await prepareRunner(argv, a, io, credentials);
  } finally {
    // Preserve direct callers' ability to retry a refused startup. The CLI owns its capture.
    if (!startup && io.credentials === undefined) {
      for (const name of RUNNER_CREDENTIAL_NAMES) {
        const value = credentials[name];
        if (value !== undefined) process.env[name] = value;
      }
    }
  }
  if (!startup) return 1;
  try { return await workRunner(a, io, startup); }
  finally {
    try { startup.installation?.close(); } finally { startup.release(); }
  }
}

async function prepareRunner(argv: string[], a: RunArgs, io: RunMainIO, credentials: NodeJS.ProcessEnv) {
  // B-121: `--home`/`BATON_HOME` may name a home of ~/.config/baton/homes.json rather than a
  // checkout path — a name resolves to its checkout, refused naming the home when the home has
  // none. A path (a value with `/` or naming an existing directory) keeps R-BTN-131's meaning.
  const home = a.instance ? realpathSync(runnerHome(a.home)) : runnerHome(a.home);
  const configPath = a.config ?? runnerConfigPath();
  const hostConfig = hostRunnerConfig(configPath, home, withoutRunnerCredentials(io.env ?? process.env), !!a.config);
  const { checks } = hostConfig;
  const executorSource = runnerExecutorSource(a, hostConfig);
  if (checks) {
    if (checks.origin && !process.env.BATON_URL && !argv.includes('--url')) a.url = checks.origin;
    a.capabilities = a.capabilities?.filter((name) => checks.names.includes(name)) ?? checks.names;
  }
  const log = io.log ?? ((l: string) => process.stdout.write(`${l}\n`));
  // Verbose (the owner, 2026-10-23): every line carries the time it was written.
  const say = a.verbose ? withTimestamps(log) : log;
  // B-83: a settings file whose `agent_command` is exactly `echo` is the no-op stub — the agent
  // whose every leg "succeeds" while nothing happens. The runner refuses it (only a test
  // harness, which declares itself on its heartbeat, may run the stub), naming the fix.
  const named = namedAgentCommand(home);
  if (named === 'echo' && !a.testHarness && !a.hostHarness) {
    process.stderr.write(`baton: .baton/baton.json names agent_command "echo" — a no-op agent: every leg takes its exit 0 and returns its position, so the claim "succeeds" while nothing happens. Run \`baton repo init --agent opencode\` (or --agent claude-code, or --agent-command <cmd>), or pass --test-harness for the test stub\n`);
    return null;
  }
  // B-83: `--harness` drives — the home's settings name no agent_command, so the legs run the
  // harness the flag names (the snapshot's settings stay authoritative when they name one: the
  // stub prefers them, and BATON_AGENT_COMMAND only ever fills an absence).
  const agentCommand = named === '' && !a.testHarness && !a.hostHarness ? a.harness.agentCommand : undefined;
  const adapter = a.harness;
  const harness = a.hostHarness ? adapter.name : 'snapshot-dependent';
  const checkoutHarness = named ? harnessName(named, io.harnesses) ?? 'custom' : agentCommand ? adapter.name : 'none';
  const runtimeAdapter = !HARNESS_ADAPTERS.includes(adapter);
  const paths = typeof adapter.activityPaths === 'function' ? undefined : adapter.activityPaths;
  if (runtimeAdapter && paths === undefined && executorSource !== 'builtin') {
    throw new Error(`runtime harness ${adapter.name} uses an activityPaths callback, which requires the builtin executor; declare activityPaths as an array of paths or { env, path? } entries for other executors`);
  }
  if (agentCommand) say(`baton: .baton/baton.json names no agent_command — falling back to ${a.harness.name} (--harness) when the snapshot names none`);
  // B-253 (R-BTN-72): the CLI says what its own code is — its commit, and whether a push moves
  // it — before any credential is read, so an operator starting a runner whose key is missing
  // still learns the code is unpinned. The same statement rides every heartbeat as
  // `profile.cli`: reported, never a refusal.
  const cliFile = io.cliFile ?? fileURLToPath(import.meta.url);
  const cli = readCliPin(cliFile);
  for (const line of cliPinLines(cli)) say(line);
  let credentialFile = credentials.BATON_KEY_FILE;
  const auth = envAuth(credentials, (material) => {
    const file = join(cacheDir(), 'key');
    const text = `${material.replace(/\r\n/g, '\n').trim()}\n`;
    if (!existsSync(file) || readFileSync(file, 'utf8') !== text) writeFileSync(file, text, { mode: 0o600 });
    chmodSync(file, 0o600);
    return credentialFile = file;
  });
  const keyFileValues = () => {
    if (!credentials.BATON_KEY_FILE) return [];
    try {
      const text = readFileSync(credentials.BATON_KEY_FILE, 'utf8');
      return secretValues({ FILE_KEY: text, TRIMMED_KEY: text.trim() });
    } catch { return []; } // A failed read must not discard the literals already known.
  };
  const startupSecrets = [...secretValues({ ...credentials, BATON_KEY_FILE: undefined, TRIMMED_KEY: credentials.BATON_KEY?.trim() }), ...keyFileValues()];
  // Every course the home declares, or the one `--course` narrows to (B-103): refused at startup,
  // loudly, when the flag names one the home does not declare — not per claim.
  const pin = a.followCourseBranch ? null : await pinnedCourses(home, a, cli, () => (io.fetch ?? ((home) => fetchMain(home, say)))(home), say);
  const filter = a.hostHarness ? hostHarnessCourses(home, pin?.sha ?? '', adapter.agentCommand, say) : undefined;
  const declaration = pin ? undefined : courseReader(home, a.repository, a.course, say);
  const readCourses = declaration && (filter ? async () => filter(await declaration()) : declaration);
  const courses = pin ? (filter ? await filter(pin.courses) : pin.courses) : await readCourses!();
  checkDeclaredCourses(courses.map((course) => ({ ...course, repository: a.repository })));
  say(`baton: course ${pin ? `pin: ${pin.pins.join(', ') || '(none)'}` : 'follows the home branch (development only)'}; CLI ${cli.commit ?? '(unknown)'}`);
  // R-BTN-144 class 7 (B-170): the names this host's `runner.json` `mask_env` lists are masked
  // with the ones that say a secret by their ending. A repository's own settings file is never
  // read for it: only the runner host's configuration names what its legs must not print. The
  // env comes from `io` so a test's runMain reads a configuration it chose, not the machine's.
  const maskEnv = hostMaskEnv(say, io.env ?? process.env, a.config);
  // B-86: no `--capabilities` asks for nothing — the grant speaks, and each answer's
  // `grant.capabilities` is what the runner declares. The flag narrows that.
  if (a.capabilities == null) say('baton: no --capabilities given — the runner declares what the grant allows (narrow it with --capabilities, e.g. a machine without a browser)');
  // The banner's capabilities field reads the same way: a run with no flag declares the grant,
  // which is only known once its first answer arrives, so it says so rather than implying
  // `agent-venue` alone (B-86).
  const declared = a.capabilities?.join(',') ?? 'grant (--capabilities to narrow)';
  // 2026-10-24: the identity banner — which source, what it declares, which course. Every
  // historical log this week began with no hint of what code produced it. B-103: the courses
  // field names every course the heartbeat declares (`--course` narrowed it, or the home's list).
  try {
    const head = gitText(home, 'rev-parse', '--short', 'HEAD');
    say(`baton: runner starting: home ${home} @ ${head}, capabilities ${declared}, course${courses.length === 1 ? '' : 's'} ${courses.map((c) => `${c.course}@${c.version}`).join(', ')}, host ${a.hostname}, session ${a.session}, harness ${harness}${a.hostHarness ? ' (--host-harness)' : ` (working-tree hint: ${checkoutHarness})`}`);
  } catch { /* a home with no git yet: the rest of the banner still names the run */ }
  // B-464: the host's raise of the test gate's bound, said once at start beside the banner — the
  // value every leg this runner starts inherits, or why a value set is ignored.
  {
    const tb = runTestsBound(io.env ?? process.env);
    if (tb.ignored) say('baton: ' + tb.ignored);
    else if (tb.source === 'host') say(`baton: the test gate's bound is ${Math.round(tb.ms / 1000)} s on this host (${RUN_TESTS_TIMEOUT_ENV}; the leg's own is ${Math.round(RUN_TESTS_TIMEOUT_MS / 1000)} s)`);
  }
  // One runner per home checkout: its legs run in the working tree (R-BTN-131). Node's default
  // SIGINT/SIGTERM exit skips \`finally\`, so the lock is released on those signals too.
  const release = io.custody ? () => {} : holdHome(home);
  let installation: ReturnType<typeof openInstallation> | undefined;
  try {
    if (a.instance) {
      const cache = cacheDir();
      const session = a.session;
      const credential = credentialIdentity(credentialFile, credentials.BATON_KEY, credentials.BATON_TOKEN);
      const binding = { origin: new URL(a.url).origin, credential, hostname: a.hostname, home };
      if (io.custody) {
        const delegated = io.custody;
        if (a.importSession || Object.keys(a.locks).length || delegated.state.controller?.generation !== delegated.generation ||
          Object.entries(binding).some(([k, v]) => delegated.binding[k] !== v)) throw new Error('incompatible delegated installation');
        installation = { file: new StateFile(delegated.path, delegatedBacking(delegated.state)), session: delegated.session, close() {} };
      } else {
        installation = openInstallation(installationRoot(io.env ?? process.env), a.instance, binding,
          { session, cache, legacyPath: a.importSession ? join(cache, `${session}.json`) : null });
      }
      a.session = installation.session;
      say(`baton: installation ${a.instance} uses session ${a.session}`);
    }
  } catch (e) {
    installation?.close();
    release();
    throw e;
  }
  return { home, checks, executorSource, log, say, agentCommand, adapter, runtimeAdapter, paths,
    cliFile, cli, auth, keyFileValues, startupSecrets, pin, readCourses, courses, maskEnv, release, installation, harness };
}

async function workRunner(a: RunArgs, io: RunMainIO, startup: NonNullable<Awaited<ReturnType<typeof prepareRunner>>>): Promise<number> {
  const { home, checks, executorSource, log, say, agentCommand, adapter, runtimeAdapter, paths,
    cliFile, cli, auth, keyFileValues, startupSecrets, pin, readCourses, courses, maskEnv, installation, harness } = startup;
  let runner: Runner | null = null;
  let draining = false;
  let exitCode = 0;
  let stopping = false;
  let hardStop: NodeJS.Timeout | null = null;
  let lastHomeNotice = '';
  const codeOf = (signal: NodeJS.Signals): number => (signal === 'SIGINT' ? 130 : signal === 'SIGHUP' ? 129 : 143);
  const onSignal = (signal: NodeJS.Signals) => {
    // 2026-10-24: SIGTERM drains — the current leg completes, the claim ends at its boundary,
    // and the loop returns to a clean exit 0. A second SIGTERM, SIGINT, or SIGHUP any time, is
    // the immediate path.
    if (signal === 'SIGTERM' && runner != null && !draining) {
      draining = true;
      syncLogStamped(a.verbose, 'baton: SIGTERM — draining: the current leg completes, then this runner exits (a second SIGTERM stops at once)');
      runner.drain('SIGTERM');
      return;
    }
    // B-109: the immediate path is a safe point, not an abandonment — the leg in flight is
    // released at its next safe point (its hand-off written, the claim ended released), the
    // loop ends without claiming again, and this process exits with the signal's code once it
    // does. SIGHUP joins the handled signals (found live, 2026-10-24: a closed terminal's
    // SIGHUP killed the starved runner with no line at all, a hole in B-94's every-death-
    // leaves-a-line promise).
    if (runner != null && !stopping) {
      stopping = true;
      exitCode = codeOf(signal);
      syncLogStamped(a.verbose, `baton: ${stopLine(runner, signal)} — stopping at once: the leg in flight is released with its hand-off, then this process exits`);
      runner.stopNow();
      // A leg child that will not take the release: after ten seconds its whole group is
      // killed (the lease-loss mechanism, `killInflight`) and this process leaves — the claim
      // ends by the reaper, the resume record covers the leg (R-BTN-24).
      // B-227: its session is stopped too — an executor's sandbox does not outlive the runner —
      // waited on for at most another HARD_STOP_MS.
      hardStop = setTimeout(() => {
        syncLogStamped(a.verbose, `baton: ${signal} — the leg did not stop; its call is killed, its session stopped, and this process exits`);
        const leave = () => { startup.release(); process.exit(exitCode); };
        setTimeout(leave, HARD_STOP_MS);
        void runner!.hardStop().finally(leave);
      }, HARD_STOP_MS);
      hardStop.unref?.();
      return;
    }
    // A second immediate signal: leave now, the leg's group with us.
    syncLogStamped(a.verbose, `baton: ${stopLine(runner, signal)}`);
    runner?.killInflight();
    startup.release();
    process.exit(codeOf(signal));
  };
  // B-103: the transport the runner's API calls go through. Production builds each call's
  // `fetch` (the Worker, or the local host); a test hands one in and sees the bodies the
  // heartbeat path composed without a Baton behind it.
  const transport = io.transport ?? ((req: Request) => fetch(req));
  // R-BTN-107 (B-184): the executor the host chose, loaded before any claim — a pinned bundle
  // whose digest does not match, or a source not built, refuses to start.
  const executor = await loadExecutor(executorSource, { log: say, wrapper: LEG_WRAPPER, node: process.execPath });
  if (io.custody && (!installation || executor.source !== 'pinned' || !Number.isSafeInteger(io.custody.generation)
    || io.custody.generation < 1)) throw new Error('live replacement requires a named installation and pinned executor');
  const bridge = io.custody ? callBridge(executor, io.custody.connection, io.custody.generation, installation!.file) : undefined;
  if (executorSource !== 'builtin') say(`baton: executor ${executor.source}${executor.digest ? ` sha256:${executor.digest}` : ''}${executor.provides.length ? `, provides ${executor.provides.join(', ')}` : ''}`);
  runner = new Runner({
    executor,
    ...bridge,
    retainedCourses: io.custody?.retainedCourses,
    api: new BatonApi({ url: a.url, transport, auth }, say),
    // B-229: the earlier sessions' claims are ended through an API of their own runner's.
    apiFor: (secret: string) => { const other = new BatonApi({ url: a.url, transport, auth }, say); other.setSecret(secret); return other; },
    home, repository: a.repository, hostname: a.hostname, harness: a.harness.name, session: a.session,
    activityPaths: (checkout) => harnessActivityPaths(checkout, io.harnesses),
    ...(runtimeAdapter ? { agentActivity: (checkout: string) => ({
      command: adapter.agentCommand,
      // Legacy callback paths were read relative to the stub's checkout, not the agent's cwd.
      paths: paths ?? harnessActivityPaths(checkout, [adapter]).filter(Boolean).map((path) => resolve(checkout, path)),
    }) } : {}),
    ...(a.capabilities ? { capabilities: a.capabilities } : {}),
    capabilityChecks: checks,
    courses,
    readCourses,
    ...(pin ? { courseCommit: pin.sha } : { followCourseBranch: true }),
    refreshHome: () => {
      const ok = refreshHome(home, (line) => {
        if (line !== lastHomeNotice) say(line);
        lastHomeNotice = line;
      });
      if (ok) lastHomeNotice = '';
      return ok;
    },
    ...(a.restartWhenBehind ? { restartReason: () => cliBehind(cliFile, cli) } : {}),
    // B-253 (R-BTN-72): the runner's own statement about its CLI — the start line's subject,
    // carried on every heartbeat as `profile.cli`.
    profile: { ...cliProfile(cli), harness },
    // B-106 (R-BTN-178): one machine's singleton — the lock files this runner was configured
    // with, empty when none.
    ...(Object.keys(a.locks).length ? { locks: a.locks } : {}),
    // B-86: the legs the runner's courses require, from the home checkout's working tree — what
    // a never-eligible runner says it lacks at startup. B-103: every served course's legs, as each
    // of them must declare by its own version (rule 9 per course).
    inferenceNeeds: (served) => [...new Set(served.flatMap((c) => inferenceNeeds(home, pin?.sha ?? readHead(home), c.course)))],
    legNeeds: (served) => served.flatMap((c) => legNeeds(home, pin?.sha ?? readHead(home), c.course)),
    stateFile: installation?.file.path ?? join(cacheDir(), `${a.session}.json`),
    installationState: installation?.file,
    // R-BTN-202 (B-248): the home's local work queue, shared with `baton queue` and its other runners.
    queue: new LocalQueue(queuePath(cacheDir(), home)),
    beatEvery: a.beatEvery, log, verbose: a.verbose, // the Runner stamps its own lines under verbose
    leaseTimeoutSeconds: a.leaseTimeoutSeconds,
    fetch: io.fetch ?? ((home) => fetchMain(home, say)),
    ...(agentCommand ? { agentCommand } : {}),
    ...(a.hostHarness ? { hostAgentCommand: adapter.agentCommand } : {}),
    ...(a.testHarness ? { testHarness: true } : {}),
    ...(maskEnv ? { maskEnv } : {}),
    credentialSecrets: () => [...startupSecrets, ...keyFileValues()],
    ...(a.concurrency !== 1 ? { concurrency: a.concurrency } : {}),
    ...(a.bounds ? { bounds: a.bounds } : {}),
    ...(a.exitWhenIdleSeconds !== undefined ? { exitWhenIdleSeconds: a.exitWhenIdleSeconds } : {}),
  });
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  process.on('SIGHUP', onSignal);
  let control: Awaited<ReturnType<typeof serveConcurrency>> = null;
  try {
    control = await serveConcurrency(runnerCachePath(), a.session, (n) => runner!.localConcurrency(n), say);
    if (io.custody) {
      await runner.recoverForUpgrade();
      await io.custody.ready(runner);
      runner.admitAfterUpgrade();
    }
    const result = await runner.work();
    if (!exitCode) exitCode = result;
  } finally {
    control?.();
    runner.stop();
    // The CLI forces exit once this returns. Give a late placement handle time to be stopped
    // without holding the claim loop or letting a hung executor hold the process indefinitely.
    // Leave the signal handlers in place so a forced stop can still cut this short.
    if (!await runner.finishProbeCleanup(HARD_STOP_MS)) {
      syncLogStamped(a.verbose, 'baton: placement probe cleanup did not complete before shutdown; the executor owns any remaining session');
    }
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    process.off('SIGHUP', onSignal);
    // The loop ended through its safe point: the hard stop's ten seconds never fire.
    if (hardStop != null) clearTimeout(hardStop);
    // B-94: every way out of the loop leaves a line — a normal end, a thrown error on its way
    // out (the CLI prints it), and an `exit` from anywhere once a claim could have been held.
    // The lines and the hook write synchronously: nothing pending is lost to `process.exit`.
    syncLogStamped(a.verbose, `baton: the runner's loop ended (${runner.lastLine(stopping ? 'stopped' : draining ? 'drained' : 'idle')})`);
    if (exitHookFn != null) process.removeListener('exit', exitHookFn);
    exitHookFn = exitHook(runner, (l) => syncLogStamped(a.verbose, l));
    process.on('exit', exitHookFn);
  }
  // B-109: an immediate stop ends the loop through the safe point; the signal's code returns.
  return exitCode;
}

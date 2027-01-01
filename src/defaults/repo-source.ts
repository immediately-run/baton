// The identity of this CLI, shared by scaffolding and the sourced-course checks.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GIT_SHA } from '../core/validate';
import type { BuiltIn } from './courses';
import { remoteSlug } from './remote-slug';
import { DEFAULT_BRANCH_PATTERN } from './course-pr';
import { gitText } from './git.mjs';
import { verificationCause } from './verification-cause';
import { withProtocolNeeds } from './protocol-needs';
import type { Resolve } from '../shared/schema.mjs';

/** The baton package's root: the nearest directory above this module whose package.json is
 * `@immediately-run/baton`. Found by walking up, because this module runs both as source
 * (`src/defaults/`) and inside the bundle (`.local/`), where `import.meta.url` differs. */
export function packageRoot(from: string = dirname(fileURLToPath(import.meta.url))): string {
  for (let dir = from; ; dir = dirname(dir)) {
    const pkg = join(dir, 'package.json');
    if (existsSync(pkg) && (JSON.parse(readFileSync(pkg, 'utf8')) as { name?: string }).name === '@immediately-run/baton') return dir;
    if (dirname(dir) === dir) throw new Error(`no @immediately-run/baton package above ${from}`);
  }
}

/** Whether the defaults run from their source — a checkout, with `src/` and esbuild — or from
 * the npm package, where `build:cli` prebuilt into `dist/` everything init writes: the leg
 * stubs, the eject wrappers, the leg instructions, and the commit the package was built from
 * (`dist/build.json`), which stands in for the checkout's HEAD as the courses' source. */
export const fromSource = (): boolean => existsSync(join(packageRoot(), 'src', 'defaults', 'cli.ts'));
export const prebuilt = (...path: string[]): string => join(packageRoot(), 'dist', 'defaults', ...path);

/** The deployed create-pr pin that predates portable station modules (B-139): its station
 *  function, bundled from that exact revision, ships beside the defaults. */
export const LEGACY_CREATE_PR = 'create-pr-17ae8cce.mjs';
export const sourceFileOfLegacyStation = (): string => join(packageRoot(), 'src', 'defaults', 'legacy', LEGACY_CREATE_PR);

/** Defaults from course.json, or explicit overrides on the arena's course entry. */
export interface CourseSettings {
  version?: number;
  min_runner_version?: number;
  /** Historical spelling, retained on read. */
  min_worker_version?: number;
  branch_pattern?: string;
  previous_branch_pattern?: string;
  protocol_files?: string[];
  test_rerun?: { timeout?: string; after_no_push?: boolean };
  facts?: string[];
}

export interface CourseEntry extends CourseSettings {
  id: string;
  source?: string;
  flow?: {
    stations?: Record<string, { high_watermark: number; low_watermark?: number }>;
    legs?: Record<string, { max_concurrency?: number; max_per_host?: number; pressure_returns?: string[] }>;
  };
}

export function rejectRetiredCourseFields(value: object, at: string): void {
  for (const field of ['step_kinds', 'skill']) {
    if (Object.hasOwn(value, field)) throw new Error(`${at}.${field}: no longer accepted`);
  }
}

/** Separate the runner/sync settings from the graph that core validates. Leave unknown
 * keys in the graph so its validator can still name them. */
export function splitCourseFile<T extends object>(file: T & CourseSettings) {
  const { version, min_runner_version, min_worker_version, branch_pattern, previous_branch_pattern,
    protocol_files, test_rerun, facts, ...graph } = file;
  const settings = { version, min_runner_version, min_worker_version, branch_pattern, previous_branch_pattern,
    protocol_files, test_rerun, facts };
  return { graph, settings };
}

export function effectiveCourseSettings(defaults: CourseSettings, overrides: CourseSettings): CourseSettings {
  const merged = { ...defaults, ...overrides };
  // An arena override in the old spelling still wins over a source default.
  merged.min_runner_version = overrides.min_runner_version ?? overrides.min_worker_version
    ?? defaults.min_runner_version ?? defaults.min_worker_version ?? merged.version ?? 1;
  return merged;
}

export const DEFAULT_COURSE = 'create-pr';

/** `.baton/baton.json`'s shape (R-BTN-51): the settings these commands read. */

export interface BatonJson {
  capability_types?: import('../core/capabilityTypes').CapabilityTypes;
  baton_url?: string;
  courses?: CourseEntry[];
  default_course?: string;
  items?: string;
  repos?: Record<string, string>;
  /** Executable and arguments for create-pr run-tests, read from the pinned repository. */
  test_command?: string[];
  /** B-735: the names of the forge checks that never hold or fail a PR (ignored-checks.ts). */
  ignored_checks?: string[];
  agent_command?: string;
  /** A command whose words precede `agent_command`'s in every leg's spawn (B-95);
   * `BATON_AGENT_WRAPPER` in the host's environment wins over it. */
  agent_wrapper?: string;
  /** The `dibber` release a leg runs (B-326, dibber.ts): a version, never a command. */
  dibber?: string;
  /** The ticket check's settings (B-111); every one is off. Read by `baton tickets check` alone,
   * never by a sync. */
  check?: { depends_line?: boolean };
  /** The ticket settings (B-112, tickets-config.ts): the prefix Baton's `ticket-<prefix>`
   * sequence allocates under (and `.dibber/config.json`'s `prefix`), the ids it still accepts,
   * and the "How tickets work" page's defaults. */
  ticket_prefix?: string;
  legacy_ids?: string[];
  prefixes?: Record<string, string>;
  project?: string;
  tags?: string[];
  projects?: string;
}

/** The CLI's own version, for the workflow's pin: `owner/name@<commit>` of the checkout this
 * CLI runs from, or, in the npm package, of the commit `build:cli` built it from. Outside both,
 * `--pin` must name one. */
export function cliPin(): string {
  if (!fromSource()) {
    const file = join(packageRoot(), 'dist', 'build.json');
    if (!existsSync(file)) throw new Error('this CLI package names no commit it was built from (dist/build.json) — pass --pin owner/name@<commit>');
    const { repository, commit, dirty } = JSON.parse(readFileSync(file, 'utf8')) as { repository: string; commit: string; dirty?: boolean };
    if (dirty) throw new Error(`this CLI package was built from a modified tree at ${repository}@${commit.slice(0, 10)} — use a clean build of the pinned commit`);
    return `${repository}@${commit}`;
  }
  const root = packageRoot();
  const slug = remoteSlug(root);
  let sha: string | null = null;
  try {
    sha = gitText(root, 'rev-parse', 'HEAD');
  } catch (e) {
    throw new Error(`the CLI cannot read its own HEAD — pass --pin owner/name@<commit>: ${verificationCause(e)}`);
  }
  if (slug == null || sha == null) throw new Error('the CLI is not a git checkout with an origin, so it cannot pin itself — pass --pin owner/name@<commit>');
  return `${slug}@${sha}`;
}


/** A standard course's file as init writes it, including source-owned defaults. */
export const courseFileText = (b: BuiltIn, resolve?: Resolve): string => `${JSON.stringify({
  version: b.version ?? 1,
  // B-311: reconcilers need a runner that hands them displaced and evidence.
  min_runner_version: b.course.legs.reconcile ? (b.id === 'create-pr' ? 3 : 2) : b.id === 'create-pr' ? 2 : 1,
  branch_pattern: DEFAULT_BRANCH_PATTERN,
  protocol_files: [],
  facts: b.reads === 'prs' ? ['prs'] : [],
  ...withProtocolNeeds(b.id, b.course as { legs: Record<string, unknown> }, resolve),
}, null, 2)}\n`;

/** This CLI's repository and commit, or null outside a git checkout with a GitHub origin and
 * outside a package that names its build's commit. */
export function cliSelf(): { namespace: string; repository: string; sha: string } | null {
  try {
    return parsePin(cliPin());
  } catch {
    return null;
  }
}

/** Whether a source names this CLI's repository: GitHub's owner and repository names ignore case. */
export const sameRepo = (src: { namespace: string; repository: string }, self: { namespace: string; repository: string }): boolean =>
  `${src.namespace}/${src.repository}`.toLowerCase() === `${self.namespace}/${self.repository}`.toLowerCase();

/** A pin, `owner/name@<commit>` — the workflow's and a source's parts — or null when it is not one. */
export function parsePin(at: string): { namespace: string; repository: string; sha: string } | null {
  const m = /^([\w.-]+)\/([\w.-]+)@(.*)$/.exec(at);
  return m && GIT_SHA.test(m[3]) ? { namespace: m[1], repository: m[2], sha: m[3] } : null;
}

/** The CLI's own package version, for the board post's `source.cli` (§4.4, B-183): what the
 *  repository's pinned CLI is, beside the ticket source's declaration. */
export function cliVersion(): string {
  return (JSON.parse(readFileSync(join(packageRoot(), 'package.json'), 'utf8')) as { version?: string }).version ?? '';
}

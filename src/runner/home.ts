// home.ts — the home repository's git as the runner reads it (BATON_SPEC §6.13 trust, R-BTN-34):
// the runner reads the course pin and the claim's snapshot from Git, never the working tree.
// Leg scripts are extracted per claim into a scratch directory.
import { DEFAULT_BRANCH_PATTERN } from '../defaults/course-pr';
import type { CourseSettings } from '../defaults/repo-source';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BatonJson } from '../defaults/repo-source';
import { executorTypesOf } from '../core/executorCaps';
import { PR_FORGES } from '../core/forges';
import { graphOf, legCapabilities, type Graph } from '../core/graph';
import { isForgePath } from '../core/links';
import { builtInSource, CourseSourceUnavailable, resolveSource, runnerLegs, writeStub } from '../defaults/cli';
import { parseSource } from '../defaults/course-source';
import { dropCourseTree, writeCourseTree } from '../defaults/course-tree';
import { inferForge } from '../defaults/forges';
import { hostOf, routedGitRemote, slugOfUrl } from '../defaults/forges/remote';
import { bridgeRestoredCreatePr } from './legacyLocalCourse';

import { git, gitAsync } from '../defaults/git.mjs';
import { GIT_SHA } from '../core/validate';
import { parseSchemaId, type Resolve } from '../shared/schema.mjs';
import { stdSchema } from '../shared/std.mjs';

/** The forge path a session without a claim can name, never a URL or local path. */
export function homeScope(home: string, registeredPath?: unknown): string[] {
  if (registeredPath !== undefined) {
    return typeof registeredPath === 'string' && PR_FORGES.some((f) => isForgePath(f, registeredPath))
      ? [registeredPath.toLowerCase()] : [];
  }
  try {
    const remote = git(home, ['remote', 'get-url', 'origin']).trim();
    const routed = routedGitRemote(remote);
    if (routed) return [routed.path.toLowerCase()];
    const host = hostOf(remote);
    if (!host) return [];
    const forge = inferForge(host);
    // Without a registration, an ssh:// URL to an unknown host is plain git, as in sync.
    if (/^ssh:\/\//i.test(remote) && !forge) return [];
    const raw = /^(?:https?|ssh):\/\/[^/]+\/(.+)$/i.exec(remote)?.[1]
      ?? (!remote.includes('://') ? /^[^/:]+:\/*(.+)$/.exec(remote)?.[1] : undefined);
    if (!raw) return [];
    const normalized = raw.replace(/\/+$/, '').toLowerCase();
    const path = forge ? normalized.replace(/\.git$/, '') : slugOfUrl(normalized);
    return (forge ? isForgePath(forge, path) : PR_FORGES.some((f) => isForgePath(f, path))) ? [path] : [];
  } catch {
    return [];
  }
}

export interface CourseLoad {
  course: string;
  sourced?: true;
  sourceGraph?: unknown;
  sourceSettings?: CourseSettings;
  branchPattern?: string;
  fetched?: Record<string, string>;
  graph: Graph;
  /** The extracted `legs/<leg>.mjs` of the snapshot, by leg name — file paths on disk. */
  scripts: Map<string, string>;
  scratch: string;
  schema: Resolve;
  outputSchema(leg: string, name: string): string | undefined;
  /** B-315 (R-BTN-134): a branch source's warning — unpinned, no trust check — for the log. */
  warning?: string;
  /** Local course commit when it differs from the claim's ticket snapshot. */
  pinnedHomeSha?: string;
}

/** The course id the home repository runs, from the snapshot's `.baton/baton.json`: the spec's
 * `courses: [{id, …}]` (§2c/R-BTN-51) when it lists one; docs' interim `{course}` key; else —
 * no baton.json at all yet — the one course under `.baton/courses/`. `want` is the course the
 * runner serves (R-BTN-131) — since B-103, the claim answer's `course_id`, which the snapshot
 * must still carry; with no `want`, several courses are refused loudly, never guessed at. */
export function courseOf(home: string, sha: string, want?: string): string {
  const at = sha.slice(0, 10);
  const pick = (ids: string[], where: string): string => {
    if (want != null) {
      if (!ids.includes(want)) throw new Error(`${where} at ${at} carries no course ${want}: ${ids.join(', ') || '(none)'}`);
      return want;
    }
    if (ids.length !== 1) throw new Error(`${where} at ${at} names ${ids.length} courses: ${ids.join(', ') || '(none)'} — the runner takes exactly one`);
    return ids[0];
  };
  const batonJson = readAt(home, sha, '.baton/baton.json');
  if (batonJson != null) {
    const parsed = JSON.parse(batonJson) as { courses?: { id?: unknown }[]; course?: unknown };
    if (Array.isArray(parsed.courses) && parsed.courses.length) {
      const ids = parsed.courses.map((c) => c.id).filter((id): id is string => typeof id === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(id));
      if (ids.length !== parsed.courses.length) throw new Error(`.baton/baton.json at ${at} names a course that is not an id: ${JSON.stringify(parsed.courses.map((c) => c.id))}`);
      return pick(ids, '.baton/baton.json');
    }
    if (typeof parsed.course === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(parsed.course)) return pick([parsed.course], '.baton/baton.json');
    throw new Error(`.baton/baton.json at ${at} names no course`);
  }
  // The same test the startup declaration uses: a course is a directory carrying course.json
  // (a README beside them is not a course). `-d` lists trees only — `--name-only` prints their
  // names bare, with no trailing slash to filter on.
  const names = git(home, ['ls-tree', '-d', '--name-only', `${sha}:.baton/courses/`]).split('\n').filter(Boolean);
  return pick(names.filter((n) => readAt(home, sha, `.baton/courses/${n}/course.json`) != null), '.baton/courses/');
}

/** A file's bytes at `sha`, or null when the snapshot does not have it. */
export function readAt(home: string, sha: string, path: string): string | null {
  try {
    return git(home, ['show', `${sha}:${path}`]);
  } catch {
    return null;
  }
}

/** Check the home has an object when the caller does not need R-BTN-143's ancestry check.
 * The probes are `rev-parse --verify --quiet`, never
 * `cat-file -e`: a miss here is the designed path (2026-11-05, run-20261105-142428: a fresh
 * claim's snapshot lived on origin/main the checkout had not fetched), and `git()` leaves the
 * child's stderr on the parent's — a miss must not print a raw `fatal:` into the log an
 * operator tails as a crash. */
export function ensureSha(home: string, sha: string, fetch: () => void): boolean {
  try {
    git(home, ['rev-parse', '--verify', '--quiet', `${sha}^{commit}`]);
    return true;
  } catch {
    fetch();
    try {
      git(home, ['rev-parse', '--verify', '--quiet', `${sha}^{commit}`]);
      return true;
    } catch {
      return false;
    }
  }
}

/** Below the lease's four-minute margin (§6.3). */
export const FETCH_TIMEOUT_MS = 20_000;

/** R-BTN-143: verify against the runner's ref, never a local branch or FETCH_HEAD. */
export async function snapshotOnDefault(home: string, repository: string, sha: string, branch: string | undefined): Promise<boolean> {
  if (!GIT_SHA.test(sha) || !branch) return false;
  const ref = `refs/baton/${repository}/default`;
  const onBranch = () => {
    try {
      git(home, ['--no-replace-objects', 'merge-base', '--is-ancestor', sha, ref]);
      return true;
    } catch { return false; }
  };
  if (onBranch()) return true;
  try {
    git(home, ['check-ref-format', `refs/heads/${branch}`]);
    await gitAsync(home, ['fetch', '--no-tags', '--no-recurse-submodules', '--refmap=', 'origin', `+refs/heads/${branch}:${ref}`], FETCH_TIMEOUT_MS);
  } catch { return false; }
  return onBranch();
}

/** B-228 (R-BTN-34: the tree is prepared at the claim's sha): bring the home checkout to the
 *  claim's snapshot before a leg runs, so the leg — and an executor that copies the checkout —
 *  starts from the code the claim was decided on, never from wherever the home last stood. Only
 *  a fast-forward, and only on `defaultBranch` with no tracked change: a home that is ahead of the
 *  snapshot, diverged, on another branch or edited is left exactly as it is, and the reason is
 *  returned for the log. Null: the home is at the snapshot now. */
export function advanceHome(home: string, sha: string, defaultBranch: string | null): string | null {
  const head = git(home, ['rev-parse', 'HEAD']).trim();
  const target = git(home, ['rev-parse', `${sha}^{commit}`]).trim();
  const branch = (() => { try { return git(home, ['symbolic-ref', '-q', 'HEAD']).trim().replace(/^refs\/heads\//, ''); } catch { return ''; } })();
  if (branch !== defaultBranch && (defaultBranch !== null || head !== target)) return `the home is on ${branch || 'a detached HEAD'}, not ${defaultBranch ?? 'the default branch'}`;
  if (git(home, ['status', '--porcelain', '--untracked-files=no']).trim() !== '') return 'the home has tracked changes';
  if (head === target) return null;
  try {
    git(home, ['merge-base', '--is-ancestor', head, target]);
  } catch {
    return `the home's ${head.slice(0, 10)} is not behind the snapshot`;
  }
  git(home, ['merge', '--ff-only', '-q', target]);
  return null;
}

/** B-188: the bound on a clone's own git (the first `clone` of a large home, a fetch of it) — run
 *  asynchronously, so the event loop, and with it the beat, never waits on it. */
export const CLONE_TIMEOUT_MS = 10 * 60_000;

/** R-BTN-72, R-BTN-4 (B-188): a claim's own checkout when the runner holds several — a separate
 *  `git clone` of the home with its own git directory (never a worktree sharing refs), kept at
 *  `dir` and reused by the next claim there. Its `origin` is the home's (so its pushes go where
 *  the home's would, and the scope audit reads its own remote-tracking reflog); the home's
 *  objects arrive under `refs/baton/home/`, outside `refs/remotes/`, which the audit reads. The
 *  tree is then put at the claim's snapshot on `branch` (the default branch, as B-228 puts the
 *  home), forced and cleaned of untracked files: the clone is the runner's, and what an earlier
 *  claim left in it was that claim's to push. */
export async function prepareClone(home: string, dir: string, sha: string, branch: string | null, coursePin?: string): Promise<void> {
  if (!existsSync(join(dir, '.git'))) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dirname(dir), { recursive: true });
    await gitAsync(null, ['clone', '-q', '--no-checkout', home, dir], CLONE_TIMEOUT_MS);
  }
  let origin = '';
  try {
    origin = (await gitAsync(home, ['remote', 'get-url', 'origin'], CLONE_TIMEOUT_MS)).trim();
  } catch {
    origin = ''; // a home with no origin: the clone's origin stays the home
  }
  await gitAsync(dir, ['remote', 'set-url', 'origin', origin || home], CLONE_TIMEOUT_MS);
  await gitAsync(dir, ['fetch', '-q', '--no-tags', home, '+refs/heads/*:refs/baton/home/heads/*', '+refs/remotes/*:refs/baton/home/remotes/*'], CLONE_TIMEOUT_MS);
  try {
    await gitAsync(dir, ['rev-parse', '--verify', '--quiet', `${sha}^{commit}`], CLONE_TIMEOUT_MS);
  } catch {
    // The snapshot is in the home's objects but on no ref there (a fetched FETCH_HEAD): by id.
    await gitAsync(dir, ['fetch', '-q', '--no-tags', home, sha], CLONE_TIMEOUT_MS);
  }
  if (coursePin) {
    // The operator's pin need not be reachable from any of the refreshed refs.
    try {
      await gitAsync(dir, ['rev-parse', '--verify', '--quiet', `${coursePin}^{commit}`], CLONE_TIMEOUT_MS);
    } catch {
      await gitAsync(dir, ['fetch', '-q', '--no-tags', home, coursePin], CLONE_TIMEOUT_MS);
    }
    await gitAsync(dir, ['update-ref', 'refs/baton/home/course-pin', coursePin], CLONE_TIMEOUT_MS);
  }
  await gitAsync(dir, ['checkout', '-q', '-f', '-B', branch ?? 'baton-claim', sha], CLONE_TIMEOUT_MS);
  await gitAsync(dir, ['clean', '-fdq'], CLONE_TIMEOUT_MS);
}

/** Only the explicitly recognized 17ae8cce pin needs this bridge. Its historical
 * generated stubs predate entry-only homes. Expose their original standard run
 * and reroute its two home-copy lookups to the verified source and dispatcher. */
function legacyLeg(path: string, bytes: Buffer, graph: string): Buffer {
  const anchor = path === 'legs/run-tests.mjs'
    ? 'JSON.parse(show(".baton/courses/create-pr/course.json"))'
    : 'present ? show(rel) : null';
  const replacement = path === 'legs/run-tests.mjs'
    ? `(${JSON.stringify({ test_script: JSON.parse(graph).test_script })})`
    : "ctx.instructions ? readFileSync(ctx.instructions, 'utf8') : null";
  const text = bytes.toString('utf8');
  if (text.split(anchor).length !== 2 || !text.includes('async function standard(ctx)')) {
    throw new Error(`${path}: unexpected legacy source layout`);
  }
  return Buffer.from(`${text.replace(anchor, () => replacement)}\nexport { standard };\n`);
}

/** Load a claim's course from the snapshot: the graph, and every leg script the snapshot's
 * `legs/` holds, extracted to a scratch directory (deleted by the runner when the claim ends). */
export async function loadCourse(home: string, sha: string, course: string, settingsSha = sha, resolution?: { branch: string; sha: string }, pin?: string): Promise<CourseLoad> {
  const source = courseSourceAt(home, pin ?? settingsSha, course);
  if (resolution && !pin && courseSourceAt(home, sha, course) !== source) {
    throw new CourseSourceUnavailable('the verified course source differs from the snapshot selection');
  }
  if (source !== undefined) {
    const selected = parseSource(source);
    if (pin && !selected.pinned) throw new CourseSourceUnavailable(`course ${course} has a branch source; pin the source to a commit (or use --follow-course-branch for development)`);
    if (!selected.pinned && resolution?.branch !== selected.ref) {
      throw new CourseSourceUnavailable(`course ${course} needs the snapshot resolution of branch ${selected.ref}`);
    }
    if (selected.pinned && resolution && !pin) throw new CourseSourceUnavailable(`course ${course} is pinned but the snapshot names a branch`);
    const cache = join(git(home, ['rev-parse', '--absolute-git-dir']).trim(), 'baton-sources');
    let warning: string | undefined;
    const resolved = await resolveSource(course, source, cache, selected.pinned ? undefined : resolution?.sha, (line) => { warning = line; });
    const sourceGraph = JSON.parse(resolved.graph);
    const graph = graphOf(sourceGraph);
    const scratch = mkdtempSync(join(tmpdir(), 'baton-legs-'));
    const scripts = new Map<string, string>();
    let fetched: CourseLoad['fetched'];
    try {
      if (resolved.standard) {
        for (const leg of runnerLegs(resolved.standard)) {
          const to = join(scratch, `${leg}.mjs`);
          await writeStub(resolved.standard, leg, to);
          scripts.set(leg, to);
        }
      } else if (resolved.files) {
        const dir = join(scratch, 'source');
        const files = resolved.legacy ? resolved.files.map((file) => {
          if (!/^legs\/[a-z-]+\.mjs$/.test(file.path)) return file;
          return { ...file, read: () => legacyLeg(file.path, file.read(), resolved.graph) };
        }) : resolved.files;
        fetched = writeCourseTree(dir, files);
        for (const { path } of resolved.files) {
          const leg = /^legs\/([a-z][a-z0-9-]*)\.mjs$/.exec(path)?.[1];
          if (leg) scripts.set(leg, join(dir, path));
        }
      }
      const schema: Resolve = (id) => {
        const parts = parseSchemaId(id);
        if (!parts || parts.prefix === 'std') return stdSchema(id);
        if (parts.prefix !== course) return null;
        const file = resolved.files?.find((f) => f.path === `schemas/${parts.name}@${parts.version}.json` && f.regular);
        return file ? JSON.parse(file.read().toString('utf8')) : null;
      };
      // B-47: a leg's declared output schema, from the source's graph as from a home's.
      const legs = (sourceGraph as { legs?: Record<string, { outputs?: Record<string, { schema: string }> }> }).legs ?? {};
      return { course, sourced: true, sourceGraph, sourceSettings: resolved.entry, branchPattern: resolved.entry?.branch_pattern ?? DEFAULT_BRANCH_PATTERN, fetched, graph, scripts, scratch, schema,
        ...(warning ? { warning } : {}), ...(pin ? { pinnedHomeSha: pin } : {}),
        outputSchema(leg, name) {
          const outputs = legs[leg]?.outputs;
          return outputs && Object.hasOwn(outputs, name) ? outputs[name].schema : undefined;
        },
      };
    } catch (e) {
      dropCourse(scratch);
      throw e;
    }
  }
  sha = pin ?? sha;
  const file = readAt(home, sha, `.baton/courses/${course}/course.json`);
  if (file == null) throw new Error(`the snapshot ${sha.slice(0, 10)} has no .baton/courses/${course}/course.json`);
  const raw = JSON.parse(file) as { branch_pattern?: string; legs: Record<string, { outputs?: Record<string, { schema: string }> }> };
  const graph = graphOf(raw);
  const scratch = mkdtempSync(join(tmpdir(), 'baton-legs-'));
  const scripts = new Map<string, string>();
  let listing: string[];
  try {
    // ls-tree of a subtree lists names relative to it.
    listing = git(home, ['ls-tree', '-r', '--name-only', `${sha}:.baton/courses/${course}/legs/`]).split('\n').filter(Boolean);
  } catch {
    listing = [];
  }
  for (const name of listing) {
    // A leg's script only: `<leg>.run.mjs` is a repository's override, which the script loads itself.
    if (!name.endsWith('.mjs') || name.endsWith('.run.mjs')) continue;
    const leg = name.split('/').pop()!.slice(0, -4);
    let bytes = readAt(home, sha, `.baton/courses/${course}/legs/${name}`);
    if (bytes == null) continue;
    // Historical generated local stubs read both the graph and ticket through snapshot.sha.
    // Keep the ticket SHA intact; only the known restored bundle can be adapted.
    if (pin && /^\/\/ src\/defaults\/(?:stub-runtime|course-pr)\.ts$/m.test(bytes) && !bytes.includes('/*! @baton-course-pin-aware */')) {
      bytes = course === 'create-pr' ? bridgeRestoredCreatePr(name, bytes) : null;
      if (bytes == null) {
        dropCourse(scratch);
        throw new CourseSourceUnavailable(`course pin ${pin} contains a historical local launcher (${name}) that reads the claim snapshot for course files; select a commit with pin-aware launchers`);
      }
    }
    const to = join(scratch, `${leg}.mjs`);
    writeFileSync(to, bytes, { mode: 0o600 });
    scripts.set(leg, to);
  }
  const schemas = new Map<string, ReturnType<Resolve>>();
  const schema: Resolve = (id) => {
    const parts = parseSchemaId(id);
    if (!parts || parts.prefix === 'std') return stdSchema(id);
    if (schemas.has(id)) return schemas.get(id) ?? null;
    const text = readAt(home, sha, `.baton/courses/${parts.prefix}/schemas/${parts.name}@${parts.version}.json`);
    let value = null;
    try { value = text == null ? null : JSON.parse(text); } catch { /* malformed schema */ }
    schemas.set(id, value);
    return value;
  };
  return { course, branchPattern: raw.branch_pattern ?? DEFAULT_BRANCH_PATTERN, graph, scripts, scratch, schema, ...(pin ? { pinnedHomeSha: pin } : {}),
    outputSchema(leg, name) {
      const outputs = raw.legs[leg]?.outputs;
      return outputs && Object.hasOwn(outputs, name) ? outputs[name].schema : undefined;
    },
  };
}

export function courseSourceAt(home: string, sha: string, course: string): string | undefined {
  return courseSettings(home, sha)?.courses?.find((c) => c.id === course)?.source;
}

function courseSettings(home: string, sha: string): BatonJson | null {
  const file = sha ? readAt(home, sha, '.baton/baton.json') : null;
  return file == null ? null : JSON.parse(file);
}

/** B-551: the settings discovery reads (`legNeeds`, `inferenceNeeds`) — like their course file, an
 *  empty `sha` reads the working tree. The claim path keeps `courseSettings`. */
function discoverySettings(home: string, sha: string): BatonJson | null {
  const path = '.baton/baton.json';
  if (sha) return courseSettings(home, sha);
  return existsSync(join(home, path)) ? JSON.parse(readFileSync(join(home, path), 'utf8')) as BatonJson : null;
}

/** B-183 (§4.5, R-BTN-74): the repository's ticket source at the claim's snapshot — its
 *  `.baton/tickets.mjs` extracted into the claim's scratch like a leg script — or null when the
 *  snapshot has none (the CLI's markdown default serves then). Returns the file's path: the
 *  runner never imports it, it runs it through its executor (R-BTN-107, B-184). */
export function extractTicketSource(home: string, sha: string, scratch: string): string | null {
  const bytes = readAt(home, sha, '.baton/tickets.mjs');
  if (bytes == null) return null;
  const to = join(scratch, 'baton-tickets-source.mjs');
  writeFileSync(to, bytes, { mode: 0o600 });
  return to;
}

/** B-86: the home checkout's head — the snapshot the next claim is most likely to be at, whose
 *  course lists the legs' needs. Empty when the checkout cannot answer. */
export function readHead(home: string): string {
  try {
    return git(home, ['rev-parse', 'HEAD']).trim();
  } catch {
    return '';
  }
}

/** B-86: the capabilities every leg of `course` in the snapshot requires — rule 4's names, each
 *  course leg's `requires.capabilities` read as `graphOf` reads it: `legCapabilities` replaces the
 *  course's `capability_roles` names with their capabilities and a vocabulary role (`agent-venue`)
 *  with the capabilities it carries, so a leg naming a role asks for what the role carries — never
 *  for a literal capability of the role's name (review round 5, finding 3). `human-operator` is the
 *  one name that stands literal (review round 6, finding 0): rule 4 compares it as a string, so a
 *  leg needing it is this runner's never-eligible reason unless it declares it by that name — and
 *  the line's held set adds the literal exactly when the declaration carries it (review round 7,
 *  finding 1). One file that will not parse, or one the file does not describe, adds nothing: this
 *  is only the never-eligible runner's why, never a gate. An empty `sha` reads the working tree. */
export function legNeeds(home: string, sha: string, course: string): string[] {
  try {
    return needsOf(courseFileAt(home, sha, course, discoverySettings(home, sha)));
  } catch { return []; }
}

/** R-BTN-107 (B-429): the `inference:*` needs a course's legs require, where the arena leaves the
 *  type to the executor (R-BTN-121). */
export function inferenceNeeds(home: string, sha: string, course: string): string[] {
  try {
    const settings = discoverySettings(home, sha);
    const file = courseFileAt(home, sha, course, settings);
    // An explicit arena map (even an empty one) takes precedence. Without one, any course
    // in the registry can gate inference arena-wide, even when this runner does not serve it.
    const fromExecutor = (declarations: unknown) => executorTypesOf(declarations).includes('inference');
    const gated = settings?.capability_types != null ? fromExecutor(settings)
      : (settings?.courses ?? [{ id: course }]).some(({ id }) =>
        fromExecutor(id === course ? file : courseFileAt(home, sha, id, settings)));
    return gated ? needsOf(file).filter(isInferenceNeed) : [];
  } catch { return []; }
}

/** A need the brief carries to the executor (R-BTN-107): a class of model, never a model. */
export const isInferenceNeed = (capability: string) => capability.startsWith('inference:');

function courseFileAt(home: string, sha: string, course: string, settings: BatonJson | null): unknown {
  const source = settings?.courses?.find((c) => c.id === course)?.source;
  if (source !== undefined) return builtInSource(course, source)?.course ?? null;
  const path = `.baton/courses/${course}/course.json`;
  const file = sha ? readAt(home, sha, path) : (() => {
    try {
      return readFileSync(join(home, path), 'utf8');
    } catch {
      return null;
    }
  })();
  if (file == null) return null;
  try {
    return JSON.parse(file);
  } catch {
    return null;
  }
}

function needsOf(file: unknown): string[] {
  const parsed = (file ?? {}) as { capability_roles?: unknown; legs?: Record<string, { requires?: unknown } | null | undefined> };
  const out: string[] = [];
  for (const leg of Object.values(parsed.legs ?? {})) out.push(...legCapabilities(leg?.requires, parsed.capability_roles));
  return out;
}

/** Drop a claim's scratch directory. */
export function dropCourse(scratch: string): void {
  dropCourseTree(join(scratch, 'source'));
  rmSync(scratch, { recursive: true, force: true });
}

export function sourceContext(course: CourseLoad) {
  return {
    ...(course.pinnedHomeSha ? { course_sha: course.pinnedHomeSha, course: course.course } : {}),
    ...(course.sourced ? { sourced_course: true as const, sourced_course_id: course.course, source_course_settings: course.sourceSettings } : {}),
    ...(course.fetched ? { fetched_course: { id: course.course, blobs: course.fetched } }
      : course.sourced ? { graph: course.sourceGraph } : {}),
  };
}

/** The scratch directory the runner itself uses for a claim's ctx and result files. */
export function claimScratch(): string {
  return mkdtempSync(join(tmpdir(), 'baton-claim-'));
}

/** A stable secret for the runner's own runner: fresh per state file, kept across restarts —
 * R-BTN-14's random 256-bit value. */
export function freshSecret(): string {
  return randomBytes(32).toString('hex');
}

/** Whether a process is alive: signal 0 checks without sending; EPERM means it is, under another user. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** One runner per home checkout (R-BTN-131): every leg runs in its working tree, so a second
 * runner there would switch branches and push under the first. The holder's pid goes in
 * `baton-runner.lock` in the checkout's git dir — never the tree. A lock whose pid is dead is
 * stale and taken over. Returns the release, which removes the lock only while it is still this
 * process's. */
export function holdHome(home: string, pid: number = process.pid): () => void {
  const file = join(git(home, ['rev-parse', '--absolute-git-dir']).trim(), 'baton-runner.lock');
  try {
    writeFileSync(file, `${pid}\n`, { flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    const holder = Number(readFileSync(file, 'utf8').trim());
    if (Number.isInteger(holder) && holder > 0 && holder !== pid && alive(holder)) {
      throw new Error(`${home} is held by another runner (pid ${holder}): each runner needs its own clone — pass --home <another clone>; if no runner is running there, remove ${file}`);
    }
    writeFileSync(file, `${pid}\n`);
  }
  return () => {
    try {
      if (readFileSync(file, 'utf8').trim() === String(pid)) rmSync(file);
    } catch {
      // Already gone.
    }
  };
}

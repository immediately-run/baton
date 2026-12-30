// `baton repo init` (R-BTN-74, R-BTN-131): scaffold standard courses and check their stubs.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { DEFAULT_URL } from '../client/config.mjs';
import { HARNESS_ADAPTERS, selectHarness } from '../runner/harness';
import { CREATE_PR_CAPABILITY_TYPES, DEFAULT_BRANCH_PATTERN } from './course-pr';
import { parseSource, printSource, unpinnedWarning } from './course-source';
import { isSourceBranch } from '../core/validate';
import { DEFAULT_FORGE } from '../core/forges';
import { parseCapabilityTypes } from '../core/capabilityTypes';
import { validateCourse } from '../core/course';
import { DEFAULT_COURSE, builtIn, scaffoldable, type BuiltIn } from './courses';
import { cliPin, cliSelf, cliVersion, courseFileText, parsePin, sameRepo, splitCourseFile, type BatonJson, type CourseEntry } from './repo-source';
import { OVERRIDE_SUFFIX } from './stub-config';
import { courseAssets, instructionsOf, overrideSource, requireCleanStubInputs, runnerLegs, standardSourceFiles, stubBytes, wrapperExample, WRAPPER_EXAMPLE, writeStub, writeWrapper } from './stubs';
import { builtInSource, resolveSource } from './local-course-source';
import { courseDiffCommit, resolvedCourseDiff } from './course-diff';
import { courseFiles, coursePath, isOverride } from './course-tree';
import { git, gitText } from './git.mjs';

const gitRaw = (root: string, ...args: string[]): string => git(root, args);
import { dibberConfig, dibberPinNote, readDibberConfig, storeSettings } from './dibber';
import { readSettingsJson, readTicketSettings } from './tickets-config';
import { PAGE_NAME, ticketsPage } from './tickets-page';

export { prebuildDefaults } from './stubs';

/** The first non-directory component, including symlinks the runner cannot traverse in Git. */
function nonDirectory(root: string, rel: string): string | null {
  let path = '';
  for (const part of rel.split('/')) {
    path = path ? `${path}/${part}` : part;
    const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (!stat) return null;
    if (!stat.isDirectory()) return path;
  }
  return null;
}

/** Every path under `dir`, read without following a link: a regular file's bytes or null. */
function treeFiles(dir: string, rel = ''): Map<string, Buffer | null> {
  const out = new Map<string, Buffer | null>();
  for (const f of readdirSync(join(dir, rel), { withFileTypes: true }).sort((x, y) => (x.name < y.name ? -1 : 1))) {
    const path = rel ? `${rel}/${f.name}` : f.name;
    if (f.isDirectory()) for (const [p, bytes] of treeFiles(dir, path)) out.set(p, bytes);
    else out.set(path, f.isFile() ? readFileSync(join(dir, path)) : null);
  }
  return out;
}

/** `baton repo init --check` (B-281, re-scoped to B-139 by the owner, 2026-11-26): read-only,
 * it runs no repository code and writes nothing in the home. (a) Each committed `.baton/courses/standard-<id>/` source
 * tree must be what this checkout builds. (b) Each sourced standard course's home directory may
 * hold only overrides (R-BTN-134): any other file is a home copy the sync refuses, reported as
 * differing from its source or as an identical copy `--prune` removes. (b) compares only with the
 * CLI at the course's pin. */
async function checkStubs(root: string, settings: BatonJson | null, named: string | null, log: (line: string) => void): Promise<number> {
  const courses = join(root, '.baton', 'courses');
  const trees = nonDirectory(root, '.baton/courses') || !existsSync(courses) ? []
    : readdirSync(courses, { withFileTypes: true }).filter((e) => e.name.startsWith('standard-') && (named == null || e.name === `standard-${named}`));
  const sourced = (settings?.courses ?? []).filter((c) => c.source != null && (named == null || c.id === named));
  let failed = false;
  const report = (line: string) => { failed = true; log(`baton: ${line}`); };

  // B-428 (S-BTN-43): recognize the retired file only to tell the owner how to migrate.
  const createPr = coursePath('create-pr');
  const retired = ['review', 'defaults.json'].join('-');
  if ((named == null || named === 'create-pr') && !nonDirectory(root, createPr) && lstatSync(join(root, createPr, retired), { throwIfNoEntry: false })) {
    const source = sourced.find((c) => c.id === 'create-pr')?.source;
    const path = source ? `course.json in ${source}` : `${createPr}/course.json`;
    const notice = `${createPr}/${retired} is obsolete — `;
    let scratch: string | undefined;
    try {
      let text: string | undefined;
      if (source) {
        scratch = mkdtempSync(join(tmpdir(), 'baton-check-source-'));
        text = (await resolveSource('create-pr', source, scratch, undefined, log)).graph;
      } else {
        const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
        if (stat && !stat.isFile()) throw new Error('not a regular file');
        if (stat) text = readFileSync(join(root, path), 'utf8');
      }
      const graph = text === undefined ? undefined : JSON.parse(text);
      if (text !== undefined && (!graph || typeof graph !== 'object' || Array.isArray(graph))) throw new Error('not a JSON object');
      const review = graph?.legs?.review;
      const limit = review?.max_runs;
      if (typeof limit === 'number' && Number.isInteger(limit) && limit >= 1) {
        report(`${notice}it can be deleted`);
      } else if (review != null && Object.hasOwn(review, 'max_runs')) {
        report(`${notice}repair legs.review.max_runs in ${path} to an integer of at least 1${source ? ' and update the source if pinned' : ''} before deleting it`);
      } else {
        report(notice + (source
          ? `move rounds into legs.review.max_runs in ${path} and update the source if pinned before deleting it; do not add a home copy`
          : `copy rounds into legs.review.max_runs in ${path} before deleting it`));
      }
    } catch (e) {
      report(`${notice}cannot read ${path} (${(e as Error).message}); repair or resolve that graph and verify or move its review cap before deleting the retired file`);
    } finally {
      if (scratch) rmSync(scratch, { recursive: true, force: true });
    }
  }
  if (!trees.length && !sourced.length) {
    if (failed) return 1;
    log(`baton: nothing to check: no .baton/courses/standard-${named ?? '<id>'}/ source tree and no sourced workflow${named ? ` named ${named}` : ''} in .baton/baton.json`);
    return 1;
  }
  requireCleanStubInputs();

  // (a) The committed source trees, against this checkout's build.
  for (const t of trees) {
    const rel = coursePath(t.name);
    const b = builtIn(t.name.slice('standard-'.length));
    if (!b) { report(`${rel} names no standard course this CLI builds`); continue; }
    if (!t.isDirectory()) { report(`${rel} is not a regular directory`); continue; }
    const want = await standardSourceFiles(b);
    for (const [path, bytes] of treeFiles(join(root, rel))) {
      const expected = want.get(path);
      if (bytes === null) report(`${rel}/${path} is not a regular file`);
      else if (!expected) report(`${rel}/${path} is not part of the source this checkout builds`);
      else if (!bytes.equals(expected)) report(`${rel}/${path} differs from this checkout's build`);
      want.delete(path);
    }
    for (const path of want.keys()) report(`${rel}/${path} is missing (this checkout builds it)`);
  }

  // (b) The sourced homes: overrides only. A copy is judged against the source it names.
  const self = cliSelf();
  let overrides = 0;
  for (const c of sourced) {
    const src = parseSource(c.source!);
    const b = builtIn(c.id);
    if (b?.id !== c.id || ![c.id, `standard-${c.id}`].includes(src.course)) {
      report(`cannot check ${c.id} against ${c.source} — not a supported standard course source`);
      continue;
    }
    if (!self || !sameRepo(src, self) || src.ref !== self.sha) {
      report(`cannot check ${c.id} against ${c.source} — use the CLI at that pin if it supports --check; older pins cannot be checked until upgraded`);
      continue;
    }
    const rel = coursePath(c.id);
    const badPath = nonDirectory(root, rel);
    if (badPath) { report(`${badPath} is not a regular directory (pinned to ${c.source})`); continue; }
    if (!existsSync(join(root, rel))) continue;
    const source = await standardSourceFiles(b);
    for (const [path, bytes] of treeFiles(join(root, rel))) {
      if (c.id === 'create-pr' && path === retired) continue; // Already reported with migration instructions.
      if (bytes !== null && isOverride(path)) { overrides++; continue; }
      const expected = source.get(path);
      if (bytes === null) report(`${rel}/${path} is not a regular file — not an override of ${c.source}`);
      else if (!expected) report(`${rel}/${path} is not an override of ${c.source}, nor part of it`);
      else if (!bytes.equals(expected)) report(`${rel}/${path} differs from ${c.source}`);
      else report(`${rel}/${path} is an identical copy of ${c.source} — the sync refuses it; \`baton repo init --prune\` removes it`);
    }
  }
  if (!failed) {
    if (trees.length) log(`baton: ${trees.length} standard workflow source tree${trees.length === 1 ? ' matches' : 's match'} this checkout's build`);
    if (sourced.length) log(`baton: ${sourced.length} sourced workflow${sourced.length === 1 ? ' holds' : 's hold'} no home copies (${overrides} override${overrides === 1 ? '' : 's'}, yours, not compared)`);
  }
  return failed ? 1 : 0;
}

/** `baton repo init [--workflow <standard course>] [--agent opencode|claude-code]
 * [--agent-command <cmd>] [--override <step>]… [--eject tickets|stages] [--pin owner/name@commit]
 * [--force]` (R-BTN-74, R-BTN-131). Run again with another `--workflow`, it adds that course beside the first:
 * its files, and its entry in `.baton/baton.json`'s `courses`. With no `--workflow` it takes the
 * repository's `default_course`, else `create-pr`; a repository still on `pr`, the name
 * `create-pr` replaced, keeps its files and gets the new pin only.
 *
 * The `agent_command` the stubs run (B-83): `--agent` names the harness whose command it is
 * (`opencode` by default, `claude-code` the other), `--agent-command` names any command
 * outright — including `echo`, the no-op stub for tests, which is never written otherwise. A
 * fresh repository gets the chosen harness's command, printed for the unfamiliar; an existing
 * bare `echo` is replaced by it, loudly; any other named command is kept, as the repository's
 * own.
 *
 * Each standard course's entry names its `source`, `github/<owner>/<name>/<commit>/<course>`: the
 * CLI's own repository at the commit that wrote the files, which the sync holds the course file to
 * (B-33). Files are Baton's or the repository's. Baton's — the course file and the leg scripts —
 * are written when missing, under `--force`, and whenever a course's source moves to this CLI's
 * commit, which every init does for every course from this repository, as it moves the workflow's
 * pin. The repository's — the leg instructions, `--override`'s `legs/<leg>.run.mjs`, the tickets
 * README — are written only when missing, never over its edits. `--force` also rewrites the named
 * course's entry, never the rest of the file. */
export async function initMain(argv: string[], io: { root?: string; log?: (l: string) => void } = {}): Promise<number> {
  const log = io.log ?? ((l: string) => process.stdout.write(`${l}\n`));
  let named: string | null = null;
  let sourceBranch: string | null = null;
  let eject: 'tickets' | 'stations' | null = null;
  let pin: string | null = null;
  let force = false;
  let check = false;
  let diff: [string, string] | null = null;
  let agent = selectHarness('opencode')!;
  let agentNamed = false;
  let agentCommand: string | null = null;
  const overrides: string[] = [];
  const instructions: string[] = [];
  let prune = false;
  let ownCourse = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--course') throw new Error('--course was renamed to --workflow');
    if (a === '--workflow') named = value();
    else if (a === '--source-branch') sourceBranch = value();
    else if (a === '--pin') pin = value();
    else if (a === '--force') force = true;
    else if (a === '--check') check = true;
    else if (a === '--diff') diff = [value(), value()];
    else if (a === '--override') overrides.push(value());
    else if (a === '--instructions') instructions.push(value());
    else if (a === '--prune') prune = true;
    else if (a === '--own') ownCourse = true;
    else if (a === '--agent') {
      const v = value();
      const adapter = selectHarness(v);
      if (!adapter) throw new Error(`--agent: ${HARNESS_ADAPTERS.map((entry) => entry.name).join(' or ')}`);
      agent = adapter;
      agentNamed = true;
    } else if (a === '--agent-command') agentCommand = value();
    else if (a === '--eject') {
      const v = value();
      if (v === 'stations') throw new Error('--eject stations was renamed to --eject stages');
      if (v !== 'tickets' && v !== 'stages') throw new Error('--eject: tickets or stages');
      // Stages are still placed by the stations function in the course directory.
      eject = v === 'stages' ? 'stations' : v;
    } else throw new Error(`${a}: not a flag of baton repo init`);
  }
  const root = io.root ?? process.env.BATON_HOME ?? process.cwd();
  if (diff) {
    if (!check || prune || ownCourse || sourceBranch !== null || force || pin !== null || eject || overrides.length || instructions.length || agentNamed || agentCommand !== null) {
      throw new Error('usage: baton repo init --check --diff BASE HEAD [--workflow ID]');
    }
    const result = await resolvedCourseDiff(root, courseDiffCommit(root, diff[0]), courseDiffCommit(root, diff[1]), { named, localSource: builtInSource });
    if (result) log(result);
    return 0;
  }
  const settingsPath = join(root, '.baton', 'baton.json');
  const existing = existsSync(settingsPath) ? (JSON.parse(readFileSync(settingsPath, 'utf8')) as BatonJson) : null;
  if (prune) {
    if (!existing || argv.some((a) => a !== '--prune' && a !== '--workflow' && a !== named)) throw new Error('usage: baton repo init --prune [--workflow <id>] (on an existing home)');
    return pruneCourses(root, (existing.courses ?? []).filter((c) => !named || c.id === named), log);
  }
  if (check) {
    if (force || pin || eject || overrides.length || agentNamed || agentCommand != null) throw new Error('--check is read-only and takes only --workflow');
    return checkStubs(root, existing, named, log);
  }
  const course = named ?? existing?.default_course ?? DEFAULT_COURSE;
  const standard = builtIn(course);
  if (eject === 'tickets') {
    const to = join(root, '.baton', 'tickets.mjs');
    if (existsSync(to) && !force) throw new Error(`${relative(root, to)} already exists — it may hold your edits; --force overwrites it`);
    mkdirSync(join(root, '.baton'), { recursive: true });
    await writeWrapper('tickets', course, to);
    log('baton: .baton/tickets.mjs — a standalone bundle of the default; edit it; the sync uses it from the next run');
    return 0;
  }
  if (eject === 'stations') {
    if (!standard) throw new Error(`--eject stages: ${course} is not a standard workflow, so there is no default to copy`);
    if (existing?.courses?.some((c) => c.id === course && c.source)) {
      throw new Error(`--eject stages: workflow ${course} names a source, which determines each ticket’s stage — remove its \`source\` from .baton/baton.json to own the workflow`);
    }
    const to = join(root, '.baton', 'courses', course, 'sync.mjs');
    if (existsSync(to) && !force) throw new Error(`${relative(root, to)} already exists — it may hold your edits; --force overwrites it`);
    mkdirSync(dirname(to), { recursive: true });
    await writeWrapper('stations', course, to);
    log(`baton: .baton/courses/${course}/sync.mjs — a standalone bundle of the default; edit it; the sync uses it from the next run`);
    return 0;
  }
  const workflow = syncWorkflow(pin ?? cliPin());
  const writeWorkflow = (): void => {
    // The workflow carries the pin: always written, so re-running init is how the pin moves.
    mkdirSync(join(root, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(root, '.github', 'workflows', 'baton-sync.yml'), workflow);
  };
  // The source every course scaffolded here names: this CLI's repository at this CLI's commit.
  const own = cliSelf();
  const pinned = pin ? parsePin(pin) : null;
  const self = own ?? pinned;
  if (sourceBranch !== null) {
    if (!isSourceBranch(sourceBranch)) throw new Error('--source-branch: expected a valid branch name, not a commit');
    if (!named || !self || ownCourse || prune || eject) throw new Error('--source-branch requires a sourced --workflow and cannot be combined with --own, --prune or --eject');
  }
  const sourceOf = (id: string): string | null => (self ? printSource({ provider: DEFAULT_FORGE, namespace: self.namespace, repository: self.repository, ref: self.sha, course: `standard-${id}` }) : null);
  const kept: string[] = [];
  /** Write `rel` when it is missing, or when `rewrite` (Baton's file, and its course is being
   * rewritten); otherwise it is kept. */
  const put = async (rel: string, write: (abs: string) => void | Promise<void>, rewrite = false): Promise<void> => {
    const abs = join(root, rel);
    if (existsSync(abs) && !rewrite) {
      kept.push(rel);
      return;
    }
    mkdirSync(dirname(abs), { recursive: true });
    await write(abs);
  };
  /** One standard course's files; `rewrite` rewrites Baton's (the course file, the leg scripts). */
  const scaffold = async (bi: BuiltIn, rewrite: boolean): Promise<void> => {
    await put(`.baton/courses/${bi.id}/course.json`, (abs) => writeFileSync(abs, courseFileText(bi)), rewrite);
    for (const leg of runnerLegs(bi)) {
      // Each stub is bundled with its `close`, so it imports nothing the runner's scratch copy lacks.
      await put(`.baton/courses/${bi.id}/legs/${leg}.mjs`, async (abs) => writeFileSync(abs, await stubBytes(bi, leg)), rewrite);
      // The leg's instructions: shipped with the CLI, the repository's to edit from here on.
      await put(`.baton/courses/${bi.id}/legs/${leg}.md`, (abs) => writeFileSync(abs, instructionsOf(bi.id, leg)));
    }
    for (const [path, bytes] of courseAssets(bi)) {
      await put(`${coursePath(bi.id)}/${path}`, (abs) => writeFileSync(abs, bytes));
    }
  };
  // The courses whose source this CLI's commit moves: those naming this CLI's repository at
  // another commit. Their entries take the new source; their files are Baton's to rewrite.
  const moves = (c: CourseEntry): boolean => {
    if (!c.source || !self) return false;
    const src = parseSource(c.source);
    // An entry whose source names another course than its id is the sync's to refuse, not init's to move.
    return src.pinned && sameRepo(src, self) && src.ref !== self.sha && [c.id, `standard-${c.id}`].includes(src.course) && builtIn(c.id) != null;
  };
  const moveSource = (c: CourseEntry): CourseEntry => ({ ...c, source: sourceOf(c.id)! });
  /** The sources name this CLI's repository at its commit, whose registry writes the files; a
   * workflow pinned to another repository or commit would run a CLI that refuses them
   * (checkSource). So a --pin that differs is refused — before any write — whenever the courses
   * name a source; a repository with none moves its pin freely. */
  const refusePin = (courses: CourseEntry[]): void => {
    if (own && pinned && !(sameRepo(pinned, own) && pinned.sha === own.sha) && courses.some((c) => c.source)) {
      throw new Error(`--pin names ${pinned.namespace}/${pinned.repository}@${pinned.sha.slice(0, 10)}, but this CLI is ${own.namespace}/${own.repository}@${own.sha.slice(0, 10)}, which the courses' sources name — run \`baton repo init\` with the CLI checked out at the pin, or without --pin`);
    }
  };
  // A shipped graph and the declarations it needs must move together. Never replace an
  // arena's definition: if it can't serve the new graph, stop before touching any files.
  // B-551: once the arena declares types, a listed course declaring a type the declaration lacks
  // or defines otherwise is refused at sync, and with it the whole post — so every other course
  // the arena lists, own or sourced, is checked against the seeded declaration first.
  const withCreatePrTypes = async (settings: BatonJson): Promise<BatonJson> => {
    const types = parseCapabilityTypes(settings.capability_types === undefined ? {} : settings.capability_types);
    const alreadyDeclared = Object.hasOwn(types.definitions, 'inference');
    const capability_types = { ...CREATE_PR_CAPABILITY_TYPES, ...settings.capability_types };
    const arena = alreadyDeclared ? types : parseCapabilityTypes(capability_types);
    const first = types.violations[0] ?? arena.violations[0] ?? validateCourse(builtIn('create-pr')!.course, arena)[0];
    if (first) throw new Error(`cannot install the standard create-pr graph: ${first.path}: ${first.message} — update capability_types in .baton/baton.json, then run repo init again`);
    if (alreadyDeclared) return settings;
    const before = settings.capability_types === undefined ? undefined : types;
    for (const c of settings.courses ?? []) {
      if (c.id === 'create-pr') continue;
      const graph = await listedGraph(c);
      if (graph === null) continue;
      const was = new Set(validateCourse(graph, before).map((v) => `${v.path}\0${v.message}`));
      const refused = validateCourse(graph, arena).find((v) => !was.has(`${v.path}\0${v.message}`));
      if (refused) {
        throw new Error(`cannot declare the inference capability type in .baton/baton.json: workflow ${c.id} would then be refused at sync (${refused.path}: ${refused.message}) — declare its types in .baton/baton.json's capability_types, then run repo init again`);
      }
    }
    return { ...settings, capability_types };
  };
  /** A listed course's graph as the sync would post it: its own course file, or its source's.
   *  Null when an own course has no file (the sync has nothing to post for it either). */
  const listedGraph = async (c: CourseEntry): Promise<unknown> => {
    if (c.source) {
      const standard = builtInSource(c.id, c.source);
      if (standard) return standard.course;
      const scratch = mkdtempSync(join(tmpdir(), 'baton-init-types-'));
      try {
        return JSON.parse((await resolveSource(c.id, c.source, scratch, undefined, log)).graph);
      } catch (error) {
        throw new Error(`cannot declare the inference capability type in .baton/baton.json: workflow ${c.id}'s source ${c.source} did not resolve to check it against the declaration (${(error as Error).message}) — run repo init where it resolves, or declare the arena's capability_types by hand`, { cause: error });
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    }
    const file = join(root, coursePath(c.id), 'course.json');
    return existsSync(file) ? splitCourseFile(JSON.parse(readFileSync(file, 'utf8'))).graph : null;
  };
  if (named == null && standard && standard.id !== course) {
    if (overrides.length || instructions.length) throw new Error(`workflow ${course} is now ${standard.id} — \`baton repo init --workflow ${standard.id}\` scaffolds it first`);
    // A repository still on `pr` may list sourced workflows beside it: the pin and their sources
    // move together here too, as on every init.
    const courses = existing?.courses ?? [];
    refusePin(courses);
    const movedHere = courses.filter(moves).map((c) => c.id);
    if (movedHere.length) {
      requireCleanStubInputs();
      const settings = { ...existing, courses: courses.map((c) => (moves(c) ? moveSource(c) : c)) };
      writeFileSync(settingsPath, `${JSON.stringify(movedHere.includes('create-pr') ? await withCreatePrTypes(settings) : settings, null, 2)}\n`);
      log(`baton: ${movedHere.join(', ')} now from ${self!.sha.slice(0, 10)}`);
    }
    writeWorkflow();
    log(`baton: the sync workflow's pin moved; workflow ${course} is now ${standard.id} — its files are kept, and \`baton repo init --workflow ${standard.id}\` scaffolds the new one`);
    return 0;
  }
  const b = scaffoldable(course);
  requireCleanStubInputs();
  for (const leg of [...overrides, ...instructions]) {
    if (!runnerLegs(b).includes(leg)) throw new Error(`${overrides.includes(leg) ? '--override' : '--instructions'} ${leg}: ${b.id} has no such step — its steps are ${runnerLegs(b).join(', ')}`);
  }
  const pinSource = sourceOf(b.id);
  const selected = pinSource && sourceBranch !== null ? printSource({ ...parseSource(pinSource), ref: sourceBranch }) : pinSource;
  const entry = { id: b.id, ...(!ownCourse && selected ? { source: selected } : {}) };
  let settings: BatonJson;
  let changed: string | null = null;
  let commandMoved = false;
  const moved: string[] = [];
  if (existing) {
    // A second course joins the first: its entry is added, everything else in the file kept. With
    // `--force` this course's own entry is replaced — never the file, which holds the others.
    const courses = existing.courses ?? [{ id: existing.default_course ?? DEFAULT_COURSE, version: 1 }];
    const listed = courses.some((c) => c.id === b.id);
    const followsBranch = sourceBranch !== null && courses.some((c) => c.id === b.id && c.source !== selected);
    const next = courses.map((c) => {
      if (c.id === b.id && force) return entry;
      if (c.id === b.id && followsBranch) return { ...c, source: selected! };
      if (moves(c)) {
        moved.push(c.id);
        return moveSource(c);
      }
      return c;
    });
    settings = { ...existing, courses: listed ? next : [...next, entry] };
    const localGraphMissing = b.id === 'create-pr' && !settings.courses?.find((c) => c.id === b.id)?.source
      && !existsSync(join(root, coursePath(b.id), 'course.json'));
    const installsCreatePr = moved.includes('create-pr') || (b.id === 'create-pr' && (!listed || force || localGraphMissing));
    if (installsCreatePr) settings = await withCreatePrTypes(settings);
    // B-83: the bare `echo` stub never survives an init — a no-op agent whose every leg
    // "succeeds". An explicit `--agent-command` names any command (`echo` included, for tests);
    // an explicit `--agent` switches to that harness's command; without either, the old default
    // is replaced by the default harness's command, and any other named command — the
    // repository's own — is kept.
    const was = typeof existing.agent_command === 'string' ? existing.agent_command : '';
    const now = agentCommand ?? (agentNamed || was === 'echo' ? agent.agentCommand : null);
    if (now != null && now !== was) settings.agent_command = now;
    commandMoved = now != null && now !== was;
    const typesAdded = settings.capability_types !== existing.capability_types;
    if (!listed || force || followsBranch || moved.length || commandMoved || typesAdded) {
      changed = [
        !listed || force || followsBranch || moved.length ? `baton: .baton/baton.json lists course ${b.id}${listed ? (force ? ' afresh' : '') : ' now'}${moved.length ? `; ${moved.join(', ')} now from ${self!.sha.slice(0, 10)}` : ''}` : null,
        typesAdded ? 'baton: .baton/baton.json declares the inference capability type' : null,
        commandMoved ? `baton: agent_command ${was === 'echo' ? '"echo" — the no-op stub — ' : ''}is now ${agentCommand != null ? 'the command --agent-command named' : `the ${agent} command`}` : null,
      ].filter(Boolean).join('; ');
    } else kept.push('.baton/baton.json');
  } else {
    // B-83: a fresh repository names a real agent from the start — the chosen harness's command,
    // printed below for the unfamiliar. The bare `echo` stub is written only when named
    // explicitly, never by default.
    const chosen = agentCommand ?? agent.agentCommand;
    if (chosen === 'echo' && agentCommand !== 'echo') {
      throw new Error('baton repo init refuses to write the no-op agent_command "echo" — pass --agent opencode or --agent claude-code for a real command, or --agent-command echo to name the stub explicitly');
    }
    settings = { baton_url: process.env.BATON_URL ?? DEFAULT_URL, default_course: b.id, repos: {}, agent_command: chosen, courses: [entry],
      ...(b.id === 'create-pr' ? { capability_types: CREATE_PR_CAPABILITY_TYPES } : {}) };
  }
  refusePin(settings.courses ?? []);
  if (changed) log(changed);
  // B-315 (R-BTN-134): every branch source this home names, said at every init.
  for (const c of settings.courses ?? []) {
    if (c.source && !parseSource(c.source).pinned) log(unpinnedWarning(c.id, parseSource(c.source)));
  }
  if (!kept.includes('.baton/baton.json')) {
    mkdirSync(dirname(settingsPath), { recursive: true });
    writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
    // B-83: the command printed for the unfamiliar, whenever this init named one.
    if (!existing || commandMoved) log(`baton: agent_command${agentCommand != null ? ' (--agent-command)' : ` (the ${agent} harness)`}: ${settings.agent_command}`);
  }
  if (!settings.courses?.find((c) => c.id === b.id)?.source) await scaffold(b, force || !existing);
  for (const leg of instructions) {
    await put(`${coursePath(b.id)}/legs/${leg}.md`, (abs) => writeFileSync(abs, instructionsOf(b.id, leg)));
  }
  for (const leg of overrides) {
    if (!settings.courses?.find((c) => c.id === b.id)?.source) {
      await put(`${coursePath(b.id)}/legs/${leg}.mjs`, async (abs) => writeFileSync(abs, await stubBytes(b, leg)), true);
    }
    await put(`.baton/courses/${b.id}/legs/${leg}${OVERRIDE_SUFFIX}`, (abs) => writeFileSync(abs, overrideSource(b, leg)));
    log(`baton: .baton/courses/${b.id}/legs/${leg}${OVERRIDE_SUFFIX} — this repository's run of ${leg}; edit it, and the step script runs it in place of its own`);
  }
  writeWorkflow();
  await put('tickets/README.md', (abs) => writeFileSync(abs, '# Tickets\n\nOne `*.md` file per ticket; `baton repo init` wrote this directory.\n'));
  // B-326: Dibber writes the ticket files, with Baton as its coordinator — `.dibber/config.json`
  // beside `.baton/baton.json`, what is missing added, no value it holds overwritten.
  const dibberPath = join(root, '.dibber', 'config.json');
  const dibberExisting = readDibberConfig(root);
  const dibber = dibberConfig(dibberExisting, storeSettings(null, settings), cliVersion());
  if (dibber.changed.length) {
    mkdirSync(dirname(dibberPath), { recursive: true });
    writeFileSync(dibberPath, `${JSON.stringify(dibber.config, null, 2)}\n`);
    log(`baton: .dibber/config.json — ${dibberExisting ? `added ${dibber.changed.join(', ')}` : 'written'}: Dibber writes the ticket files, Baton gives their ids (coordinator)`);
  }
  for (const d of dibber.disagrees) log(`baton: .dibber/config.json kept — its ${d}`);
  // B-112: generate the page from the same settings the CLI now reads.
  const ticketSettings = readTicketSettings(root, root);
  const pagePath = join(root, (ticketSettings.items ?? 'tickets').replace(/\/$/, ''), PAGE_NAME);
  const page = ticketsPage(ticketSettings);
  if (!existsSync(pagePath) || readFileSync(pagePath, 'utf8') !== page) {
    await put(relative(root, pagePath), (abs) => writeFileSync(abs, page), true);
    log(`baton: ${relative(root, pagePath)} — how tickets work in this repository, generated`);
  }
  const dibberPin = dibberPinNote(readSettingsJson(root));
  if (dibberPin != null) log(`baton: ${dibberPin}`);
  // B-95: the worked example of a leg wrapper, there to be copied and named; a repository already
  // has one once it is.
  await put(`.baton/${WRAPPER_EXAMPLE}`, (abs) => writeFileSync(abs, wrapperExample()));
  if (kept.length) log(`baton: kept ${kept.join(', ')} (already there; --force rewrites Baton's files, never your instructions or overrides)`);
  log(`baton: .baton/ scaffolded (workflow ${b.id}: ${b.summary}) — commit it, add tickets/*.md, and the workflow does the rest`);
  return 0;
}

async function pruneCourses(root: string, courses: CourseEntry[], log: (line: string) => void): Promise<number> {
  const scratch = mkdtempSync(join(tmpdir(), 'baton-prune-'));
  try {
    for (const entry of courses) {
      if (entry.source === undefined) continue;
      const src = await resolveSource(entry.id, entry.source, scratch, undefined, log);
      const dir = join(root, coursePath(entry.id));
      // Do not follow links when deciding what to delete.
      if (!['.baton', '.baton/courses', coursePath(entry.id)].every((p) =>
        readdirSync(join(root, dirname(p)), { withFileTypes: true }).some((e) => e.name === p.split('/').at(-1) && e.isDirectory()))) continue;
      const expected = new Map((src.files ?? []).filter((f) => f.regular).map((f) => [f.path, f.read]));
      if (src.standard) {
        expected.set('course.json', () => Buffer.from(src.file));
        for (const leg of runnerLegs(src.standard)) {
          const file = join(scratch, `${entry.id}-${leg}.mjs`);
          await writeStub(src.standard, leg, file);
          expected.set(`legs/${leg}.mjs`, () => readFileSync(file));
          expected.set(`legs/${leg}.md`, () => Buffer.from(instructionsOf(entry.id, leg)));
        }
      }
      const walk = (rel: string) => {
        for (const f of readdirSync(join(dir, rel), { withFileTypes: true })) {
          const path = rel ? `${rel}/${f.name}` : f.name;
          if (f.isDirectory()) { walk(path); continue; }
          const original = expected.get(path);
          if (f.isFile() && original && readFileSync(join(dir, path)).equals(original())) {
            rmSync(join(dir, path));
            log(`baton: removed ${coursePath(entry.id)}/${path} (identical to source)`);
          } else if (original || !f.isFile() || !isOverride(path)) {
            log(`baton: kept ${coursePath(entry.id)}/${path} (differs from source; keep as an override or remove)`);
          }
        }
      };
      walk('');
    }
    return 0;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export async function showCourseMain(argv: string[], root = process.env.BATON_HOME ?? process.cwd(), log = console.log): Promise<number> {
  const [id, leg] = argv;
  if (!id || argv.length > 2) throw new Error('usage: baton workflow show <workflow> [<step>]');
  const at = gitText(root, 'rev-parse', 'HEAD');
  const settings = JSON.parse(gitRaw(root, 'show', `${at}:.baton/baton.json`)) as BatonJson;
  const entry = settings.courses?.find((c) => c.id === id);
  if (!entry) throw new Error(`.baton/baton.json does not list ${id}`);
  const scratch = mkdtempSync(join(tmpdir(), 'baton-show-'));
  try {
    const src = entry.source === undefined ? null : await resolveSource(id, entry.source, scratch, undefined, log);
    const show = (path: string, text: string) => log(`--- ${path} ---\n${text.trimEnd()}`);
    if (src?.standard) {
      if (!leg) show('course.json', src.file);
      const legs = runnerLegs(src.standard);
      if (leg && !legs.includes(leg)) throw new Error(`${id}: no runnable step ${leg}`);
      for (const name of legs.filter((name) => !leg || name === leg)) {
        const file = join(scratch, `${name}.mjs`);
        await writeStub(src.standard, name, file);
        show(`legs/${name}.mjs`, readFileSync(file, 'utf8'));
        show(`legs/${name}.md`, instructionsOf(id, name));
      }
    } else {
      const wanted = (src?.files ?? courseFiles(root, at, id)).filter((f) => f.regular && (!leg || f.path.startsWith(`legs/${leg}.`)));
      if (!wanted.length) throw new Error(`${id}: no files${leg ? ` for step ${leg}` : ''}`);
      for (const f of wanted) show(f.path, f.read().toString('utf8'));
    }
    if (src) for (const f of courseFiles(root, at, id)) {
      if (f.regular && isOverride(f.path) && (!leg || f.path.startsWith(`legs/${leg}.`))) show(`home override: ${f.path}`, f.read().toString('utf8'));
    }
    return 0;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}


/** The sync workflow `baton repo init` writes: pinned to the CLI's version — the baton
 * repository at one commit, `owner/name@commit` — so a release changes no repository's tickets
 * until that repository bumps the pin (R-BTN-74). The CLI is not published to a registry, so
 * the workflow checks the pinned commit out and installs it (its esbuild bundles the defaults).
 * The CLI mints the run's OIDC token itself (`id-token: write`, R-BTN-15). */
export function syncWorkflow(pin: string): string {
  // A full sha: actions/checkout fetches a 40-hex ref as a commit, never a short one.
  const at = parsePin(pin);
  if (!at) throw new Error(`--pin ${pin}: must be owner/name@<commit sha>, all 40 hex characters — the baton repository at one commit`);
  return `name: baton sync
on:
  push:
    branches: [main]
  workflow_dispatch:
  # A backstop for a missed trigger (§7.1): a run that finds nothing new posts nothing.
  schedule:
    - cron: '*/15 * * * *'
permissions:
  id-token: write
  contents: read
  pull-requests: read
  checks: read
# One run at a time, one pending (§7.1): runs never race for observation numbers.
concurrency:
  group: baton-sync
  cancel-in-progress: false
jobs:
  sync:
    # Off until the repository variable BATON_ENABLED is 'true' — set once the repository is
    # registered with Baton (§7.1), so an unregistered repository's pushes fail nothing.
    if: vars.BATON_ENABLED == 'true'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      # The CLI's version is pinned: a release changes nothing here until this ref moves.
      - uses: actions/checkout@v4
        with:
          repository: ${at.namespace}/${at.repository}
          ref: ${at.sha}
          path: .baton-cli
      - run: npm ci --prefix .baton-cli
      # --latest main: after its observation number the run reads the newest main, so a slow
      # run for an older push still posts the newest board (§7.1 step 2).
      # \`tee\` keeps the CLI's own output for the annotation step below; \`pipefail\` keeps its
      # exit code, so a failed sync still fails this step.
      - id: sync
        timeout-minutes: 10
        run: |
          set -o pipefail
          node .baton-cli/cli/baton.mjs repo sync --latest main 2>&1 | tee sync.log
        env:
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
      - name: Annotate unpinned course sources
        if: \${{ !cancelled() }}
        run: |
          if [ -f sync.log ]; then
            grep -E '^baton: warning: course [a-z0-9-]+ follows branch ' sync.log | sed 's/^baton: warning: /::warning title=unpinned course source::/' || true
          fi
      # B-89: a run that posted nothing is an annotation, never a green check — a held board
      # from another run's reading in flight (\`busy\`), or any failed post. The step above
      # fails on a failed post, so this runs even then (\`!cancelled()\`).
      - name: A sync that posted nothing is not a success
        if: \${{ !cancelled() }}
        run: |
          # The outcome is any \`baton: <outcome> at <sha>\` line, matched anywhere — never only at
          # the start of a line: a copy the step's own log prefixes, or a retry's line that opens
          # the same way, sits beside the one \`tee\` wrote, so the last such line is the outcome.
          # The \`[0-9a-f]\` demands the sha the outcome line names, which a trace or a retry's
          # line has not (B-89).
          outcome="$(grep -oE 'baton: [a-z][a-z:-]* at [0-9a-f]' sync.log | tail -n 1 | cut -d' ' -f2)"
          case "$outcome" in
            advanced|confirmed)
              echo "::notice title=baton sync::the board is posted — \$outcome" ;;
            held)
              echo "::warning title=baton sync held::a force post was refused into holding; nothing was posted" ;;
            busy|busy:again)
              echo "::warning title=baton sync held::another run's reading was in flight (R-BTN-62); this run posted nothing. A stale reading lapses ten idle minutes after it was handed out, and a dispatch within that window is refused again — dispatch baton-sync.yml once the ten minutes have lapsed" ;;
            "")
              # No outcome line: the sync step failed before the CLI ended a sync (npm ci, the
              # checkout), so its log is the one that says why.
              echo "::error title=baton sync failed::the sync ended no sync, so it posted nothing; see the sync step's log" ;;
            *)
              echo "::error title=baton sync failed::the run posted nothing (outcome: \$outcome); see the sync step's log" ;;
          esac
`;
}

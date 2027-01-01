// Read an arena's course at a Git snapshot, without executing course code (R-BTN-134).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSource, unpinnedWarning } from './course-source';
import { courseFiles, coursePath, fetchCourse, isOverride, type CourseFile } from './course-tree';
import type { BuiltIn } from './courses';
import { cliSelf, courseFileText, effectiveCourseSettings, rejectRetiredCourseFields, splitCourseFile, fromSource, LEGACY_CREATE_PR, packageRoot, prebuilt, sourceFileOfLegacyStation, type CourseEntry, type CourseSettings } from './repo-source';

export class CourseSourceUnavailable extends Error {}

function packagedSource(dir: string, prefix = ''): CourseFile[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const absolute = join(dir, item.name);
    const path = prefix + item.name;
    return item.isDirectory() ? packagedSource(absolute, `${path}/`)
      : [{ path, regular: item.isFile(), read: () => readFileSync(absolute) }];
  });
}

/** Where a branch source's warning goes when the caller names no log: stderr, never silence. */
const warnOnStderr = (line: string): void => { process.stderr.write(`${line}\n`); };

/** A course from its source (R-BTN-134). A branch source (B-315) is read at `resolved`, or at the
 * branch's head, with no trust check: `warn` says so each time, naming the commit read. */
export async function resolveSource(id: string, source: string, cache: string, resolved?: string, warn: (line: string) => void = warnOnStderr, localSource?: LocalCourseSource): Promise<{
  file: string; graph: string; entry: CourseSettings; standard?: BuiltIn; files?: CourseFile[]; legacy?: true;
  resolution?: { branch: string; sha: string };
}> {
  const pin = parseSource(source);
  const standard = localSource?.(id, source);
  const readCourse = (text: string) => {
    const raw = JSON.parse(text);
    rejectRetiredCourseFields(raw, `${source}/course.json`);
    const { graph, settings: entry } = splitCourseFile(raw);
    return { file: text, graph: JSON.stringify(graph), entry };
  };
  if (standard && pin.course === id) return { ...readCourse(courseFileText(standard)), standard };
  try {
    const fetched = standard ? null : await fetchCourse(pin, cache, resolved);
    if (!pin.pinned && fetched) warn(unpinnedWarning(id, pin, fetched.sha));
    let files = standard
      ? fromSource()
        ? courseFiles(packageRoot(), pin.ref, pin.course)
        : packagedSource(prebuilt('sources', pin.course))
      : fetched!.files;
    const text = (path: string): string | undefined => files.find((f) => f.path === path && f.regular)?.read().toString('utf8');
    const course = text('course.json');
    if (course === undefined) throw new Error(`${coursePath(parseSource(source).course)}/course.json is missing`);
    if (files.some((f) => f.path === 'entry.json' || f.path.startsWith('entry.json/'))) {
      warn(`baton: ${source}/entry.json is unused; move its settings into course.json`);
      files = files.filter((f) => f.path !== 'entry.json' && !f.path.startsWith('entry.json/'));
    }
    const parsed = readCourse(course);
    // This deployed pin predates portable station modules. Its station function was
    // bundled from that exact revision, and is usable only after ancestry verification.
    if (source.toLowerCase() === 'github/immediately-run/baton/17ae8cce1411b71c413a123e54e4030b967a6e13/create-pr' &&
        !files.some((file) => file.path === 'sync.mjs')) {
      files.push({ path: 'sync.mjs', regular: true,
        read: () => readFileSync(fromSource() ? sourceFileOfLegacyStation() : prebuilt('legacy', LEGACY_CREATE_PR)) });
      return { ...parsed, files, legacy: true };
    }
    return { ...parsed, files,
      ...(!pin.pinned && fetched ? { resolution: { branch: pin.ref, sha: fetched.sha } } : {}) };
  } catch (e) {
    const detail = pin.pinned ? `cannot load ${source}; CLI commit ${cliSelf()?.sha ?? '(unknown)'}` : `cannot load course source branch ${pin.ref} (${source})`;
    throw new CourseSourceUnavailable(`${detail}: ${(e as Error).message}`);
  }
}

type LocalCourseSource = (id: string, source: string) => BuiltIn | undefined;

export interface CourseRead {
  cache: string;
  warn: (line: string) => void;
  branchHeads?: Map<string, string>;
  localSource?: LocalCourseSource;
}

/** Only scheduling data is arena-local. Never let a flow setting replace a
 * source's transitions, inputs, capabilities or code. Core validates bounds. */
export function applyCourseFlow(graph: Record<string, unknown>, flow: unknown) {
  if (flow === undefined) return;
  function entries(value: unknown, path: string) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${path}: expected an object`);
    return Object.entries(value);
  }
  for (const [section, settings] of entries(flow, 'flow')) {
    if (section !== 'stations' && section !== 'legs') throw new Error(`unknown flow section: ${section}`);
    const allowed = section === 'stations' ? ['high_watermark', 'low_watermark'] : ['max_concurrency', 'max_per_host', 'pressure_returns'];
    const members = graph[section] as Record<string, Record<string, unknown>>;
    for (const [id, values] of entries(settings, `flow.${section}`)) {
      const path = `flow.${section}.${id}`;
      if (!members || !Object.hasOwn(members, id)) throw new Error(`${path}: unknown course member`);
      for (const [key, value] of entries(values, path)) {
        if (!allowed.includes(key)) throw new Error(`${path}.${key}: unknown flow setting`);
        members[id][key] = value;
      }
    }
  }
}

export async function resolveCourseAt(root: string, at: string, c: CourseEntry, { cache, warn, branchHeads, localSource }: CourseRead) {
  rejectRetiredCourseFields(c, `.baton/baton.json courses[${c.id}]`);
  const files = courseFiles(root, at, c.id);
  if (c.source !== undefined) {
    const runs = new Set<string>();
    for (const f of files) {
      if (!f.regular || !isOverride(f.path)) throw new Error(`${coursePath(c.id)}/${f.path}: not an override of sourced course ${c.id}; use baton repo init --prune to remove identical copies`);
      const run = f.path.match(/^(.*\.run)\./)?.[1];
      if (run && runs.has(run)) throw new Error(`${coursePath(c.id)}/${f.path}: multiple run overrides for ${run}`);
      if (run) runs.add(run);
    }
    const pin = parseSource(c.source);
    const key = `${pin.namespace.toLowerCase()}/${pin.repository.toLowerCase()}/${pin.ref}`;
    const source = await resolveSource(c.id, c.source, cache, branchHeads?.get(key), warn, localSource);
    if (source.resolution) branchHeads?.set(key, source.resolution.sha);
    const graph = JSON.parse(source.graph);
    applyCourseFlow(graph, c.flow);
    return { files, source, graph, entry: { ...c, ...effectiveCourseSettings(source.entry, c) } };
  }
  const path = `${coursePath(c.id)}/course.json`;
  const file = files.find((f) => f.path === 'course.json' && f.regular);
  if (!file) throw new Error(`${path} is missing at ${at} — run \`baton repo init --course ${c.id}\` and commit it`);
  if (files.some((f) => f.path === 'entry.json')) warn(`baton: ${coursePath(c.id)}/entry.json is unused; move its settings into course.json`);
  const raw = JSON.parse(file.read().toString('utf8'));
  rejectRetiredCourseFields(raw, path);
  const { graph, settings } = splitCourseFile(raw);
  applyCourseFlow(graph, c.flow);
  return { files, source: null, graph, entry: { ...c, ...effectiveCourseSettings(settings, c) } };
}

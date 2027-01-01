// B-611 (S-BTN-447): compare the runner-facing graph, not its storage or formatting.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { graphOf } from '../core/graph';
import { validateCourse } from '../core/course';
import { parseCapabilityTypes } from '../core/capabilityTypes';
import { DEFAULT_COURSE } from './repo-source';
import { git, gitText } from './git.mjs';
import type { BatonJson, CourseEntry } from './repo-source';
import { resolveCourseAt, type CourseRead } from './resolved-course';

const config = '.baton/baton.json';
export const COURSE_DIFF_HEADING = '## Resolved course diff';
export const courseDiffBlock = (diff: string): string => `${COURSE_DIFF_HEADING}\n\n\`\`\`text\n${diff ? `${diff}\n` : ''}\`\`\``;
const readGit = (root: string, ...args: string[]) => git(root, ['--no-replace-objects', ...args]);

export function courseDiffCommit(root: string, ref: string): string {
  return readGit(root, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).trim();
}

/** Use the same candidate pair as CI: the target and the tree that would land. */
export function changesBaton(root: string, base: string, head: string): boolean {
  return gitText(root, '--no-replace-objects', 'diff', '--name-only', '--no-renames', base, head, '--', '.baton') !== '';
}

function settingsAt(root: string, at: string): BatonJson {
  const found = readGit(root, 'ls-tree', at, '--', config);
  if (!found) return { courses: [] };
  if (!/^100(?:644|755) blob /.test(found)) throw new Error(`${config} at ${at} is not a regular file`);
  return JSON.parse(readGit(root, 'show', `${at}:${config}`));
}

function listed(settings: BatonJson): Map<string, CourseEntry> {
  return new Map((settings.courses ?? [{ id: settings.default_course ?? DEFAULT_COURSE }]).map((entry) => [entry.id, entry]));
}

const set = (values: string[]) => [...new Set(values)].sort();
const canonicalJson = (value: unknown) => JSON.stringify(value, (_key, item) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]]))
    : item);

export async function resolvedCourseDiff(root: string, base: string, head: string,
  { named = null, localSource }: { named?: string | null; localSource?: CourseRead['localSource'] } = {}): Promise<string> {
  const before = settingsAt(root, base);
  const after = settingsAt(root, head);
  const old = listed(before);
  const next = listed(after);
  const ids = set([...old.keys(), ...next.keys()]);
  if (named !== null && !ids.includes(named)) throw new Error(`no course ${JSON.stringify(named)} at either commit`);
  const cache = mkdtempSync(join(tmpdir(), 'baton-course-diff-'));
  const branchHeads = new Map<string, string>();
  const read = async (at: string, c: CourseEntry | undefined, settings: BatonJson) => {
    if (!c) return null;
    const resolved = await resolveCourseAt(root, at, c, { cache, warn: (line) => process.stderr.write(`${line}\n`), branchHeads, localSource });
    const arena = settings.capability_types === undefined ? undefined : parseCapabilityTypes(settings.capability_types);
    const violations = validateCourse(resolved.graph, arena);
    if (violations.length) throw new Error(`${c.id} at ${at}: ${violations.map(({ path, message }) => `${path}: ${message}`).join('; ')}`);
    const graph = graphOf(resolved.graph);
    return { graph, version: resolved.entry.version ?? 1, minRunner: resolved.entry.min_runner_version,
      afterNoPush: resolved.entry.test_rerun?.after_no_push };
  };
  try {
    const lines: string[] = [];
    for (const id of named === null ? ids : [named]) {
      const a = await read(base, old.get(id), before);
      const b = await read(head, next.get(id), after);
      const change = (path: string, from: unknown, to: unknown) => {
        const x = canonicalJson(from) ?? '(absent)';
        const y = canonicalJson(to) ?? '(absent)';
        if (x !== y) lines.push(`${id}${path}: ${x} -> ${y}`);
      };
      change('.version', a?.version, b?.version);
      change('.min_runner_version', a?.minRunner, b?.minRunner);
      change('.start', a?.graph.start, b?.graph.start);
      change('.start_leg', a?.graph.startLeg, b?.graph.startLeg);
      change('.end', a && set([...a.graph.ends]), b && set([...b.graph.ends]));
      change('.test_rerun.after_no_push', a?.afterNoPush, b?.afterNoPush);
      for (const station of set([...(a?.graph.thresholds.keys() ?? []), ...(b?.graph.thresholds.keys() ?? [])])) {
        change(`.stations.${station}.watermarks`, a?.graph.thresholds.get(station), b?.graph.thresholds.get(station));
      }
      for (const leg of set([...(a?.graph.legs.keys() ?? []), ...(b?.graph.legs.keys() ?? [])])) {
        const x = a?.graph.legs.get(leg);
        const y = b?.graph.legs.get(leg);
        const path = `.legs.${leg}`;
        change(`${path}.requires.capabilities`, x && set(x.requires), y && set(y.requires));
        change(`${path}.requires.attestations`, x && (x.attestations ?? []), y && (y.attestations ?? []));
        change(`${path}.max_runs`, x?.maxRuns, y?.maxRuns);
        change(`${path}.max_duration`, x?.maxDuration, y?.maxDuration);
        change(`${path}.max_queue`, x?.maxQueue, y?.maxQueue);
        change(`${path}.max_concurrency`, x?.maxConcurrency ?? undefined, y?.maxConcurrency ?? undefined);
        change(`${path}.max_per_host`, x?.maxPerHost, y?.maxPerHost);
        change(`${path}.pressure_returns`, x?.pressureReturns && set(x.pressureReturns), y?.pressureReturns && set(y.pressureReturns));
        change(`${path}.from`, x && set(x.from), y && set(y.from));
        change(`${path}.to`, x && set(x.to), y && set(y.to));
        change(`${path}.version`, x?.version, y?.version);
      }
    }
    return lines.join('\n');
  } finally {
    rmSync(cache, { force: true, recursive: true });
  }
}

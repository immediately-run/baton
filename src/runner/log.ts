import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { harnessActivityPaths } from './harness';

export const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** B-23's slice (the owner, 2026-10-23): every log line carries the time it was written —
 * an ISO 8601 instant, one timezone-free spelling on every machine. */
export const stampLine = (line: string): string => `${new Date().toISOString()} ${line}`;

/** B-108: a path's newest write — itself or the newest entry within five levels. Bound the
 *  depth, not the breadth: an active session can be anywhere in a project's listing (B-375).
 *  A path that does not exist answers 0: a signal that was never live. */
export function newestWrite(path: string, depth = 0): number {
  let st: { mtimeMs: number; isDirectory(): boolean } | null = null;
  try {
    st = statSync(path);
  } catch {
    return 0;
  }
  let best = st.mtimeMs;
  if (!st.isDirectory() || depth >= 5) return best;
  let names: string[] = [];
  try {
    names = readdirSync(path);
  } catch {
    return best;
  }
  for (const name of names) best = Math.max(best, newestWrite(join(path, name), depth + 1));
  return best;
}

/** B-407: the CPU time, in milliseconds, a process and every live descendant have used — their
 *  own and their reaped children's — read from Linux's `/proc`. A tool the agent runs (a test
 *  suite writing to a file, a build) prints nothing and writes no store, but burns CPU under the
 *  agent's process; a hung model call waits on a socket and burns next to none. Null where
 *  `/proc` is not there to read (macOS): the signal is then absent, never quiet. */
export function treeCpuMs(root: number | undefined, proc = '/proc', ticksPerSecond = 100): number | null {
  if (root == null) return null;
  let names: string[];
  try {
    names = readdirSync(proc);
  } catch {
    return null;
  }
  const children = new Map<number, number[]>();
  const cpu = new Map<number, number>();
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue;
    let stat: string;
    try {
      stat = readFileSync(join(proc, name, 'stat'), 'utf8');
    } catch {
      continue; // exited between the listing and the read
    }
    // The command name sits in parentheses and may itself hold spaces or parentheses: the
    // fields that follow begin after the last ')' — state, ppid, …, utime (14), stime, cutime, cstime.
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const pid = Number(name);
    const ppid = Number(fields[1]);
    cpu.set(pid, [11, 12, 13, 14].reduce((sum, i) => sum + (Number(fields[i]) || 0), 0));
    const siblings = children.get(ppid);
    if (siblings) siblings.push(pid); else children.set(ppid, [pid]);
  }
  if (!cpu.has(root)) return null;
  let ticks = 0;
  const seen = new Set<number>();
  const queue = [root];
  while (queue.length > 0) {
    const pid = queue.pop() as number;
    if (seen.has(pid)) continue;
    seen.add(pid);
    ticks += cpu.get(pid) ?? 0;
    for (const child of children.get(pid) ?? []) queue.push(child);
  }
  return (ticks * 1000) / ticksPerSecond;
}

/** B-108: the leg in flight's disk activity signals — the wrapper's log (B-95's example path
 *  under the home checkout) and the harness stores keyed by the home checkout, the same paths
 *  the stub's idle bound reads. Which harnesses' stores are looked at is not narrowed by the
 *  agent command here (the runner does not resolve it — the stub does, at its snapshot): every
 *  path that does not exist answers 0 and never reads as live, so watching all of them is only
 *  ever the safe direction for the line that reads them. */
export function legActivity(home: string, ticket: string, leg: string, activityPaths: (checkout: string) => string[] = harnessActivityPaths): { name: string; at: number }[] {
  return [
    { name: 'wrapper-log', at: Math.trunc(newestWrite(join(home, '.baton', 'logs', `${ticket}-${leg}.log`))) },
    { name: 'harness-store', at: Math.trunc(activityPaths(home).reduce((best, p) => Math.max(best, newestWrite(p)), 0)) },
  ];
}

/** B-108: an age in the beat's liveness line — seconds under 90, minutes above; a negative age
 *  (a clock the runner does not own) reads as zero. */
export const ageWords = (ms: number): string => {
  const age = Math.max(0, ms);
  return age < 90_000 ? `${Math.round(age / 1000)}s` : `${Math.round(age / 60_000)}m`;
};

/** B-108's streaming half (2026-10-24): drain a leg child's stream line by line into the log —
 * chunks are not line-aligned and a stamp per chunk would land mid-prose, so a buffer holds the
 * partial tail until its newline arrives (the stream's end flushes it; empty lines are dropped,
 * keeping the log tight). */
export const drainLines = (stream: NodeJS.ReadableStream, emit: (line: string) => void): void => {
  let tail = '';
  stream.on('data', (c) => {
    tail += String(c);
    let at: number;
    while ((at = tail.indexOf('\n')) >= 0) {
      const line = tail.slice(0, at);
      tail = tail.slice(at + 1);
      if (line.trim() !== '') emit(line);
    }
  });
  stream.on('end', () => { if (tail.trim() !== '') emit(tail); });
};
export const withTimestamps = (log: (line: string) => void): ((line: string) => void) =>
  (line) => log(stampLine(line));

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

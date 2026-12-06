// B-497, S-BTN-382: the report selects files; only npm can give a green verdict.
import { spawn } from 'node:child_process';
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { SaxesParser } from 'saxes';
import { compilePattern, PATTERN_STEPS_MAX } from '../shared/schema.mjs';
import { GIT_NONINTERACTIVE_ENV } from '../client/git-env.mjs';
import { boundWords, type TestsBound } from './ticket-state';

const MAX_FILES = 5;
const MAX_REPORT_BYTES = 16 * 1024 * 1024;
export const HOST_FLAKY_SCHEMA = 'std:host-flaky@1';

type RerunFile = { file: string; seconds: number };
export type HostFlaky = { host: string; files: RerunFile[] };

function reportText(report: string): string {
  const fd = openSync(report, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_REPORT_BYTES) throw new Error('not a bounded report file');
    const bytes = Buffer.alloc(stat.size + 1);
    let read = 0;
    for (let n; read < bytes.length && (n = readSync(fd, bytes, read, bytes.length - read, null));) read += n;
    if (read !== stat.size) throw new Error('report changed while reading');
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes.subarray(0, read));
  } finally { closeSync(fd); }
}

function candidateFile(root: string, path: string): string | null {
  if (path.split(/[\\/]/).includes('..')) return null;
  const target = realpathSync(resolve(root, path));
  const file = relative(root, target);
  return file && file !== '..' && !file.startsWith('..' + sep) && !isAbsolute(file)
    && file.length <= 256 && !/[\p{Cc}]/u.test(file) && statSync(target).isFile() ? file : null;
}

/** Fail closed on an absent, malformed, incomplete or ineligible report. */
export function timeoutFiles(report: string, tree: string, pattern: string): string[] {
  try {
    const root = realpathSync(tree);
    const matches = compilePattern(pattern);
    const meter = { steps: PATTERN_STEPS_MAX };
    const files = new Set<string>();
    const stack: { name: string; attrs: Record<string, string>; failures: number; errors: number }[] = [];
    const parser = new SaxesParser();
    const fail = () => { throw new Error('ineligible JUnit report'); };
    parser.on('doctype', fail);
    parser.on('opentag', ({ name, attributes: attrs }) => {
      const parent = stack.at(-1);
      const suite = stack.at(-2);
      if (!parent && name !== 'testsuites' && name !== 'testsuite') fail();
      if (name === 'testcase' && parent?.name !== 'testsuite') fail();
      if (name === 'failure' || name === 'error') {
        if (parent?.name !== 'testcase' || suite?.name !== 'testsuite' || !attrs.message || !matches(attrs.message, meter)) return fail();
        parent[name === 'failure' ? 'failures' : 'errors'] = 1;
        const path = parent.attrs.file ?? suite.attrs.file ?? parent.attrs.classname;
        const file = path && candidateFile(root, path);
        if (!file) return fail();
        files.add(file);
        if (files.size > MAX_FILES) fail();
      }
      stack.push({ name, attrs, failures: 0, errors: 0 });
    });
    parser.on('closetag', () => {
      const entry = stack.pop()!;
      const parent = stack.at(-1);
      for (const kind of ['failures', 'errors'] as const) {
        if ((entry.name === 'testsuite' || entry.name === 'testsuites') && entry.attrs[kind] !== undefined
          && entry.attrs[kind] !== String(entry[kind])) fail();
        if (parent) parent[kind] += entry[kind];
      }
    });
    parser.write(reportText(report)).close();
    return [...files].sort();
  } catch { return []; }
}

/** Kill npm and its script together; killing npm alone can leave a hung test holding its pipes. */
export function rerunFile(cwd: string, script: string, file: string, bound: TestsBound, signal?: AbortSignal): Promise<RerunFile | null> {
  return new Promise((done) => {
    if (signal?.aborted) return done(null);
    // An earlier rerun may have changed the worktree since the report was read.
    try { if (candidateFile(realpathSync(cwd), file) !== file) return done(null); }
    catch { return done(null); }
    const start = performance.now();
    const child = spawn('npm', ['run', script, '--', './' + file], {
      cwd, detached: true, stdio: ['ignore', 2, 2],
      env: { ...process.env, ...GIT_NONINTERACTIVE_ENV, BATON_TEST_REPORT: '' },
    });
    let stopped = false;
    const stop = () => {
      stopped = true;
      try { if (child.pid) process.kill(-child.pid, 'SIGKILL'); } catch { /* already exited */ }
    };
    const timer = setTimeout(() => {
      process.stderr.write(`baton: test rerun ${JSON.stringify(file)} outlived its bound of ${boundWords(bound)}\n`);
      stop();
    }, bound.ms);
    signal?.addEventListener('abort', stop, { once: true });
    child.on('error', stop);
    child.once('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      done(!stopped && code === 0 ? { file, seconds: Math.round(performance.now() - start) / 1000 } : null);
    });
  });
}

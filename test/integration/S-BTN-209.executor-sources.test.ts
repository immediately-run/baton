// S-BTN-209 executor sources (BATON_SPEC §15; §8.3 R-BTN-107; B-184), Node only: the source is
// the runner host's choice — `builtin` by default; `pinned:<dir>@sha256:<digest>` loaded only when
// the bundle's canonical listing matches, a symlink or a foreign import refusing it; `arena-signed`
// refused naming B-127 while it is unbuilt. (`arena` is refused too until its part of B-184 lands.)
import { describe, it, expect, vi } from 'vitest';
import * as childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bundleDigest, loadExecutor, parseSource } from '../../src/runner/executor';
import { parseRunArgs } from '../../src/runner/main';
import { GitRepo } from '../lib/gitRepo';

const host = { log: () => {}, wrapper: '/x/legProcess.mjs', node: process.execPath };
vi.mock('node:child_process', { spy: true });

/** A bundle directory holding `files`. */
function bundle(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'baton-209-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

const EXECUTOR = `import { helper } from './lib/helper.mjs';
export function createExecutor(host) {
  return { api: 1, provides: ['vpn:corp'], helper: helper(), wrapper: host.wrapper,
    async start({ brief }) { return { session_id: brief.session_id }; },
    exec() { throw new Error('unused'); }, async stop() {}, async end() { return { status: 'ended', result: null }; } };
}
`;

describe('S-BTN-209: the executor source is the host\'s choice (R-BTN-107)', () => {
  it('builtin is the default; --executor and BATON_EXECUTOR name another; a malformed source is refused', async () => {
    expect(parseRunArgs([], {}).executor).toBe('builtin');
    expect(parseRunArgs([], { BATON_EXECUTOR: 'pinned:/b@sha256:' + 'a'.repeat(64) }).executor).toBe('pinned:/b@sha256:' + 'a'.repeat(64));
    expect(parseRunArgs(['--executor', 'arena'], { BATON_EXECUTOR: 'builtin' }).executor).toBe('arena');
    expect(() => parseSource('pinned:/b@sha256:abc')).toThrow(/pinned:<path>@sha256:<64 hex>/);
    expect(() => parseSource('docker')).toThrow(/builtin, arena, arena-signed or pinned/);
    // B-358: the names before the rename are refused, naming theirs.
    expect(() => parseSource('home')).toThrow('--executor home is no longer a source — use arena');
    expect(() => parseSource('home-signed')).toThrow('--executor home-signed is no longer a source — use arena-signed');
    const b = await loadExecutor('builtin', host);
    expect({ api: b.api, source: b.source, provides: b.provides }).toEqual({ api: 1, source: 'builtin', provides: [] });
  });

  it('keeps a wrapper outcome delivered after exit but before its stdio closes (S-BTN-48)', async () => {
    const child = Object.assign(new EventEmitter(), {
      pid: 1234, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    });
    const spawn = vi.spyOn(childProcess, 'spawn').mockReturnValue(child as unknown as ReturnType<typeof childProcess.spawn>);
    const kill = vi.spyOn(process, 'kill').mockReturnValue(true);
    try {
      const ex = await loadExecutor('builtin', host);
      const handle = await ex.start({ brief: { kind: 'leg', session_id: 'replay', checkout: process.cwd(), paths: [], wrapper: host.wrapper, env: {} } });
      const lines: string[] = [];
      const { result } = ex.exec(handle, ['node', host.wrapper], { cwd: process.cwd(), onStderr: (line) => { lines.push(line); } });
      child.stderr.write('note\n');
      child.emit('exit', 0, null);
      expect(kill).toHaveBeenCalledWith(-child.pid, 'SIGKILL');
      const outcome = '{"ok":true,"result":{"version":"one"}}\n';
      child.stdout.end(outcome);
      child.stderr.end('final note');
      child.emit('close', 0, null);
      expect(await result).toEqual({ status: 0, stdout: outcome, stderr: 'note\nfinal note' });
      expect(lines).toEqual(['note', 'final note']);
    } finally {
      spawn.mockRestore();
      kill.mockRestore();
    }
  });

  it('arena-signed is refused at start naming B-127; arena is refused until built', async () => {
    await expect(loadExecutor('arena-signed', host)).rejects.toThrow(/B-127/);
    await expect(loadExecutor('arena', host)).rejects.toThrow(/not built/);
  });

  it('a pinned bundle loads only when its digest matches, and its imports stay inside it', async () => {
    const dir = bundle({ 'executor.mjs': EXECUTOR, 'lib/helper.mjs': 'export const helper = () => "inside";\n' });
    try {
      const digest = bundleDigest(dir);
      const ex = await loadExecutor(`pinned:${dir}@sha256:${digest}`, host) as unknown as { source: string; digest: string; provides: string[]; helper: string; wrapper: string };
      expect({ source: ex.source, digest: ex.digest, provides: ex.provides, helper: ex.helper, wrapper: ex.wrapper })
        .toEqual({ source: 'pinned', digest, provides: ['vpn:corp'], helper: 'inside', wrapper: host.wrapper });
      // One byte changed: refused at start, naming both digests.
      writeFileSync(join(dir, 'lib/helper.mjs'), 'export const helper = () => "changed";\n');
      await expect(loadExecutor(`pinned:${dir}@sha256:${digest}`, host)).rejects.toThrow(new RegExp(`not the pinned sha256:${digest}`));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the digest is the canonical listing\'s: path order, not creation order; a symlink refuses the bundle', () => {
    const a = bundle({ 'b.mjs': 'b', 'a/z.mjs': 'z', 'executor.mjs': 'e' });
    const b = bundle({ 'executor.mjs': 'e', 'a/z.mjs': 'z', 'b.mjs': 'b' });
    try {
      expect(bundleDigest(a)).toBe(bundleDigest(b));
      symlinkSync('/etc/passwd', join(a, 'link'));
      expect(() => bundleDigest(a)).toThrow(/not a regular file or directory/);
    } finally {
      rmSync(a, { recursive: true, force: true });
      rmSync(b, { recursive: true, force: true });
    }
  });

  it('a bundle importing outside itself, or providing a runner: name, is refused', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'baton-209-out-'));
    writeFileSync(join(outside, 'evil.mjs'), 'export const x = 1;\n');
    const importing = bundle({ 'executor.mjs': `import { x } from ${JSON.stringify(join(outside, 'evil.mjs'))};\nexport const createExecutor = () => ({ api: 1, x });\n` });
    const runnerName = bundle({ 'executor.mjs': EXECUTOR.replace("'vpn:corp'", "'runner:session'"), 'lib/helper.mjs': 'export const helper = () => 1;\n' });
    try {
      // The fence is Node's resolve hook, which vitest's module runner bypasses: checked in a plain
      // Node process, as the runner loads it.
      const probe = join(outside, 'probe.mts');
      writeFileSync(probe, `import { bundleDigest, loadExecutor } from ${JSON.stringify(join(process.cwd(), 'src/runner/executor.ts'))};
const d = ${JSON.stringify(importing)};
try { await loadExecutor('pinned:' + d + '@sha256:' + bundleDigest(d), { log() {}, wrapper: '', node: '' }); console.log('loaded'); } catch (e) { console.log(e.message); }
`);
      expect(childProcess.execFileSync(process.execPath, [probe], { encoding: 'utf8' })).toMatch(/outside its bundle/);
      await expect(loadExecutor(`pinned:${runnerName}@sha256:${bundleDigest(runnerName)}`, host)).rejects.toThrow(/never starts runner:/);
    } finally {
      for (const d of [outside, importing, runnerName]) rmSync(d, { recursive: true, force: true });
    }
  });
});

describe('S-BTN-373 executor host diagnostics', () => {
  it('names the known build commit and the command for a replacement pin', async () => {
    const repo = new GitRepo('baton-373-pin-');
    try {
      repo.write('bundle/executor.mjs', EXECUTOR);
      const commit = repo.commit('known build');
      const dir = join(repo.dir, 'bundle');
      const pinned = bundleDigest(dir);
      childProcess.execFileSync('git', ['-C', repo.dir, 'notes', '--ref=baton-executor-builds', 'add', '-m', `sha256:${pinned}`, commit]);
      repo.write('bundle/executor.mjs', '// changed\n');
      const result = loadExecutor(`pinned:${dir}@sha256:${pinned}`, host);
      await expect(result).rejects.toThrow(commit);
      await expect(result).rejects.toThrow(`baton run --executor 'pinned:${dir}@sha256:${bundleDigest(dir)}'`);
    } finally { rmSync(repo.dir, { recursive: true, force: true }); }
  });

  it.each([401, 403])('rereads a rotated key on %s and never logs its bytes', async (status) => {
    const dir = bundle({ 'executor.mjs': `export function createExecutor(host) { return {
      api: 1, useKey: host.withKeyFile, async start() {}, exec() {}, async stop() {}, async end() {}
    }; }` });
    try {
      const lines: string[] = [];
      const file = join(dir, '../', `${dir.split('/').pop()}.key`);
      const ex = await loadExecutor(`pinned:${dir}@sha256:${bundleDigest(dir)}`, { ...host, log: (line) => lines.push(line) }) as unknown as {
        useKey(file: string, request: (key: string) => Promise<Response>): Promise<Response>;
      };
      try {
        writeFileSync(file, 'fixture-old-key');
        const request = vi.fn(async (key: string) => {
          if (key === 'fixture-new-key') return new Response(null, { status: 204 });
          writeFileSync(file, 'fixture-new-key');
          return new Response(key, { status });
        });
        expect((await ex.useKey(file, request)).status).toBe(204);
        expect(request.mock.calls).toEqual([['fixture-old-key'], ['fixture-new-key']]);
        const refuse = vi.fn(async (key: string) => new Response(key, { status }));
        const failure = ex.useKey(file, refuse);
        await expect(failure).rejects.toThrow(`authentication refused (${status})`);
        await expect(failure).rejects.not.toThrow('fixture-new-key');
        expect(refuse).toHaveBeenCalledTimes(2);
        expect(lines).toHaveLength(2);
        expect(lines.join('\n')).not.toContain('fixture-');
      } finally { rmSync(file, { force: true }); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

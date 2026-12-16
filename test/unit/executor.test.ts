import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { spawn } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { builtinExecutor, type StartOptions } from '../../src/runner/executor';
import { startObserved } from '../../src/runner/lifecycle';

vi.mock('node:child_process', () => ({ spawn: vi.fn() }));

it.each([1, 2])('S-BTN-386: executor API %i receives no host forge settings in the brief', async (api) => {
  const start = vi.fn(async ({ brief, onEvent }: StartOptions) => {
    onEvent?.({ kind: 'ready', at: 1 });
    return { session_id: brief.session_id };
  });
  await startObserved({ api, start, stop: vi.fn() }, { brief: {
    kind: 'leg', session_id: 'forge-brief', checkout: '.', paths: [], wrapper: 'legProcess.mjs', env: {
      BATON_GITHUB_API_URL: 'https://gate.example/api/v3', BATON_GITHUB_TOKEN_FILE: '/fixture-token',
      BATON_GITHUB_GIT_URL: 'https://git-gate.example', BATON_TRUSTED_PUSH_URL: 'https://trusted-push.example',
      BATON_PARENT: '1',
    },
  } });
  expect(start).toHaveBeenCalledOnce();
  expect(start.mock.calls[0][0].brief.env).toEqual({ BATON_PARENT: '1' });
});

it('S-BTN-427: builtin observes both output streams on the injected clock', async () => {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
  });
  vi.mocked(spawn).mockReturnValueOnce(child as unknown as ReturnType<typeof spawn>);
  let now = 1_000;
  const executor = builtinExecutor(() => now);
  const handle = await executor.start({ brief: {
    kind: 'leg', session_id: 'activity', checkout: '.', paths: [], wrapper: 'legProcess.mjs', env: {},
  } });
  const call = executor.exec(handle, ['node', 'legProcess.mjs'], { cwd: '.' });
  try {
    expect(executor.activity?.(handle)).toBeNull();
    child.stdout.write('stdout');
    expect(executor.activity?.(handle)).toEqual({ at: 1_000, name: 'child-output' });
    now += 1_000;
    child.stderr.write('partial stderr');
    expect(executor.activity?.(handle)).toEqual({ at: 2_000, name: 'child-output' });
  } finally {
    child.emit('close', 0);
    await call.result;
    await executor.stop(handle, 'test-ended');
  }
  expect(executor.activity?.(handle)).toBeNull();
});

it('S-BTN-48: the builtin executor collects the wrapper result even when exit precedes pipe drain', async () => {
  const child = Object.assign(new EventEmitter(), {
    pid: 12345, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
  });
  vi.mocked(spawn).mockReturnValueOnce(child as unknown as ReturnType<typeof spawn>);
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true);
  const executor = builtinExecutor();
  const handle = await executor.start({ brief: {
    kind: 'leg', session_id: 'replay', checkout: '.', paths: [], wrapper: 'legProcess.mjs', env: {},
  } });
  try {
    const lines: string[] = [];
    const call = executor.exec(handle, ['node', 'legProcess.mjs'], { cwd: '.', onStderr: (line) => lines.push(line) });
    child.stderr.write('final ');
    child.emit('exit', 0);
    // Reap the group before waiting for close: its children can still hold the pipes open.
    expect(kill).toHaveBeenCalledWith(-child.pid, 'SIGKILL');
    const stdout = '\n{"ok":true,"result":{"version":"two"}}\n';
    child.stdout.end(stdout);
    child.stderr.end('diagnostic');
    child.emit('close', 0);
    expect(await call.result).toEqual({ status: 0, stdout, stderr: 'final diagnostic' });
    expect(lines).toEqual(['final diagnostic']);
  } finally {
    await executor.stop(handle, 'test-ended');
    kill.mockRestore();
  }
});

it.skipIf(process.platform === 'win32')('S-BTN-200: a timed-out call drains output without waiting for a helper outside its group', async () => {
  const real = await vi.importActual<typeof import('node:child_process')>('node:child_process');
  vi.mocked(spawn).mockImplementationOnce(real.spawn);
  const executor = builtinExecutor();
  const handle = await executor.start({ brief: {
    kind: 'leg', session_id: 'replay', checkout: '.', paths: [], wrapper: 'legProcess.mjs', env: {},
  } });
  const timeout_s = 1;
  // The helper inherits the real pipes but starts a separate group. Its fallback timer
  // keeps a broken test finite and is well beyond the executor's one-second drain cap.
  const helper = `
    console.log('helper stdout');
    console.error(process.pid);
    setTimeout(() => {}, 5000);
  `;
  let helperPid: number | undefined;
  const started = performance.now();
  const call = executor.exec(handle, ['node', '-e', `
    const { spawn } = require('node:child_process');
    const helper = spawn(process.execPath, ['-e', ${JSON.stringify(helper)}], {
      detached: true, stdio: ['ignore', 'inherit', 'inherit'],
    });
    helper.unref();
    setTimeout(() => {}, 4000);
  `], { cwd: '.', timeout_s, onStderr: (line) => {
    if (/^[1-9]\d*$/.test(line)) helperPid = Number(line);
  } });
  try {
    const result = await call.result;
    // Allow half a second of scheduling slack, not the helper's full lifetime.
    expect(performance.now() - started).toBeLessThan(timeout_s * 1000 + 1000 + 500);
    expect(helperPid).toBeDefined();
    expect(result).toEqual({ status: null, stdout: 'helper stdout\n', stderr: `${helperPid}\n` });
    expect(process.kill(helperPid!, 0)).toBe(true);
  } finally {
    await executor.stop(handle, 'test-ended');
    if (helperPid !== undefined) {
      try { process.kill(helperPid, 'SIGKILL'); }
      catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err; }
    }
  }
}, 10_000);

// Host-side control endpoint. Its parent is the named installation's private
// directory. No approval or executable bytes come from the request.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, createConnection } from 'node:net';
import { homedir } from 'node:os';
import { join, isAbsolute, resolve } from 'node:path';

const requireSafe = (value) => { if (!value) throw new Error('runner upgrade refused'); };
const digest = (data) => createHash('sha256').update(data).digest('hex');
function privateDirectory(dir) {
  const st = lstatSync(dir);
  requireSafe(realpathSync(dir) === dir && st.isDirectory() && st.uid === process.getuid() && !(st.mode & 0o077));
  return dir;
}

function staged(target, approvals) {
  const approved = approvals.get(target);
  requireSafe(approved && isAbsolute(target) && realpathSync(target) === target);
  const st = lstatSync(target);
  requireSafe(st.isFile() && st.size > 0 && st.size <= 64 * 1024 * 1024 && !(st.mode & 0o022));
  const bytes = readFileSync(target);
  requireSafe(digest(bytes) === approved.sha256);
  // The host starts the exact bytes checked here as a self-contained bundle.
  return { ...approved, bytes };
}

export function supervisor(dir, approved, host) {
  const approvals = structuredClone(approved);
  const socket = join(privateDirectory(dir), 'upgrade.sock');
  let busy = false;
  const upgrade = async (target) => {
    requireSafe(!busy);
    busy = true;
    let paused = false;
    let transferred = false;
    let previous;
    try {
      const build = staged(target, approvals);
      const snapshot = await host.pause();
      paused = true;
      previous = snapshot.target;
      const old = staged(previous, approvals);
      requireSafe(build.protocol === snapshot.protocol && old.protocol === snapshot.protocol &&
        build.schema === snapshot.schema && old.schema === snapshot.schema && build.format === 1 && old.format === 1);
      const ids = new Set();
      for (const slot of snapshot.slots) {
        requireSafe(!ids.has(slot.id) && slot.locked && slot.recoverable &&
          ['running', 'completed', 'kept', 'ending', 'cleanup'].includes(slot.phase) &&
          build.retained.includes(slot.pin) && old.retained.includes(slot.pin));
        ids.add(slot.id);
      }
      const safe = () => !host.stopping() && snapshot.fenceAt - Date.now() > 2 * host.startBudgetMs;
      requireSafe(Number.isSafeInteger(host.startBudgetMs) && host.startBudgetMs > 0 && host.startBudgetMs <= 10000 && safe());
      await host.preflight(build, snapshot);
      requireSafe(safe());
      const activate = async (path) => {
        const bundle = staged(path, approvals);
        requireSafe(!host.stopping() && snapshot.fenceAt - Date.now() > host.startBudgetMs);
        // checkpoint() is a CAS against current state, including on rollback.
        // Persist intent before disconnecting the previous IPC peer.
        const generation = await host.checkpoint(path);
        transferred = true;
        const signal = AbortSignal.timeout(host.startBudgetMs);
        const ready = await Promise.race([
          host.replace(bundle, generation, signal),
          new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('startup expired')), { once: true })),
        ]);
        requireSafe(ready.generation === generation && ready.authenticated && ready.declared &&
          ready.slots.length === ids.size && new Set(ready.slots).size === ids.size &&
          ready.slots.every((id) => ids.has(id)) && !host.stopping() && Date.now() < snapshot.fenceAt);
        await host.admit(generation);
      };
      try {
        await activate(target);
        return `activated ${ids.size}`;
      } catch (error) {
        host.diagnostic?.(error);
        if (!transferred || host.stopping()) throw new Error('transfer refused');
        await activate(previous);
        return `rolled-back ${ids.size}`;
      }
    } finally {
      try { if (paused && !transferred && !host.stopping()) await host.resume(); }
      finally { busy = false; }
    }
  };
  const server = createServer((client) => {
    let request = '';
    client.setTimeout(30000, () => client.destroy());
    client.on('error', () => client.destroy());
    client.setEncoding('utf8');
    const read = (part) => {
      request += part;
      if (request.length > 4096) return client.destroy();
      if (!request.includes('\n')) return;
      if (request.indexOf('\n') !== request.length - 1) return client.destroy();
      client.off('data', read);
      void upgrade(request.slice(0, -1)).then((status) => client.end(`${status}\n`), (error) => {
        host.diagnostic?.(error);
        client.end('refused\n');
      });
    };
    client.on('data', read);
  });
  return {
    listen: () => new Promise((ok, fail) => {
      server.once('error', fail);
      server.listen(socket, () => { server.off('error', fail); ok(); });
    }),
    close: () => new Promise((ok) => server.close(ok)),
  };
}

// Keep the writer and execution guards in the parent. A child can only use the
// inherited IPC channel and never chooses its own generation or a bundle path.
export function processLauncher(store, runtime) {
  let child;
  let generation = store.get().controller?.generation ?? 0;
  let admitted = false;
  const retire = async () => {
    const old = child;
    child = undefined;
    if (!old || old.exitCode !== null || old.signalCode !== null) return;
    const exited = once(old, 'exit');
    old.kill('SIGKILL');
    await exited;
  };
  return {
    ...runtime,
    checkpoint(target) {
      const state = store.get();
      requireSafe(!store.failed && (state.controller?.generation ?? 0) === generation &&
        Number.isSafeInteger(generation + 1) && !runtime.stopping());
      const controller = { target, generation: generation + 1 };
      store.set({ controller });
      admitted = false;
      generation = controller.generation;
      return generation;
    },
    async replace(build, expected, signal) {
      await retire();
      signal.throwIfAborted();
      requireSafe(expected === generation && !runtime.stopping());
      const peer = spawn(process.execPath, ['--input-type=module', '-'], {
        stdio: ['pipe', 'ignore', 'ignore', 'ipc'], env: {}, serialization: 'advanced',
      });
      child = peer;
      const current = () => child === peer && generation === expected && !signal.aborted;
      const abort = () => { if (child === peer) peer.kill('SIGKILL'); };
      signal.addEventListener('abort', abort, { once: true });
      try {
        const ready = new Promise((ok, fail) => {
          peer.once('error', fail);
          peer.stdin.on('error', fail);
          peer.once('exit', () => fail(new Error('controller exited')));
          peer.on('message', async (msg) => {
            if (child !== peer || generation !== expected || !peer.connected) return;
            if (msg?.kind === 'ready') {
              if (current()) ok(msg);
              return;
            }
            if (msg?.kind !== 'request') return;
            try {
              const result = await runtime.request(expected, admitted, msg.body);
              if (child === peer && generation === expected && peer.connected) peer.send({ id: msg.id, result });
            } catch { abort(); }
          });
        });
        peer.stdin.end(build.bytes);
        const recovery = await runtime.transfer(expected, build, signal);
        requireSafe(current() && peer.connected);
        peer.send({ kind: 'recover', generation: expected, recovery });
        return await ready;
      } finally { signal.removeEventListener('abort', abort); }
    },
    async admit(expected) {
      requireSafe(expected === generation && child?.connected && !runtime.stopping());
      await runtime.admit(expected);
      requireSafe(expected === generation && child?.connected && !runtime.stopping());
      admitted = true;
      child.send({ kind: 'admit', generation });
    },
    retire,
  };
}

export async function upgradeCommand(args, env = process.env) {
  const [instanceFlag, instance, targetFlag, target] = args;
  requireSafe(args.length === 4 && instanceFlag === '--instance' && targetFlag === '--target' &&
    /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(instance) && target && !/[\r\n\0]/.test(target));
  const root = env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
  requireSafe(isAbsolute(root));
  const dir = privateDirectory(join(root, 'baton', 'runners', instance));
  const path = join(dir, 'upgrade.sock');
  requireSafe(lstatSync(path).isSocket());
  return new Promise((ok, fail) => {
    const client = createConnection(path, () => client.write(`${resolve(target)}\n`));
    let response = '';
    client.setTimeout(31000, () => client.destroy(new Error('upgrade response timed out')));
    client.on('error', fail);
    client.on('data', (data) => {
      response += data;
      if (response.length > 64) client.destroy(new Error('invalid upgrade response'));
    });
    client.on('end', () => /^(activated|rolled-back) [0-9]+\n$/.test(response)
      ? ok(response.trim()) : fail(new Error('runner upgrade refused')));
  });
}

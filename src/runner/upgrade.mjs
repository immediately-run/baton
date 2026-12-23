// Host-side control endpoint. Its parent is the named installation's private
// directory. No approval or executable bytes come from the request.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, readSync, writeSync } from 'node:fs';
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
  return { ...approved, bytes, target };
}

export function supervisor(dir, approved, host) {
  const fixed = typeof approved === 'function' ? null : structuredClone(approved);
  const socket = join(privateDirectory(dir), 'upgrade.sock');
  let busy = false;
  const upgrade = async (target) => {
    requireSafe(!busy);
    busy = true;
    let paused = false;
    let transferred = false;
    let previous;
    try {
      // One private, host-owned snapshot per request. A later manifest edit
      // cannot change the approved bytes or rollback path mid-transfer.
      const approvals = fixed ?? structuredClone(approved());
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
      await host.preflight(build, snapshot, old);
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
        if (!transferred) throw new Error('transfer refused');
        try {
          requireSafe(!host.stopping());
          await activate(previous);
        } catch {
          await host.retire?.();
          host.exited?.(1);
          throw new Error('recovery failed');
        }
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
  let paused;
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
    async pause() {
      if (child?.connected && runtime.handshake) {
        const peer = child;
        await new Promise((ok, fail) => {
          const timer = setTimeout(() => {
            paused = undefined;
            if (peer.connected) peer.send({ kind: 'resume' });
            fail(new Error('pause timed out'));
          }, 3000);
          paused = (accepted) => {
            clearTimeout(timer);
            paused = undefined;
            if (accepted) ok(); else fail(new Error('busy'));
          };
          peer.send({ kind: 'pause' });
        });
      }
      try { return await runtime.pause(); }
      catch (error) {
        if (child?.connected && runtime.handshake) child.send({ kind: 'resume' });
        throw error;
      }
    },
    resume() {
      if (child?.connected && runtime.handshake) child.send({ kind: 'resume' });
      return runtime.resume();
    },
    checkpoint(target) {
      const state = store.get();
      runtime.validateCheckpoint?.(state, admitted);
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
      const recovery = await runtime.transfer(expected, build, signal);
      signal.throwIfAborted();
      requireSafe(expected === generation && !runtime.stopping());
      const peer = spawn(process.execPath, build.cli
        ? ['--input-type=module', '-', build.target] : ['--input-type=module', '-'], {
        stdio: ['pipe', runtime.diagnostics ? 'inherit' : 'ignore', runtime.diagnostics ? 'inherit' : 'ignore', 'ipc', 'pipe'],
        env: runtime.childEnv ?? {}, serialization: 'advanced',
      });
      child = peer;
      const current = () => child === peer && generation === expected && !signal.aborted;
      const abort = () => { if (child === peer) peer.kill('SIGKILL'); };
      // Only the parent has the writer lock. The old pipe is fenced as soon
      // as checkpoint commits a new generation, before the next peer starts.
      const state = peer.stdio[4];
      let pending = '';
      state.setEncoding('utf8');
      state.on('error', abort);
      state.on('data', (part) => {
        try {
          requireSafe(child === peer && generation === expected && !store.failed);
          pending += part;
          requireSafe(pending.length <= 16 * 1024 * 1024);
          if (!pending.includes('\n')) return;
          requireSafe(pending.indexOf('\n') === pending.length - 1);
          const next = JSON.parse(pending);
          pending = '';
          const controller = store.get().controller;
          requireSafe(controller?.generation === expected && next.controller?.generation === expected);
          runtime.beforeCommit?.(next);
          store.set({ ...next, controller });
          runtime.afterCommit?.(store.get());
          state.write('1');
        } catch { abort(); }
      });
      signal.addEventListener('abort', abort, { once: true });
      try {
        const ready = new Promise((ok, fail) => {
          peer.once('error', fail);
          peer.stdin.on('error', fail);
          peer.once('exit', (code) => {
            if (child === peer && generation === expected && admitted) runtime.exited?.(code);
            fail(new Error('controller exited'));
          });
          peer.on('message', async (msg) => {
            if (child !== peer || generation !== expected || !peer.connected) return;
            if (msg?.kind === 'paused') return paused?.(msg.accepted === true);
            if (msg?.kind === 'ready') {
              if (current()) ok(msg);
              return;
            }
            if (msg?.kind !== 'request') return;
            try {
              const result = await runtime.request(expected, admitted, msg.body);
              if (child === peer && generation === expected && peer.connected) peer.send({ id: msg.id, result });
            } catch {
              if (!runtime.handshake) return abort();
              if (child === peer && generation === expected && peer.connected) peer.send({ id: msg.id, refused: true });
            }
          });
        });
        if (build.cli) {
          // Keep the approved bundle URL for adjacent resources, but never
          // reopen the entry point after its digest check.
          peer.stdin.end(`import { registerHooks } from 'node:module';
            import { pathToFileURL } from 'node:url';
            const target = process.argv[2];
            const entry = pathToFileURL(target).href;
            process.argv = [process.execPath, target, 'runner', 'controller'];
            registerHooks({load(url, context, next) {
              return url === entry ? {format:'module', shortCircuit:true,
                source: Buffer.from('${build.bytes.toString('base64')}', 'base64')} : next(url, context);
            }});
            await import(entry);`);
        } else peer.stdin.end(build.bytes);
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
      if (!runtime.handshake) return child.send({ kind: 'admit', generation });
      const peer = child;
      await new Promise((ok, fail) => {
        const finish = (error) => {
          clearTimeout(timer);
          peer.off('message', received);
          peer.off('exit', exited);
          if (error) fail(error); else ok();
        };
        const exited = () => finish(new Error('admission interrupted'));
        const received = (m) => {
          if (m?.kind === 'admitted' && m.generation === expected) finish();
        };
        const timer = setTimeout(exited, 1000);
        peer.on('message', received);
        peer.once('exit', exited);
        peer.send({ kind: 'admit', generation });
      });
    },
    signal(name) { if (child?.connected) child.kill(name); },
    retire,
  };
}

/** Child half of the single-writer channel. StateFile commits synchronously;
 * a missing acknowledgement fences the child instead of authorizing an effect. */
export function delegatedBacking(initial, legacyPath = null, fd = 4) {
  let failed = false;
  const wait = new Int32Array(new SharedArrayBuffer(4));
  return {
    legacyPath, read: () => initial, failed: () => failed,
    write(state) {
      requireSafe(!failed);
      const deadline = performance.now() + 5000;
      const transfer = (fn) => {
        for (;;) {
          try { return fn(); }
          catch (e) {
            if (e.code !== 'EAGAIN' || performance.now() >= deadline) throw e;
            Atomics.wait(wait, 0, 0, 1);
          }
        }
      };
      try {
        const bytes = Buffer.from(`${JSON.stringify(state)}\n`);
        requireSafe(bytes.length <= 16 * 1024 * 1024);
        for (let offset = 0; offset < bytes.length;) {
          const n = transfer(() => writeSync(fd, bytes, offset, bytes.length - offset));
          requireSafe(n > 0);
          offset += n;
        }
        const ack = Buffer.alloc(1);
        requireSafe(transfer(() => readSync(fd, ack)) === 1 && ack[0] === 49);
      } catch {
        failed = true;
        throw new Error('runner supervisor did not acknowledge state');
      }
    },
  };
}

export async function upgradeCommand(args, env = process.env) {
  const [instanceFlag, instance, targetFlag, target] = args;
  requireSafe(!env.BATON_PARENT && args.length === 4 && instanceFlag === '--instance' && targetFlag === '--target' &&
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

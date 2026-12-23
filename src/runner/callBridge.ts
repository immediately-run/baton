import type { ExecutorReceiptReader } from './operationRecovery';
import type { PersistedClaim, StateFile } from './state';
import type { Executor, Handle, Running, ExecOptions, ExecResult } from './executor';
import { validCallReceipt, validSessionReceipt, validRecoveryEvent, type RecoverableExecutor, type RecoveryHandle, type Ownership } from './recoverableExecutor';

/** Private connection to the independent executor. Controller identity comes
 * from the connection, never the serialized handle or the leg environment. */
export interface CallConnection extends RecoverableExecutor {
  stop(owner: Ownership, handle: RecoveryHandle, reason: string): Promise<void>;
}

function outcome(stdout: string) {
  try {
    const result = JSON.parse(stdout.trimEnd().split('\n').at(-1) ?? '');
    if (typeof result?.ok === 'boolean') return result;
  } catch { /* a partial final line is not a result */ }
}

export function callBridge(base: Executor, connection: CallConnection, generation: number, store?: StateFile) {
  const owner = (session_id: string) => ({ generation, session_id });
  const sessions = new Map<string, RecoveryHandle>();
  const calls = new Map<string, string>();
  const handleOf = (id: string) => {
    const handle = sessions.get(id);
    if (!handle) throw new Error('unknown executor session');
    return handle;
  };
  const call = async (id: string, operation: string) => {
    const o = owner(id);
    const answer = await connection.call(o, handleOf(id), operation);
    if (!validCallReceipt(answer, o, operation)) throw new Error('unknown executor call');
    return answer;
  };
  const waiting = new Map<string, Promise<ExecResult>>();
  const observe = async (id: string, operation: string, stderr?: ExecOptions['onStderr']) => {
    let cursor = store?.get().event_cursors?.[id] ?? 0;
    for (;;) {
      const answer = await call(id, operation);
      const ownerId = owner(id);
      const start = cursor;
      for (;;) {
        const event = await connection.next(ownerId, handleOf(id), cursor);
        if (event === null) break;
        if (!validRecoveryEvent(event, ownerId, cursor, (op) => op === operation) ||
          event.kind === 'lost' || event.kind === 'channel') throw new Error('executor event stream unavailable');
        if (event.kind === 'stderr') stderr?.(event.text, '\n');
        cursor = event.cursor;
      }
      if (store && start !== cursor) store.set({ event_cursors: { ...store.get().event_cursors, [id]: cursor } });
      if (answer.state === 'completed') return answer.result;
      if (answer.state !== 'running') throw new Error('executor result retired');
      await new Promise((ok) => setTimeout(ok, 200));
    }
  };
  const wait = (id: string, op: string, stderr?: ExecOptions['onStderr']) => {
    const key = `${id}/${op}`;
    if (!waiting.has(key)) waiting.set(key, observe(id, op, stderr).finally(() => waiting.delete(key)));
    return waiting.get(key)!;
  };
  async function lookup(id: string) {
    const o = owner(id);
    const session = await connection.lookup(o);
    if (!validSessionReceipt(session, o) || session.state === 'cleanup') return null;
    sessions.set(id, session.handle);
    return { ...session.handle, link: session.link, join: session.join };
  }
  const executor: Executor = {
    ...base, api: 2, recovery: connection,
    async start({ onEvent, ...options }) {
      if (!options.operation_id) {
        const handle = await base.start({ ...options, onEvent });
        if (base.api !== 2) onEvent?.({ kind: 'ready', at: Date.now() });
        return handle;
      }
      const o = owner(options.brief.session_id);
      const session = await connection.allocate(o, options);
      if (!validSessionReceipt(session, o) || session.state !== 'active') throw new Error('executor allocation refused');
      sessions.set(o.session_id, session.handle);
      onEvent?.({ kind: 'ready', at: Date.now() });
      return { ...session.handle, link: session.link, join: session.join };
    },
    exec(h, argv, { onStderr, ...options }): Running {
      const id = h.session_id;
      if (!sessions.has(id)) return base.exec(h, argv, { ...options, onStderr });
      const op = options.operation_id;
      if (!op) throw new Error('missing call identity');
      const o = owner(id);
      const handle = handleOf(id);
      calls.set(id, op);
      const dispatch = connection.dispatch(o, handle, op, { argv, options }).then((answer) => {
        if (!validCallReceipt(answer, o, op)) throw new Error('invalid dispatch receipt');
      });
      let sequence = 0;
      let input = dispatch;
      return {
        result: dispatch.then(() => wait(id, op, onStderr)),
        write(text) {
          const n = ++sequence;
          input = input.then(() => connection.input(o, handle, op, n, text));
          void input.catch(() => connection.stop(o, handle, 'input-failed')).catch(() => {});
        },
        kill() { void connection.stop(o, handle, 'killed').catch(() => {}); },
      };
    },
    async reattach(saved) {
      if (typeof saved.session_id !== 'string') return null;
      const handle = await lookup(saved.session_id);
      return handle && saved.opaque === handle.opaque && saved.version === handle.version ? { ...handle } : null;
    },
    async end(h: Handle, onStderr) {
      if (!sessions.has(h.session_id)) return base.end(h);
      const op = calls.get(h.session_id);
      if (!op) throw new Error('missing running call');
      const result = wait(h.session_id, op, onStderr).then((r) => ({ status: 'ended', result: outcome(r.stdout) }));
      return h.posted ? Promise.race([result, h.posted.then(({ result }) => ({ status: 'posted', result }))]) : result;
    },
    async stop(h, reason) {
      if (!sessions.has(h.session_id)) return base.stop(h, reason);
      await connection.stop(owner(h.session_id), handleOf(h.session_id), reason);
      if (store?.get().event_cursors?.[h.session_id] != null) {
        const cursors = { ...store.get().event_cursors };
        delete cursors[h.session_id];
        store.set({ event_cursors: cursors });
      }
    },
  };
  const readExecutorReceipt: ExecutorReceiptReader = async (id, signal, kind = 'exec') => {
    const handle = await lookup(id.session_id);
    if (!handle || signal.aborted) return null;
    if (kind === 'start') return JSON.stringify({ ...id, kind, status: 'completed', result: handle });
    const receipt = await call(id.session_id, id.operation_id);
    if (receipt.state !== 'completed') return null;
    const answer = outcome(receipt.result.stdout);
    return answer?.ok ? JSON.stringify({ ...id, kind, status: 'completed', result: answer.result ?? null }) : null;
  };
  async function reconnect(p: PersistedClaim) {
    const op = p.operation;
    if (op?.kind !== 'exec' || op.phase !== 'pending' || !op.session_id || op.session_id !== p.handle?.session_id ||
      !p.run_id || op.run_id !== p.run_id) return false;
    const handle = await lookup(op.session_id);
    if (!handle || handle.opaque !== p.handle.opaque) return false;
    const answer = await call(op.session_id, op.id);
    if (answer.state === 'acknowledged') return false;
    calls.set(op.session_id, op.id);
    return true;
  }
  return { executor, readExecutorReceipt, reconnect };
}

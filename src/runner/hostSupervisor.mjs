import { dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { processLauncher, supervisor, upgradeCommand } from './upgrade.mjs';

const check = (v) => { if (!v) throw new Error('incompatible runner installation'); };
const allowed = new Set(['allocate', 'dispatch', 'input', 'acknowledge', 'call', 'lookup', 'stop', 'next']);
const fence = (s) => s.lease_lost ? 0 : s.last_ok + s.lease_timeout_s * 1000 - 240000;

/** A host opens the named installation and holds its home lock for this
 * lifetime. Installation, host approvals and E2B custody never come from Git.
 * The host verifies resources beside the bundle (including dependencies). */
export async function launchInstallation({ installation, instance, binding, credentials, approvals,
  initial, custodian, verifyResources, holdHome, exited, env = process.env, diagnostics = false }) {
  approvals = structuredClone(approvals);
  const store = installation.file;
  const dir = dirname(store.path);
  let stopping = false;
  let snapshot;
  let peer;
  let connection;
  const live = new Map();
  const revoke = (id) => {
    live.delete(id);
    void Promise.resolve(custodian.revoke(id)).catch(() => {});
  };
  const owner = (session_id) => ({ session_id, generation: store.get().controller.generation });
  const runtime = {
    diagnostics, diagnostic: diagnostics ? console.error : undefined,
    // Both processes load the pinned adapter. The controller needs the same
    // provider configuration for probes and source sessions. Pass the file
    // location, never copy the supervisor's entire environment.
    childEnv: { PATH: env.PATH, HOME: env.HOME, XDG_STATE_HOME: env.XDG_STATE_HOME,
      E2B_LEG_SECRETS: env.E2B_LEG_SECRETS },
    handshake: true, startBudgetMs: 10000, exited,
    stopping: () => stopping || store.failed,
    pause() {
      const s = store.get();
      check(!s.claiming && !s.lease_lost && ![...live.values()].some((v) => v.renewing));
      const claims = s.claims ?? [];
      const slots = claims.map((p) => {
        const ending = !!s.kept_claim_ends?.[p.id];
        const phase = ending ? 'ending' : p.kept ? 'kept' : p.operation?.kind === 'exec'
          ? p.operation.phase === 'pending' ? 'running' : 'completed' : 'unsupported';
        const held = live.get(p.handle?.session_id);
        return { id: p.id, phase, pin: p.ctx?.course_sha, locked: true,
          recoverable: ending || (held?.claim === p.id && held.run === p.run_id && !!p.request_id &&
            held.handle?.opaque === p.handle?.opaque && (p.kept?.advance_at != null ||
              (p.operation?.session_id === p.handle?.session_id && p.operation?.run_id === p.run_id))) };
      });
      for (const id of Object.keys(s.kept_claim_ends ?? {})) {
        if (!slots.some((slot) => slot.id === Number(id))) slots.push({ id: Number(id), phase: 'ending',
          pin: 'settlement', locked: true, recoverable: true });
      }
      snapshot = JSON.stringify(s);
      return { slots, target: s.controller?.target ?? initial, protocol: 1, schema: 2,
        fenceAt: Math.min(s.last_ok ? fence(s) : Date.now() + 60000, ...[...live.values()].map((v) => v.until)) };
    },
    async preflight(build, plan) {
      check(build.cli && await verifyResources(build) && await verifyResources(approvals.get(plan.target)));
      check(approvals.get(plan.target).executor === build.executor);
      for (const candidate of [build, approvals.get(plan.target)]) {
        check(candidate.executor.startsWith('pinned:') && !candidate.argv.some((v) =>
          ['--lock', '--import-session', '--instance', '--executor', '--follow-course-branch'].includes(v)));
        const index = candidate.argv.indexOf('--course-commit');
        check(index >= 0 && candidate.retained.includes(candidate.argv[index + 1]));
        for (const pin of candidate.retained) {
          if (pin === 'settlement') continue;
          check(/^[0-9a-f]{40}$/.test(pin));
          execFileSync('git', ['-C', binding.home, 'cat-file', '-e', `${pin}^{commit}`], { stdio: 'ignore' });
        }
      }
      for (const slot of plan.slots) {
        if (slot.phase === 'ending') continue;
        const p = store.get().claims.find((p) => p.id === slot.id);
        const id = p.handle.session_id;
        const handle = live.get(id).handle;
        check((await connection.lookup(owner(id)))?.handle.opaque === handle.opaque);
        if (slot.phase === 'running') {
          const call = await connection.call(owner(id), handle, p.operation.id);
          check(call?.state === 'running' || call?.state === 'completed');
        }
      }
    },
    validateCheckpoint(state, admitted) {
      if (admitted) check(JSON.stringify(state) === snapshot && ![...live.values()].some((v) => v.renewing));
    },
    resume() {},
    beforeCommit(next) {
      for (const [id, session] of live) {
        const claim = next.claims?.find((p) => p.id === session.claim);
        if (next.lease_lost || fence(next) < session.until || !claim && !next.kept_sessions_to_stop?.some((p) => p.handle.session_id === id)) revoke(id);
      }
    },
    afterCommit(next) {
      if (next.lease_lost || stopping || !next.last_ok || next.confirmed_runs?.at !== next.last_ok) return;
      for (const [id, held] of live) {
        const p = next.claims?.find((p) => p.id === held.claim);
        const op = p?.operation;
        if (op?.phase === 'answered' && op.session_id === id && op.id !== held.acked &&
          ((op.kind === 'exec' && p.exec_result?.run_id === op.run_id) ||
           (['close', 'handoff'].includes(op.kind) && p.hook_results?.[op.kind]))) {
          held.acked = op.id;
          void connection.acknowledge(owner(id), held.handle, op.id).catch(() => {
            if (held.acked === op.id) held.acked = undefined;
          });
        }
        if (held.renewing || next.confirmed_runs.runs[held.claim] !== held.run || held.until <= Date.now()) continue;
        const until = Math.min(fence(next), held.limit);
        if (until <= held.until || !custodian.renew) continue;
        held.renewing = true;
        void custodian.renew(peer, owner(id), held.until, until).then((accepted) => {
          if (accepted && live.get(id) === held) held.until = until;
        }).catch(() => revoke(id)).finally(() => { held.renewing = false; });
      }
    },
    async transfer(generation, build) {
      const state = store.get();
      peer = {};
      connection = custodian.connect(peer);
      for (const [session_id, session] of live) {
        check(session.until > Date.now());
        custodian.bind(peer, { session_id, generation }, session.until);
      }
      check(await verifyResources(build));
      const ids = [...new Set([...(state.claims ?? []).map((p) => p.id), ...Object.keys(state.kept_claim_ends ?? {}).map(Number)])];
      return { state, path: store.path, session: installation.session, binding, credentials, ids,
        argv: [...build.argv, '--instance', instance, '--executor', build.executor], retainedCourses: build.retained };
    },
    async request(generation, admitted, { method, args }) {
      check(allowed.has(method) && generation === store.get().controller.generation && args[0].generation === generation);
      const id = args[0].session_id;
      if (method === 'allocate' && !live.has(id)) {
        const s = store.get();
        const p = s.claims?.find((p) => p.operation?.kind === 'start' && p.operation.session_id === id);
        check(p && p.run_id && p.operation.id === args[1].operation_id && p.run_id === args[1].brief.run_id);
        const limit = Math.min(p.ctx?.deadline_at ?? Infinity, p.dispatch_bounds?.until ?? Infinity);
        const until = Math.min(fence(s), limit);
        check(!stopping && until > Date.now());
        custodian.bind(peer, owner(id), until);
        live.set(id, { claim: p.id, run: p.run_id, until, limit });
      }
      if (method === 'stop') {
        const result = await connection.stop(...args);
        live.delete(id);
        return result;
      }
      check(live.has(id));
      if (method === 'dispatch') {
        const p = store.get().claims?.find((p) => p.id === live.get(id).claim);
        check(p?.operation?.id === args[2] && p.operation.session_id === id &&
          (!stopping || ['close', 'handoff'].includes(p.operation.kind)));
      }
      const result = await connection[method](...args);
      if (method === 'allocate' && live.has(id)) live.get(id).handle = result.handle;
      return result;
    },
    admit() { check(!store.failed && !stopping && fence(store.get()) > Date.now()); },
  };
  const host = processLauncher(store, runtime);
  const server = supervisor(dir, approvals, host);
  const release = holdHome(binding.home);
  try {
    await server.listen();
    await upgradeCommand(['--instance', instance, '--target', initial], env);
  } catch (error) {
    await host.retire();
    await server.close();
    release();
    throw error;
  }
  return {
    signal(name) { stopping = true; host.signal(name); },
    async close() {
      stopping = true;
      await server.close();
      await host.retire();
      try { await Promise.all([...live.keys()].map((id) => custodian.revoke(id))); }
      finally { release(); }
    },
  };
}

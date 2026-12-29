import { runnerProtocolCapabilities } from '../../src/shared/protocol.mjs';
import { createHash } from 'node:crypto';
import { processLauncher, supervisor, upgradeCommand } from '../../src/runner/upgrade.mjs';
// runner-main.test.ts — `baton run`'s pure half (BATON_SPEC §6.13; R3-1245): the flag parser,
// the course declarations a heartbeat needs (rule 9), the credential the environment names and
// the runner secret's shape. Node only: it writes temp checkouts and runs ssh-keygen.
import { capabilityChecks } from '../../src/runner/capabilityChecks';
import { doctorMain } from '../../src/runner/doctor';
import { describe, it, expect, vi } from 'vitest';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chmodSync, existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { createConnection } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { capabilitiesOf } from '../../src/shared/vocabulary.mjs';
import { STD } from '../../src/shared/std.mjs';
import { asksHelp, declareCourses, fetchMain, hostMaskEnv, parseRunArgs, runMain, servedCourses } from '../../src/runner/main';
import { drainLines, Runner, withTimestamps } from '../../src/runner/runner';
import { BatonApi, BatonRefusal } from '../../src/runner/api';
import { HARNESS_ADAPTERS, AGENT_PROMPT, builtinAgentActivityPaths, runtimeAgentActivityPaths, selectHarness } from '../../src/runner/harness';
import { HOST_HARNESS_MARKER } from '../../src/runner/protocolStamp.mjs';
import { makeLeg } from '../../src/defaults/stub-runtime';
import { splitWords } from '../../src/defaults/agent-words';
import { parseSyncArgs, syncMain } from '../../src/defaults/sync';
import { envAuth } from '../../src/runner/api';
import { advanceHome, courseOf, dropCourse, freshSecret, holdHome, legNeeds, loadCourse, readHead } from '../../src/runner/home';
import { ClaimRun } from '../../src/runner/claimRun';
import { Sidecar } from '../../src/runner/sidecar';
import { builtinExecutor, type Executor } from '../../src/runner/executor';
import { emptyState, leaseLostFrom, StateFile } from '../../src/runner/state';
import { credentialIdentity, openInstallation, readRunnerSecret } from '../../src/runner/installation';
import { DatabaseSync } from 'node:sqlite';
import { callChannel, channelPath, LegChannel } from '../../src/runner/channel';
import { isClaimAnswer } from '../../src/runner/replies';
import protocolExamples from '../fixtures/protocol/messages.json';
import { readArtifact } from '../../src/runner/contracts';
import { unboundedAt } from '../../src/shared/schema.mjs';
import { allocatedHandle, recoveredResult } from '../../src/runner/operationRecovery';
import type { PersistedClaim } from '../../src/runner/state';
import { HARD_STOP_MS } from '../../src/runner/lifecycle';

describe('S-BTN-453 private CLI runner state', () => {
  it('B-653: launches verified processes through the CLI and rolls back against current SQLite state', async () => {
    const { dir, binding, select } = fixture();
    const root = join(dir, 'baton', 'runners');
    const installation = openInstallation(root, 'test', binding, select);
    const old = join(dir, 'old.mjs');
    const target = join(dir, 'target.mjs');
    const broken = join(dir, 'broken.mjs');
    const incompatible = join(dir, 'new-schema.mjs');
    const source = `process.on('message', ({kind, generation, recovery}) => {
      if (kind === 'recover') process.send({kind:'ready',generation,slots: recovery,authenticated:true,declared:true});
    });`;
    writeFileSync(old, source, { mode: 0o600 });
    writeFileSync(target, `${source}\n// next`, { mode: 0o600 });
    writeFileSync(broken, 'process.exit(1);', { mode: 0o600 });
    writeFileSync(incompatible, source, { mode: 0o600 });
    const approvals = new Map([old, target, broken, incompatible].map((path) => [path, {
      sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
      protocol: 1, schema: path === incompatible ? 3 : 2, format: 1, retained: ['original'],
    }]));
    const slots = ['running', 'running', 'kept', 'ending'].map((phase, id) =>
      ({ id, phase, pin: 'original', locked: true, recoverable: true }));
    const generations: number[] = [];
    let stopping = false;
    let preflight = async () => {};
    const host = processLauncher(installation.file, {
      startBudgetMs: 3000, stopping: () => stopping,
      pause: () => ({ target: installation.file.get().controller?.target ?? old, schema: 2,
        protocol: 1, fenceAt: Date.now() + 60000, slots }),
      preflight: () => preflight(), resume() {},
      transfer(generation: number) {
        generations.push(generation);
        if (generation === 2) installation.file.set({ last_ok: 100000, lease_timeout_s: 900 });
        return slots.map((s) => s.id);
      },
      admit() {},
    });
    const available = new Map(approvals);
    available.delete(target);
    const server = supervisor(join(root, 'test'), () => available, host);
    // The gate runs this suite inside a leg, whose BATON_PARENT makes `runner upgrade` refuse.
    const env = { ...process.env, BATON_PARENT: undefined, XDG_STATE_HOME: dir };
    const args = (path: string) => ['--instance', 'test', '--target', path];
    try {
      await server.listen();
      await expect(upgradeCommand(args(target), env)).rejects.toThrow('refused');
      available.set(target, approvals.get(target)!);
      await expect(upgradeCommand(args(target), { ...env, BATON_PARENT: '1' })).rejects.toThrow('refused');
      const { stdout } = await promisify(execFile)(process.execPath, ['cli/baton.mjs', 'runner', 'upgrade', ...args(target)], { env });
      expect(stdout).toContain('activated 4');
      await expect(upgradeCommand(args(incompatible), env)).rejects.toThrow('refused');
      expect(installation.file.get().controller).toEqual({ generation: 1, target });
      expect(await upgradeCommand(args(broken), env)).toBe('rolled-back 4');
      expect(installation.file.get()).toMatchObject({ controller: { generation: 3, target }, last_ok: 100000 });
      slots[0].pin = 'unretained';
      await expect(upgradeCommand(args(target), env)).rejects.toThrow('refused');
      slots[0].pin = 'original';
      let entered!: () => void;
      const paused = new Promise<void>((ok) => { entered = ok; });
      let release!: () => void;
      preflight = () => new Promise<void>((ok) => { release = ok; entered(); });
      const first = upgradeCommand(args(target), env);
      await paused;
      await expect(upgradeCommand(args(target), env)).rejects.toThrow('refused');
      stopping = true;
      release();
      await expect(first).rejects.toThrow('refused');
      stopping = false;
      preflight = async () => {};
      writeFileSync(old, 'throw Error()');
      await expect(upgradeCommand(args(old), env)).rejects.toThrow('refused');
      stopping = true;
      await expect(upgradeCommand(args(target), env)).rejects.toThrow('refused');
      expect(generations).toEqual([1, 2, 3]);
    } finally {
      await host.retire();
      await server.close();
      installation.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  function fixture() {
    const dir = mkdtempSync(join(tmpdir(), 'baton-453-'));
    const root = join(dir, 'runners');
    const home = join(dir, 'home');
    mkdirSync(home);
    const token = `bak_${'a'.repeat(16)}_${'b'.repeat(64)}`;
    const key = join(dir, 'key');
    writeFileSync(key, token, { mode: 0o600 });
    const binding = { home, origin: 'https://baton.example', hostname: 'vm-a', credential: credentialIdentity(key) };
    const select = { session: 'legacy', cache: dir, legacyPath: null as string | null };
    return { dir, root, key, binding, select };
  }

  it.each(['database creation', 'secret staging', 'schema commit', 'legacy view', 'tombstone', 'initialized', 'first view'])
  ('resumes after interruption at %s without moving the spool or leaking private fields', (phase) => {
    const { dir, root, key, binding, select } = fixture();
    const legacy = select.legacyPath = join(dir, 'legacy.json');
    const secret = freshSecret();
    const claim = { id: 8, nonce: 'public-nonce', ticket_id: 'docs:X' };
    const handle = { session_id: 'private-executor-handle' };
    const snapshot = { ...emptyState(), secret, incarnation: 2, runner_id: 7, last_ok: 100_000, lease_timeout_s: 900, claim,
      claims: [{ ...claim, handle, verified_ticket_text: 'private source', kept: { leg: 'review', since: 500 } }],
      kept_sessions_to_stop: [{ claim_id: 8, handle }], kept_claim_ends: { 8: { end_reason: 'done' } },
      kept_end_withdrawals: { 8: { capability: 'account', reason: 'limited', probe_at: 20 } } };
    const source = JSON.stringify(snapshot);
    writeFileSync(legacy, source, { mode: 0o600 });
    writeFileSync(`${legacy}.view`, JSON.stringify({ claim }), { mode: 0o600 });
    writeFileSync(`${legacy}.spool.jsonl.taken`, 'cursor\n', { mode: 0o600 });
    const path = join(root, 'worker', 'state.sqlite');
    const dest = { 'secret staging': join(root, 'worker', `secret-`), 'legacy view': `${legacy}.view`,
      tombstone: legacy, initialized: join(root, 'worker', 'initialized'), 'first view': `${path}.view` };
    let interrupted = false;
    const rename = fs.renameSync;
    const publish = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (phase === 'secret staging' ? String(to).startsWith(dest[phase]) : to === dest[phase as keyof typeof dest]) {
        interrupted = true;
        throw new Error('injected interruption before rename');
      }
      rename(from, to);
    });
    syncBuiltinESMExports();
    const exec = DatabaseSync.prototype.exec;
    const commit = vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (this: DatabaseSync, sql) {
      if ((phase === 'schema commit' && sql === 'COMMIT') || (phase === 'database creation' && sql.startsWith('PRAGMA synchronous'))) {
        interrupted = true;
        throw new Error('injected interruption before migration commit');
      }
      return exec.call(this, sql);
    });
    try {
      expect(() => openInstallation(root, 'worker', binding, select)).toThrow('cannot open or migrate private state');
      expect(interrupted).toBe(true);
      expect(readFileSync(legacy, 'utf8') === source).toBe(!['initialized', 'first view'].includes(phase));
      commit.mockRestore();
      publish.mockRestore();
      syncBuiltinESMExports();
      for (let i = 0; i < 2; i++) {
        const reopened = openInstallation(root, 'worker', binding, i === 0 ? select : { ...select, session: 'new-launch', legacyPath: null });
        try {
          expect(() => openInstallation(root, 'worker', binding, select)).toThrow('already has a writer');
          expect(reopened.session).toBe('legacy');
          expect(readRunnerSecret(reopened.file.path, binding.origin, key)).toBe(secret);
          expect(reopened.file.get()).toEqual(snapshot);
          const view = readFileSync(reopened.file.view, 'utf8');
          expect(view).not.toMatch(/private|secret|kept_claim_ends/);
          expect(leaseLostFrom(JSON.parse(view), 760_000)).toBe(true);
          expect(reopened.file.spoolSources).toContain(`${legacy}.spool.jsonl`);
          expect(readFileSync(`${legacy}.spool.jsonl.taken`, 'utf8')).toBe('cursor\n');
          expect(() => new StateFile(legacy)).toThrow();
        } finally { reopened.close(); }
      }
    } finally { commit.mockRestore(); publish.mockRestore(); syncBuiltinESMExports(); rmSync(dir, { recursive: true, force: true }); }
  });

  it.each(['half lease', 'absent lease', 'wrong oldest claim'])('rejects %s before publishing a view', (kind) => {
    const { dir, root, binding, select } = fixture();
    const legacy = select.legacyPath = join(dir, 'legacy.json');
    const claim = { id: 8, nonce: 'nonce', ticket_id: 'docs:X' };
    const snapshot = { ...emptyState(), secret: freshSecret(), claim, claims: [claim],
      last_ok: kind === 'absent lease' ? null : 100_000, lease_timeout_s: kind === 'wrong oldest claim' ? 900 : null };
    if (kind === 'wrong oldest claim') snapshot.claim = { ...claim, id: 9 };
    try {
      writeFileSync(legacy, JSON.stringify(snapshot), { mode: 0o600 });
      expect(() => openInstallation(root, 'worker', binding, select)).toThrow(/invalid snapshot|held claim missing its lease|inconsistent saved claims/);
      expect(existsSync(join(root, 'worker', 'state.sqlite.view'))).toBe(false);
      expect(JSON.parse(readFileSync(legacy, 'utf8'))).toEqual(snapshot);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('fences a full disk and preserves both the pending end and independent cleanup', () => {
    const { dir, root, key, binding, select } = fixture();
    const opened = openInstallation(root, 'worker', binding, select);
    const handle = { session_id: 'private-handle' };
    const body = { end_reason: 'done', detail: 'private-request' };
    try {
      opened.file.rememberKeptStop(1, handle, body);
      const exec = DatabaseSync.prototype.exec;
      const commit = vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (this: DatabaseSync, sql) {
        if (sql === 'COMMIT') throw Object.assign(new Error('SQLITE_FULL private-request'), { code: 'SQLITE_FULL' });
        return exec.call(this, sql);
      });
      try {
        expect(() => opened.file.forgetKeptEnd(1)).toThrow(/^runner state: could not commit private state$/);
        expect(opened.file.failed).toBe(true);
        expect(JSON.parse(readFileSync(opened.file.view, 'utf8'))).toEqual({ lease_lost: true });
      } finally { commit.mockRestore(); opened.close(); }
      const reopened = openInstallation(root, 'worker', binding, select);
      try {
        expect(reopened.file.keptEnd(1)).toEqual(body);
        expect(reopened.file.get().kept_sessions_to_stop).toEqual([{ claim_id: 1, handle }]);
      } finally { reopened.close(); }
      const sibling = openInstallation(root, 'sibling', binding, { ...select, session: 'sibling' });
      try { expect(sibling.file.get().kept_sessions_to_stop).toBeUndefined(); }
      finally { sibling.close(); }
      expect(() => openInstallation(root, 'worker', { ...binding, origin: 'https://other.example' }, select)).toThrow('binding does not match');
      expect(() => readRunnerSecret(opened.file.path, 'https://other.example', key)).toThrow('could not read compatible');
      const db = new DatabaseSync(opened.file.path);
      try { db.exec('PRAGMA user_version = 999'); } finally { db.close(); }
      expect(() => readRunnerSecret(opened.file.path, binding.origin, key)).toThrow('could not read compatible');
      expect(() => openInstallation(root, 'worker', binding, select)).toThrow('incompatible database schema');
      writeFileSync(`${opened.file.path}-wal`, 'damaged', { mode: 0o600 });
      expect(() => openInstallation(root, 'worker', binding, select)).toThrow('damaged WAL');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('keeps the previous hook fence visible during a healthy lease renewal', () => {
    const { dir, root, binding, select } = fixture();
    const opened = openInstallation(root, 'worker', binding, select);
    const claim = { id: 8, nonce: 'nonce', ticket_id: 'docs:X' };
    opened.file.set({ runner_id: 7, claim, claims: [claim], last_ok: 100_000, lease_timeout_s: 900 });
    const exec = DatabaseSync.prototype.exec;
    let midCommit: unknown;
    const commit = vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (this: DatabaseSync, sql) {
      if (sql === 'COMMIT') midCommit = JSON.parse(readFileSync(opened.file.view, 'utf8'));
      return exec.call(this, sql);
    });
    try {
      opened.file.set({ last_ok: 120_000 });
      expect(midCommit).toMatchObject({ claim, last_ok: 100_000, lease_lost: false });
      expect(JSON.parse(readFileSync(opened.file.view, 'utf8')).last_ok).toBe(120_000);
      opened.file.set({ lease_lost: true });
      expect(midCommit).toEqual({ lease_lost: true });
    } finally { commit.mockRestore(); opened.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  it('S-BTN-454: preserves a timeout reduction after a lost reply and cannot revive its expired fence', async () => {
    const { dir, root, binding, select } = fixture();
    const installed = openInstallation(root, 'worker', binding, select);
    installed.file.set({ runner_id: 7, incarnation: 1, last_ok: 100_000, lease_timeout_s: 1800 });
    let now = 600_000;
    const heartbeat = vi.fn(async () => {
      expect(installed.file.get().lease_timeout_s).toBe(900);
      throw new Error('dropped');
    });
    const make = (file: StateFile, api: unknown, leaseTimeoutSeconds: number) => new Runner({
      api: api as BatonApi, home: binding.home, repository: 'docs', hostname: 'vm-a', harness: 'opencode', session: select.session,
      courses: [], stateFile: file.path, installationState: file, now: () => now, leaseTimeoutSeconds,
    });
    try { await expect(make(installed.file, { heartbeat, setSecret() {} }, 900).tick()).rejects.toThrow('dropped'); }
    finally { installed.close(); }
    const reopened = openInstallation(root, 'worker', binding, select);
    try {
      expect(reopened.file.get()).toMatchObject({ last_ok: 100_000, lease_timeout_s: 900 });
      const runner = make(reopened.file, { setSecret() {}, heartbeat: async () => {
        now = 760_000; // crosses the pre-request fence while the new beat is out
        return { runner_id: 7, incarnation: 1, lease_timeout_s: 1800, claims: [], messages: [] };
      } }, 1800);
      await runner.tick();
      expect(reopened.file.get()).toMatchObject({ last_ok: 600_000, lease_lost: true });
    } finally { reopened.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  it('S-BTN-454: journals a claim request and settles its lost reply without dispatching', async () => {
    const { dir, root, binding, select } = fixture();
    const installed = openInstallation(root, 'worker', binding, select);
    let request_id: string | undefined;
    const claim = vi.fn(async (request: { request_id: string }) => {
      request_id = request.request_id;
      expect(installed.file.get().claiming).toMatchObject({ request, checkout: binding.home });
      throw new Error('reply lost');
    });
    const end = vi.fn(async () => ({ ok: true }));
    const heartbeat = vi.fn(async () => ({ runner_id: 7, incarnation: 1, lease_timeout_s: 900,
      claims: request_id ? [{ id: 8, nonce: 'n', ticket_id: 'docs:X', request_id, claimed_at: 105_000 }] : [], messages: [] }));
    const make = (file: StateFile) => new Runner({ api: { setSecret() {}, claim, heartbeat, end } as unknown as BatonApi,
      home: binding.home, repository: 'docs', hostname: 'vm-a', harness: 'opencode', session: select.session,
      courses: [], capabilities: [], stateFile: file.path, installationState: file, now: () => 110_000 });
    try {
      installed.file.set({ runner_id: 7, incarnation: 1, last_ok: 100_000, lease_timeout_s: 900 });
      await expect(make(installed.file)['requestClaim'](false, false)).rejects.toThrow('reply lost');
      expect(JSON.parse(readFileSync(installed.file.view, 'utf8'))).not.toHaveProperty('claiming');
    } finally { installed.close(); }
    const reopened = openInstallation(root, 'worker', binding, select);
    try {
      const runner = make(reopened.file);
      runner.drain('test');
      heartbeat.mockResolvedValueOnce({ runner_id: 7, incarnation: 1, lease_timeout_s: 900, claims: [], messages: [] });
      await runner.tick();
      heartbeat.mockRejectedValueOnce(new BatonRefusal('forbidden', undefined, 'heartbeat refused', 403));
      expect(await runner['claimNext']()).toBeNull();
      expect(reopened.file.get().claiming?.request.request_id).toBe(request_id);
      expect(end).not.toHaveBeenCalled();
      expect(await runner['claimNext']()).toBeNull();
      expect(claim).toHaveBeenCalledTimes(1);
      expect(end).toHaveBeenCalledExactlyOnceWith(8, { end_reason: 'released:lease-lost', next: null });
      expect(reopened.file.get().claiming).toBeNull();
    } finally { reopened.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  it('S-BTN-454: settles an omitted claim, a pending release and a saved end separately from cleanup', async () => {
    const { dir, root, binding, select } = fixture();
    const installed = openInstallation(root, 'worker', binding, select);
    const claims = ['omitted', 'cancelled', 'saved'].map((name, i) => ({ id: i + 1, nonce: 'nonce', ticket_id: `docs:${name}` }));
    const stale = { session_id: 'private-cleanup' };
    const end = vi.fn(async () => ({ ok: true }));
    const reattach = vi.fn(async () => ({ session_id: stale.session_id }));
    let finishStop!: () => void;
    const stop = vi.fn(() => new Promise<void>((resolve) => { finishStop = resolve; }));
    const make = () => new Runner({ api: { setSecret() {}, end, heartbeat: async () => ({ runner_id: 7, incarnation: 1,
      lease_timeout_s: 900, claims: claims.slice(1).map((c) => ({ ...c, claimed_at: 103_000 })),
      messages: [{ id: 8, kind: 'release', payload: { reason: 'owner-stop', claim_id: 2, ticket_id: 'docs:cancelled' } }],
    }) } as unknown as BatonApi,
    executor: { ...builtinExecutor(), reattach, stop }, home: binding.home, repository: 'docs', hostname: 'vm-a', harness: 'opencode',
    session: select.session, courses: [], stateFile: installed.file.path, installationState: installed.file, now: () => 110_000 });
    vi.useFakeTimers();
    try {
      installed.file.set({ runner_id: 7, incarnation: 1, last_ok: 100_000, lease_timeout_s: 900, claim: claims[0], claims });
      installed.file.rememberKeptStop(3, stale, { end_reason: 'done' });
      // The replacement reads the persisted slots at construction, before its first beat.
      const restarted = make();
      await restarted.tick();
      const settling = restarted['settlePersisted'](false);
      await vi.advanceTimersByTimeAsync(0);
      expect(end.mock.calls).toEqual([[2, { end_reason: 'released:owner-stop', next: null }], [3, { end_reason: 'done' }]]);
      expect(reattach).toHaveBeenCalledExactlyOnceWith(stale);
      expect(stop).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(HARD_STOP_MS);
      await settling;
      expect(installed.file.get().kept_sessions_to_stop).toEqual([{ claim_id: 3, handle: stale }]);
      expect(installed.file.get().claims).toEqual([]);
    } finally { finishStop?.(); vi.useRealTimers(); installed.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  it.each(['release', 'omission', 'lease loss'] as const)('S-BTN-454: a later %s settles a parked claim without dispatch', async (event) => {
    const { dir, root, binding, select } = fixture();
    const installed = openInstallation(root, 'worker', binding, select);
    const claim = { id: 8, nonce: 'n', ticket_id: 'docs:X' };
    const run_id = 'r_saved';
    let later = false;
    let now = 110_000;
    const end = vi.fn(async () => ({ ok: true }));
    const log = vi.fn();
    const start = vi.fn();
    try {
      installed.file.set({ runner_id: 7, incarnation: 1, last_ok: 100_000, lease_timeout_s: 900, claim, claims: [{
        ...claim, run_id, request_id: 'saved', seq: 1, leg: 'review',
        operation: { id: 'a0ea1077-1565-4126-81e2-d7c91bc5564a', kind: 'close', phase: 'pending', run_id, request: {} },
      }] });
      const heartbeat = async () => ({ runner_id: 7, incarnation: 1, lease_timeout_s: 900,
        claims: later && event === 'omission' ? [] : [{ ...claim, run_id, request_id: 'saved', seq: 1, leg: 'review' }],
        messages: later && event === 'release' ? [{ id: 8, kind: 'release', payload: { reason: 'owner-stop', claim_id: 8, ticket_id: 'docs:X' } }] : [],
      });
      const runner = new Runner({ api: { setSecret() {}, heartbeat, end } as unknown as BatonApi,
        executor: { ...builtinExecutor(), start }, home: binding.home, repository: 'docs', hostname: 'vm-a', harness: 'opencode',
        session: select.session, courses: [], stateFile: installed.file.path, installationState: installed.file, now: () => now, log });
      runner.drain('test holds intake');
      await runner.tick();
      await runner.runOnce();
      expect(installed.file.get().claims).toHaveLength(1);
      expect(log).toHaveBeenCalledWith(expect.stringContaining('is parked at close'));
      later = true;
      if (event === 'lease loss') now += 900_000;
      await runner.tick();
      await runner.runOnce();
      expect(installed.file.get().claims).toEqual([]);
      expect(start).not.toHaveBeenCalled();
      expect(end.mock.calls).toEqual(event === 'omission' ? [] : [[8, { end_reason: `released:${event === 'release' ? 'owner-stop' : 'lease-lost'}`, next: null }]]);
    } finally { installed.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  it('stops a live slot and does not send the heartbeat when its end retry cannot commit', async () => {
    const { dir, root, binding, select } = fixture();
    const opened = openInstallation(root, 'worker', binding, select);
    const handle = { session_id: 'private-active-handle' };
    const cleanup = { session_id: 'private-cleanup-handle' };
    const body = { end_reason: 'done', detail: 'private-end-body' };
    const heartbeat = vi.fn();
    const end = vi.fn(async () => ({}));
    const stop = vi.fn(async () => {});
    const log = vi.fn();
    const runner = new Runner({ api: { setSecret: vi.fn(), heartbeat, end } as unknown as BatonApi,
      home: binding.home, repository: 'docs', hostname: 'vm-a', harness: 'opencode', session: opened.session,
      courses: [], stateFile: opened.file.path, installationState: opened.file, now: () => 110_000,
      executor: { ...builtinExecutor(), stop }, beatEvery: 30_000, log });
    const slot = runner['makeRun'](binding.home);
    slot.claimId = 2;
    slot.ticket = 'docs:live';
    slot.session = { handle, checkout: binding.home };
    slot.place = { handle, kept: { script: 'review', leg: 'review', at: 'filed', next: [],
      seq: null, run: null, runId: null, inputs: [], since: 100_000 } };
    runner['slots'].add(slot);
    const kill = vi.spyOn(slot, 'killLeg');
    opened.file.rememberKeptStop(1, cleanup);
    runner['sidecar'].parkEnd(1, body);
    const exec = DatabaseSync.prototype.exec;
    const commit = vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (this: DatabaseSync, sql) {
      if (sql === 'COMMIT') throw new Error('SQLITE_FULL private-end-body');
      return exec.call(this, sql);
    });
    let closed = false;
    try {
      await expect(runner.work()).rejects.toThrow('stopped after a private storage failure');
      expect(end).toHaveBeenCalledWith(1, body);
      expect(kill).toHaveBeenCalled();
      expect(stop).toHaveBeenCalledExactlyOnceWith(handle, 'lease-lost');
      expect(runner['sidecar'].leaseLost).toBe(true);
      await expect(runner.tick()).rejects.toThrow('writer is fenced');
      expect(heartbeat).not.toHaveBeenCalled();
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/private-(active|cleanup|end)/);
      commit.mockRestore();
      opened.close();
      closed = true;
      const reopened = openInstallation(root, 'worker', binding, select);
      try {
        expect(reopened.file.keptEnd(1)).toEqual(body);
        expect(reopened.file.get().kept_sessions_to_stop).toEqual([{ claim_id: 1, handle: cleanup }]);
      } finally { reopened.close(); }
    } finally {
      runner.stop();
      commit.mockRestore();
      if (!closed) opened.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('serves distinct leg sockets for long sibling installation paths', async () => {
    const { dir, root, binding, select } = fixture();
    const long = openInstallation(root, 'a'.repeat(64), binding, select);
    try {
      const session = `r_${'Z'.repeat(26)}.r0`;
      const path = channelPath(long.file.path, session, true);
      expect(Buffer.byteLength(path)).toBeLessThan(104);
      expect(path).toBe(channelPath(long.file.path, session, true));
      expect(path).not.toBe(channelPath(join(root, 'b'.repeat(64), 'state.sqlite'), session, true));
      const channel = await LegChannel.serve(path);
      try { expect(lstatSync(path).isSocket()).toBe(true); } finally { channel.close(); }
    } finally { long.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  it('retains the original end if startup cannot settle the orphaned claim', async () => {
    const { dir, root, binding, select } = fixture();
    const opened = openInstallation(root, 'worker', binding, select);
    const claim = { id: 8, nonce: 'nonce', ticket_id: 'docs:X' };
    const saved = { end_reason: 'done', detail: 'original' };
    const end = vi.fn(async () => { throw new Error('offline'); });
    try {
      opened.file.set({ runner_id: 7, claim, claims: [claim], last_ok: 100_000, lease_timeout_s: 900 });
      opened.file.rememberKeptStop(8, null, saved);
      const runner = new Runner({ api: { setSecret: vi.fn(), end } as unknown as BatonApi,
        home: binding.home, repository: 'docs', hostname: 'vm-a', harness: 'opencode', session: opened.session,
        courses: [], stateFile: opened.file.path, installationState: opened.file, now: () => 800_000 });
      await runner['settlePersisted'](false);
      expect(end).toHaveBeenCalledExactlyOnceWith(8, { end_reason: 'released:lease-lost', next: null });
      expect(opened.file.keptEnd(8)).toEqual(saved);
    } finally { opened.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  it('refuses a concurrent writer and changed origin before sending any runner request', async () => {
    const { dir, key, binding } = fixture();
    const root = join(dir, 'baton', 'runners');
    const git = (...args: string[]) => execFileSync('git', ['-C', binding.home, ...args], { stdio: 'ignore' });
    git('init', '-q', '-b', 'main');
    mkdirSync(join(binding.home, '.baton', 'courses', 'create-pr'), { recursive: true });
    writeFileSync(join(binding.home, '.baton', 'baton.json'), JSON.stringify({ courses: [{ id: 'create-pr', version: 1 }] }));
    writeFileSync(join(binding.home, '.baton', 'courses', 'create-pr', 'course.json'), JSON.stringify({ id: 'create-pr', version: 1 }));
    git('add', '.baton');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '--no-gpg-sign', '-qm', 'home');
    const opened = openInstallation(root, 'worker', binding, { session: 'first', cache: dir, legacyPath: null });
    const transport = vi.fn(async (_req: Request) => Response.json({ runner_id: 1, incarnation: 1, lease_timeout_s: 900, claims: [], messages: [] }));
    const parent = process.env.BATON_PARENT;
    delete process.env.BATON_PARENT;
    const run = (origin: string) => runMain(['--home', binding.home, '--instance', 'worker', '--follow-course-branch',
      '--hostname', binding.hostname, '--url', origin, '--until', '2000-01-01T00:00:00Z'], { credentials: { BATON_KEY_FILE: key }, env: { XDG_STATE_HOME: dir },
      log: () => {}, transport });
    try {
      try { await expect(run(binding.origin)).rejects.toThrow('already has a writer'); }
      finally { opened.close(); }
      await expect(run('https://other.example')).rejects.toThrow('binding does not match');
      expect(transport).not.toHaveBeenCalled();
      await expect(run(binding.origin)).resolves.toBe(0);
      expect(transport).toHaveBeenCalledOnce();
      const req = transport.mock.calls[0][0];
      expect(new URL(req.url).pathname).toMatch(/\/heartbeat$/);
      expect(await req.json()).toMatchObject({ session_name: 'first' });
    } finally {
      if (parent !== undefined) process.env.BATON_PARENT = parent;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('S-BTN-454 executor operation receipts', () => {
  it('finds an allocation after a lost reply only for the original session', async () => {
    const id = 'a0ea1077-1565-4126-81e2-d7c91bc5564a';
    const saved: PersistedClaim = { id: 1, ticket_id: 'docs:X', nonce: 'n', run_id: 'run',
      operation: { id, kind: 'start', phase: 'pending', run_id: 'run', session_id: 'session', request: {} } };
    const receipt = (session_id: string) => async (identity: object) =>
      JSON.stringify({ ...identity, kind: 'start', status: 'completed', result: { session_id } });
    expect(await allocatedHandle(saved, receipt('other'))).toBeUndefined();
    expect(await allocatedHandle(saved, receipt('session'))).toEqual({ session_id: 'session' });
    expect(await allocatedHandle(saved, async () => null)).toBeUndefined();
  });
  it('reads only a bounded completion for the original operation, claim, run and session', async () => {
    const id = 'a0ea1077-1565-4126-81e2-d7c91bc5564a';
    const saved: PersistedClaim = { id: 1, ticket_id: 'docs:X', nonce: 'n', run_id: 'run',
      handle: { session_id: 'session' }, operation: { id, kind: 'exec', phase: 'pending', run_id: 'run', session_id: 'session', request: {} } };
    const identity = { operation_id: id, claim_id: 1, run_id: 'run', session_id: 'session' };
    const answer = { ...identity, kind: 'exec', status: 'completed', result: { reached: 'done' } };
    const reader = vi.fn(async () => JSON.stringify(answer));
    await expect(recoveredResult(saved, reader)).resolves.toEqual({ result: answer.result });
    expect(reader).toHaveBeenCalledExactlyOnceWith(identity, expect.any(AbortSignal));
    for (const key of Object.keys(identity)) {
      await expect(recoveredResult(saved, async () => JSON.stringify({ ...answer, [key]: 'other' }))).resolves.toBeUndefined();
    }
    await expect(recoveredResult(saved, async () => 'x'.repeat(200_000))).resolves.toBeUndefined();
    await expect(recoveredResult({ ...saved, channel_result: { run_id: 'run', result: answer.result } }, async () => {
      throw new Error('the acknowledged channel result should win');
    })).resolves.toEqual({ result: answer.result });
  });
});

describe('S-BTN-427 session activity (§15)', () => {
  it.each(['pinned', 'without activity', 'throwing activity', 'builtin'])('logs and reports activity with %s', async (kind) => {
    const checkout = mkdtempSync(join(tmpdir(), 'baton-427-'));
    try {
      const state = new StateFile(join(checkout, 'state.json'));
      state.set({ secret: 'test-secret' });
      const now = 100_000;
      const heartbeat = vi.fn(async (_body: Record<string, unknown>) => ({ runner_id: 1, incarnation: 1, lease_timeout_s: 900, claims: [{ id: 1 }, { id: 2 }] }));
      const log = vi.fn();
      const store = join(checkout, 'harness');
      writeFileSync(store, 'activity');
      utimesSync(store, 99.5005, 99.5005);
      const activityPaths = vi.fn(() => [store]);
      const activity = vi.fn<NonNullable<Executor['activity']>>((handle) => {
        if (kind === 'throwing activity') throw new Error('unavailable');
        return { at: handle.session_id === 'leg-1' ? 95_000 : 92_000, name: 'agent-event' };
      });
      const executor = { source: kind === 'builtin' ? 'builtin' : 'pinned', ...(kind === 'pinned' || kind === 'throwing activity' ? { activity } : {}) };
      const slot = (id: number, legLineAt: number | null) => ({
        claimId: id, checkout, ticket: `docs:T-${id}`, ended: false, lost: false, legSessionUrl: null,
        sessionLinkSeq: 0, legFinishedSeq: null, legLineAt, heartbeatLeg: {
          claimId: id, ticket: `docs:T-${id}`, leg: 'implement', legAt: 90_000, running: true, handle: { session_id: `leg-${id}` },
        }, acceptHeartbeatReports: vi.fn(), applyGitView: vi.fn(), receiveRelease: vi.fn(), fence: vi.fn(),
      });
      const live = [slot(1, null), ...(kind === 'pinned' ? [slot(2, 98_000)] : [])];
      const sidecar = new Sidecar({
        api: { heartbeat } as unknown as BatonApi, stateFile: state.path, hostname: 'vm-a', session: 's-vm-a',
        harness: 'opencode', repository: 'docs', courses: [], readConcurrency: () => 2, beatEvery: 100,
        now: () => now, log, executor, activityPaths, capabilities: [],
      }, state, null, () => ({ live, persisted: [], epoch: 0, pendingRequests: 1 }), () => {});

      await sidecar.tick();
      expect(heartbeat).toHaveBeenCalledTimes(1);
      const body = heartbeat.mock.calls[0][0];
      if (kind === 'pinned') {
        expect(activity.mock.calls).toEqual([[{ session_id: 'leg-1' }], [{ session_id: 'leg-2' }]]);
        expect(log).toHaveBeenCalledWith("baton: docs:T-1's implement has run 10s; newest activity 5s ago (agent-event)");
        expect(log).toHaveBeenCalledWith("baton: docs:T-2's implement has run 10s; newest activity 2s ago (drained-line)");
        expect(body.last_activity_at).toBe(98_000);
      } else if (kind === 'builtin') {
        expect(activityPaths).toHaveBeenCalledOnce();
        expect(log).toHaveBeenCalledWith(expect.stringContaining('ago (harness-store)'));
        expect(body.last_activity_at).toBe(99_500);
      } else {
        expect(log).toHaveBeenCalledWith("baton: docs:T-1's implement has run 10s; newest activity not seen (pinned)");
        expect(body).not.toHaveProperty('last_activity_at');
      }
      if (kind !== 'builtin') expect(activityPaths).not.toHaveBeenCalled();
    } finally {
      rmSync(checkout, { recursive: true, force: true });
    }
  });
});
import { declarationFrom } from '../../src/runner/runner';
import { validateCourse } from '../../src/core/course';
import { beat, claimItem, course, cutover, Git, keyCall, ORIGIN, placed, register, rows, setAdminKeys, setClock, TOKENS } from '../helpers';
import { makeKey, signedRequest } from '../lib/sshKeys';
import { call as hostCall } from '#host';
import { graphOf } from '../../src/core/graph';
import { checkLegOutputs } from '../../src/runner/contracts';
import { checkEnd } from '../../src/core/validate';
import { stdSchema } from '../../src/shared/std.mjs';
import { bundleDigest, loadExecutor } from '../../src/runner/executor';
import { serveConcurrency } from '../../src/runner/concurrencySocket.mjs';

describe.skipIf(process.platform === 'win32')('S-BTN-424: runner concurrency socket', () => {
  const command = promisify(execFile);
  const fixture = (parent = homedir()) => {
    const root = mkdtempSync(join(realpathSync(parent), '.bc-'));
    const dir = join(root, '.cache', 'immediately-run', 'baton');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return { root, dir, path: join(dir, 'one.sock') };
  };
  const answer = { set: 1, declared: 1, start: 1, paused: false };

  it('only accepts a bounded v1 request, closes silent peers and rejects unsafe paths', async () => {
    const { root, dir, path } = fixture();
    const logs = vi.fn();
    const control = vi.fn(() => answer);
    let close: (() => void) | null = null;
    const send = async (line?: string) => {
      const peer = createConnection(path);
      let text = '';
      peer.on('data', (b) => { text += String(b); });
      if (line != null) peer.once('connect', () => peer.end(line));
      await once(peer, 'close');
      return text;
    };
    try {
      for (const [where, mode] of [[dir, 0o750], [dir, 0o701], [root, 0o720]] as const) {
        chmodSync(where, mode);
        expect(await serveConcurrency(dir, 'one', control, logs)).toBeNull();
        chmodSync(where, 0o700);
      }
      expect(await serveConcurrency(dir, 'é'.repeat(60), control, logs)).toBeNull();
      expect(logs).toHaveBeenCalledTimes(4);
      expect(existsSync(path)).toBe(false);
      close = await serveConcurrency(dir, 'one', control, logs);
      expect(close).not.toBeNull();
      expect(lstatSync(path).mode & 0o777).toBe(0o600);
      for (const request of ['{}', '{', '{"v":2,"get":"concurrency"}', '{"v":1,"set":{"concurrency":33}}',
        '{"v":1,"set":{"concurrency":-1}}', '{"v":1,"set":{"concurrency":1.5}}', '{"v":1,"set":{"concurrency":2,"extra":true}}',
        '{"v":1,"get":"concurrency","other":1}', ' '.repeat(1025), '{"v":1,"get":"concurrency"}\n{}']) {
        expect(JSON.parse(await send(`${request}\n`))).toHaveProperty('error');
      }
      expect(await send()).toBe('');
      expect(control).not.toHaveBeenCalled();
      expect(JSON.parse(await send('{"v":1,"get":"concurrency"}\n'))).toMatchObject(answer);
    } finally { close?.(); rmSync(root, { recursive: true, force: true }); }
  }, 15_000);

  it('replaces a stale socket but never a listening one; the CLI changes only the chosen session', async () => {
    const { root, dir, path } = fixture();
    const listeners: (() => void)[] = [];
    const child = spawn(process.execPath, ['-e', 'require("node:net").createServer().listen(process.argv[1], () => console.log("ready"))', path], { stdio: ['ignore', 'pipe', 'inherit'] });
    const childExit = once(child, 'exit');
    const start = async (session: string) => {
      const current = { ...answer };
      const close = await serveConcurrency(dir, session, (n) => {
        if (n !== undefined) current.set = n;
        return current;
      }, () => {});
      if (close) listeners.push(close);
      return { close, current };
    };
    const cli = (...args: string[]) => command(process.execPath, ['cli/baton.mjs', 'runner', 'concurrency', ...args], { env: { ...process.env, HOME: root } });
    try {
      await once(child.stdout, 'data');
      child.kill('SIGKILL');
      await childExit;
      expect(lstatSync(path).isSocket()).toBe(true);
      const [a, b] = await Promise.all([start('one'), start('one')]);
      expect([a, b].filter((x) => x.close)).toHaveLength(1);
      const one = a.close ? a : b;
      const inode = lstatSync(path).ino;
      expect((await start('one')).close).toBeNull();
      expect(lstatSync(path).ino).toBe(inode);
      expect((await cli('2')).stdout).toContain('one: concurrency set 2, declared 1; lasts until the runner exits (start value 1)');
      const two = await start('two');
      await expect(cli('3')).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('one, two') });
      expect([one.current.set, two.current.set]).toEqual([2, 1]);
      await expect(cli('1.5')).rejects.toMatchObject({ code: 2 });
      expect((await cli('0', '--session', 'two')).stdout).toContain('two: concurrency set 0');
      await expect(cli('--session', 'missing')).rejects.toMatchObject({ code: 1 });
      one.close!();
      expect(existsSync(path)).toBe(false);
    } finally {
      child.kill('SIGKILL');
      await childExit;
      for (const close of listeners) close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.skipIf(process.geteuid?.() !== 0)('refuses another OS user even if they can traverse the state directory parent', async () => {
    const { root, dir, path } = fixture('/var');
    for (const parent of [root, join(root, '.cache'), join(root, '.cache', 'immediately-run')]) chmodSync(parent, 0o755);
    const close = await serveConcurrency(dir, 'one', () => answer, () => {});
    try {
      expect(close).not.toBeNull();
      const code = 'const fs=require("node:fs"); const p=process.argv[1]; fs.accessSync(require("node:path").dirname(require("node:path").dirname(p)), fs.constants.X_OK); require("node:net").createConnection(p).on("connect", ()=>process.exit(2)).on("error", e=>console.log(e.code));';
      // Use `/` as cwd: the second user need not have access to the repository.
      expect((await command(process.execPath, ['-e', code, path], { cwd: '/', uid: 65534, gid: 65534 })).stdout.trim()).toBe('EACCES');
    } finally { close?.(); rmSync(root, { recursive: true, force: true }); }
  });
});

it('S-BTN-423: coalesces extra beats, preserves the regular cadence and forgets the live setting at restart', async () => {
  vi.useFakeTimers();
  const dir = mkdtempSync(join(tmpdir(), 'baton-live-concurrency-'));
  const beats: number[] = [];
  const api = { setSecret: vi.fn(), heartbeat: async (body: { concurrency: number }) => {
    beats.push(body.concurrency);
    return { runner_id: 1, incarnation: 1, messages: [], grant: { capabilities: [] } };
  } } as unknown as BatonApi;
  const options = { api, home: dir, repository: 'docs', hostname: 'vm-a', harness: 'opencode', session: 'live',
    stateFile: join(dir, 'runner.json'), courses: [], concurrency: 2, beatEvery: 15_000, now: () => Date.now() };
  const r = new Runner(options);
  try {
    r.start();
    await r.tick();
    expect(beats).toEqual([2]);
    r.localConcurrency(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(beats).toEqual([2, 3]);
    r.localConcurrency(4);
    r.localConcurrency(5);
    await vi.advanceTimersByTimeAsync(9998);
    expect(beats).toEqual([2, 3]);
    await vi.advanceTimersByTimeAsync(2);
    expect(beats).toEqual([2, 3, 5]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(beats).toEqual([2, 3, 5, 5]);

    r['placement'].unavailable('fixture pause');
    await r.tick();
    expect(r.localConcurrency(7)).toEqual({ set: 7, declared: 0, start: 2, paused: true });
    await vi.advanceTimersByTimeAsync(5000);
    expect(beats.at(-1)).toBe(0);
    expect(await r['placement'].canClaim(dir, [], new AbortController().signal)).toBe(true);
    await r.tick();
    expect(r.localConcurrency()).toEqual({ set: 7, declared: 7, start: 2, paused: false });
    r.stop();

    const restarted = new Runner(options);
    await restarted.tick();
    expect(restarted.localConcurrency()).toEqual({ set: 2, declared: 2, start: 2, paused: false });
    restarted.stop();
  } finally { r.stop(); vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }); }
});

function home(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baton-main-'));
  mkdirSync(join(dir, '.baton', 'courses', 'relay'), { recursive: true });
  writeFileSync(join(dir, '.baton', 'courses', 'relay', 'course.json'), '{"start":"a","start_leg":"b","end":["c"],"stations":{},"legs":{}}');
  return dir;
}

describe('parseRunArgs', () => {
  it('defaults from the environment', () => {
    const a = parseRunArgs([], { BATON_HOME: '/h', BATON_URL: 'https://b', BATON_SESSION: 's', BATON_REPOSITORY: 'docs', BATON_HOSTNAME: 'vm-x' });
    // B-97: the transition's spellings are gone — an IR_ session or hostname is not read.
    const legacy = parseRunArgs([], { IR_BATON_SESSION: 'old', IR_BATON_NAME: 'vm-old' });
    expect(legacy.session).not.toBe('old');
    expect(legacy.hostname).not.toBe('vm-old');
    // B-86: no --capabilities is null, never a default: the grant's capabilities are declared.
    expect(a).toMatchObject({ harness: { name: 'opencode' }, home: '/h', url: 'https://b', session: 's', repository: 'docs', hostname: 'vm-x', capabilities: null, testHarness: false, verbose: false });
  });
  it('takes its flags, refusing the unknown and the malformed', () => {
    const a = parseRunArgs(['--harness', 'claude-code', '--home', '/x', '--url', 'https://u', '--session', 's2', '--repository', 'ops', '--capabilities', 'a,b', '--beat-every-ms', '5000'], {});
    expect(a).toMatchObject({ harness: { name: 'claude-code' }, home: '/x', url: 'https://u', session: 's2', repository: 'ops', capabilities: ['a', 'b'], beatEvery: 5000 });
    expect(() => parseRunArgs(['--nope'], {})).toThrow('not a flag of baton run');
    expect(() => parseRunArgs(['--harness', 'vim'], {})).toThrow(/--harness:.*opencode.*codex.*claude-code/);
    expect(() => parseRunArgs(['--home'], {})).toThrow('needs a value');
    expect(parseRunArgs(['--course', 'bug-report'], {}).course).toBe('bug-report');
    // B-83: --test-harness permits the bare-echo stub, and says so on the heartbeat.
    expect(parseRunArgs(['--test-harness'], {}).testHarness).toBe(true);
    // B-86: --capabilities narrows; no flag is no declaration (`null`), never `agent-venue` alone.
    expect(parseRunArgs(['--capabilities', 'llm-call'], {}).capabilities).toEqual(['llm-call']);
    // B-106 (R-BTN-178): --lock <capability>=<path>, repeatable — one machine's singleton. An
    // unexpanded name is refused: the lock's capability is a thing, typed like any other.
    expect(parseRunArgs(['--lock', 'mcp:chrome=/run/baton/chrome.lock', '--lock', 'rdp:bench=/run/baton/rdp.lock'], {}).locks)
      .toEqual({ 'mcp:chrome': '/run/baton/chrome.lock', 'rdp:bench': '/run/baton/rdp.lock' });
    expect(parseRunArgs([], {}).locks).toEqual({});
    expect(() => parseRunArgs(['--lock', 'mcp-chrome=/run/x'], {})).toThrow('<capability>=<path>');
    expect(() => parseRunArgs(['--lock', 'mcp:chrome'], {})).toThrow('<capability>=<path>');
    // Verbose logging (2026-10-23): timestamps, the claim's id and nonce, the leg's command.
    expect(parseRunArgs(['--verbose'], {}).verbose).toBe(true);
    expect(parseRunArgs([], {}).restartWhenBehind).toBe(false);
    expect(parseRunArgs(['--restart-when-behind'], {}).restartWhenBehind).toBe(true);
  });
  it('S-BTN-41: heartbeat cadence keeps its default and accepts only whole milliseconds at or above 50', () => {
    expect(parseRunArgs([], {}).beatEvery).toBe(120_000);
    expect(parseRunArgs(['--beat-every-ms', '50'], {}).beatEvery).toBe(50);
    for (const invalid of ['49', '50.5', 'Infinity']) {
      expect(() => parseRunArgs(['--beat-every-ms', invalid], {})).toThrow('--beat-every-ms: an integer of at least 50 ms');
    }
  });
  it('S-BTN-454: refuses lease settings outside the server bounds', () => {
    expect(parseRunArgs([], {}).leaseTimeoutSeconds).toBeUndefined();
    for (const n of ['900', '86400']) expect(parseRunArgs(['--lease-timeout-s', n], {}).leaseTimeoutSeconds).toBe(Number(n));
    for (const n of ['899', '86401', '900.1', 'Infinity', '1e3']) {
      expect(() => parseRunArgs(['--lease-timeout-s', n], {})).toThrow('--lease-timeout-s');
    }
  });
});

// B-83: the agent_command a runner runs. runMain reads process.env directly, and the process
// running these tests may itself be a leg session (BATON_PARENT) with a credential
// (BATON_KEY_FILE) — exactly the env it refuses and uses — so each test clears them and restores
// what was there.
describe('the agent_command a runner runs (B-83)', () => {
  const LEG_ENV = ['BATON_PARENT', 'BATON_TOKEN', 'BATON_KEY', 'BATON_KEY_FILE'];
  const clearLegEnv = (): Record<string, string | undefined> => {
    const saved: Record<string, string | undefined> = {};
    for (const n of LEG_ENV) {
      saved[n] = process.env[n];
      delete process.env[n];
    }
    return saved;
  };
  const restoreLegEnv = (saved: Record<string, string | undefined>): void => {
    for (const [n, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[n];
      else process.env[n] = v;
    }
  };
  /** A home whose settings name `agent_command` (or omit it, for null). */
  const homeWith = (agent_command: string | null): string => {
    const dir = home();
    const settings: Record<string, unknown> = { courses: [{ id: 'relay', version: 1 }] };
    if (agent_command != null) settings.agent_command = agent_command;
    writeFileSync(join(dir, '.baton', 'baton.json'), JSON.stringify(settings));
    return dir;
  };

  it('runMain refuses the bare echo — a no-op agent — naming the fix; --test-harness permits the stub', async () => {
    const dir = homeWith('echo');
    const saved = clearLegEnv();
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      expect(await runMain(['--home', dir])).toBe(1);
      const said = err.mock.calls.map((c) => String(c[0])).join('');
      expect(said).toContain('names agent_command "echo"');
      expect(said).toContain('baton repo init --agent opencode');
      expect(said).toContain('--test-harness');
      // The stub permitted: the run proceeds past the refusal, stopping where every runner
      // without a credential stops — never at the echo.
      await expect(runMain(['--home', dir, '--test-harness'])).rejects.toThrow(/no credential/);
    } finally {
      err.mockRestore();
      restoreLegEnv(saved);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('--help and -h print the usage — what --capabilities narrows — and exit 0 before any credential (B-86)', async () => {
    const saved = clearLegEnv();
    const lines: string[] = [];
    try {
      expect(await runMain(['--help'], { log: (l) => lines.push(l) })).toBe(0);
      const said = lines.join('\n');
      expect(said).toContain('usage: baton run');
      expect(said).toContain('[--capabilities a,b]');
      expect(said).toContain('[--beat-every-ms <ms>]');
      expect(said).not.toContain('--beat-every ');
      // What-to-build 2: the flag narrows, never enables; absent it the grant speaks.
      expect(said).toContain('narrows what the grant allows; it never enables what the grant does not');
      expect(said).toContain('Absent, the runner declares what the grant allows');
      // B-103: --course narrows the courses served; absent it, every course the home declares.
      expect(said).toContain('narrows the courses served to this one, of those the home declares');
      expect(said).toContain('Absent, the runner serves and declares every course the home declares');
      lines.length = 0;
      expect(await runMain(['-h'], { log: (l) => lines.push(l) })).toBe(0);
      expect(lines.join('\n')).toBe(said);
      // Nothing else ran: a help run with no credential would otherwise throw past the usage.
      expect(asksHelp(['--home', '/x', '--help'])).toBe(true);
      expect(asksHelp(['--home', '/x'])).toBe(false);
    } finally {
      restoreLegEnv(saved);
    }
  });

  it('the identity banner names the grant where no --capabilities was given, and the flag\'s own list when it was (B-86)', async () => {
    // B-86's seam: the banner's capabilities field is the flag when given, and the grant (not
    // `agent-venue` alone) when it is not — `runMain` says both.
    const src = readFileSync(join(import.meta.dirname, '../../src/runner/main.ts'), 'utf8');
    expect(src).toContain("a.capabilities?.join(',') ?? 'grant (--capabilities to narrow)'");
    expect(src).not.toContain("a.capabilities ?? ['agent-venue']");
    // B-103: the banner's course field names every served course (`create-pr@1, create-spec@2`),
    // in the singular only when `--course` (or a one-course home) left one.
    expect(src).toContain("course${courses.length === 1 ? '' : 's'} ${courses.map((c) => `${c.course}@${c.version}`).join(', ')}");
  });

  it('the briefing carries the one-shot contract: nothing resumes the agent, so it never exits with work pending (B-181)', () => {
    // B-180's review round (2026-11-04) was lost whole to an agent that started its second
    // reviewer and the vitest suite as background jobs, printed "I'll resume when they land",
    // and exited — the stub reads exit as completion, and a promise is not a verdict. B-108's
    // lesson, mirrored: the briefing is the one thing guaranteed in every agent_command, so the
    // contract is stated there and the next drift fails this test, not a round. The phrase is
    // the sentence the ticket prescribes, capital N and all.
    expect(AGENT_PROMPT).toContain('nothing resumes it');
    expect(AGENT_PROMPT).toContain('Never exit with work pending');
    expect(AGENT_PROMPT).not.toContain('never waiting for further input');
    // The briefing rides inside the command's double quotes and now carries double quotes of
    // its own: escaped in the adapter commands, the no-shell split (B-84) spawns it whole.
    for (const adapter of HARNESS_ADAPTERS.filter(({ name }) => name !== 'codex')) {
      expect(splitWords(adapter.agentCommand).at(-1)).toBe(AGENT_PROMPT);
    }
  });

  it('built-in adapters normalize usage from their respective transcript formats (B-284)', () => {
    const claude = JSON.stringify({ type: 'assistant', message: { id: 'c', model: 'sonnet', usage: { input_tokens: 3 } } });
    const opencode = JSON.stringify({ messages: [{ type: 'assistant', id: 'o', model: { id: 'glm', providerID: 'zai' }, tokens: { input: 5 } }] });
    expect(selectHarness('claude-code')?.usage(claude, 'sub:writer')).toMatchObject({
      records: [{ id: 'c', model: 'sonnet', input: 3, scope: 'sub:writer' }], children: [],
    });
    expect(selectHarness('opencode')?.usage(opencode)).toMatchObject({
      records: [{ id: 'o', model: 'zai/glm', input: 5, scope: 'main' }], children: [],
    });
  });

  it('only uses runtime store paths for matching argv and resolves them against the leg (S-BTN-41, B-390)', () => {
    const activity = { command: 'node "agent.mjs"', paths: ['local.store', '/fixed.store', { env: 'STORE' }, { env: 'UNSET' }] };
    const env = { STORE: '/leg/data/agent.store' };
    expect(runtimeAgentActivityPaths(activity, ['node', 'agent.mjs'], '/checkout', env))
      .toEqual(['/checkout/local.store', '/fixed.store', '/leg/data/agent.store']);
    expect(runtimeAgentActivityPaths(activity, ['node', 'other.mjs'], '/checkout', env)).toBeNull();
    expect(runtimeAgentActivityPaths(activity, ['node', 'agent.mjs', '--other'], '/checkout', env)).toBeNull();
    expect(runtimeAgentActivityPaths({ ...activity, command: 'node "' }, ['node'], '/checkout', env)).toBeNull();
  });

  it('leaves completion criteria to the leg instructions in both briefings (B-317)', () => {
    const settings = JSON.parse(readFileSync(join(__dirname, '..', '..', '.baton', 'baton.json'), 'utf8'));
    const prompt = splitWords(settings.agent_command).at(-1);
    expect(prompt).toBe(AGENT_PROMPT);
    expect(AGENT_PROMPT).toContain('When you have met the completion criteria in the leg instructions, exit immediately.');
    expect(AGENT_PROMPT).not.toContain('the checks green');
  });

  it('allows permitted questions in the foreground without suspending the one-shot process (B-325, S-BTN-222)', () => {
    expect(AGENT_PROMPT).toContain('If your leg instructions allow it and only the owner can unblock you');
    expect(AGENT_PROMPT).toContain("ask through the harness's question tool and wait for the answer in the foreground");
    expect(AGENT_PROMPT).toContain('if nobody answers, let Baton take the claim back at the leg deadline');
    expect(AGENT_PROMPT).not.toContain('never write that you are waiting');
  });

  it('refuses runtime callback paths with a non-builtin executor before contacting Baton (S-BTN-41)', async () => {
    const home = homeWith(null);
    const saved = clearLegEnv();
    const callback = vi.fn(() => ['/runner/store']);
    const transport = vi.fn();
    try {
      await expect(runMain(['--home', home, '--harness', 'third-agent', '--executor', 'pinned:/host/executor'], {
        transport,
        harnesses: [{ name: 'third-agent', agentCommand: 'node agent.mjs', activityPaths: callback,
          usage: () => ({ records: [], children: [] }) }],
      })).rejects.toThrow(/activityPaths callback.*requires the builtin executor.*declare activityPaths as an array/);
      expect(callback).not.toHaveBeenCalled();
      expect(transport).not.toHaveBeenCalled();
    } finally {
      restoreLegEnv(saved);
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('settings naming no agent_command drive from --harness, the command logged; a named one is left to the settings', async () => {
    const none = homeWith(null);
    const named = homeWith('my-agent');
    const lines: string[] = [];
    const saved = clearLegEnv();
    try {
      await expect(runMain(['--home', none, '--harness', 'claude-code'], { log: (l) => lines.push(l) })).rejects.toThrow(/no credential/);
      expect(lines.join('\n')).toContain('names no agent_command');
      expect(lines.join('\n')).toContain('claude-code');
      expect(selectHarness('claude-code')?.agentCommand).toContain('--permission-mode bypassPermissions');
      lines.length = 0;
      await expect(runMain(['--home', named], { log: (l) => lines.push(l) })).rejects.toThrow(/no credential/);
      expect(lines.join('\n')).not.toContain('names no agent_command');
    } finally {
      restoreLegEnv(saved);
      rmSync(none, { recursive: true, force: true });
      rmSync(named, { recursive: true, force: true });
    }
  });
});

describe('one runner per home checkout (R-BTN-131)', () => {
  it('a second runner on a held home is refused; a dead holder\'s lock is taken over; release frees it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-main-'));
    try {
      execFileSync('git', ['-C', dir, 'init', '-q']);
      const lock = join(dir, '.git', 'baton-runner.lock');
      const release = holdHome(dir);
      expect(readFileSync(lock, 'utf8').trim()).toBe(String(process.pid));
      // Another live process holds it: this test's parent stands in for a second runner's view.
      // The lock's path is printed resolved (holdHome realpaths it), and on macOS the temp dir
      // is a symlink (/var → /private/var): expect the resolved spelling.
      expect(() => holdHome(dir, process.ppid)).toThrow(`held by another runner (pid ${process.pid}): each runner needs its own clone — pass --home <another clone>; if no runner is running there, remove ${realpathSync(lock)}`);
      release();
      expect(existsSync(lock)).toBe(false);
      // A stale lock — its pid is no process — is taken over.
      writeFileSync(lock, '2147483646\n');
      const again = holdHome(dir);
      expect(readFileSync(lock, 'utf8').trim()).toBe(String(process.pid));
      again();
      // The tree stays clean: the lock lives in the git dir.
      expect(execFileSync('git', ['-C', dir, 'status', '--porcelain'], { encoding: 'utf8' })).toBe('');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// B-86: the declaration a runner with no --capabilities makes from its grant, and the legs'
// needs the never-eligible line names (the home checkout's course file).
describe('the grant\'s declaration (B-86)', () => {
  it('declarationFrom: exactly the answered set — deduped, `none` dropped, nothing folded or dropped', () => {
    // Review round 4, finding 1: every name in the answer was answered by the server — a role a
    // bearer or seed key's allow-list names stands as the role (the heartbeat admits it by that
    // name), the capabilities of a granted key stand as themselves. So nothing is folded away.
    expect(declarationFrom(['agent-venue'])).toEqual(['agent-venue']);
    expect(declarationFrom(['agent-venue', 'llm-call'])).toEqual(['agent-venue', 'llm-call']);
    expect(declarationFrom(['agent-venue', 'create-pr', 'llm-call'])).toEqual(['agent-venue', 'create-pr', 'llm-call']);
    // A granted key's expanded answer: the four capabilities, none named as a role.
    expect(declarationFrom(['authentication', 'llm-call', 'create-pr', 'drivable-browser'])).toEqual(['authentication', 'llm-call', 'create-pr', 'drivable-browser']);
    expect(declarationFrom(['create-pr', 'llm-call'])).toEqual(['create-pr', 'llm-call']);
    expect(declarationFrom(['human-operator', 'create-pr'])).toEqual(['human-operator', 'create-pr']);
    expect(declarationFrom([])).toEqual([]);
    // `none` is every runner's and is never declared; duplicates collapse.
    expect(declarationFrom(['none', 'vpn:corp', 'llm-call', 'vpn:corp'])).toEqual(['vpn:corp', 'llm-call']);
  });

  it('declarationFrom: what it returns is what the heartbeat accepts, a name for a name (review round 4, finding 1)', () => {
    // The heartbeat's own check (runnerApi.ts `heartbeatTx`), mirrored here: a granted key admits
    // a non-role name in `cred.allowed` and a role when every capability it expands to is; a
    // bearer or seed key (a grant answer, or `credentialAllowed`'s literal allow-list) admits a
    // name when it is the literal list's. The declaration must keep every answered name and add
    // none — a name the check would refuse is a `forbidden` beat, which costs the lease.
    const grantedAccepts = (list: Set<string>) => (n: string) => (n === 'human-operator' ? list.has(n) : [...capabilitiesOf([n])].every((x) => list.has(x)));
    const bearerAccepts = (list: Set<string>) => (n: string) => list.has(n);
    // The seven sets: a granted key's expanded grants (the answer `grantCapabilities` gives), a
    // bearer or seed key's literal allow-list — including the role-only list `testCourse.ts` uses.
    const grantedSets = [
      ['agent-venue', 'create-pr', 'drivable-browser', 'llm-call', 'authentication'],
      ['authentication', 'create-pr', 'drivable-browser', 'llm-call'],
      ['authentication', 'create-pr', 'drivable-browser', 'llm-call', 'mcp-chrome'],
      ['human-operator', 'llm-call'],
      ['create-pr', 'llm-call'],
    ];
    const bearerSets = [['agent-venue'], ['agent-venue', 'llm-call'], ['agent-venue', 'create-pr', 'llm-call'], ['agent-venue', 'human-operator']];
    for (const [held, accepts] of [
      ...grantedSets.map((h): [string[], (n: string) => boolean] => [h, grantedAccepts(new Set([...h, 'none']))]),
      ...bearerSets.map((h): [string[], (n: string) => boolean] => [h, bearerAccepts(new Set(h))]),
    ]) {
      const decl = declarationFrom(held);
      const why = `${JSON.stringify(held)} → ${JSON.stringify(decl)}`;
      // Every answered name is declared, verbatim.
      for (const n of held) if (n !== 'none') expect(decl.includes(n), why).toBe(true);
      // And each declared name passes the same predicate that answered it.
      for (const n of decl) expect(accepts(n), `${why}: ${n}`).toBe(true);
      // Nothing is declared that was not answered, and nothing is declared twice.
      expect(new Set(decl), why).toEqual(new Set(held.filter((n) => n !== 'none')));
      expect(decl.length, why).toBe(new Set(held.filter((n) => n !== 'none')).size);
      // Rule 4 sees every capability the answer carried, through the role where the role stands.
      const carries = capabilitiesOf(held);
      for (const cap of capabilitiesOf(decl)) expect(carries.has(cap), `${why}: ${cap}`).toBe(true);
      for (const cap of carries) expect(capabilitiesOf(decl).has(cap), `${why}: ${cap} kept`).toBe(true);
    }
    // The role that stands keeps its capabilities reachable gates-side: `agent-venue` expands in
    // `capabilitiesOf`, so a clause requiring the four is still met.
    expect([...capabilitiesOf(declarationFrom(['agent-venue']))].sort()).toEqual([...capabilitiesOf(['agent-venue'])].filter((c) => c !== 'agent-venue').sort());
  });
  it('legNeeds: each leg\'s requires.capabilities, expanded as rule 4 reads them, from the course the checkout carries', () => {
    const dir = home();
    writeFileSync(join(dir, '.baton', 'courses', 'relay', 'course.json'), JSON.stringify({
      start: 'a', start_leg: 'b', end: ['c'],
      stations: { a: {}, b: {}, c: {} },
      // The vocabulary role `agent-venue` stands (round 4, finding 5): a runner declaring it is
      // never told it lacks it; a namespaced name is taken as itself.
      // A course role expands through `capability_roles` (R-BTN-121, round 5, finding 3): a leg
      // naming `deployer` asks for what it carries, never a capability called `deployer`.
      capability_roles: { deployer: ['vpn:corp', 'credential:DEPLOY_TOKEN'] },
      legs: { b: { from: ['a'], to: 'b', requires: { capabilities: ['create-pr', 'agent-venue', 'deployer'] } }, c: { from: ['b'], to: 'c' } },
    }));
    const needs = legNeeds(dir, '', 'relay');
    expect([...new Set(needs)].sort()).toEqual(['authentication', 'create-pr', 'credential:DEPLOY_TOKEN', 'drivable-browser', 'llm-call', 'vpn:corp']);
    expect(needs).not.toContain('deployer');
    // A declaration carrying the role meets every need the role carries — the never-eligible
    // line (sidecar.ts `reportEligibility`) compares needs with `capabilitiesOf(declared)`.
    const held = capabilitiesOf(['agent-venue']);
    expect([...new Set(needs)].filter((n) => !held.has(n))).toEqual(['vpn:corp', 'credential:DEPLOY_TOKEN']);
    expect(legNeeds(dir, '', 'no-such-course')).toEqual([]);
    // Review round 3, finding 3: the keys are the core's own — the file `legNeeds` reads is one
    // `validateCourse` accepts (a role a leg requires is no unknown key).
    expect(validateCourse(JSON.parse(readFileSync(join(dir, '.baton', 'courses', 'relay', 'course.json'), 'utf8')))).toEqual([]);
    // Review round 6, finding 0: `human-operator` is never expanded — a runner declaring the
    // agent venue is told it lacks it, and one declaring it by name has it.
    const before = JSON.parse(readFileSync(join(dir, '.baton', 'courses', 'relay', 'course.json'), 'utf8'));
    before.legs.c.requires = { capabilities: ['human-operator'] };
    writeFileSync(join(dir, '.baton', 'courses', 'relay', 'course.json'), JSON.stringify(before));
    const reserved = legNeeds(dir, '', 'relay');
    expect(reserved).toContain('human-operator');
    expect(capabilitiesOf(['agent-venue']).has('human-operator')).toBe(false);
    // B-104: the literal is compared as itself — capabilitiesOf no longer expands it away.
    expect(capabilitiesOf(['human-operator']).has('human-operator')).toBe(true);
    // The role still expands; the literal still joins any set that declares it.
    expect(capabilitiesOf(['human-operator', 'agent-venue']).has('create-pr')).toBe(true);
    expect(capabilitiesOf(['human-operator', 'agent-venue']).has('human-operator')).toBe(true);
    try {
      expect(readHead(dir)).toBe('');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadCourse (R-BTN-72)', () => {
  it('extracts each leg\'s script and never a repository\'s <leg>.run.mjs override, which the script loads itself (B-33)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-main-'));
    try {
      const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
      git('init', '-q', '-b', 'main');
      const legs = join(dir, '.baton', 'courses', 'relay', 'legs');
      mkdirSync(legs, { recursive: true });
      writeFileSync(join(dir, '.baton', 'courses', 'relay', 'course.json'), JSON.stringify({ start: 'a', start_leg: 'go', end: ['b'], stations: { a: {}, b: {} }, legs: { go: { from: ['a'], to: 'b' } } }));
      writeFileSync(join(legs, 'go.mjs'), 'export async function run() {}\n');
      writeFileSync(join(legs, 'go.run.mjs'), 'export async function run(ctx, standard) { return standard(ctx); }\n');
      git('add', '-A');
      git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'relay');
      const loaded = await loadCourse(dir, git('rev-parse', 'HEAD'), 'relay');
      expect([...loaded.scripts.keys()]).toEqual(['go']);
      dropCourse(loaded.scratch);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the courses a runner serves (R-BTN-131, B-103)', () => {
  /** A home whose `.baton/baton.json` declares `courses` (with or without versions), in a git
   *  checkout — `runMain` takes the home's lock (`holdHome`) before its first beat. */
  const declaring = (json: Record<string, unknown>): string => {
    const dir = home();
    const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: 'ignore' });
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'runner@test');
    git('config', 'user.name', 'runner test');
    git('add', '-A');
    git('commit', '--no-gpg-sign', '-qm', 'a home');
    writeFileSync(join(dir, '.baton', 'baton.json'), JSON.stringify(json));
    return dir;
  };
  it('servedCourses: without --course, every course the home declares; --course narrows to that one', () => {
    // B-103 (the owner's correction, 2026-10-22): a runner serves any course its capabilities
    // serve — several from one checkout, one leg at a time. The several-without-`--course`
    // refusal is gone; before this test it was `runnerCourse`'s error.
    const dir = declaring({ courses: [{ id: 'create-pr', version: 1 }, { id: 'bug-report', version: 2 }] });
    try {
      expect(servedCourses(dir)).toEqual([{ course: 'create-pr', version: 1 }, { course: 'bug-report', version: 2 }]);
      expect(servedCourses(dir, 'bug-report')).toEqual([{ course: 'bug-report', version: 2 }]);
      expect(() => servedCourses(dir, 'decision')).toThrow('--course decision: the home checkout declares create-pr, bug-report');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    // One course is one course, flag or not.
    const one = declaring({ courses: [{ id: 'create-pr', version: 1 }] });
    try {
      expect(servedCourses(one)).toEqual([{ course: 'create-pr', version: 1 }]);
      expect(servedCourses(one, 'create-pr')).toEqual([{ course: 'create-pr', version: 1 }]);
    } finally {
      rmSync(one, { recursive: true, force: true });
    }
  });
  it('courseOf at the claim\'s snapshot loads the claim\'s course of several, and refuses one the snapshot no longer carries', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-main-'));
    try {
      const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
      git('init', '-q', '-b', 'main');
      mkdirSync(join(dir, '.baton'));
      writeFileSync(join(dir, '.baton', 'baton.json'), JSON.stringify({ courses: [{ id: 'create-pr', version: 1 }, { id: 'bug-report', version: 1 }] }));
      git('add', '-A');
      git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'two courses');
      const sha = git('rev-parse', 'HEAD');
      // The claim's `course_id` is what the runner loads (B-103): each of the two, by name.
      expect(courseOf(dir, sha, 'bug-report')).toBe('bug-report');
      expect(courseOf(dir, sha, 'create-pr')).toBe('create-pr');
      // With no name and several courses it is refused, never guessed.
      expect(() => courseOf(dir, sha)).toThrow('names 2 courses: create-pr, bug-report');
      expect(() => courseOf(dir, sha, 'decision')).toThrow('carries no course decision');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // The wiring: `runMain` passes every served course to the heartbeat. A recording transport
  // answers the calls itself (no Baton), so what it sees is the body the heartbeat path composed.
  // `runMain`'s loop runs until stopped, so the probe drains it the way SIGTERM does: one signal,
  // the first path, which ends `work()` without exiting.
  const probe = async (dir: string, argv: string[] = [], signal: NodeJS.Signals = 'SIGTERM', env: NodeJS.ProcessEnv = {}) => {
    const seen = { heartbeats: [] as Record<string, unknown>[] };
    const lines: string[] = [];
    // BATON_REPOSITORY too: parseRunArgs defaults the repository from it, and the enclosing
    // runner (this test itself run by a Baton leg) exports it — the probe asserts 'docs'.
    const saved = ['BATON_PARENT', 'BATON_TOKEN', 'BATON_KEY', 'BATON_KEY_FILE', 'BATON_REPOSITORY'].map((n) => [n, process.env[n]] as const);
    for (const [n] of saved) delete process.env[n];
    process.env.BATON_TOKEN = 'tok-vm-a'; // a credential, so the run gets as far as its beats
    try {
      const running = runMain(['--home', dir, '--follow-course-branch', ...(argv.includes('--host-harness') ? [] : ['--test-harness']), '--beat-every-ms', '50', '--session', 'courses-probe', ...argv], {
        log: (l) => lines.push(l),
        fetch: () => {}, // the home's snapshot is never needed: no ticket is claimable
        env, // B-170: the host configuration this run reads, pinned by the test
        transport: async (req: Request) => {
          const path = new URL(req.url).pathname;
          const body = JSON.parse(req.body ? await new Response(req.body).text() : '{}') as Record<string, unknown>;
          if (path.endsWith('/heartbeat')) seen.heartbeats.push(body);
          // An idle answer throughout: nothing to recommend, nothing to claim.
          const answer = path.endsWith('/heartbeat')
            ? { runner_id: 1, incarnation: 1, grant: { capabilities: ['agent-venue'] }, claim: null, messages: [], stale_courses: [], mode: 'cut-over', server_time: 0 }
            : path.endsWith('/recommendations') ? { recommendations: [] } : { code: 'no-eligible-ticket', message: 'nothing to claim' };
          return new Response(JSON.stringify(answer), { status: path.endsWith('/claim') ? 404 : 200, headers: { 'Content-Type': 'application/json' } });
        },
      });
      // Wait for the first beat, then drain: the SIGTERM handler's own first path, called
      // directly (an emitted signal also reaches vitest's warning wrapper, which unregisters the
      // handler between the two deliveries).
      for (let i = 0; i < 400 && !seen.heartbeats.length; i++) await new Promise((r) => setTimeout(r, 10));
      (process.listeners(signal).at(-1) as (s: NodeJS.Signals) => void)(signal);
      expect(await running).toBe(signal === 'SIGTERM' ? 0 : signal === 'SIGINT' ? 130 : 129);
      return { lines, seen };
    } finally {
      for (const [n, v] of saved) {
        if (v === undefined) delete process.env[n];
        else process.env[n] = v;
      }
      rmSync(dir, { recursive: true, force: true });
    }
  };
  it('S-BTN-454: requests the configured lease in the first heartbeat', async () => {
    const dir = declaring({ skills_version: 3, courses: [{ id: 'create-pr', version: 1 }], agent_command: 'true' });
    const { seen } = await probe(dir, ['--lease-timeout-s', '11400']);
    expect(seen.heartbeats[0].lease_timeout_s).toBe(11400);
  });
  it('runMain without --course declares every declared course in the heartbeat, and the banner names them (B-103)', async () => {
    const dir = declaring({ skills_version: 3, courses: [{ id: 'create-pr', version: 1 }, { id: 'create-spec', version: 2 }], agent_command: 'true' });
    const { lines, seen } = await probe(dir);
    // Rule 9, per course: the heartbeat carries both, at their declared versions.
    expect(seen.heartbeats.length).toBeGreaterThan(0);
    expect(seen.heartbeats[0].courses).toEqual([
      { repository: 'docs', course: 'create-pr', version: 1 },
      { repository: 'docs', course: 'create-spec', version: 2 }]);
    // The banner names them, so a log says what the runner serves.
    expect(lines.join('\n')).toContain('courses create-pr@1, create-spec@2');
  }, 30_000);
  it('runMain --course narrows the declaration to that course alone (B-103)', async () => {
    const dir = declaring({ skills_version: 3, courses: [{ id: 'create-pr', version: 1 }, { id: 'create-spec', version: 2 }], agent_command: 'true' });
    const { lines, seen } = await probe(dir, ['--course', 'create-spec']);
    expect(seen.heartbeats[0].courses).toEqual([{ repository: 'docs', course: 'create-spec', version: 2 }]);
    // One course reads as one, in the banner's singular field as before.
    expect(lines.join('\n')).toContain('course create-spec@2, host');
  }, 30_000);
  it("the immediate stop ends the loop through the safe point with the signal's code — SIGINT 130, SIGHUP 129 — and the line it leaves names the stop (B-109)", async () => {
    for (const signal of ['SIGINT', 'SIGHUP'] as const) {
      const dir = declaring({ skills_version: 3, courses: [{ id: 'create-pr', version: 1 }], agent_command: 'true' });
      const { lines } = await probe(dir, ['--verbose'], signal);
      // The safe point's own line (the runner's log): the immediate stop releases, it does not
      // abandon. The signal handler's line goes to the synchronous log, which the probe's
      // injected log does not see; the exit code (asserted in the probe) is the signal's.
      expect(lines.join('\n'), signal).toContain('stopping at once (the immediate stop)');
    }
  }, 30_000);
  it('runMain reads the host\'s runner.json through io.env, saying the names it masks there (B-170, R-BTN-144)', async () => {
    const config = mkdtempSync(join(tmpdir(), 'baton-170-env-'));
    writeFileSync(join(config, 'runner.json'), JSON.stringify({ mask_env: ['BATON170_TEST_VENDOR'] }));
    try {
      // One home per probe: a probe run ends by removing its home.
      const { lines } = await probe(declaring({ skills_version: 3, courses: [{ id: 'create-pr', version: 1 }], agent_command: 'true' }), [], 'SIGTERM', { BATON_CONFIG: join(config, 'runner.json') });
      expect(lines.join('\n')).toContain('masking 1 more name by runner.json\'s mask_env: BATON170_TEST_VENDOR (R-BTN-144)');
      // A home with no configuration beyond the env: nothing is said, and the run is the same.
      const bare = await probe(declaring({ skills_version: 3, courses: [{ id: 'create-pr', version: 1 }], agent_command: 'true' }), [], 'SIGTERM', { BATON_CONFIG: join(config, 'absent-runner.json') });
      expect(bare.lines.join('\n')).not.toContain('mask_env');
    } finally {
      rmSync(config, { recursive: true, force: true });
    }
  }, 30_000);
  it('every heartbeat carries the CLI\'s pinning as profile.cli, beside the start line that says it (B-253)', async () => {
    const dir = declaring({ skills_version: 3, courses: [{ id: 'create-pr', version: 1 }], agent_command: 'true' });
    const { lines, seen } = await probe(dir);
    // What this checkout's own git says — computed independently of the runner — is what the
    // profile restates: the commit, the ref that names it (a branch, or the commit when
    // detached), and pinned false exactly on a branch. A CI checkout sits detached at its
    // merge commit; a developer's rides a branch: both must read true.
    const root = resolve(import.meta.dirname, '../..');
    const g = (...a: string[]) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' }).trim();
    const commit = g('rev-parse', 'HEAD');
    const branch = (() => { try { return g('symbolic-ref', '--short', '-q', 'HEAD'); } catch { return ''; } })();
    expect(seen.heartbeats[0].profile).toEqual({ cli: { commit, ref: branch || commit, pinned: !branch }, harness: 'snapshot-dependent' });
    // The start line names the commit, and a branch adds the owner's warning verbatim
    // (R-BTN-72); before the credential, so a refused start still says what the code is.
    expect(lines.join('\n')).toContain(`baton: cli at ${commit.slice(0, 10)}`);
    if (branch) expect(lines.join('\n')).toContain(`baton: running from branch ${branch} at ${commit} — not a pinned commit`);
  }, 30_000);

  it.each(['legacy launcher', 'reads_only'] as const)('S-BTN-468: advertises the host harness but not a course with %s', async (incompatible) => {
    const settings = { courses: [{ id: 'relay', version: 1 }], agent_command: 'opencode run prompt', host_harness: true };
    const off = await probe(declaring(settings), ['--harness', 'codex']);
    expect(off.seen.heartbeats[0].profile).toMatchObject({ harness: 'snapshot-dependent' });
    expect(off.lines.join('\n')).toContain('harness snapshot-dependent (working-tree hint: opencode)');
    expect(off.seen.heartbeats[0].courses).toHaveLength(1);
    const dir = declaring(settings);
    const base = join(dir, '.baton/courses/relay');
    mkdirSync(join(base, 'legs'));
    const readsOnly = incompatible === 'reads_only';
    writeFileSync(join(base, 'course.json'), JSON.stringify({ start: 'a', start_leg: 'go', end: ['b'], stations: { a: {}, b: {} }, legs: { go: { from: ['a'], to: 'b', ...(readsOnly ? { reads_only: true } : {}) } } }));
    writeFileSync(join(base, 'legs/go.mjs'), `// fixture\n${readsOnly ? HOST_HARNESS_MARKER + '\n' : ''}export async function run() {}\n`);
    const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { stdio: 'ignore' });
    git('add', '.baton');
    git('commit', '--no-gpg-sign', '-qm', incompatible);
    const on = await probe(dir, ['--harness', 'codex', '--host-harness']);
    expect(on.seen.heartbeats[0].profile).toMatchObject({ harness: 'codex' });
    expect(on.seen.heartbeats[0].courses).toEqual([]);
    expect(on.lines.join('\n')).toContain('harness codex (--host-harness)');
    expect(on.lines.join('\n')).toContain('not offering relay');
    expect(on.lines.join('\n')).toContain(readsOnly ? 'Codex cannot run reads_only legs' : 'need host-harness-compatible launchers');
  }, 30_000);
});


describe('hostMaskEnv — the host\'s own runner.json (B-170, R-BTN-144)', () => {
  it('names its mask_env once at start; a repository\'s .baton/ path and a file it cannot read are refused', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-170-hme-'));
    try {
      const lines: string[] = [];
      const config = join(dir, 'runner.json');
      writeFileSync(config, JSON.stringify({ mask_env: ['VENDOR_API_KEY', 'ANOTHER'] }));
      expect(hostMaskEnv((l) => lines.push(l), { BATON_CONFIG: config })).toEqual(['VENDOR_API_KEY', 'ANOTHER']);
      expect(lines.join('\n')).toContain("baton: masking 2 more names by runner.json's mask_env: VENDOR_API_KEY, ANOTHER (R-BTN-144)");
      writeFileSync(config, JSON.stringify({ origin: 'https://baton.test' }));
      expect(hostMaskEnv(() => {}, { BATON_CONFIG: config })).toEqual([]);
      expect(hostMaskEnv(() => {}, { BATON_CONFIG: join(dir, 'absent.json') })).toEqual([]);
      // Never a repository's own settings: a .baton/ path is refused, and so is a damaged file
      // that asks for masking by name — never silently masking nothing.
      expect(() => hostMaskEnv(() => {}, { BATON_CONFIG: '/srv/repo/.baton/runner.json' })).toThrow(/never a repository's/);
      writeFileSync(config, '{"mask_env": ["VENDOR_API_KEY",]}');
      expect(() => hostMaskEnv(() => {}, { BATON_CONFIG: config })).toThrow(/not JSON, so its mask_env cannot be read/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('declareCourses (rule 9)', () => {
  it('reads the spec’s baton.json courses[]', () => {
    const dir = home();
    writeFileSync(join(dir, '.baton', 'baton.json'), JSON.stringify({ baton_url: 'https://baton', courses: [{ id: 'relay', version: 7 }] }));
    expect(declareCourses(dir)).toEqual([{ course: 'relay', version: 7 }]);
    rmSync(dir, { recursive: true, force: true });
  });
  it('docs’ interim: a course key with skills_version, or the single directory beside scripts/data', () => {
    const named = home();
    writeFileSync(join(named, '.baton', 'baton.json'), JSON.stringify({ course: 'relay', skills_version: 3 }));
    expect(declareCourses(named)).toEqual([{ course: 'relay', version: 3 }]);
    rmSync(named, { recursive: true, force: true });
    const listed = home();
    mkdirSync(join(listed, 'scripts', 'data'), { recursive: true });
    writeFileSync(join(listed, 'scripts', 'data', 'baton.json'), JSON.stringify({ skills_version: 4 }));
    expect(declareCourses(listed)).toEqual([{ course: 'relay', version: 4 }]);
    rmSync(listed, { recursive: true, force: true });
  });
  it('refuses what it cannot name loudly', () => {
    const several = home();
    mkdirSync(join(several, '.baton', 'courses', 'other'), { recursive: true });
    writeFileSync(join(several, '.baton', 'courses', 'other', 'course.json'), '{}');
    // No baton.json naming the courses: the one-directory fallback cannot choose between them.
    expect(() => declareCourses(several)).toThrow(/2 courses/);
    // B-103: the several-directory refusal is the runner's to answer too — both are served, so
    // neither is refused once the home names them (below and `servedCourses`).
    writeFileSync(join(several, '.baton', 'baton.json'), JSON.stringify({ skills_version: 5, courses: [{ id: 'relay' }, { id: 'other' }] }));
    expect(declareCourses(several)).toEqual([{ course: 'relay', version: 5 }, { course: 'other', version: 5 }]);
    rmSync(several, { recursive: true, force: true });
    const noVersion = home(); // one course, no version anywhere
    expect(() => declareCourses(noVersion)).toThrow(/no course version/);
    rmSync(noVersion, { recursive: true, force: true });
    const empty = mkdtempSync(join(tmpdir(), 'baton-main-'));
    expect(() => declareCourses(empty)).toThrow(/no .baton\/courses/);
    rmSync(empty, { recursive: true, force: true });
  });
  it('B-103: a course entry naming no version runs at the version the home names — never a guess', () => {
    const interim = home();
    writeFileSync(join(interim, '.baton', 'baton.json'), JSON.stringify({ skills_version: 3, courses: [{ id: 'create-pr', version: 1 }, { id: 'create-spec' }] }));
    expect(declareCourses(interim)).toEqual([{ course: 'create-pr', version: 1 }, { course: 'create-spec', version: 3 }]);
    // Both without a version are served at skills_version too (the docs repository's shape).
    writeFileSync(join(interim, '.baton', 'baton.json'), JSON.stringify({ skills_version: 3, courses: [{ id: 'create-pr' }, { id: 'create-spec' }] }));
    expect(declareCourses(interim)).toEqual([{ course: 'create-pr', version: 3 }, { course: 'create-spec', version: 3 }]);
    rmSync(interim, { recursive: true, force: true });
    // No version anywhere: refused, naming the course — a wrong declaration silences rule 9.
    const bare = home();
    writeFileSync(join(bare, '.baton', 'baton.json'), JSON.stringify({ courses: [{ id: 'relay' }] }));
    expect(() => declareCourses(bare)).toThrow(/names no course version for relay/);
    rmSync(bare, { recursive: true, force: true });
    // A version that is not a number is still malformed.
    const malformed = home();
    writeFileSync(join(malformed, '.baton', 'baton.json'), JSON.stringify({ skills_version: 3, courses: [{ id: 'relay', version: 'three' }] }));
    expect(() => declareCourses(malformed)).toThrow(/must be \{id, version/);
    rmSync(malformed, { recursive: true, force: true });
  });
});

describe('envAuth (§6.4, R-BTN-13)', () => {
  it('the transition’s bearer token, with the runner secret once known', () => {
    const auth = envAuth({ BATON_TOKEN: 'tok-1' });
    expect(auth('POST', 'https://b.test/v1/runner/heartbeat', '', null)).toEqual({ Authorization: 'Bearer tok-1' });
    expect(auth('POST', 'https://b.test/v1/runner/heartbeat', '', 's3cret')).toEqual({ Authorization: 'Bearer tok-1', 'X-Runner-Secret': 's3cret' });
  });
  it('the IR_BATON_* spellings are gone (B-97): a runner handed only them has no credential', () => {
    for (const env of [{ IR_BATON_TOKEN: 'legacy' }, { IR_BATON_KEY: 'legacy' }, { IR_BATON_KEY_FILE: '/nonexistent/baton.key' }, { IR_BATON_KEY: 'legacy', BATON_TOKEN: '' }]) {
      expect(() => envAuth(env)).toThrow('no credential: BATON_KEY_FILE, BATON_KEY or BATON_TOKEN');
    }
    // The new name alone still serves, and the old one beside it changes nothing.
    expect(envAuth({ BATON_TOKEN: 'new', IR_BATON_TOKEN: 'legacy' })('POST', 'https://b.test/v1/runner/heartbeat', '', null)).toEqual({ Authorization: 'Bearer new' });
    expect(() => envAuth({})).toThrow('no credential: BATON_KEY_FILE, BATON_KEY or BATON_TOKEN');
  });
  it('a key file signs: ssh-keygen makes one, Baton’s verifier shape comes back', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-key-'));
    const file = join(dir, 'id_ed25519');
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', file], { stdio: 'ignore' });
    const auth = envAuth({ BATON_KEY_FILE: file });
    const headers = auth('POST', 'https://b.test/v1/runner/heartbeat', '{}', null);
    expect(headers['Content-Digest']).toMatch(/^sha-256=:/);
    expect(headers['Signature-Input']).toMatch(/tag="baton-request"/);
    expect(headers.Signature).toMatch(/^sig1=:/);
    expect(auth('POST', 'https://b.test/x', '{}', 's')).toHaveProperty('X-Runner-Secret', 's');
    rmSync(dir, { recursive: true, force: true });
  });
  it('an API key, in BATON_KEY or the key file, goes as a bearer with the secret (R-BTN-159)', () => {
    const key = `bak_${'a'.repeat(16)}_${'b'.repeat(64)}`;
    const fromEnv = envAuth({ BATON_KEY: key }, () => { throw new Error('an API key is never written out as an SSH key'); });
    expect(fromEnv('POST', 'https://b.test/v1/runner/heartbeat', '{}', 's')).toEqual({ Authorization: `Bearer ${key}`, 'X-Runner-Secret': 's' });
    const dir = mkdtempSync(join(tmpdir(), 'baton-key-'));
    const file = join(dir, 'runner.key');
    writeFileSync(file, `${key}\n`);
    expect(envAuth({ BATON_KEY_FILE: file })('POST', 'https://b.test/v1/runner/heartbeat', '{}', null)).toEqual({ Authorization: `Bearer ${key}` });
    rmSync(dir, { recursive: true, force: true });
  });
  it('no credential at all is an error, never a silent anonymous call', () => {
    expect(() => envAuth({})).toThrow(/no credential/);
  });
});

describe('the runner secret and the bounded fetch', () => {
  it('freshSecret is R-BTN-14’s 256-bit random, hex', () => {
    expect(freshSecret()).toMatch(/^[0-9a-f]{64}$/);
    expect(freshSecret()).not.toBe(freshSecret());
  });
  it('fetchMain swallows a failing fetch — the bound is ensureSha’s release', () => {
    const lines: string[] = [];
    expect(() => fetchMain('/nonexistent-checkout', (l) => lines.push(l))).not.toThrow();
    expect(lines.join('\n')).toMatch(/fetch failed/);
  });
});

describe('withTimestamps (verbose logging)', () => {
  it('prefixes every line with one ISO 8601 instant, whatever the line', () => {
    const lines: string[] = [];
    const log = withTimestamps((l) => lines.push(l));
    log('baton: claimed baton:B-9 at filed, queued leg implement');
    log('two\nlines');
    expect(lines[0]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z baton: claimed baton:B-9 at filed, queued leg implement$/);
    expect(lines[1]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z two\nlines$/);
  });
});

describe('drainLines (the leg stream forwarder)', () => {
  it('emits whole lines whatever the chunking, flushes the tail, drops empties', async () => {
    const { PassThrough } = await import('node:stream');
    const stream = new PassThrough();
    const lines: string[] = [];
    drainLines(stream, (l) => lines.push(l));
    stream.write('working on B-9');           // no newline yet — waits
    stream.write(' line one\nline two');       // completes one, starts another
    stream.write('\n\n');                     // an empty line drops
    stream.end('the tail without a newline');  // flushed at the end
    await new Promise((r) => stream.on('end', r));
    expect(lines).toEqual(['working on B-9 line one', 'line two', 'the tail without a newline']);
  });
});

describe('the first beat (B-93, S-BTN-159: a runner start says what it does, and nothing else)', () => {
  /** A session's start: no runner yet, the first attempt's beat registering one. Its state lives
   * in this process's memory — a handful of fields, one heartbeat registers them — and its state
   * file and spool are its own, under a fresh temp directory. */
  const runFresh = (api: BatonApi, log: (l: string) => void): Runner => {
    const home = join(mkdtempSync(join(tmpdir(), 'baton-fb-')), 'home');
    mkdirSync(home);
    const r = new Runner({ api, home, repository: 'docs', hostname: 'vm-a', harness: 'opencode', session: 'fresh',
      courses: [{ course: 'create-pr', version: 1 }], stateFile: join(home, 'fresh.json'), beatEvery: 60_000, log });
    return r;
  };

  /** B-86's grant, as a granted machine's answer carries it (S-BTN-41): the beat that declares
   *  `[]` asks with nothing and is still answered with what the key may declare, so its
   *  declaration settles and the claim that follows needs no second beat. `every` is the seed
   *  key's answer (no `grant` at all), the case the settle line is about. */
  const GRANT = { grant: { capabilities: ['agent-venue', 'create-pr', 'drivable-browser', 'llm-call'] } };
  /** B-86's declaration line, said once when a runner's first answered beat settles it. */
  const DECLARED = "baton: declaring agent-venue, create-pr, drivable-browser, llm-call — the grant's capabilities, no --capabilities given";

  /** A Baton that answers every call as the first beat's ordering makes it: the heartbeat
   *  registers the runner before the single claim attempt. `refuseWith`
   *  sets what the claim attempt throws — counting each throw, so a case can tell the refusal
   *  was reached — or null for none. The heartbeat answers after a turn of the event loop, as a
   *  round trip does: what the quiet start guards is that nothing is asked of Baton while it is
   *  still out. */
  const registeringApi = (grant: Record<string, unknown> = GRANT, order: string[] = []) => {
    const calls = { heartbeats: 0, recommendations: 0, claims: 0 };
    let registered = false;
    let refuse: (() => Error) | null = null;
    const api = {
      setSecret: () => {},
      // `sent` is the list this beat carried, as B-86's `rewriteSettings` records it server-side
      // (S-BTN-41's `recording`): the runner reads its own list back to know it is current, so a
      // beat answered `sent: []` whose grant settles a declaration forces one more beat.
      heartbeat: async (body: Record<string, unknown>) => {
        order.push('heartbeat:start');
        await new Promise((r) => setTimeout(r, 5));
        const register = !registered; // the answer that creates the runner, as Baton's does
        calls.heartbeats++; registered = true;
        await new Promise((r) => setTimeout(r, 5));
        if (register) order.push('heartbeat:registered');
        order.push('heartbeat:answer');
        return { runner_id: 7, incarnation: 1, messages: [], sent: body.capabilities ?? [], ...grant };
      },
      recommendations: async () => { calls.recommendations++; throw new Error('automatic polling must not read recommendations'); },
      claim: async () => {
        order.push(`claim(registered:${registered})`);
        calls.claims++;
        if (refuse) throw refuse();
        if (!registered) throw new BatonRefusal('unauthenticated', undefined, 'no runner holds this secret', 401);
        throw new BatonRefusal('no-eligible-ticket', undefined, 'nothing to claim', 409);
      },
    } as unknown as BatonApi;
    return { api, calls, refuseWith: (f: (() => Error) | null) => { refuse = f; } };
  };

  it('the registration beat’s refusal is not logged: a quiet start says nothing', async () => {
    const lines: string[] = [];
    const { api, calls, refuseWith } = registeringApi();
    // The claim attempt about to be refused — so an empty `lines` is the refusal swallowed, not
    // the claim attempt skipped: a change that never asks it leaves `refused` 0 and fails here.
    let refused = 0;
    refuseWith(() => { refused++; return new BatonRefusal('unauthenticated', undefined, 'no runner holds this secret', 401); });
    const r = runFresh(api, (l) => lines.push(l));
    expect(await r.runOnce()).toBeNull(); // nothing claimable, on a session whose first beat registered it
    // Two beats, as B-86's grant-driven declaration spends them (#104): the first declares nothing
    // — the registration has no list to widen — and is answered the grant; the declaration then
    // differs from what the server holds (`sent: []`), so one more beat carries it before the
    // claim, which is what `rewriteSettings` records. The claim is the single attempt whose refusal is handled here.
    expect(calls).toEqual({ heartbeats: 2, recommendations: 0, claims: 1 });
    expect(refused).toBe(1);
    // The one line such a start says: what it declares, from the grant. Nothing else — not
    // `no claim (no runner holds this secret)` on every start.
    expect(lines).toEqual(["baton: declaring agent-venue, create-pr, drivable-browser, llm-call — the grant's capabilities, no --capabilities given"]);
    r.stop();
  });

  it('a settled runner’s forced beat does not make the refusal a stray: it is logged (round 4, 4-r1-2)', async () => {
    const lines: string[] = [];
    // Registered already, its declaration settled, but the server has not recorded it (`sent:
    // null`), so the settle loop forces one beat — and that beat is not a registration's. The
    // refusal that follows is news: the pin for `beating = !registered`, which a revert to the
    // unconditional `beating = true` would swallow as a stray.
    const { api, calls, refuseWith } = registeringApi();
    refuseWith(() => new BatonRefusal('unauthenticated', undefined, 'no runner holds this secret', 401));
    const r = runFresh(api, (l) => lines.push(l));
    (r as unknown as { state: StateFile }).state.set({ runner_id: 7, declared: ['agent-venue'] });
    expect(await r.runOnce()).toBeNull();
    expect(calls.heartbeats).toBeGreaterThanOrEqual(1);
    expect(lines.some((l) => l.includes('no claim (no runner holds this secret)'))).toBe(true);
    r.stop();
  });

  it('a seed key’s start says the grant settle line once, and still nothing of the refusal', async () => {
    const lines: string[] = [];
    // A seed key's answer: no `grant` at all, so the declaration stays unsettled, the settle line
    // is said once (#104's finding 6) and each attempt asks again. That line is the one thing a
    // start on such a key says; the registration's own refusal is not among its noise.
    const { api, calls, refuseWith } = registeringApi({});
    refuseWith(() => new BatonRefusal('unauthenticated', undefined, 'no runner holds this secret', 401));
    const r = runFresh(api, (l) => lines.push(l));
    expect(await r.runOnce()).toBeNull();
    // The boot beat declares nothing and is answered no grant; it is itself the beat that
    // registers the runner in `registeringApi`; the settle beat it forces is answered no grant
    // again — then the single claim is refused.
    expect(calls).toEqual({ heartbeats: 2, recommendations: 0, claims: 1 });
    expect(lines).toEqual(['baton: the heartbeat answered no grant — the declaration stays unsettled and the next beat asks again (a seed key is granted nothing; a machine key is granted by its owner)']);
    r.stop();
  });

  it('a slow boot beat is waited for: nothing is asked before it answers, so nothing is logged', async () => {
    const lines: string[] = [];
    // What Baton saw, call by call, and whether a runner existed when the claim attempt left. A
    // grant-less Baton is the state a fresh credential starts in, and it is also B-86's "no grant
    // yet" answer, which forces no extra beat — but its register beat is still a round trip, and
    // this one is slow (a further 40 ms), so a claim attempt sent beside it would reach Baton
    // first if nothing waited for the answer.
    const order: string[] = [];
    const { api, calls, refuseWith } = registeringApi({}, order);
    let refused = 0;
    refuseWith(() => { refused++; return new BatonRefusal('unauthenticated', undefined, 'no runner holds this secret', 401); });
    const heart = api.heartbeat;
    (api as unknown as { heartbeat: (b: unknown) => Promise<unknown> }).heartbeat = async (body: unknown) => {
      await new Promise((res) => setTimeout(res, 40));
      return heart(body as never);
    };

    const r = runFresh(api, (l) => lines.push(l));
    r.start(); // the sidecar's boot beat, not awaited — as `work()` starts it
    expect(await r.runOnce()).toBeNull();
    // The claim attempt went out to a runner whose secret Baton already held, never beside a beat
    // still out — the race whose refusal (`no runner holds this secret`, the line this ticket
    // removes) `stray` would otherwise swallow into a quiet log. `refused` proves the
    // claim attempt really was asked, so the quiet below is the refusal handled and not skipped.
    expect(order.filter((e) => e.startsWith('claim(')), order.join(' → ')).toEqual(['claim(registered:true)']);
    expect(order.indexOf('claim(registered:true)'), order.join(' → ')).toBeGreaterThan(order.indexOf('heartbeat:answer'));
    expect(refused).toBe(1);
    // The one line such a start says: the grant is unsettled, said once.
    expect(lines).toEqual(['baton: the heartbeat answered no grant — the declaration stays unsettled and the next beat asks again (a seed key is granted nothing; a machine key is granted by its owner)']);
    // Two beats is what this attempt spends (B-86's settle beat included); the case is the order,
    // not the count.
    expect(calls.recommendations).toBe(0);
    expect(calls.claims).toBe(1);
    r.stop();
  });

  it('a beat in flight before an attempt is finished first: the claim attempt follows its answer', async () => {
    // B-86 settles the declaration before the first claim, so on a fresh session a forced beat
    // always stands between an in-flight boot beat and the claim attempt — which is why the boot
    // case above cannot lose the race below. This is the shape that can: a registered runner whose
    // declaration is already settled (`sent` current), and a beat still out when the attempt
    // begins. Without `await this.waitForBeat()` the claim attempt leaves beside that beat and
    // Baton's `no runner holds this secret` — the line this ticket removes — is swallowed by
    // `stray`, so nothing in the log would show the race had come back.
    const lines: string[] = [];
    const order: string[] = [];
    const register = registeringApi({}, order);
    register.refuseWith(() => new BatonRefusal('unauthenticated', undefined, 'no runner holds this secret', 401));
    const { api, calls } = register;
    const heart = api.heartbeat;
    // The beat answers every call as a registered runner's — it names the runner on the first
    // beat, so the case does not depend on which beat the state check sees.
    (api as unknown as { heartbeat: (b: unknown) => Promise<unknown> }).heartbeat = async (body: unknown) => {
      await new Promise((res) => setTimeout(res, 40));
      return heart(body as never);
    };
    const r = runFresh(api, (l) => lines.push(l));
    // A runner the state names, its declaration settled as a previous beat left it, so runOnce has
    // no reason to beat of its own.
    const live = r as unknown as { state: StateFile; sidecar: { sent: string[] } };
    live.state.set({ runner_id: 7, declared: [] });
    live.sidecar.sent = [];

    const beat = (r as unknown as { tick(): Promise<void> }).tick(); // in flight, not awaited
    expect(await r.runOnce()).toBeNull();
    await beat;
    // The claim attempt went to Baton only after that beat answered.
    expect(order.filter((e) => e.startsWith('claim(')), order.join(' → ')).toEqual(['claim(registered:true)']);
    expect(order.indexOf('claim(registered:true)'), order.join(' → ')).toBeGreaterThan(order.indexOf('heartbeat:answer'));
    expect(calls.recommendations).toBe(0);
    r.stop();
  });

  it('only that refusal goes quiet: the other unauthenticated answers still name themselves', async () => {
    const lines: string[] = [];
    // The claim attempt's answer, set per case below.
    let answer: Error | null = null;
    const rejecting = (message: string) => new BatonRefusal('unauthenticated', undefined, message, 401);
    // `authRunner`'s same code for a replayed nonce (core/runnerApi.ts), the message to tell apart.
    const replayed = 'this nonce was already used: a replayed request';
    const api = {
      setSecret: () => {},
      heartbeat: async (body: Record<string, unknown>) => ({ runner_id: 7, incarnation: 1, messages: [], sent: body.capabilities ?? [], ...GRANT }),
      recommendations: async () => { throw new Error('unexpected recommendations'); },
      claim: async () => {
        if (answer) throw answer;
        throw new BatonRefusal('no-eligible-ticket', undefined, 'nothing to claim', 409);
      },
    } as unknown as BatonApi;
    // A runner the state names already: the registration's own exemption does not reach it.
    const r = runFresh(api, (l) => lines.push(l));
    (r as unknown as { state: StateFile }).state.set({ runner_id: 7 });
    answer = rejecting(replayed);
    await r.runOnce();
    // B-86's once-per-declaration line first (an unsettled runner's first answered beat), then
    // the refusal, which names itself.
    expect(lines).toEqual([DECLARED, `baton: no claim (${replayed})`]);
    // On a registration attempt too: only the ticket's own refusal is the stray, never the code.
    lines.length = 0;
    const fresh = runFresh(api, (l) => lines.push(l));
    await fresh.runOnce();
    expect(lines).toEqual([DECLARED, `baton: no claim (${replayed})`]);
    // And the ticket's refusal, on that same registration attempt, is the one that goes quiet.
    lines.length = 0;
    answer = rejecting('no runner holds this secret');
    const quiet = runFresh(api, (l) => lines.push(l));
    await quiet.runOnce();
    // The declaration line only — the refusal itself is not logged.
    expect(lines).toEqual([DECLARED]);
    r.stop();
    fresh.stop();
    quiet.stop();
  });

  it('a registered runner still logs the refusal its gates give', async () => {
    const lines: string[] = [];
    const asked: (string | null)[] = [];
    let refuseGates = false;
    const protocols: unknown[] = [];
    const api = {
      setSecret: () => {},
      heartbeat: async (body: Record<string, unknown>) => {
        protocols.push(body.protocol);
        return { runner_id: 7, incarnation: 1, messages: [], sent: body.capabilities ?? [], ...GRANT };
      },
      recommendations: async () => { throw new Error('unexpected recommendations'); },
      claim: async (body: { ticket_id?: string }) => {
        asked.push(body.ticket_id ?? null);
        if (refuseGates) throw new BatonRefusal('not-eligible', undefined, 'every gate refused this runner', 403);
        throw new BatonRefusal('no-eligible-ticket', undefined, 'nothing to claim', 409);
      },
    } as unknown as BatonApi;
    const r = runFresh(api, (l) => lines.push(l));
    // A runner its state names already (a session resumed, or a beat before this attempt).
    (r as unknown as { state: StateFile }).state.set({ runner_id: 7 });
    await r.runOnce();
    expect(protocols.length).toBeGreaterThan(0);
    for (const protocol of protocols) expect(protocol).toEqual({ leg_kinds: ['runner'], output_schemas: Object.keys(STD) });
    expect(asked).toEqual([null]); // the server chooses in the claim transaction
    expect(lines).toEqual([DECLARED, 'baton: idle — no-eligible-ticket: nothing to claim']);
    refuseGates = true;
    lines.length = 0;
    await r.runOnce();
    expect(lines).toEqual(['baton: idle — not-eligible: every gate refused this runner']);
    r.stop();
  });
});

describe('draining (SIGTERM\'s graceful path, 2026-10-24)', () => {
  const fakeApi = (claim: unknown) => ({
    setSecret: () => {},
    heartbeat: async () => ({ runner_id: 1, incarnation: 1, messages: [] }),
    recommendations: async () => ({ recommendations: [] }),
    claim,
  }) as unknown as BatonApi;

  it('an idle runner ends its loop within a beat of drain(), claiming nothing after', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-drain-'));
    let claims = 0;
    const api = fakeApi(async () => { claims++; throw new BatonRefusal('no-eligible-ticket', undefined, 'none', 400); });
    const lines: string[] = [];
    const r = new Runner({ api, home: dir, repository: 'docs', hostname: 'vm-a', harness: 'opencode', session: 'drain',
      courses: [{ course: 'create-pr', version: 1 }], stateFile: join(dir, 's.json'), beatEvery: 60, log: (l) => lines.push(l) });
    const done = r.work();
    await new Promise((res) => setTimeout(res, 150)); // it claims (refused), then idles
    const claimsBefore = claims;
    r.drain('test');
    await Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error('work() did not end after drain')), 2000))]);
    expect(claims).toBe(claimsBefore); // nothing claimed between the drain and the exit
    expect(lines.join('\n')).toContain('draining (test)');
    r.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('a runner drained before work() starts claims nothing at all', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-drain-'));
    let claims = 0;
    const api = fakeApi(async () => { claims++; throw new BatonRefusal('no-eligible-ticket', undefined, 'none', 400); });
    const r = new Runner({ api, home: dir, repository: 'docs', hostname: 'vm-a', harness: 'opencode', session: 'drain2',
      courses: [{ course: 'create-pr', version: 1 }], stateFile: join(dir, 's.json'), beatEvery: 60, log: () => {} });
    r.drain('before');
    await r.work();
    expect(claims).toBe(0);
    r.stop();
    rmSync(dir, { recursive: true, force: true });
  });
});

// S-BTN-200 (R-BTN-72): a leg's end is its whole process group's end, whatever ended the leg.
// The lost lease's group kill (R-BTN-24) is half the rule; 2026-11-04's session showed the other
// half missing — a wrapper that exited on its own left its group's leftovers running (eight flock
// holders and orphaned model replays, each burning past its leg), so the runner now kills the
// group at the wrapper's exit too.
describe('S-BTN-200 a leg that ends reaps its process group (R-BTN-72)', () => {
  it('a leg that finishes normally kills the processes its agent left behind', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-reap-'));
    mkdirSync(join(dir, 'scratch'), { recursive: true });
    const lines: string[] = [];
    const api = {
      setSecret: () => {},
      heartbeat: async () => ({ runner_id: 1, incarnation: 1, messages: [] }),
      recommendations: async () => ({ recommendations: [] }),
      claim: async () => { throw new BatonRefusal('no-eligible-ticket', undefined, 'none', 400); },
    } as unknown as BatonApi;
    const r = new Runner({ api, home: dir, repository: 'docs', hostname: 'vm-a', harness: 'opencode', session: 'reap',
      courses: [], stateFile: join(dir, 's.json'), beatEvery: 60_000, log: (l) => lines.push(l) });
    // The state sidecar the loop would own, as the fixtures above hand it over.
    const state: Record<string, unknown> = { runner_id: 1, claim: null };
    (r as unknown as { state: unknown }).state = { get: () => state, set: () => {}, spool: join(dir, 'spool.jsonl') };
    const claim = (r as unknown as { makeRun(path: string): ClaimRun }).makeRun(dir);
    (claim as unknown as { inflight: unknown }).inflight = { claimId: 1, ticket: 'baton:B-x', child: null };
    // A leg that finishes cleanly while leaving a process behind on purpose — a held lock, a
    // background check: a child of the wrapper, in its process group, that never exits alone.
    const stray = join(dir, 'stray.pid');
    const script = join(dir, 'leg.mjs');
    writeFileSync(script, `import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
export async function run(ctx) {
  const child = spawn('sleep', ['30'], { stdio: 'ignore' });
  writeFileSync(${JSON.stringify(stray)}, String(child.pid));
  return { echoed: ctx.leg };
}
`);
    const leg = (claim as unknown as { runLeg(course: { scripts: Map<string, string> }, leg: string, ctx: Record<string, unknown>, scratch: string): Promise<{ kind: string; result: unknown }> });
    const out = await leg.runLeg({ scripts: new Map([['implement', script]]) }, 'implement', { leg: 'implement' }, join(dir, 'scratch'));
    expect(out).toEqual({ kind: 'ok', result: { echoed: 'implement' } });
    const pid = Number(readFileSync(stray, 'utf8'));
    let alive = 'alive';
    for (let i = 0; i < 100 && alive === 'alive'; i++) {
      try { process.kill(pid, 0); } catch { alive = 'gone'; }
      if (alive === 'alive') await new Promise((res) => setTimeout(res, 20));
    }
    expect(alive).toBe('gone'); // the wrapper exited on its own; the group died with the leg
    rmSync(dir, { recursive: true, force: true });
  });
});

// B-170 (R-BTN-144 class 7): the runner's own half of the masking — which environment a leg's
// set is computed from, the sink its `run` stderr goes through, the release at the call's end and
// at a lost lease, and the failure texts a leg leaves in the runner's log after its stream closed.
// The pure half (names, values, the sink's line algebra) is in runner-mask.test.ts; S-BTN-119's
// masking guarantee ('tokens and key blocks printed … all masked') is what these exercise at the
// wiring, through the real wrapper and executor the runner runs them with.
describe('a leg\'s output leaves the runner masked (B-170, R-BTN-144 class 7)', () => {
  /** The environment the tests pin: a provider-shaped key under a name that says so, and a
   *  vendor's credential a `runner.json` `mask_env` list alone names. */
  const KEY = 'sk-ant-api03-AbCdEfGhIjKlMn';
  const VENDOR = 'vendor-credential-9f2c71';
  const ENV_NAMES = ['BATON170_TEST_API_KEY', 'BATON170_TEST_VENDOR'];

  /** A Runner over a temp home with the state sidecar stubbed out, as the fixtures above hand
   *  it over, running legs through the real builtin executor and wrapper. */
  const maskRunner = (lines: string[], state: Record<string, unknown>, beatEvery = 60_000,
    maskEnv = ['BATON170_TEST_VENDOR']): { r: ClaimRun; home: string } => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-170-sink-'));
    mkdirSync(join(dir, 'scratch'), { recursive: true });
    const api = {
      setSecret: () => {},
      heartbeat: async () => ({ runner_id: 1, incarnation: 1, messages: [] }),
      recommendations: async () => ({ recommendations: [] }),
      claim: async () => { throw new BatonRefusal('no-eligible-ticket', undefined, 'none', 400); },
    } as unknown as BatonApi;
    const r = new Runner({ api, home: dir, repository: 'docs', hostname: 'vm-a', harness: 'opencode', session: 'b170-sink',
      courses: [], stateFile: join(dir, 's.json'), beatEvery, log: (l) => lines.push(l), verbose: true, maskEnv });
    (r as unknown as { state: unknown }).state = { get: () => state, set: () => {}, spool: join(dir, 'spool.jsonl') };
    const claim = (r as unknown as { makeRun(path: string): ClaimRun }).makeRun(dir);
    (claim as unknown as { inflight: unknown }).inflight = { claimId: 1, ticket: 'baton:B-x', child: null };
    return { r: claim, home: dir };
  };
  const legOf = (r: ClaimRun) => (r as unknown as { runLeg(course: { scripts: Map<string, string>; scratch?: string }, leg: string, ctx: Record<string, unknown>, scratch: string): Promise<{ kind: string; result?: unknown; error?: string }> });

  it('S-BTN-386: builtin omits the trusted push URL, and masks named routes and rotating tokens', async () => {
    const lines: string[] = [];
    const { r, home } = maskRunner(lines, { runner_id: 1, claim: null }, undefined, ['BATON_GITHUB_API_URL']);
    const file = join(home, 'forge-token');
    const script = join(home, 'rotate.mjs');
    writeFileSync(file, 'reader-initial\n');
    vi.stubEnv('BATON_GITHUB_API_URL', 'https://gate.example/api/v3');
    vi.stubEnv('BATON_GITHUB_TOKEN_FILE', file);
    vi.stubEnv('BATON_GITHUB_GIT_URL', 'https://git-gate.example');
    vi.stubEnv('BATON_TRUSTED_PUSH_URL', 'https://trusted-push.example');
    try {
      writeFileSync(script, `import { readFileSync, writeFileSync, renameSync } from 'node:fs';
export function run() {
  if ('BATON_TRUSTED_PUSH_URL' in process.env) throw new Error('inherited trusted push URL');
  const file = ${JSON.stringify(file)};
  if (process.env.BATON_GITHUB_API_URL !== 'https://gate.example/api/v3' ||
      process.env.BATON_GITHUB_TOKEN_FILE !== file || process.env.BATON_GITHUB_GIT_URL !== 'https://git-gate.example') {
    throw new Error('missing builtin forge route');
  }
  process.stderr.write('route: ' + process.env.BATON_GITHUB_API_URL + '\\n');
  process.stderr.write('first: ' + readFileSync(file, 'utf8'));
  writeFileSync(file + '.new', 'reader-rotated\\n');
  renameSync(file + '.new', file);
  process.stderr.write('second: ' + readFileSync(file, 'utf8'));
  return { done: true };
}`);
      const out = await legOf(r).runLeg({ scripts: new Map([['implement', script]]) }, 'implement', { leg: 'implement' }, join(home, 'scratch'));
      expect(out).toEqual({ kind: 'ok', result: { done: true } });
      const log = lines.join('\n');
      expect(log).toContain('route: ***');
      expect(log).not.toContain('https://gate.example/api/v3');
      expect(log).toContain('first: ***');
      expect(log).toContain('second: ***');
      expect(log).not.toMatch(/reader-(initial|rotated)/);
    } finally {
      vi.unstubAllEnvs();
      await r.stopSession('test complete');
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('the leg\'s stderr goes through the class 7 sink: whole, split and mask_env values, a bearer token, and a held tail the call\'s end releases', async () => {
    const saved = ENV_NAMES.map((n) => [n, process.env[n]] as const);
    process.env.BATON170_TEST_API_KEY = KEY;
    process.env.BATON170_TEST_VENDOR = VENDOR;
    const lines: string[] = [];
    const state: Record<string, unknown> = { runner_id: 1, claim: null };
    const { r, home } = maskRunner(lines, state);
    try {
      // A leg that prints its credential every way a leaking one does: whole, split across a
      // line break (the wrap), a mask_env name's value, a bearer token, and a trailing partial
      // the stream's last write never completed — read from the environment it was given.
      const script = join(home, 'leak.mjs');
      writeFileSync(script, `export async function run() {
  if (process.env.BATON_LEG_MASK_ENV !== '["BATON170_TEST_VENDOR"]') throw new Error('missing leg masking policy');
  const key = process.env.BATON170_TEST_API_KEY;
  process.stderr.write('whole key: ' + key + '\\n');
  process.stderr.write('split: ' + key.slice(0, 14) + '\\n' + key.slice(14) + '\\n');
  process.stderr.write('vendor: ' + process.env.BATON170_TEST_VENDOR + '\\n');
  process.stderr.write('token: brt_abc123XYZ\\n');
  process.stderr.write('tail: ' + key.slice(0, 10));
  return { done: true };
}
`);
      const out = await legOf(r).runLeg({ scripts: new Map([['implement', script]]) }, 'implement', { leg: 'implement' }, join(home, 'scratch'));
      expect(out).toEqual({ kind: 'ok', result: { done: true } });
      const said = lines.join('\n');
      // Not one byte of any literal the set holds is in the log — not the whole values, not
      // either half of the split, not the vendor's, not the token's, not the held tail's.
      for (const secret of [KEY, KEY.slice(0, 14), KEY.slice(14), VENDOR, 'brt_abc123XYZ', KEY.slice(0, 10)]) expect(said, said).not.toContain(secret);
      expect(said).toContain('whole key: ***');
      // The split line's head leaves with its line; the completing half leaves as *** on the
      // next — never either half of the key (the not.toContain assertions above).
      expect(said).toContain('split: ');
      expect(said).toContain('vendor: ***');
      expect(said).toContain('token: ***');
      // The trailing partial the stream ended on leaves masked, at the call's release.
      expect(said).toContain('tail: ');
    } finally {
      for (const [n, v] of saved) {
        if (v === undefined) delete process.env[n];
        else process.env[n] = v;
      }
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);

  it('S-BTN-119: a host value that starts with the last bytes of the leg\'s secrets does not cut them — each still leaves whole as ***', async () => {
    // The flaky failures of 2026-11-22 (B-249, B-244, B-239): `npm test` ran inside a leg, so
    // the tests' runner spread an environment holding the host's own secrets; one that began with
    // the vendor value's last byte (`1`) or the key's (`n`) made the sink's hold cut inside the
    // printed literal, and its head reached the log in clear. Pinned here, not left to the host.
    const names = [...ENV_NAMES, 'BATON170_TEST_ONE_TOKEN', 'BATON170_TEST_N_TOKEN'];
    const saved = names.map((n) => [n, process.env[n]] as const);
    process.env.BATON170_TEST_API_KEY = KEY;
    process.env.BATON170_TEST_VENDOR = VENDOR;
    process.env.BATON170_TEST_ONE_TOKEN = `${VENDOR.slice(-1)}abcdef0123456`;
    process.env.BATON170_TEST_N_TOKEN = `${KEY.slice(-1)}ZZZZZZZZ0123`;
    const lines: string[] = [];
    const { r, home } = maskRunner(lines, { runner_id: 1, claim: null });
    try {
      const script = join(home, 'leak.mjs');
      writeFileSync(script, `export async function run() {
  process.stderr.write('whole key: ' + process.env.BATON170_TEST_API_KEY + '\\n');
  process.stderr.write('vendor: ' + process.env.BATON170_TEST_VENDOR + '\\n');
  process.stderr.write('token: brt_abc123XYZ\\n');
  return { done: true };
}
`);
      const out = await legOf(r).runLeg({ scripts: new Map([['implement', script]]) }, 'implement', { leg: 'implement' }, join(home, 'scratch'));
      expect(out).toEqual({ kind: 'ok', result: { done: true } });
      const said = lines.join('\n');
      for (const secret of [KEY.slice(0, 14), KEY.slice(14, -1), VENDOR.slice(0, -1)]) expect(said, said).not.toContain(secret);
      expect(said).toContain('whole key: ***');
      expect(said).toContain('vendor: ***');
      expect(said).toContain('token: ***');
    } finally {
      for (const [n, v] of saved) {
        if (v === undefined) delete process.env[n];
        else process.env[n] = v;
      }
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);

  it('S-BTN-119: a drained call masks with the set bound as the call starts, whatever the slot holds when its lines arrive', async () => {
    const saved = ENV_NAMES.map((n) => [n, process.env[n]] as const);
    process.env.BATON170_TEST_API_KEY = KEY;
    process.env.BATON170_TEST_VENDOR = VENDOR;
    const lines: string[] = [];
    const { r, home } = maskRunner(lines, { runner_id: 1, claim: null });
    try {
      const quiet = join(home, 'quiet.mjs');
      writeFileSync(quiet, 'export async function run() { return { done: true }; }\n');
      expect(await legOf(r).runLeg({ scripts: new Map([['implement', quiet]]) }, 'implement', { leg: 'implement' }, join(home, 'scratch'))).toEqual({ kind: 'ok', result: { done: true } });
      // The handoff starts, then waits; its slot's set is replaced before its line arrives (the
      // next leg's assignment, or another slot's read through `cur`) — the line must not care.
      const started = join(home, 'started');
      const go = join(home, 'go');
      const noisy = join(home, 'noisy.mjs');
      writeFileSync(noisy, `import { existsSync, writeFileSync } from 'node:fs';
export async function handoff() {
  writeFileSync(${JSON.stringify(started)}, 'here');
  while (!existsSync(${JSON.stringify(go)})) await new Promise((res) => setTimeout(res, 10));
  process.stderr.write('handoff drain: ' + process.env.BATON170_TEST_VENDOR + '\\n');
  return 'https://example.test/noisy';
}
`);
      const handoff = (r as unknown as { callHandoff(script: string, ctx: Record<string, unknown>): Promise<string | null> }).callHandoff(noisy, { leg: 'implement' });
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline && !existsSync(started)) await new Promise((res) => setTimeout(res, 10));
      expect(existsSync(started)).toBe(true);
      (r as unknown as { legSecrets: readonly string[] }).legSecrets = [];
      writeFileSync(go, 'go');
      expect(await handoff).toBe('https://example.test/noisy');
      const said = lines.join('\n');
      expect(said).not.toContain(VENDOR);
      expect(said).toContain('handoff drain: ***');
    } finally {
      for (const [n, v] of saved) {
        if (v === undefined) delete process.env[n];
        else process.env[n] = v;
      }
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);

  it('S-BTN-119: failures and the verbose wrapper drain leave masked, even with CRLF framing', async () => {
    const names = [...ENV_NAMES, 'BATON170_TEST_LF_TOKEN', 'BATON170_TEST_CRLF_TOKEN'];
    const saved = names.map((n) => [n, process.env[n]] as const);
    const lf = 'wrapper-lf-example';
    const crlf = 'wrapper-crlf-example';
    process.env.BATON170_TEST_API_KEY = KEY;
    process.env.BATON170_TEST_VENDOR = `${VENDOR}\r`;
    process.env.BATON170_TEST_LF_TOKEN = `${lf}\n`;
    process.env.BATON170_TEST_CRLF_TOKEN = `${crlf}\r\n`;
    const lines: string[] = [];
    const state: Record<string, unknown> = { runner_id: 1, claim: null };
    const { r, home } = maskRunner(lines, state);
    try {
      // The leg crashes quoting the key — the provider-auth shape the wrapper hands back.
      const script = join(home, 'crash.mjs');
      writeFileSync(script, `export async function run() { throw new Error('provider auth failed with ' + process.env.BATON170_TEST_API_KEY); }
export async function close() { throw new Error('close saw ' + process.env.BATON170_TEST_API_KEY); }
export async function handoff() { return 'https://example.test/handoff'; }
`);
      const leg = legOf(r);
      const out = await leg.runLeg({ scripts: new Map([['implement', script]]) }, 'implement', { leg: 'implement' }, join(home, 'scratch'));
      expect(out.kind).toBe('crashed');
      // The error is masked where the set lives, before the log that quotes it (round 1, finding 3).
      expect(out.error).toContain('***');
      expect(out.error).not.toContain(KEY);
      // The close's failures — three attempts, each quoting the leg's key in its thrown text.
      const close = (r as unknown as { callClose(script: string, ctx: Record<string, unknown>, result: unknown): Promise<string | null | undefined> });
      expect(await close.callClose(script, { leg: 'implement' }, { done: true })).toBeUndefined();
      // The handoff's drain, under --verbose, for a call whose stderr is not the leg's sink.
      const handoff = (r as unknown as { callHandoff(script: string, ctx: Record<string, unknown>): Promise<string | null> });
      const noisy = join(home, 'noisy.mjs');
      writeFileSync(noisy, `export async function handoff() {
  process.stderr.write('normal diagnostic\\r\\nhandoff drain: ' + process.env.BATON170_TEST_VENDOR + '\\n' +
    'LF drain: ' + process.env.BATON170_TEST_LF_TOKEN + 'CRLF drain: ' + process.env.BATON170_TEST_CRLF_TOKEN);
  return 'https://example.test/noisy';
}
`);
      expect(await handoff.callHandoff(noisy, { leg: 'implement' })).toBe('https://example.test/noisy');
      const said = lines.join('\n');
      expect(said).not.toContain(KEY);
      expect(said).not.toContain(VENDOR);
      expect(said).not.toContain(lf);
      expect(said).not.toContain(crlf);
      expect(said.match(/the leg's close failed/g)?.length).toBe(3);
      // The stream holds an ambiguous CRLF tail until the next frame or the call's end.
      expect(lines.flatMap((line) => /baton: handoff: (.*)$/.exec(line)?.[1] ?? [])).toEqual([
        'normal diagnostic', 'handoff drain: ', '***', 'LF drain: ***', 'CRLF drain: ', '***',
      ]);
    } finally {
      for (const [n, v] of saved) {
        if (v === undefined) delete process.env[n];
        else process.env[n] = v;
      }
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);

  it('a lost lease kills the leg and releases what its sink held — masked, never the held bytes', async () => {
    const saved = ENV_NAMES.map((n) => [n, process.env[n]] as const);
    process.env.BATON170_TEST_API_KEY = KEY;
    const lines: string[] = [];
    // The lease is lost only once the leg is streaming: the state stub the fence polls is this
    // object, so the test turns it after the leg's first line has gone through the sink.
    const state: Record<string, unknown> = { runner_id: 1, claim: null };
    const { r, home } = maskRunner(lines, state, 60);
    try {
      const marker = join(home, 'streaming');
      const script = join(home, 'hold.mjs');
      writeFileSync(script, `import { writeFileSync } from 'node:fs';
export async function run() {
  const key = process.env.BATON170_TEST_API_KEY;
  process.stderr.write('streaming: ' + key.slice(0, 12) + '\\n');
  writeFileSync(${JSON.stringify(marker)}, 'here');
  await new Promise(() => {}); // runs until the lease takes it
}
`);
      const running = legOf(r).runLeg({ scripts: new Map([['implement', script]]) }, 'implement', { leg: 'implement' }, join(home, 'scratch'));
      // The marker is written after the line, but the line still has to cross the pipe and the
      // sink: wait for both (on a loaded runner the lease was lost before the line arrived), on
      // wall time.
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline && !(existsSync(marker) && lines.join('\n').includes('streaming: '))) await new Promise((res) => setTimeout(res, 10));
      expect(existsSync(marker)).toBe(true); // the leg is streaming: its partial line is held
      expect(lines.join('\n')).toContain('streaming: ');
      state.lease_lost = true;
      expect(await running).toEqual({ kind: 'lease-lost' });
      const said = lines.join('\n');
      expect(said).toContain('streaming: ');
      // The head left; the held partial never did — only the *** the release flushed.
      expect(said).not.toContain(KEY.slice(0, 12));
      expect(said).not.toContain(KEY);
      expect(said).toContain('***');
    } finally {
      for (const [n, v] of saved) {
        if (v === undefined) delete process.env[n];
        else process.env[n] = v;
      }
      rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('advanceHome — legs start from the claim\'s snapshot (B-228, R-BTN-34)', () => {
  it('fast-forwards a clean home on the default branch; leaves one ahead, diverged, elsewhere or edited, saying why', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-228-'));
    const g = (...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' }).trim();
    try {
      g('init', '-q', '-b', 'main');
      writeFileSync(join(dir, 'f'), '1');
      g('add', 'f');
      g('commit', '-qm', 'one');
      const one = g('rev-parse', 'HEAD');
      writeFileSync(join(dir, 'f'), '2');
      g('commit', '-qam', 'two');
      const two = g('rev-parse', 'HEAD');
      g('reset', '-q', '--hard', one);
      // Behind, clean, on main: fast-forwarded to the snapshot.
      expect(advanceHome(dir, two, 'main')).toBeNull();
      expect(g('rev-parse', 'HEAD')).toBe(two);
      // At the snapshot: nothing to do. Ahead of it: left as it is.
      expect(advanceHome(dir, two, 'main')).toBeNull();
      expect(advanceHome(dir, one, 'main')).toMatch(/is not behind the snapshot/);
      expect(g('rev-parse', 'HEAD')).toBe(two);
      // Tracked changes, or another branch: left as it is.
      g('reset', '-q', '--hard', one);
      writeFileSync(join(dir, 'f'), 'edited');
      expect(advanceHome(dir, two, 'main')).toBe('the home has tracked changes');
      g('checkout', '-q', '--', 'f');
      g('checkout', '-q', '-b', 'claude/B-1-x');
      expect(advanceHome(dir, two, 'main')).toBe('the home is on claude/B-1-x, not main');
      expect(g('rev-parse', 'HEAD')).toBe(one);
      // An untracked file does not stop it.
      g('checkout', '-q', 'main');
      writeFileSync(join(dir, 'scratch.txt'), 'x');
      expect(advanceHome(dir, two, 'main')).toBeNull();
      expect(g('rev-parse', 'HEAD')).toBe(two);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// B-121: `baton run --home <name|path>` — a name resolves to its home's checkout (refused,
// naming the home, when the home has none); a path keeps R-BTN-131's meaning. The proof a name
// reached its checkout is the checkout's own settings: the named home declares the no-op `echo`
// agent_command, which the runner refuses only when it reads that file.
describe('baton run --home: a name resolves to its checkout (B-121)', () => {
  const ENV = ['BATON_PARENT', 'BATON_TOKEN', 'BATON_KEY', 'BATON_KEY_FILE', 'XDG_CONFIG_HOME'];
  const clear = (): Record<string, string | undefined> => {
    const saved: Record<string, string | undefined> = {};
    for (const n of ENV) {
      saved[n] = process.env[n];
      delete process.env[n];
    }
    return saved;
  };
  const restore = (saved: Record<string, string | undefined>): void => {
    for (const [n, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[n];
      else process.env[n] = v;
    }
  };

  it('a name works its home\'s checkout as a path does; a home with no checkout refuses naming it', async () => {
    const dir = home();
    writeFileSync(join(dir, '.baton', 'baton.json'), JSON.stringify({ agent_command: 'echo', courses: [{ id: 'relay', version: 1 }] }));
    const config = mkdtempSync(join(tmpdir(), 'baton-run-homes-'));
    mkdirSync(join(config, 'baton'), { recursive: true });
    writeFileSync(join(config, 'baton', 'homes.json'), JSON.stringify({
      homes: {
        relay: { origin: 'https://baton.example', repository: 'docs', checkout: dir },
        bare: { origin: 'https://baton.example', repository: 'docs' },
      },
    }));
    const saved = clear();
    process.env.XDG_CONFIG_HOME = config;
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      // The name reaches the checkout the path names: both refuse its no-op agent_command (B-83).
      expect(await runMain(['--home', 'relay'])).toBe(1);
      expect(err.mock.calls.map((c) => String(c[0])).join('')).toContain('names agent_command "echo"');
      err.mockClear();
      expect(await runMain(['--home', dir])).toBe(1);
      expect(err.mock.calls.map((c) => String(c[0])).join('')).toContain('names agent_command "echo"');
      // A home with no checkout refuses naming the home, before any credential; an unknown name
      // lists the homes.
      await expect(runMain(['--home', 'bare'])).rejects.toThrow('the home bare names no checkout — baton run works a checkout');
      await expect(runMain(['--home', 'nope'])).rejects.toThrow('--home names no home nope — homes: relay, bare (baton home list, B-121)');
    } finally {
      err.mockRestore();
      restore(saved);
      rmSync(dir, { recursive: true, force: true });
      rmSync(config, { recursive: true, force: true });
    }
  });
});

it('S-BTN-73 withholds a failed check, then restores it after an idle check passes', async () => {
  let time = 0;
  const clock = () => time;
  const env = { CHECK_RESULT: '1' };
  const checks = capabilityChecks({ capabilities: [
    { name: 'vpn:corp', check: [process.execPath, '-e', 'process.exit(Number(process.env.CHECK_RESULT))'], every_s: 2 },
    { name: 'human-operator' },
  ] }, process.cwd(), env);
  expect(checks.passes('vpn:corp')).toBe(false);
  expect(checks.passes('human-operator')).toBe(true);
  await checks.refresh(clock);
  expect(checks.passes('vpn:corp')).toBe(false);
  expect(checks.withdrawals()).toEqual([{ capability: 'vpn:corp', reason: 'Host capability check failed', probe_at: 2000 }]);
  env.CHECK_RESULT = '0';
  await checks.refresh(clock, true);
  expect(checks.passes('vpn:corp')).toBe(false);
  time = 2000;
  await checks.refresh(clock);
  expect(checks.passes('vpn:corp')).toBe(true);
  expect(checks.withdrawals()).toEqual([]);
});

it.each([false, true])('S-BTN-20: pinned executor withdrawal precedes its blocked end (transport failure: %s)', async (dropEnd) => {
  const dir = home();
  const bundle = join(dir, 'bundle');
  mkdirSync(bundle);
  writeFileSync(join(bundle, 'executor.mjs'), `export function createExecutor() {
    let provide = true, changed;
    const names = ['inference:review', 'inference:plan'];
    return { api: 2, get provides() { return provide ? names : []; },
      onCapabilityChange(listener) { changed = listener; },
      async start() { provide = false; for (const capability of names) changed({ capability, reason: 'Account exhausted', probe_at: 2000 }); return { session_id: 'test' }; },
      async stop() { provide = true; for (const name of names) changed(name); }, exec() {}, end() {} };
  }`);
  const beats: Record<string, unknown>[] = [];
  const endBeats: number[] = [];
  const end = vi.fn(async (id: number) => {
    endBeats.push(beats.length);
    if (dropEnd && id === 1 && endBeats.length === 1) throw new Error('test: lost end request');
    return { ok: true };
  });
  const api = { end, setSecret: () => {}, heartbeat: async (body: Record<string, unknown>) => {
    beats.push(body);
    return { runner_id: 1, incarnation: 1, messages: [], stale_courses: [], grant: { capabilities: [] } };
  } } as unknown as BatonApi;
  try {
    const executor = await loadExecutor(`pinned:${bundle}@sha256:${bundleDigest(bundle)}`, { log: () => {}, wrapper: '', node: process.execPath });
    const runner = new Runner({ api, home: dir, repository: 'docs', hostname: 'vm-a', harness: 'opencode', session: 'withdrawal', executor,
      courses: [], capabilities: ['inference:review'], stateFile: join(dir, 'withdrawal.json'), beatEvery: 1000, now: () => 1000, log: () => {} });
    try {
      await runner.tick();
      const names = ['inference:review', 'inference:plan'];
      expect(beats.at(-1)?.executor).toEqual({ provides: names });
      const { makeRun, slots } = runner as unknown as { makeRun(path: string): ClaimRun; slots: Set<ClaimRun> };
      const runs = names.map((capability, i) => {
        const slot = makeRun.call(runner, dir);
        Object.assign(slot, { inflight: { claimId: i + 1, leg: 'review', waiters: [], course: { graph: { legs: new Map([['review', { requires: [capability] }]]) } } } });
        slots.add(slot);
        return slot;
      });
      const session = await executor.start({} as Parameters<typeof executor.start>[0]);
      for (const [i, slot] of runs.entries()) {
        expect(slot).toMatchObject({ pendingAbort: { reason: 'released:blocked',
          withdrawal: { capability: names[i], reason: 'Account exhausted', probe_at: 2000 } } });
        slots.delete(slot);
      }
      await runner.tick();
      expect(beats.at(-1)).toMatchObject({ capabilities: runnerProtocolCapabilities(), withdrawn: names.map((capability) => ({ capability, reason: 'Account exhausted', probe_at: 2000 })) });
      expect(beats.at(-1)?.executor).toBeUndefined();
      await executor.stop(session, 'recovered');
      await runner.tick();
      expect(beats.at(-1)?.executor).toBeUndefined();
      for (const [i, slot] of runs.entries()) {
        const running = slot as unknown as { settleLeg(...args: unknown[]): Promise<unknown> };
        expect(await running.settleLeg(i + 1, 'docs:WORK', { course: {} }, { at: 'filed', legName: 'review' },
          { outcome: { kind: 'ok' }, script: null, ctx: {} })).toMatchObject({ end_reason: 'released:blocked' });
      }
      expect(end).toHaveBeenCalledTimes(2);
      if (dropEnd) {
        await runner.tick();
        expect(end).toHaveBeenCalledTimes(3);
        expect(endBeats[2]).toBeGreaterThan(endBeats[0]);
        expect(beats[endBeats[2] - 1]?.withdrawn).toEqual([{ capability: names[0], reason: 'Account exhausted', probe_at: 2000 }]);
      }
      await runner.tick();
      expect(beats.at(-1)?.executor).toEqual({ provides: names });
      expect(beats.at(-1)?.withdrawn).toBeUndefined();
    } finally { runner.stop(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it('S-BTN-20: runners sharing an account withdraw on its reading and do not withdraw a different account', async () => {
  const dir = home();
  const states = new Map<string, string>([['shared', 'available'], ['other', 'available']]);
  let now = 1000;
  const peers = ['shared', 'other', 'shared'].map((account, id) => {
    const capability = 'inference:review';
    const checks = capabilityChecks({ capabilities: [{ name: capability, account,
      ...(id === 0 ? { check: [process.execPath, '-e', 'void 0'], every_s: 1 } : {}) }] }, dir, {});
    const beats: Record<string, unknown>[] = [];
    const api = new BatonApi({ url: ORIGIN, auth: () => ({}), transport: async (req) => {
      if (new URL(req.url).pathname.endsWith('/instances')) {
        return Response.json({ instances: [...states].map(([name, state]) => ({ name, state, until: null })) });
      }
      beats.push(await req.json() as Record<string, unknown>);
      return Response.json({ runner_id: id + 1, incarnation: 1, claims: [], messages: [], bars: [], stale_courses: [], server_time: now,
        grant: { capabilities: [capability] } });
    } });
    const runner = new Runner({ api, home: dir, repository: 'docs', hostname: 'vm-a', harness: 'opencode', session: account,
      courses: [], capabilities: [capability], capabilityChecks: checks, stateFile: join(dir, `${id}.json`), beatEvery: 1000, now: () => now, log: () => {} });
    return { runner, beats };
  });
  const tick = async () => { await Promise.all(peers.map(({ runner }) => runner.tick())); };
  const last = (peer: number) => peers[peer].beats.at(-1);
  try {
    await tick();
    states.set('shared', 'unavailable');
    await tick();
    expect(last(0)).toMatchObject({ capabilities: runnerProtocolCapabilities(), withdrawn: [{ capability: 'inference:review', probe_at: 2000 }] });
    expect(last(1)?.capabilities).toEqual(['inference:review', ...runnerProtocolCapabilities()]);
    now = 2000;
    await tick();
    expect(last(0)?.capabilities).toEqual(runnerProtocolCapabilities()); // A passing probe cannot override a live negative reading.
    states.set('shared', 'unknown');
    await tick();
    expect(last(0)?.capabilities).toEqual(['inference:review', ...runnerProtocolCapabilities()]);
    expect(last(0)?.withdrawn).toBeUndefined();
    expect(last(2)?.capabilities).toEqual(runnerProtocolCapabilities()); // No configured probe is not a pass.
    states.set('shared', 'available');
    await tick();
    expect(last(2)?.capabilities).toEqual(['inference:review', ...runnerProtocolCapabilities()]);
    expect(last(2)?.withdrawn).toBeUndefined();
  } finally {
    for (const { runner } of peers) runner.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('S-BTN-73: a runner heartbeat withdraws a failed check from the claim and advance gates', async () => {
  let time = Date.parse('2026-10-16T12:00:00Z');
  await setClock(time);
  const admin = await makeKey('ssh-ed25519', 'admin');
  const key = await makeKey('ssh-ed25519', 'checked-runner');
  await setAdminKeys(admin);
  const hostname = 'checked-host';
  expect((await keyCall(admin, '/v1/admin/grants', { repository: 'docs', public_key: key.publicKey, hostname, capabilities: ['vpn:corp'] })).status).toBe(200);
  const base = course();
  const file = base.course;
  const git = new Git().add('B', { requires: ['vpn:corp'] }).add('C');
  git.registry = [{ ...base, course: { ...file, capability_types: { vpn: { description: 'Network', values: '^corp$' } },
    legs: { ...file.legs, review: { ...file.legs.review, requires: { capabilities: ['vpn:corp'] } } } } }];
  expect(await git.post()).toMatchObject({ status: 200 });
  await cutover(time);
  const dir = home();
  const env = { CHECK_RESULT: '1' };
  const checks = capabilityChecks({ capabilities: [{ name: 'vpn:corp', every_s: 1,
    check: [process.execPath, '-e', 'process.exit(Number(process.env.CHECK_RESULT))'] }] }, dir, env);
  const api = new BatonApi({ url: ORIGIN, auth: (_method, _url, _body, secret): Record<string, string> => secret ? { 'X-Runner-Secret': secret } : {},
    transport: async (req) => {
      const headers: Record<string, string> = {};
      req.headers.forEach((value, name) => { headers[name] = value; });
      return hostCall(await signedRequest(key, req.url, {
        method: req.method, body: req.body ? await req.text() : undefined, created: Math.floor(time / 1000), headers,
      }));
    } });
  const runner = new Runner({ api, home: dir, repository: 'docs', hostname, harness: 'opencode', session: 'checks',
    courses: [{ course: 'roadmap-pr', version: 3 }], capabilities: ['vpn:corp'], capabilityChecks: checks,
    stateFile: join(dir, 'checks.json'), beatEvery: 60_000, now: () => time, log: () => {} });
  const tick = async (result: string) => {
    env.CHECK_RESULT = result;
    time += 1000;
    await setClock(time);
    await runner.tick();
    expect(await rows('SELECT capability FROM runner_capabilities WHERE capability = ?', 'vpn:corp')).toHaveLength(result === '0' ? 1 : 0);
  };
  try {
    await tick('1');
    await expect(api.claim({ request_id: 'failed-check', ticket_id: 'docs:B' })).rejects.toMatchObject({ ruleCode: 'missing-capability' });
    await tick('0');
    const passed = await api.claim({ request_id: 'passing-check', ticket_id: 'docs:B' });
    await api.end(passed.claim_id, { end_reason: 'released:requested' });
    await tick('1');
    const claim = await api.claim({ request_id: 'failed-review-check', ticket_id: 'docs:C' });
    await api.advance(claim.claim_id, { leg: 'implement' });
    await expect(api.advance(claim.claim_id, { reached: 'pr-open', leg: 'review' })).rejects.toMatchObject({ ruleCode: 'missing-capability' });
  } finally {
    runner.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each([false, true])('S-BTN-21: a retiring claim reserves its machine lock (release ack: %s)', async (ack) => {
  const dir = mkdtempSync(join(tmpdir(), 'baton-lock-retire-'));
  const capability = 'lock:test';
  const path = join(dir, 'singleton.lock');
  let allowAck!: () => void;
  const acked = new Promise<void>((resolveAck) => { allowAck = resolveAck; });
  const api = { setSecret: vi.fn(), end: vi.fn(async () => {}), ack: vi.fn(() => acked) } as unknown as BatonApi;
  const runner = new Runner({ api, home: dir, repository: 'docs', hostname: 'vm-a', harness: 'opencode',
    session: 'lock-retire', courses: [], stateFile: join(dir, 'runner.json'), concurrency: 2,
    locks: { [capability]: path }, log: () => {} });
  const a = runner['makeRun'](dir);
  const b = runner['makeRun'](dir);
  runner['slots'].add(a);
  runner['slots'].add(b);
  const course = { graph: { legs: new Map([['locked', { requires: [capability] }]]) } } as Parameters<Runner['ensureLegLocks']>[2];
  let ending: Promise<unknown> | undefined;
  try {
    expect(await runner['ensureLegLocks'](a, 'locked', course)).toBe(true);
    expect(spawnSync('flock', ['-n', path, 'true']).status).toBe(1);
    if (ack) a.receiveRelease(1, 'released:requested');
    ending = a['finish'](1, { end_reason: 'done' }, null);
    await Promise.resolve(); // `end` answered; retirement hasn't resumed after `ackEnd`.
    expect(a.ended).toBe(true);
    const taking = runner['ensureLegLocks'](b, 'locked', course);
    allowAck();
    expect(await taking).toBe(false);
    await ending;
    // Once retirement releases A's lock, B can take it again, and an independent flock can't.
    await vi.waitFor(async () => expect(await runner['ensureLegLocks'](b, 'locked', course)).toBe(true));
    expect(spawnSync('flock', ['-n', path, 'true']).status).toBe(1);
  } finally {
    allowAck();
    await ending;
    runner.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('S-BTN-229: a finishing heartbeat fences only the omitted claim and skips its settlement hooks', async () => {
  const home = mkdtempSync(join(tmpdir(), 'baton-claim-run-'));
  try {
    const stateFile = join(home, 'runner.json');
    const state = new StateFile(stateFile);
    const heartbeat = vi.fn(async (_body: Record<string, unknown>) => ({
      runner_id: 1, incarnation: 1, lease_timeout_s: 900, claims: [{ id: 2 }],
    }));
    const end = vi.fn(async (_id: number, _body: unknown) => {});
    const api = { heartbeat, end } as unknown as BatonApi;
    const options = {
      api, home, repository: 'docs', courses: [], stateFile, beatEvery: 50, homeScope: [],
      verbose: false, now: () => 1_000, log: () => {},
    };
    const live: ClaimRun[] = [];
    const sidecar = new Sidecar({ ...options, hostname: 'vm-a', session: 'test', harness: 'opencode', readConcurrency: () => 2, executor: { source: 'test' } },
      state, null, () => ({ live, persisted: [], epoch: 2, pendingRequests: 0 }), () => {});
    const stop = vi.fn(async () => {});
    const executor = { source: 'test', stop, start: vi.fn(async () => ({ session_id: 'replacement' })), end: vi.fn(),
      exec: vi.fn(() => ({ kill: vi.fn(), write: vi.fn(), result: Promise.resolve({ status: 0, stdout: '{"ok":true,"result":null}\n', stderr: '' }) })) };
    const host = { ensureLegLocks: async () => true, savePlace: vi.fn(), retire: vi.fn(), isStopping: () => false, isDraining: () => false };
    const make = (id: number) => {
      const run = new ClaimRun(join(home, String(id)), options, state, executor, sidecar, host);
      const ticket = `docs:T-${id}`;
      const kill = vi.fn();
      run.claimId = id;
      run.ticket = ticket;
      run.inflight = { claimId: id, ticket, course: {} as never, legAt: 0, leg: null, waiters: [],
        child: { running: { kill, write: vi.fn(), result: Promise.resolve({ status: 0, stdout: '', stderr: '' }) } } };
      const handle = { session_id: `run-${id}` };
      run.session = { handle, checkout: run.checkout };
      run.legSessionUrl = `https://example.test/run/${id}`;
      run.sessionLinkSeq = 1;
      live.push(run);
      return { run, kill, handle };
    };
    const a = make(1);
    const b = make(2);
    // B-459 (R-BTN-113): a run's Spotter target goes by claim, and with several claims held
    // never as the bare `session_join` (a lone claim's).
    b.run.legSessionJoin = { mux: 'run-2', aud: 'ab'.repeat(32) };

    a.run.legSeq = 1;
    await a.run['reportLegFinished']();

    expect(heartbeat).toHaveBeenCalledWith(expect.objectContaining({
      legs_finished: [{ claim_id: 1, seq: 1 }],
      session_urls: [{ claim_id: 1, url: a.run.legSessionUrl }, { claim_id: 2, url: b.run.legSessionUrl }],
      session_joins: [{ claim_id: 2, mux: 'run-2', aud: 'ab'.repeat(32) }],
    }));
    expect(heartbeat.mock.calls.every(([body]) => !('session_join' in (body as object)))).toBe(true);
    expect(a.kill).toHaveBeenCalledOnce();
    expect(a.run.lost).toBe(true);
    expect(stop.mock.calls).toEqual([[a.handle, 'lease-lost']]);
    expect(b.kill).not.toHaveBeenCalled();
    expect(b.run.session?.handle).toBe(b.handle);
    expect(b.run.sessionLinkLanded).toBe(true);
    expect(state.get().lease_lost).toBe(false);

    const graph = graphOf({ start: 'filed', end: ['done'], stations: { filed: {}, done: {} }, legs: { work: { from: ['filed'], to: 'done' } } });
    const outcome = await a.run['settleLeg'](1, 'docs:T-1', { course: { graph } } as Parameters<ClaimRun['settleLeg']>[2],
      { at: 'filed', legName: 'work' } as Parameters<ClaimRun['settleLeg']>[3],
      { outcome: { kind: 'ok', result: { release: 'cannot-finish:transient', reached: 'filed' } }, pre: null, ctx: {}, script: 'work.mjs', run: 1 });
    expect(executor.start.mock.calls.length).toBe(0);
    expect(executor.exec.mock.calls.length).toBe(0);
    expect(outcome).toMatchObject({ end_reason: 'released:lease-lost', handoff: null });
    expect(end).toHaveBeenCalledWith(1, expect.objectContaining({ end_reason: 'released:lease-lost' }));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});


const replyApi = (response: Response) => new BatonApi({ url: 'https://baton.test', auth: () => ({}), transport: async () => response });

describe('S-BTN-125: runner bearer transport', () => {
  it.each([
    envAuth({ BATON_TOKEN: 'fixture' }),
    envAuth({ BATON_KEY: `bak_${'a'.repeat(16)}_${'b'.repeat(64)}` }),
    () => ({ Signature: 'fixture', 'x-runner-secret': 'fixture' }),
  ])('refuses cleartext beyond loopback and never follows redirects with reusable credentials (%#)', async (auth) => {
    const transport = vi.fn(async (request: Request) => {
      expect(request.redirect).toBe('error');
      return Response.json({ ok: true });
    });
    const api = (url: string) => new BatonApi({ url, auth, transport });
    await expect(api('http://192.0.2.1').recommendations()).rejects.toThrow(/bearer credentials require HTTPS or loopback HTTP/);
    expect(transport).not.toHaveBeenCalled();
    for (const url of ['https://baton.test', 'http://127.0.0.1', 'http://[::1]']) {
      await expect(api(url).recommendations()).resolves.toEqual({ ok: true });
    }
  });

  it('leaves SSH-signed requests without a runner secret unchanged', async () => {
    const transport = vi.fn(async (request: Request) => {
      expect(request.headers.get('Signature')).toBe('fixture');
      return Response.json({ ok: true });
    });
    const api = new BatonApi({ url: 'http://192.0.2.1', auth: () => ({ Signature: 'fixture' }), transport });
    await expect(api.recommendations()).resolves.toEqual({ ok: true });
  });
});

const minimalClaim = { claim_id: 1, ticket_id: 'docs:T-1', station: 'filed', legs: ['implement'], nonce: 'nonce', snapshot_sha: 'sha' };
const legacyBeat = {
  runner_id: 1, incarnation: 1, bars: [], stale_courses: [], server_time: 10,
  claim: { id: 1, ticket_id: 'docs:T-1', nonce: 'nonce', claimed_at: 5 }, messages: [],
};

it.each([
  [{ landing_role: 'human_owner' }, ' — human owner account. Landing account only; not proof of authorship, who drove a session, or authority.'],
  [{ landing_role: 'owner_agent' }, " — owner's agent account. Landing account only; not proof of authorship, who drove a session, or authority."],
  [{}, ''],
  [{ human: true }, ''],
] as const)('S-BTN-220: the claim log describes only the landing role (%j)', async (role, suffix) => {
  const dir = mkdtempSync(join(tmpdir(), 'baton-claim-provenance-'));
  const api = new BatonApi({
    url: 'https://baton.test', auth: () => ({}),
    transport: async (req) => {
      switch (new URL(req.url).pathname) {
        case '/v1/runner/heartbeat': return Response.json({ ...legacyBeat, claim: null });
        case '/v1/runner/claim': return Response.json({ ...minimalClaim, last_written_by: { pusher: 'example', commit: 'abcdef012345', at: 5, ...role } });
        case '/v1/runner/claims/1/end': return Response.json({ ok: true });
        default: throw new Error(`unexpected request: ${req.url}`);
      }
    },
  });
  const log = vi.fn();
  const runner = new Runner({ api, home: dir, repository: 'docs', hostname: 'vm-a', harness: 'opencode', session: 'provenance',
    courses: [], stateFile: join(dir, 'runner.json'), log });
  try {
    // The fixture's snapshot is not in this checkout; release before running any leg.
    expect(await runner.runOnce()).toMatchObject({ end_reason: 'released:off-branch' });
    expect(log).toHaveBeenCalledWith(`baton: claimed docs:T-1 at filed, queued leg implement — ticket last written by example at abcdef01${suffix}`);
  } finally {
    runner.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('S-BTN-41 runner reply boundary', () => {
  const calls = [
    { name: 'claim', call: (a: BatonApi) => a.claim({ request_id: 'test' }), malformed: { ...minimalClaim, legs: [{}] } },
    { name: 'heartbeat', call: (a: BatonApi) => a.heartbeat({}), malformed: { ...legacyBeat, claims: [{ id: '1' }] } },
    { name: 'advance', call: (a: BatonApi) => a.advance(1, { leg: 'implement' }), malformed: { ok: true, next: [{ leg: 2 }] } },
  ];
  it.each(calls)('rejects HTML, empty objects and invalid fields from $name', async ({ call, malformed }) => {
    for (const response of [new Response('<h1>Not Baton</h1>'), Response.json({}), Response.json(malformed)]) {
      await expect(call(replyApi(response))).rejects.toThrow('malformed successful reply');
    }
  });

  it('does not treat a heartbeat without a claim view as an empty claim view', async () => {
    await expect(replyApi(Response.json({ ...legacyBeat, claim: undefined })).heartbeat({})).rejects.toThrow('malformed successful reply');
  });

  it.each([
    { ...legacyBeat, claims: [] },
    { ...legacyBeat, claims: [{ ...legacyBeat.claim, nonce: 'different' }] },
    { ...legacyBeat, claim: null, claims: [legacyBeat.claim] },
  ])('refuses contradictory heartbeat claim views (%j)', async (answer) => {
    await expect(replyApi(Response.json(answer)).heartbeat({})).rejects.toThrow('malformed successful reply');
  });

  it.each([
    { ...legacyBeat, claims: [{ ...legacyBeat.claim }, { ...legacyBeat.claim, id: 2 }] },
    { ...legacyBeat, claims: [], claim: null },
    { ...legacyBeat, claims: [legacyBeat.claim], claim: undefined },
  ])('accepts consistent or list-only heartbeat claim views (%j)', async (answer) => {
    await expect(replyApi(Response.json(answer)).heartbeat({})).resolves.toMatchObject(JSON.parse(JSON.stringify(answer)));
  });

  it('does not renew the lease or fence the held slot on a contradictory heartbeat', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-beat-reply-'));
    try {
      const stateFile = join(dir, 'runner.json');
      const state = new StateFile(stateFile);
      state.set({ runner_id: 1, incarnation: 1, last_ok: 500 });
      const slot = {
        claimId: 1, ticket: legacyBeat.claim.ticket_id, checkout: dir, ended: false, lost: false,
        legSessionUrl: null, sessionLinkSeq: 0, legFinishedSeq: null, legLineAt: null, heartbeatLeg: null,
        acceptHeartbeatReports: vi.fn(), applyGitView: vi.fn(), receiveRelease: vi.fn(), fence: vi.fn(),
      };
      const sidecar = new Sidecar({
        api: replyApi(Response.json({ ...legacyBeat, claims: [] })), stateFile, hostname: 'vm-a', session: 'test',
        harness: 'opencode', repository: 'docs', courses: [], readConcurrency: () => 1, beatEvery: 50,
        now: () => 1_000, log: () => {}, executor: { source: 'test' },
      }, state, null, () => ({ live: [slot], persisted: [], epoch: 1, pendingRequests: 0 }), () => {});

      await expect(sidecar.tick()).rejects.toThrow('malformed successful reply');
      expect(state.get().last_ok).toBe(500);
      expect(slot.acceptHeartbeatReports).not.toHaveBeenCalled();
      expect(slot.fence).not.toHaveBeenCalled();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('accepts a single-claim heartbeat and claim/advance replies before optional fields existed', async () => {
    await expect(replyApi(Response.json(legacyBeat)).heartbeat({})).resolves.toEqual(legacyBeat);
    await expect(replyApi(Response.json(minimalClaim)).claim({ request_id: 'test' })).resolves.toEqual(minimalClaim);
    await expect(replyApi(Response.json({ ok: true, station: 'filed' })).advance(1, { leg: 'implement' })).resolves.toEqual({ ok: true, station: 'filed' });
  });
});

describe('S-BTN-435 role preflight', () => {
  const versions = { 'Baton-Client-Versions': 'min=0.0.0, recommended=0.1.5' };
  const runnerEnv = { BATON_URL: 'https://baton.invalid', BATON_TOKEN: 'synthetic-baton-token', BATON_HOSTNAME: 'vm-a' };
  const longName = `gateway:${'x'.repeat(128)}`;

  it.each(['runner', 'owner', 'admin', 'sync'])('guards bearer transport for %s preflight', async (role) => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-doctor-transport-'));
    const token = `bak_${'a'.repeat(16)}_${'b'.repeat(64)}`;
    const config = join(dir, 'runner.json');
    const checkout = join(dir, 'checkout');
    try {
      mkdirSync(checkout);
      writeFileSync(config, JSON.stringify({ executor: 'builtin' }));
      const keyFile = join(dir, 'api-key');
      writeFileSync(keyFile, token, { mode: 0o600 });
      const env = role === 'sync' ? { BATON_SYNC_TOKEN: token } : { BATON_KEY_FILE: keyFile };
      const args = ['--role', role, '--dev', '--home', checkout, '--config', config];
      const baton = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({}, { headers: versions, status: 401 }));
      const output: string[] = [];
      const report = (line: string) => output.push(line);
      expect(await doctorMain([...args, '--url', 'http://baton.invalid'], baton, env, report)).toBe(1);
      expect(baton.mock.calls).toEqual([[expect.any(URL), expect.objectContaining({
        headers: { 'Baton-Client': expect.any(String) }, redirect: 'manual',
      })]]);
      expect(output).toContain('fail credential transport - Use HTTPS or loopback HTTP for --url or BATON_URL');
      expect(output.join('\n')).not.toContain(token);

      await doctorMain([...args, '--url', 'http://127.0.0.1:8000'], baton, env, vi.fn());
      expect(baton).toHaveBeenLastCalledWith(expect.any(URL), expect.objectContaining({
        headers: expect.objectContaining({ Authorization: `Bearer ${token}` }), redirect: 'manual',
      }));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it.each([1, 2])('checks API %i executors, reports a rejected gateway key by file, and leaves unprobed names unchecked', async (api) => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-doctor-test-'));
    try {
      const checkout = join(dir, 'checkout');
      const bundle = join(dir, 'bundle');
      mkdirSync(checkout);
      mkdirSync(bundle);
      const keyFile = join(dir, 'gateway.key');
      const wrongKey = 'wrong-gateway-test-key';
      writeFileSync(keyFile, wrongKey);
      writeFileSync(join(bundle, 'executor.mjs'), `export function createExecutor(host) {
        return { api: ${api}, provides: ['gateway:models', 'agent-venue', 'sandbox', 'executor-ok'],
          async start({brief, onEvent}) { onEvent?.({ kind: 'ready', at: 1 }); return { session_id: brief.session_id }; },
          async stop(handle, reason) { if (!handle.session_id.startsWith('leg-doctor-') || reason !== 'doctor') throw Error('bad cleanup'); },
          exec() {}, end() {},
          async checkProvides(name, signal) { return name === 'executor-ok' ? !signal.aborted : undefined; },
          async authenticationHealth([name], signal) {
            if (name !== 'gateway:models') throw Error('wrong capability');
            return (await host.withKeyFile(${JSON.stringify(keyFile)}, (key) => {
              host.log(key);
              return fetch('https://gateway.invalid/v1/models', { headers: { Authorization: 'Bearer ' + key }, signal });
            })).ok;
          } };
      }`);
      const gateway = vi.fn(async () => new Response(wrongKey, { status: 401 }));
      vi.stubGlobal('fetch', gateway);
      const config = join(dir, 'runner.json');
      writeFileSync(config, JSON.stringify({ mask_env: ['BATON_TOKEN'], capabilities: [
        { name: 'host-ok', check: [process.execPath, '-e', `process.exit(process.cwd() === ${JSON.stringify(dir)} ? 0 : 1)`] },
        { name: 'ungranted', check: [process.execPath, '-e', 'throw Error("should not run")'] },
      ] }));
      const baton = vi.fn(async () => Response.json({ hostname: 'vm-a', capabilities: ['gateway:models', 'agent-venue', 'sandbox', 'host-ok', 'executor-ok', longName] }, { headers: versions }));
      const output: string[] = [];
      expect(await doctorMain(['--json', '--home', checkout, '--config', config, '--executor', `pinned:${bundle}@sha256:${bundleDigest(bundle)}`],
        baton, runnerEnv, (line) => output.push(line))).toBe(1);
      expect(baton).toHaveBeenCalledOnce();
      expect(gateway).toHaveBeenCalledTimes(2);
      expect(output.join('')).not.toContain(wrongKey);
      expect(output.join('')).not.toContain('synthetic-baton-token');
      expect(JSON.parse(output[0])).toMatchObject({ role: 'runner', checks: expect.arrayContaining([
        expect.objectContaining({ check: 'capability gateway:models', status: 'fail', detail: `key file ${keyFile} (HTTP 401)` }),
        expect.objectContaining({ check: 'capability agent-venue', status: 'unchecked' }),
        expect.objectContaining({ check: `capability ${longName}`, status: 'unchecked' }),
        expect.objectContaining({ check: 'capability sandbox', status: 'pass' }),
        expect.objectContaining({ check: 'capability host-ok', status: 'pass' }),
        expect.objectContaining({ check: 'capability executor-ok', status: 'pass' }),
      ]) });
      // S-BTN-475: a narrower declaration drops the host's other names, never what the executor provides.
      output.length = 0;
      await doctorMain(['--json', '--home', checkout, '--config', config, '--executor', `pinned:${bundle}@sha256:${bundleDigest(bundle)}`, '--capabilities', 'host-ok'],
        baton, runnerEnv, (line) => output.push(line));
      const names = (JSON.parse(output[0]) as { checks: { check: string }[] }).checks.map((c) => c.check).filter((c) => c.startsWith('capability '));
      expect(names.sort()).toEqual(['agent-venue', 'executor-ok', 'gateway:models', 'host-ok', 'sandbox'].map((n) => `capability ${n}`));
    } finally { vi.unstubAllGlobals(); rmSync(dir, { recursive: true, force: true }); }
  });

  it('uses the host executor pin unless overridden by the environment or flag', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-doctor-pin-'));
    try {
      const checkout = join(dir, 'checkout');
      const config = join(dir, 'runner.json');
      mkdirSync(checkout);
      const badPin = `pinned:${join(dir, 'absent')}@sha256:${'0'.repeat(64)}`;
      writeFileSync(config, JSON.stringify({ executor: badPin, mask_env: ['BATON_TOKEN'] }));
      const baton = vi.fn(async () => Response.json({ hostname: 'vm-a', capabilities: [] }, { headers: versions }));
      const check = async (args: string[], env: NodeJS.ProcessEnv, expected: number, status: string) => {
        const output: string[] = [];
        expect(await doctorMain(['--home', checkout, '--config', config, ...args], baton,
          { ...runnerEnv, ...env }, (line) => output.push(line))).toBe(expected);
        expect(output.join('\n')).toContain(`${status} executor pin`);
      };
      await check([], {}, 1, 'fail');
      await check([], { BATON_EXECUTOR: 'builtin' }, 0, 'pass');
      await check(['--executor', 'builtin'], { BATON_EXECUTOR: badPin }, 0, 'pass');
      const output: string[] = [];
      expect(await doctorMain(['--home', checkout, '--config', config, '--executor', 'builtin', '--capabilities', longName],
        baton, runnerEnv, (line) => output.push(line))).toBe(1);
      expect(output.join('\n')).toContain(`fail runner declaration: ${longName}`);
      const repoConfig = join(checkout, 'runner.json');
      writeFileSync(repoConfig, JSON.stringify({ executor: 'builtin' }));
      output.length = 0;
      expect(await doctorMain(['--home', checkout, '--config', repoConfig], baton, runnerEnv, (line) => output.push(line))).toBe(1);
      expect(output.join('\n')).toContain('fail runner config');
      expect(output.join('\n')).not.toContain('pass executor pin');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('stops a placed but not ready API 2 sandbox and fails the capability', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-doctor-sandbox-'));
    try {
      const bundle = join(dir, 'bundle');
      const checkout = join(dir, 'checkout');
      const config = join(dir, 'runner.json');
      const stopped = join(dir, 'stopped');
      mkdirSync(bundle);
      mkdirSync(checkout);
      writeFileSync(join(bundle, 'executor.mjs'), `import { writeFileSync } from 'node:fs';
        export function createExecutor() { return { api: 2, provides: ['sandbox'],
          async start({brief, onEvent}) { onEvent?.({ kind: 'placed', at: 1 }); return { session_id: brief.session_id }; },
          async stop(handle, reason) { writeFileSync(${JSON.stringify(stopped)}, reason + ':' + handle.session_id); },
          exec() {}, end() {},
        }; }`);
      writeFileSync(config, JSON.stringify({ executor: `pinned:${bundle}@sha256:${bundleDigest(bundle)}`, mask_env: ['BATON_TOKEN'] }));
      const baton = vi.fn(async () => Response.json({ hostname: 'vm-a', capabilities: ['sandbox'] }, { headers: versions }));
      const output: string[] = [];
      expect(await doctorMain(['--home', checkout, '--config', config], baton, runnerEnv, (line) => output.push(line))).toBe(1);
      expect(output).toContain('pass executor pin');
      expect(output.join('\n')).toContain('fail capability sandbox');
      expect(output.join('\n')).not.toContain('cleanup not confirmed');
      expect(readFileSync(stopped, 'utf8')).toMatch(/^not-ready:leg-doctor-/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it.each([['ready', 0, 'pass'], ['authentication is unavailable', 1, 'fail']])(
    'requires the expected answer from the configured builtin harness, got %s', async (answer, code, status) => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-doctor-harness-'));
    try {
      const checkout = join(dir, 'checkout');
      const config = join(dir, 'runner.json');
      mkdirSync(join(checkout, '.baton'), { recursive: true });
      writeFileSync(join(checkout, '.baton', 'baton.json'), JSON.stringify({ agent_command: 'claude -p --model chosen-model repo-prompt' }));
      writeFileSync(config, JSON.stringify({ mask_env: ['BATON_TOKEN'] }));
      writeFileSync(join(dir, 'claude'), `#!/bin/sh\n[ "$1 $2 $3" = "-p --model chosen-model" ] && [ "$4" = 'Answer with the single word: ready' ] && echo '${answer}'\n`, { mode: 0o700 });
      const baton = vi.fn(async () => Response.json({ hostname: 'vm-a', capabilities: ['llm-call'] }, { headers: versions }));
      const output: string[] = [];
      expect(await doctorMain(['--home', checkout, '--config', config], baton, { ...runnerEnv, PATH: dir }, (line) => output.push(line))).toBe(code);
      expect(output.join('\n')).toContain(`${status} capability llm-call`);
      expect(output.join('\n')).not.toContain('authentication is unavailable');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  /** Doctor on a checkout whose tools are the shell scripts given; a missing one is not on PATH. */
  const preflight = async (capability: string | string[], tools: Record<string, string>, o: { args?: string[]; agentCommand?: string; origin?: string | null;
    env?: Record<string, string>; config?: Record<string, unknown>; timeoutMs?: number } = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-doctor-474-'));
    try {
      const checkout = join(dir, 'checkout');
      const bin = join(dir, 'bin');
      const config = join(dir, 'runner.json');
      const calls = join(dir, 'calls');
      mkdirSync(join(checkout, '.baton'), { recursive: true });
      mkdirSync(bin);
      writeFileSync(calls, '');
      execFileSync('git', ['init', '-q', checkout]);
      if (o.origin !== null) execFileSync('git', ['-C', checkout, 'remote', 'add', 'origin', o.origin ?? 'https://github.com/Example/Arena.git']);
      if (o.agentCommand) writeFileSync(join(checkout, '.baton', 'baton.json'), JSON.stringify({ agent_command: o.agentCommand }));
      writeFileSync(config, JSON.stringify({ mask_env: ['BATON_TOKEN'], ...o.config }));
      for (const [name, body] of Object.entries(tools)) writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> '${calls}'\n${body}\n`, { mode: 0o700 });
      const baton = vi.fn(async () => Response.json({ hostname: 'vm-a', capabilities: [capability].flat() }, { headers: versions }));
      const text: string[] = [];
      const json: string[] = [];
      const args = ['--home', checkout, '--config', config, ...o.args ?? []];
      const env = { ...runnerEnv, ...o.env, PATH: bin };
      const code = await doctorMain([...args, '--json'], baton, env, (line) => json.push(line), o.timeoutMs);
      const called = readFileSync(calls, 'utf8').split('\n').filter(Boolean);
      expect(await doctorMain(args, baton, env, (line) => text.push(line), o.timeoutMs)).toBe(code);
      const checks = (JSON.parse(json[0]) as { checks: { check: string; status: string; detail?: string; fix?: string }[] }).checks;
      return { code, called, output: [...text, ...json].join('\n'), row: (check: string) => checks.find((c) => c.check === check) };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };

  it('S-BTN-468: doctor probes the selected host Codex only when opted in', async () => {
    const tools = { codex: '[ "$#" -eq 7 ] && [ "$1" = exec ] && echo ready', opencode: 'echo ready' };
    const opts = { args: ['--harness', 'codex'], agentCommand: 'opencode run prompt' };
    const arena = await preflight('llm-call', tools, opts);
    expect(arena.called).toEqual([expect.stringMatching(/^opencode run /)]);
    expect(arena.row('capability llm-call')?.detail).toContain('working-tree probe only; legs use the claim\'s revision');
    const host = await preflight('llm-call', tools, { ...opts, args: [...opts.args, '--host-harness'] });
    expect(host.called).toEqual([expect.stringMatching(/^codex exec /)]);
    expect(host.row('capability llm-call')?.status).toBe('pass');
  });

  const apiOnly = '[ "$1" = api ]';
  const login = '[ "$1 $2" != "auth status" ]';

  // B-714: a proxy adds the real credential, so the stored token says nothing about access.
  it('S-BTN-474: passes the forge login on a read of origin that works, whatever gh says about the stored token', async () => {
    const t = await preflight('create-pr', { gh: apiOnly, git: 'exit 0' });
    expect(t.code).toBe(0);
    expect(t.row('create-pr: forge login')).toEqual({ check: 'create-pr: forge login', status: 'pass' });
    expect(t.row('capability create-pr')?.status).toBe('pass');
    expect(t.called).toEqual(['gh api --hostname github.com --silent repos/example/arena',
      expect.stringMatching(/^git push --dry-run --no-verify origin HEAD:refs\/baton\/doctor-/)]);
  });

  it.each([
    ['the read and the stored token both fail', 'exit 1'],
    ['only the stored token is good', '[ "$1" = auth ]'],
  ])('S-BTN-474: fails the forge login when %s', async (_name, gh) => {
    const t = await preflight('create-pr', { gh, git: 'exit 0' });
    expect(t.code).toBe(1);
    expect(t.row('create-pr: forge login')).toMatchObject({ status: 'fail', fix: expect.stringContaining("read origin's repository") });
    expect(t.row('capability create-pr')?.status).toBe('fail');
  });

  it('S-BTN-474: a read does not stand for the dry-run push', async () => {
    const t = await preflight('create-pr', { gh: apiOnly, git: 'exit 1' });
    expect(t.row('create-pr: forge login')?.status).toBe('pass');
    expect(t.row('create-pr: dry-run push')?.status).toBe('fail');
    expect(t.row('capability create-pr')?.status).toBe('fail');
  });

  it.each([
    ['git@github.com:Example/Arena.git', '--hostname github.com '],
    ['ssh://git@github.com/Example/Arena.git', '--hostname github.com '],
    ['git@ssh.github.com:Example/Arena.git', '--hostname github.com '],
    ['https://github.example.com/Example/Arena', '--hostname github.example.com '],
    ['http://127.0.0.1:41999/git/Example/Arena', ''],
  ])('S-BTN-474: reads the repository origin names: %s', async (origin, host) => {
    const t = await preflight('create-pr', { gh: login, git: 'exit 0' }, { origin });
    expect(t.row('create-pr: forge login')?.status).toBe('pass');
    expect(t.called.find((c) => c.startsWith('gh api'))).toBe(`gh api ${host}--silent repos/example/arena`);
  });

  it.each([['https://gitlab.com/example/arena'], ['/srv/git/arena.git'], [null]])(
    'S-BTN-474: leaves the forge login unchecked, never passed, where gh has no repository to read: %s', async (origin) => {
      const t = await preflight('create-pr', { gh: 'exit 0', git: 'exit 0' }, { origin });
      expect(t.called.filter((c) => c.startsWith('gh'))).toEqual([]);
      expect(t.row('create-pr: forge login')).toMatchObject({ status: 'unchecked', detail: 'origin names no repository gh can read' });
      expect(t.row('capability create-pr')?.status).toBe('unchecked');
      expect((await preflight('create-pr', { git: 'exit 1' }, { origin })).row('capability create-pr')?.status).toBe('fail');
    });

  it.each([['https://github.example.com:8443/example/arena'], ['git@github-work:example/arena.git'], ['git@gitlab.example.com:group/sub/arena.git']])(
    "S-BTN-474: leaves the forge login unchecked where gh holds no login for origin's host: %s", async (origin) => {
      const t = await preflight('create-pr', { gh: 'exit 1', git: 'exit 0' }, { origin });
      expect(t.code).toBe(0);
      expect(t.called.filter((c) => c.startsWith('gh api'))).toEqual([]);
      expect(t.row('create-pr: forge login')).toMatchObject({ status: 'unchecked', detail: "gh has no login for origin's host" });
      expect(t.row('capability create-pr')?.status).toBe('unchecked');
    });

  it('S-BTN-474: fails a read that a login exists for, and a missing gh, on a host of its own', async () => {
    const origin = 'https://github.example.com/example/arena';
    for (const tools of [{ gh: '[ "$1" = auth ]', git: 'exit 0' }, { git: 'exit 0' }] as Record<string, string>[]) {
      expect((await preflight('create-pr', tools, { origin })).row('create-pr: forge login')?.status).toBe('fail');
    }
  });

  it.each([
    ['is missing', {}, 'opencode is not installed or not on PATH'],
    ['times out', { opencode: 'exec /bin/sleep 20' }, 'opencode timed out after 0.3s'],
    ['exits with an error', { opencode: 'exit 3' }, 'opencode exited with code 3'],
    ['is killed', { opencode: 'kill -TERM $$' }, 'opencode was stopped by SIGTERM'],
    ['answers something else', { opencode: 'echo not today' }, 'opencode gave another answer'],
  ])('S-BTN-474: says so when the agent %s', async (_name, tools: Record<string, string>, detail) => {
    const t = await preflight('llm-call', tools, { timeoutMs: 300 });
    expect(t.code).toBe(1);
    expect(t.row('capability llm-call')).toMatchObject({ status: 'fail', detail: `${detail} (working-tree probe only; legs use the claim's revision)` });
  });

  it('S-BTN-475: --capabilities narrows the preflight to the granted names it lists', async () => {
    const granted = ['llm-call', 'create-pr'];
    const tools = { gh: apiOnly, git: 'exit 0' };
    const whole = await preflight(granted, tools);
    expect(whole.code).toBe(1);
    expect(whole.row('capability llm-call')?.status).toBe('fail');
    const narrowed = await preflight(granted, tools, { args: ['--capabilities', 'create-pr'] });
    expect(narrowed.code).toBe(0);
    expect(narrowed.row('capability llm-call')).toBeUndefined();
    expect(narrowed.row('capability create-pr')?.status).toBe('pass');
    // It never enables: a name the grant lacks is refused, not proved.
    const wider = await preflight(granted, tools, { args: ['--capabilities', 'create-pr,agent-venue'] });
    expect(wider.row('runner declaration')).toMatchObject({ status: 'fail', detail: 'agent-venue' });
    expect(wider.row('capability agent-venue')).toBeUndefined();
  });

  it('S-BTN-474: reports a working-tree agent that differs from the harness the operator named', async () => {
    const note = (runs: string) => `the working tree names ${runs}, not --harness claude-code; legs use the claim's revision`;
    const named = { args: ['--harness', 'claude-code'], agentCommand: 'opencode run --auto prompt' };
    const missing = await preflight('llm-call', { claude: 'echo ready' }, named);
    expect(missing.row('runner config')).toEqual({ check: 'runner config', status: 'pass', detail: note('opencode') });
    expect(missing.row('capability llm-call')).toMatchObject({ status: 'fail', detail: "opencode is not installed or not on PATH (working-tree probe only; legs use the claim's revision)" });
    expect(missing.called).toEqual([]);
    // Whatever the grant holds.
    expect((await preflight('agent-venue', {}, named)).row('runner config')?.detail).toBe(note('opencode'));

    // Neither run nor named by its path.
    for (const [command, runs] of [['./odd-agent run', 'a custom command'], ['/opt/odd/opencode run', 'opencode']]) {
      const custom = await preflight('llm-call', { opencode: 'echo ready' }, { ...named, agentCommand: command });
      expect(custom.row('runner config')?.detail).toBe(note(runs));
      expect(custom.row('capability llm-call')).toEqual({ check: 'capability llm-call', status: 'unchecked', detail: 'Configure a runner.json check for this agent command' });
      expect(custom.called).toEqual([]);
      expect(custom.output).not.toContain('odd');
    }
  });

  it.each([
    ['the same program', { args: ['--harness', 'claude-code'], agentCommand: 'claude -p prompt' }],
    ['the same program by its path', { args: ['--harness', 'claude-code'], agentCommand: '/usr/local/bin/claude -p prompt' }],
    ['no agent_command in the checkout', { args: ['--harness', 'claude-code'] }],
    ['no harness named', { agentCommand: 'claude -p prompt' }],
  ])('S-BTN-474: says nothing about the harness with %s', async (_name, o) => {
    expect((await preflight('agent-venue', {}, o)).row('runner config')).toEqual({ check: 'runner config', status: 'pass' });
  });

  it('S-BTN-474: never prints what a child said', async () => {
    const secret = 'unlisted-credential-6d1f';
    const leak = `echo ${secret}; echo ${secret} >&2; exit 1`;
    const forge = await preflight('create-pr', { gh: leak, git: leak });
    expect(forge.row('create-pr: dry-run push')?.status).toBe('fail');
    expect(forge.output).not.toContain(secret);
    for (const opencode of [leak, `echo ${secret}`]) {
      const agent = await preflight('llm-call', { opencode });
      expect(agent.row('capability llm-call')?.status).toBe('fail');
      expect(agent.output).not.toContain(secret);
    }
  });

  it('signs the read-only sync diagnostic with the configured sync key ahead of a bearer token', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-doctor-sync-'));
    try {
      const key = join(dir, 'id_ed25519');
      execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key], { stdio: 'ignore' });
      mkdirSync(join(dir, '.baton'));
      writeFileSync(join(dir, '.baton', 'baton.json'), JSON.stringify({ baton_url: 'https://baton.invalid' }));
      const baton = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ repository: 'arena' }, { headers: versions }));
      const output: string[] = [];
      expect(await doctorMain(['--role', 'sync', '--repository', 'arena', '--home', dir], baton, {
        BATON_SYNC_KEY: key, BATON_SYNC_TOKEN: 'unused-sync-token',
      }, (line) => output.push(line))).toBe(0);
      expect(baton.mock.calls).toEqual([[new URL('https://baton.invalid/v1/sync/doctor'), expect.objectContaining({
        headers: expect.objectContaining({ Signature: expect.stringMatching(/^sig1=:/) }), redirect: 'manual',
      })]]);
      expect(baton.mock.calls[0][1]?.headers).not.toHaveProperty('Authorization');
      expect(output).toContain('pass sync key known: HTTP 200');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it.each([['arena', 0, 'pass'], ['other-arena', 1, 'fail']])('uses Actions OIDC and checks the authenticated arena %s', async (repository, code, status) => {
    const oidc = 'https://actions.invalid/token?api-version=1';
    const baton = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ value: 'synthetic-oidc-token' }))
      .mockResolvedValueOnce(Response.json({ repository }, { headers: versions }));
    const output: string[] = [];
    expect(await doctorMain(['--role', 'sync', '--repository', 'arena'], baton, {
      BATON_URL: 'https://baton.invalid/', ACTIONS_ID_TOKEN_REQUEST_URL: oidc, ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'synthetic-actions-token',
    }, (line) => output.push(line))).toBe(code);
    expect(baton.mock.calls).toEqual([
      [new URL(`${oidc}&audience=https%3A%2F%2Fbaton.invalid`), expect.objectContaining({ headers: { Authorization: 'Bearer synthetic-actions-token' } })],
      [new URL('https://baton.invalid/v1/sync/doctor'), expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer synthetic-oidc-token' }) })],
    ]);
    expect(output.join('\n')).toContain(`${status} sync key known`);
    expect(output.join('\n')).not.toMatch(/synthetic-(actions|oidc)-token/);
  });

  it('requires an explicit origin for an existing sync bearer', async () => {
    const root = mkdtempSync(join(tmpdir(), 'baton-doctor-bearer-'));
    const token = 'synthetic-sync-bearer';
    const env = { BATON_HOME: root, BATON_SYNC_TOKEN: token };
    const checkoutOrigin = 'https://checkout-baton.invalid';
    const trustedOrigin = 'https://operator-baton.invalid';
    const baton = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ repository: 'arena' }, { headers: versions }));
    const args = ['--role', 'sync', '--repository', 'arena'];
    const output: string[] = [];
    try {
      mkdirSync(join(root, '.baton'));
      writeFileSync(join(root, '.baton', 'baton.json'), JSON.stringify({ baton_url: checkoutOrigin }));
      expect(await doctorMain(args, baton, env, (line) => output.push(line))).toBe(1);
      expect(baton.mock.calls).toEqual([[new URL('/v1/sync/doctor', checkoutOrigin), expect.objectContaining({
        headers: { 'Baton-Client': expect.any(String) }, redirect: 'manual',
      })]]);
      expect(output.join('\n')).toContain('set a trusted --url or BATON_URL');
      expect(output.join('\n')).not.toContain(token);

      expect(await doctorMain(args, baton, { ...env, BATON_URL: trustedOrigin }, vi.fn())).toBe(0);
      expect(baton).toHaveBeenLastCalledWith(new URL('/v1/sync/doctor', trustedOrigin), expect.objectContaining({
        headers: expect.objectContaining({ Authorization: `Bearer ${token}` }), redirect: 'manual',
      }));
      const transport = vi.fn();
      vi.stubEnv('BATON_SYNC_KEY', undefined);
      vi.stubEnv('BATON_SYNC_TOKEN', token);
      await expect(syncMain({ ...parseSyncArgs([], env), transport })).rejects.toThrow('requires a trusted origin in --url or BATON_URL');
      expect(transport).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each([
    { source: 'checkout only', flag: undefined, envUrl: undefined, origin: 'https://private-baton.invalid' },
    { source: 'environment with trailing slash', flag: undefined, envUrl: 'https://env-baton.invalid/', origin: 'https://env-baton.invalid' },
    { source: 'flag with trailing slash', flag: 'https://flag-baton.invalid/', envUrl: 'https://env-baton.invalid', origin: 'https://flag-baton.invalid' },
    { source: 'mixed-case host and explicit default port', flag: 'https://Baton.invalid:443/', envUrl: undefined, origin: 'https://Baton.invalid:443' },
  ])('uses the same endpoint and OIDC audience as sync with $source', async ({ flag, envUrl, origin }) => {
    const root = mkdtempSync(join(tmpdir(), 'baton-doctor-origin-'));
    const oidc = 'https://actions.invalid/token';
    const fakeToken = 'synthetic-oidc-token';
    const env = { BATON_HOME: root, BATON_URL: envUrl, ACTIONS_ID_TOKEN_REQUEST_URL: oidc, ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'synthetic-actions-token' };
    const urlArgs = flag ? ['--url', flag] : [];
    const tokenRequest = new URL(oidc);
    tokenRequest.searchParams.set('audience', origin);
    const fake = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ value: fakeToken }))
      .mockResolvedValueOnce(Response.json({ repository: 'arena' }, { headers: versions }))
      .mockResolvedValueOnce(Response.json({ value: fakeToken }));
    const observation = vi.fn(async (_req: Request) => Response.json({ code: 'forbidden' }, { status: 403 }));
    try {
      mkdirSync(join(root, '.baton'));
      writeFileSync(join(root, '.baton', 'baton.json'), JSON.stringify({ baton_url: 'https://private-baton.invalid' }));
      execFileSync('git', ['init', '-q', root]);
      execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Fixture', '--allow-empty', '--no-gpg-sign']);
      expect(await doctorMain(['--role', 'sync', '--repository', 'arena', ...urlArgs], fake, env, vi.fn())).toBe(0);
      vi.stubEnv('BATON_SYNC_KEY', undefined);
      vi.stubEnv('BATON_SYNC_TOKEN', undefined);
      vi.stubEnv('ACTIONS_ID_TOKEN_REQUEST_URL', env.ACTIONS_ID_TOKEN_REQUEST_URL);
      vi.stubEnv('ACTIONS_ID_TOKEN_REQUEST_TOKEN', env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);
      vi.stubGlobal('fetch', fake);
      expect(await syncMain({ ...parseSyncArgs(urlArgs, env), transport: observation, log: vi.fn() })).toBe(1);
      expect(fake.mock.calls.map(([url]) => url)).toEqual([tokenRequest, new URL('/v1/sync/doctor', origin), tokenRequest]);
      expect(fake.mock.calls[1][1]?.headers).toHaveProperty('Authorization', `Bearer ${fakeToken}`);
      expect(observation).toHaveBeenCalledTimes(1);
      const [[req]] = observation.mock.calls;
      expect(req.url).toBe(new URL('/v1/sync/observation', origin).href);
      expect(req.headers.get('Authorization')).toBe(`Bearer ${fakeToken}`);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('reports stale sync and failed floors separately from a successful unsigned webhook probe', async () => {
    const output: string[] = [];
    const fake = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ sync_age_s: 901, webhook: 'github-app', broken_floors: [{}] }, { headers: versions }))
      .mockResolvedValueOnce(Response.json({ code: 'unauthenticated' }, { headers: versions, status: 401 }));
    expect(await doctorMain(['--role', 'owner', '--dev'], fake, { BATON_URL: 'https://baton.invalid', BATON_TOKEN: 'fake-token' }, (line) => output.push(line))).toBe(1);
    expect(output.join('\n')).toMatch(/fail sync freshness/);
    expect(output.join('\n')).toMatch(/fail policy floors/);
    expect(output.join('\n')).toMatch(/pass webhook probe/);
    expect(fake.mock.calls[1][1]?.headers).not.toHaveProperty('Authorization');
  });
});

describe('S-BTN-378 unsupported protocol entries', () => {
  const schema = 'std:future-message@1';
  const outputs = [{ name: 'result', schema, value: 'useful work' }];
  const client = 'baton/0.1.5+dev.012345abcdef';
  const definition = {
    start: 'filed', start_leg: 'plan', end: ['done'], stations: { filed: {}, planned: {}, done: {} },
    legs: { plan: { from: ['filed'], to: 'planned', max_runs: 3 }, apply: { from: ['planned'], to: 'done' } },
  };
  function withRun(api: BatonApi, dir: string) {
    const stateFile = join(dir, 'runner.json');
    const state = new StateFile(stateFile);
    const options = { api, home: dir, repository: 'docs', stateFile, courses: [], beatEvery: 100,
      now: () => 0, verbose: false, homeScope: [], log: vi.fn() };
    const host = { retire: vi.fn(), savePlace: vi.fn(), ensureLegLocks: async () => true, isStopping: () => false, isDraining: () => false };
    const sidecar = { tick: vi.fn(), leaseLost: false, parkEnd: vi.fn(), ackEnd: vi.fn(), landWithdrawal: vi.fn(),
      holdWithdrawal: vi.fn(), releaseWithdrawal: vi.fn() };
    const run = new ClaimRun(dir, options, state, { source: 'test', start: vi.fn(), stop: vi.fn(), exec: vi.fn(), end: vi.fn() }, sidecar, host);
    return { run, state, host, sidecar };
  }

  function withSidecar(api: BatonApi, state: StateFile, now: () => number) {
    return new Sidecar({ api, stateFile: state.path, hostname: 'vm-a', session: 's-vm-a', harness: 'opencode', capabilities: ['agent-venue'],
      repository: 'docs', courses: [{ course: 'roadmap-pr', version: 3 }], readConcurrency: () => 1, beatEvery: 100,
      now, log: vi.fn(), executor: { source: 'test' } }, state, null, () => ({ live: [], persisted: state.get().claims ?? [], epoch: 0, pendingRequests: 0 }), () => {});
  }

  it('S-BTN-452: the runner channel and claim reply boundary agree with the wire examples', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-wire-'));
    try {
      const { run } = withRun({ conditions: async () => ({ condition_id: 1 }) } as unknown as BatonApi, dir);
      const course = { course: 'test', scripts: new Map(), scratch: dir, graph: graphOf(definition), schema: stdSchema,
        outputSchema: (_leg: string, name: string) => name === 'url' ? 'std:url@1' : undefined };
      for (const [id, fixture] of Object.entries(protocolExamples)) {
        if (!id.startsWith('channel:')) continue;
        for (const [values, ok] of [[fixture.valid, true], [fixture.invalid, false]] as const) {
          for (const req of values) {
            const socket = join(dir, 'leg.sock');
            const channel = await LegChannel.serve(socket);
            try {
              channel.listen(run['channelHandler'](course, 'plan', { claim: { station: 'filed' } }));
              const answer = await callChannel(socket, req as { op: string }, 1000);
              expect(answer.ok, `${id}: ${JSON.stringify(answer)}`).toBe(ok);
            } finally { channel.close(); }
          }
        }
      }
      const claim = { claim_id: 1, ticket_id: 'docs:T-1', nonce: 'nonce', snapshot_sha: 'a'.repeat(40), station: 'filed', legs: ['plan'] };
      const answers = protocolExamples['claim:decision_answers'];
      for (const decision_answers of answers.valid) expect(isClaimAnswer({ ...claim, decision_answers })).toBe(true);
      for (const decision_answers of answers.invalid) expect(isClaimAnswer({ ...claim, decision_answers })).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('S-BTN-452: the runner checks standard values at the artifact read boundary', async () => {
    for (const [id, fixture] of Object.entries(protocolExamples)) {
      if (!id.startsWith('std:') || id === 'std:api-capacity@1' || !unboundedAt(id, stdSchema)) continue;
      const read = (value: unknown) => readArtifact('.', { name: 'fixture', schema: id, value }, stdSchema, { git: [], web: [], buckets: [] });
      for (const value of fixture.valid) await expect(read(value), id).resolves.toEqual(value);
      for (const value of fixture.invalid) await expect(read(value), id).rejects.toThrow(`value fails ${id}`);
    }
  });

  it('S-BTN-383: releases a stamped claim before advancing or running', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-unsupported-'));
    try {
      const script = join(dir, 'plan.mjs');
      writeFileSync(script, `// baton-protocol: ${schema}\nthrow new Error('must not import');\n`);
      const end = vi.fn(async () => ({ ok: true }));
      const advance = vi.fn();
      const { run } = withRun({ client, end, advance } as unknown as BatonApi, dir);
      const execute = vi.spyOn(run as unknown as { executeLeg: () => void }, 'executeLeg');
      const loaded = { course: 'test', scripts: new Map([['plan', script]]), scratch: dir, graph: graphOf(definition), schema: stdSchema, outputSchema: () => undefined };
      await run['legLoop']({ ...minimalClaim, legs: ['plan'], station: 'filed' }, { course: loaded, scratch: dir, signedControl: {}, ticketFile: null, read: null });
      expect(advance).not.toHaveBeenCalled();
      expect(execute).not.toHaveBeenCalled();
      expect(end).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ end_reason: 'released:unsupported', unsupported: schema, detail: expect.stringContaining(client) }));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('S-BTN-383: declares its code even with an unresolved pinned source at another commit', () => {
    const dir = home();
    try {
      writeFileSync(join(dir, '.baton', 'baton.json'), JSON.stringify({ courses: [{ id: 'relay', source: `github:immediately-run/baton@${'b'.repeat(40)}:.baton/courses/standard-create-pr` }] }));
      const state = new StateFile(join(dir, 'runner.json'));
      const sidecar = withSidecar({} as BatonApi, state, () => 0);
      expect(sidecar['declaringList']().filter((c) => c.startsWith('runner:'))).toEqual(runnerProtocolCapabilities());
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('names the unknown local schema in the leg result and both channel paths', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-unsupported-'));
    try {
      const course = { course: 'test', scripts: new Map(), scratch: dir, graph: graphOf(definition), schema: stdSchema, outputSchema: () => schema };
      const fault = `the runner does not know schema ${schema}`;
      await expect(checkLegOutputs(dir, course, 'plan', 'planned', outputs, { git: [], web: [], buckets: [] })).rejects.toThrow(fault);
      const { run } = withRun({} as BatonApi, dir);
      const handler = run['channelHandler'](course, 'plan', { claim: { station: 'filed' } });
      await expect(handler({ op: 'output', name: 'result', value: 'work' })).rejects.toThrow(fault);
      await expect(handler({ op: 'done', result: { reached: 'planned', next: 'apply', outputs } })).rejects.toThrow(fault);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('S-BTN-383: accepts both done request forms and refuses absent or conflicting endings', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-done-channel-'));
    try {
      const { run } = withRun({} as BatonApi, dir);
      const course = { course: 'test', scripts: new Map(), scratch: dir, graph: graphOf(definition), schema: stdSchema, outputSchema: () => undefined };
      const handler = run['channelHandler'](course, 'plan', { claim: { station: 'filed' } });
      await expect(handler({ op: 'done', reached: 'planned', next: 'apply' })).resolves.toMatchObject({ ok: true });
      await expect(handler({ op: 'done', result: { reached: 'planned', next: 'apply', suspend: true } })).resolves.toMatchObject({ ok: true });
      // @ts-expect-error Raw JSON can omit both variants.
      await expect(handler({ op: 'done' })).resolves.toMatchObject({ ok: false, error: 'malformed channel result' });
      // @ts-expect-error Raw JSON can mix the direct and nested forms.
      await expect(handler({ op: 'done', reached: 'planned', result: { reached: 'planned' } })).resolves.toMatchObject({ ok: false });
      // @ts-expect-error Raw JSON can combine exclusive endings.
      await expect(handler({ op: 'done', result: { reached: 'planned', end: 'done', suspend: true } })).resolves.toMatchObject({ ok: false, error: 'malformed channel result' });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('S-BTN-383: accepts inline and pointer output requests but not absent or mixed content', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-output-channel-'));
    try {
      const { run } = withRun({} as BatonApi, dir);
      const name = 'url';
      const course = { course: 'test', scripts: new Map(), scratch: dir, graph: graphOf(definition), schema: stdSchema,
        outputSchema: (_leg: string, key: string) => key === name ? 'std:url@1' : undefined };
      const handler = run['channelHandler'](course, 'plan', { claim: { station: 'filed' } });
      const value = { url: 'https://example.test/work' };
      const uri = `git:example/repo#blob=${'a'.repeat(40)}` as const;
      const digest = `sha256:${'a'.repeat(64)}` as const;
      await expect(handler({ op: 'output', name, value })).resolves.toEqual({ ok: true });
      await expect(handler({ op: 'output', name, uri })).resolves.toEqual({ ok: true });
      await expect(handler({ op: 'output', name, uri, digest })).resolves.toEqual({ ok: true });
      const commit = `git:example/repo@${'b'.repeat(40)}:dir/.file` as const;
      await expect(handler({ op: 'output', name, uri: commit })).resolves.toEqual({ ok: true });
      for (const uri of ['https://example.test/work', 's3://example-bucket/work?versionId=v1'] as const) {
        // @ts-expect-error Raw JSON can omit the required digest.
        await expect(handler({ op: 'output', name, uri })).rejects.toThrow('carries its sha256:<hex> digest');
        await expect(handler({ op: 'output', name, uri, digest })).resolves.toEqual({ ok: true });
      }
      for (const [uri, limit] of [
        [`https://example.test/x${'\u{1f600}'.repeat(489)}`, 1000],
        [`s3://example-bucket/x${'\u{1f600}'.repeat(495)}?versionId=v1`, 1024],
      ] as const) {
        expect(uri.length).toBe(limit);
        await expect(handler({ op: 'output', name, uri, digest })).resolves.toEqual({ ok: true });
        await expect(handler({ op: 'output', name, uri: `${uri}x`, digest })).rejects.toThrow('must be a git:, https:// or s3:// pointer');
      }
      // @ts-expect-error Raw JSON can name a Git repository without a commit/path or blob.
      await expect(handler({ op: 'output', name, uri: 'git:example/repo' })).rejects.toThrow('must be a git:, https:// or s3:// pointer');
      // @ts-expect-error Raw JSON can give an unversioned S3 URI.
      await expect(handler({ op: 'output', name, uri: 's3://example-bucket/work', digest })).rejects.toThrow('must be a git:, https:// or s3:// pointer');
      for (const uri of [`${commit}/../work`, `${commit}//work`, `${commit}${'x'.repeat(512)}`, 'git:example/repo#blob=main',
        's3://example-bucket/work?versionId=', 'https://example.test/with space'] as const) {
        await expect(handler({ op: 'output', name, uri, digest })).rejects.toThrow('must be a git:, https:// or s3:// pointer');
      }
      // @ts-expect-error Raw JSON can omit both variants.
      await expect(handler({ op: 'output', name })).rejects.toThrow('gives exactly one of uri and value');
      // @ts-expect-error Raw JSON can mix the inline and pointer forms.
      await expect(handler({ op: 'output', name, value, uri })).resolves.toEqual({ ok: false, error: 'give either a value or a pointer' });
      // @ts-expect-error A digest is only valid on the pointer form.
      await expect(handler({ op: 'output', name, value, digest })).resolves.toEqual({ ok: false, error: 'give either a value or a pointer' });
      // @ts-expect-error A null pointer field is still present in raw JSON.
      await expect(handler({ op: 'output', name, value, uri: null })).resolves.toEqual({ ok: false, error: 'give either a value or a pointer' });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it.each(['future', `${'x'.repeat(113)}@1`, null])('rejects invalid unsupported entry %s', (unsupported) => {
    expect(() => checkEnd({ end_reason: 'released:unsupported', unsupported })).toThrow(expect.objectContaining({ code: 'invalid-params' }));
  });

  it('backs off twice, then holds; spools the refused outputs and links only the reported archive', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-unsupported-'));
    try {
      const publisherToken = 'synthetic archive token with "quotes"\nand a newline';
      const publisherNamed = 'synthetic named archive value';
      const publisherHostNamed = 'synthetic value named only by runner.json';
      const publisherNumber = 12345678;
      const publisherComposite = [314159, 265358];
      const affected = ['left', 'right'].map((name) => ({ ...outputs[0], name, value: `${name} envelope` }));
      const publisherCrossEntry = JSON.stringify(affected).slice(1, -1);
      const independent = { ...outputs[0], name: 'independent', value: 'independent envelope' };
      const refusedOutputs = [{ ...outputs[0], value: {
        text: `useful work: ${publisherToken}, ${publisherNamed}, ${publisherHostNamed}`,
        numbers: [publisherNumber, 42],
        composite: publisherComposite,
        [publisherNamed]: 'unaffected value',
        '***': 'existing field',
      } }, ...affected, independent];
      let now = Date.parse('2026-12-03T11:00:00Z');
      await setClock(now);
      const board = new Git();
      board.registry = [course(3, 3, { course: definition })];
      board.add('T-1', {}, placed('filed', [], [['plan', 'ready']]));
      expect((await board.post()).status).toBe(200);
      await cutover();
      const { id, secret } = await register('vm-a');
      const refusals: unknown[] = [];
      const api = new BatonApi({ url: ORIGIN, client,
        auth: () => ({ Authorization: `Bearer ${TOKENS['vm-a']}`, 'X-Runner-Secret': secret }),
        transport: async (req) => {
          const response = await hostCall(req);
          if (!response.ok) refusals.push(await response.clone().json());
          return response;
        } });
      for (let attempt = 1; attempt <= 3; attempt++) {
        const request = await claimItem('vm-a', secret, { ticket_id: 'docs:T-1' });
        expect(request.json, `attempt ${attempt}: ${JSON.stringify(request.json)}`).toHaveProperty('claim_id');
        const offered = request.json;
        const claim = offered.claim_id as number;
        const { run_id, run: ordinal } = await api.advance(claim, { leg: 'plan' });
        expect(ordinal).toBe(attempt);
        const { run, state, sidecar } = withRun(api, dir);
        run.place.run_id = run_id;
        const answer = await run['advance'](claim, { leg: 'apply', reached: 'planned', outputs: refusedOutputs }, 'planned');
        expect(refusals.at(-1)).toMatchObject({ rule_code: 'output-invalid', unsupported: schema });
        expect(answer).toMatchObject({ settle: { end_reason: 'released:unsupported', unsupported: schema, detail: expect.stringContaining(client) } });
        if (!('settle' in answer)) throw new Error('Baton accepted an unknown schema');
        expect(JSON.parse(readFileSync(`${state.view}.${run_id}.refused.jsonl`, 'utf8'))).toEqual({ claim_id: claim, refused_run: run_id, outputs_json: JSON.stringify(refusedOutputs) });
        const path = `refused/baton.test/${run_id}.jsonl`;
        let archiveSidecar: Sidecar | undefined;
        if (attempt === 1) {
          const remote = join(dir, 'archive.git');
          const source = join(dir, 'archive-source');
          const env = { ...process.env, GIT_AUTHOR_NAME: 'Archive test', GIT_AUTHOR_EMAIL: 'archive@example.test',
            GIT_COMMITTER_NAME: 'Archive test', GIT_COMMITTER_EMAIL: 'archive@example.test' };
          const git = (...args: string[]) => execFileSync('git', args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
          git('init', '--bare', '-b', 'main', remote);
          git('init', '-b', 'main', source);
          git('-C', source, 'commit', '--allow-empty', '-m', 'Initial archive');
          git('-C', source, 'push', remote, 'main');
          const config = join(dir, 'runner.json');
          writeFileSync(config, JSON.stringify({ mask_env: ['ARCHIVE_TEST_HOST_NAMED'] }));
          const args = ['cli/baton.mjs', 'archive-refused', state.view, run_id!, 'baton.test', 'immediately-run/claude-sessions', remote];
          execFileSync(process.execPath, args, { env: { ...env, BATON_PARENT: String(id), BATON_LEG_MASK_ENV: '["ARCHIVE_TEST_NAMED"]',
            BATON_CONFIG: config, ARCHIVE_TEST_TOKEN: publisherToken, ARCHIVE_TEST_NAMED: publisherNamed,
            ARCHIVE_TEST_HOST_NAMED: publisherHostNamed, ARCHIVE_TEST_NUMBER_TOKEN: String(publisherNumber),
            ARCHIVE_TEST_COMPOSITE_TOKEN: JSON.stringify(publisherComposite), ARCHIVE_TEST_CROSS_ENTRY_TOKEN: publisherCrossEntry },
            stdio: ['ignore', 'pipe', 'pipe'] });
          const blob = git('-C', remote, 'show', `HEAD:${path}`);
          expect(blob).not.toContain(publisherHostNamed);
          expect(blob).not.toContain(JSON.stringify(publisherComposite));
          const archived = JSON.parse(blob);
          expect(archived).toMatchObject({ claim_id: claim, refused_run: run_id });
          expect(archived.outputs_json).not.toContain(publisherCrossEntry);
          expect(JSON.parse(archived.outputs_json)).toEqual([{ ...outputs[0], value: {
            text: 'useful work: ***, ***, ***', numbers: ['***', 42], composite: '***', '*** (2)': 'unaffected value', '***': 'existing field',
          } }, independent]);
          state.set({ runner_id: id, secret, claims: [{ id: claim, ticket_id: 'docs:T-1', nonce: offered.nonce as string }] });
          archiveSidecar = withSidecar(api, state, () => now);
          await archiveSidecar.tick();
          expect(await rows('SELECT * FROM transcripts')).toEqual([]);
          expect(readFileSync(state.spool, 'utf8')).toContain(run_id);
        }
        await run['finish'](claim, answer.settle, null);
        expect(sidecar.parkEnd, JSON.stringify(refusals)).not.toHaveBeenCalled();
        expect(await rows('SELECT end_reason, status, station, failed_attempt FROM claims WHERE id = ?', claim))
          .toEqual([{ end_reason: 'released:unsupported', status: 'released', station: 'filed', failed_attempt: 1 }]);
        expect(await rows('SELECT COUNT(*) AS n FROM claim_legs WHERE abandoned_at IS NOT NULL')).toEqual([{ n: attempt }]);
        const condition = await rows("SELECT ref, detail_json, url FROM conditions WHERE claim_id = ? AND type = 'baton.unsupported'", claim);
        expect(condition).toEqual([{ ref: String(id), detail_json: JSON.stringify({ unsupported: schema, client_version: client.slice(6) }), url: null }]);
        if (archiveSidecar) {
          const invalid = await beat('vm-a', secret, { transcripts: [{ repo: 'immediately-run/claude-sessions', path, claim_id: claim,
            refused_run: 'r_' + '0'.repeat(26) }] });
          expect(invalid.json.transcripts_refused).toEqual([expect.objectContaining({ code: 'invalid-params' })]);
          await archiveSidecar.tick();
          expect(existsSync(state.spool)).toBe(false);
          expect(await rows('SELECT url FROM conditions WHERE claim_id = ?', claim)).toEqual([
            { url: `https://github.com/immediately-run/claude-sessions/blob/HEAD/${path}` },
          ]);
        }
        if (attempt < 3) {
          const overrides = await rows<{ retry_after: number; hold: number }>('SELECT retry_after, hold FROM ticket_overrides');
          const nominal = (attempt === 1 ? 1 : 4) * 3_600_000;
          expect(overrides[0].hold).toBe(0);
          expect(overrides[0].retry_after - now).toBeGreaterThanOrEqual(0.9 * nominal);
          expect(overrides[0].retry_after - now).toBeLessThanOrEqual(1.1 * nominal);
          now = overrides[0].retry_after + 1;
          await setClock(now);
          expect((await board.post()).status).toBe(200);
          await beat('vm-a', secret);
        }
      }
      expect(await rows('SELECT hold_reason FROM ticket_overrides')).toEqual([{ hold_reason: 'attempts-exhausted' }]);
      expect(await rows('SELECT * FROM leg_outputs')).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it.each([1, 2])('offers one recoverable run at max_runs: 1 after %i unsupported runs on an empty path', async (used) => {
    let now = Date.parse('2026-12-03T11:00:00Z');
    await setClock(now);
    const owner = await makeKey('ssh-ed25519', 'owner');
    const admin = await makeKey('ssh-ed25519', 'admin');
    await setAdminKeys(admin);
    expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
    const board = new Git().add('T-1', {}, placed('filed', [], [['plan', 'ready']]));
    const withLimit = (max_runs: number) => ({ ...definition, legs: { ...definition.legs, plan: { ...definition.legs.plan, max_runs } } });
    board.registry = [course(3, 3, { course: withLimit(used) })];
    expect((await board.post()).status).toBe(200);
    await cutover();
    const { secret } = await register('vm-a');
    const api = new BatonApi({ url: ORIGIN, client, transport: hostCall,
      auth: () => ({ Authorization: `Bearer ${TOKENS['vm-a']}`, 'X-Runner-Secret': secret }) });
    const claim = () => claimItem('vm-a', secret, { ticket_id: 'docs:T-1' });
    for (let ordinal = 1; ordinal <= used; ordinal++) {
      const started = await claim();
      expect(started.json).toHaveProperty('claim_id');
      expect((await api.advance(started.json.claim_id, { leg: 'plan' })).run).toBe(ordinal);
      await api.end(started.json.claim_id, { end_reason: 'released:unsupported', unsupported: schema });
      now += (ordinal === 1 ? 1 : 4) * 3_600_000 + 1;
      await setClock(now);
      if (ordinal === used && used > 1) board.registry = [course(4, 3, { course: withLimit(1) })];
      expect((await board.post()).status).toBe(200);
      await beat('vm-a', secret);
    }
    expect((await claim()).json.rule_code).toBe('blocked');
    const grant = await keyCall(owner, '/v1/owner/docs/tickets/T-1/resolve', { restart: 'grant' });
    expect(grant.status, JSON.stringify(grant.json)).toBe(200);
    const recovery = await claim();
    expect(recovery.json).toHaveProperty('claim_id');
    expect((await api.advance(recovery.json.claim_id, { leg: 'plan' })).run).toBe(1);
    await api.end(recovery.json.claim_id, { end_reason: 'released:unsupported', unsupported: schema });
    expect(await rows("SELECT detail_json FROM conditions WHERE type = 'baton.no-progress' AND outcome = 'open'"))
      .toEqual([{ detail_json: JSON.stringify({ station: 'filed', leg: 'plan' }) }]);
  });

  it('settles a dropped finishing end after retirement, without resending the outputs if the replacement drops too', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-parked-end-'));
    try {
      const bodies: Record<string, unknown>[] = [];
      const runId = `r_${'0'.repeat(26)}`;
      const secret = 'sensitive-test-string';
      const composite = [314159, 265358];
      const api = new BatonApi({ url: ORIGIN, client, auth: () => ({}), transport: async (req) => {
        bodies.push(await req.json() as Record<string, unknown>);
        if (bodies.length === 1 || bodies.length === 3) throw new Error('dropped end');
        if (bodies.length === 2) return Response.json({ code: 'not-eligible', rule_code: 'output-invalid',
          unsupported: schema, message: `Baton does not know ${schema}: ${secret}` }, { status: 409 });
        return Response.json({ ok: true });
      } });
      const { run, state, host, sidecar } = withRun(api, dir);
      const real = withSidecar(api, state, () => 0);
      sidecar.parkEnd.mockImplementation(real.parkEnd.bind(real));
      run.legSecrets = [secret, '98765432', JSON.stringify(composite)];
      run.place.run_id = runId;
      await run['finish'](1, { end_reason: 'done', outputs: [{ ...outputs[0], value: [secret, 98765432, 42, composite] }] }, null);
      expect(host.retire).toHaveBeenCalledOnce();
      run.legSecrets = [];
      run.place.run_id = null;
      await real['retryEnds']();
      expect(real.hasPendingEnds).toBe(true);
      await real['retryEnds']();
      expect(real.hasPendingEnds).toBe(false);
      expect(bodies[2]).toEqual({ end_reason: 'released:unsupported', unsupported: schema, detail: `${client}: Baton does not know ${schema}: ***` });
      expect(bodies[3]).toEqual(bodies[2]);
      expect(JSON.parse(readFileSync(`${state.view}.${runId}.refused.jsonl`, 'utf8'))).toEqual({
        claim_id: 1, refused_run: runId, outputs_json: JSON.stringify([{ ...outputs[0], value: ['***', '***', 42, '***'] }]),
      });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it.each(['advance', 'end'])('keeps the masked, bounded refusal from %s', async (path) => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-output-refusal-'));
    try {
      const sensitive = 'secret-synth-for-test';
      const message = `first line: ${sensitive}\nsecond line: ${'x'.repeat(220)}`;
      const ends: Record<string, unknown>[] = [];
      const api = new BatonApi({ url: ORIGIN, client, auth: () => ({}), transport: async (req) => {
        const body = await req.json() as Record<string, unknown>;
        if (body.end_reason === 'released:cannot-finish:contract-output') {
          ends.push(body);
          return Response.json({ ok: true });
        }
        return Response.json({ code: 'not-eligible', rule_code: 'output-invalid', message }, { status: 409 });
      } });
      const { run } = withRun(api, dir);
      run.legSecrets = [sensitive];
      if (path === 'advance') {
        const answer = await run['advance'](1, { leg: 'apply', reached: 'planned' }, 'planned');
        expect(answer).toHaveProperty('settle');
        if ('settle' in answer) await run['finish'](1, answer.settle, null);
      } else {
        await run['finish'](1, { end_reason: 'done' }, null);
      }
      expect(ends).toMatchObject([{ detail: expect.stringMatching(/^first line: \*\*\* second line: x+/) }]);
      expect(ends[0].detail).toHaveLength(200);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('settles an older Baton as transient without parking or reaping the run', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'baton-old-server-'));
    try {
      const bodies: unknown[] = [];
      const api = new BatonApi({ url: ORIGIN, client, auth: () => ({}), transport: async (req) => {
        const body = await req.json() as { end_reason: string };
        bodies.push(body);
        return body.end_reason === 'released:unsupported'
          ? Response.json({ code: 'invalid-params', message: 'unknown end reason' }, { status: 400 }) : Response.json({ ok: true });
      } });
      const { run, host, sidecar } = withRun(api, dir);
      const detail = `${client}: Baton does not know ${schema}`;
      const body = { end_reason: 'released:unsupported', unsupported: schema, detail };
      expect(await run['finish'](1, body, null)).toMatchObject({ end_reason: 'released:cannot-finish:transient' });
      expect(bodies).toEqual([body, { end_reason: 'released:cannot-finish:transient', detail }]);
      expect(host.retire).toHaveBeenCalledOnce();
      expect(sidecar.parkEnd).not.toHaveBeenCalled();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

const codex = selectHarness('codex')!;

it('S-BTN-468: reads Codex rollout usage but does not watch a shared activity store', () => {
  // Recorded using Codex exec 0.180.0 against a local mock Responses endpoint; non-usage fields removed.
  const rollout = readFileSync(new URL('../fixtures/codex-rollout.jsonl', import.meta.url), 'utf8');
  const repeated = rollout + rollout.trimEnd().split('\n').at(-1) + '\n{partial';
  expect(codex.usage(repeated, 'main')).toEqual({ records: [{
    id: '01a2bff0-5807-7e71-be27-a9e182e478d2:1', at: '2026-12-29T03:55:29.282Z',
    model: 'fixture-model', scope: 'main', input: 80, cacheRead: 20, cacheWrite5m: 0, cacheWrite1h: 0, output: 10,
  }], children: [] });
  const tmp = mkdtempSync(join(tmpdir(), 'baton-codex-activity-'));
  try {
    vi.stubEnv('CODEX_HOME', tmp);
    const sessions = join(tmp, 'sessions', '2026', '12', '29');
    mkdirSync(sessions, { recursive: true });
    for (const cwd of ['/checkout', '/other']) {
      writeFileSync(join(sessions, `rollout-${cwd.slice(1)}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { cwd } }) + '\n');
    }
    expect(builtinAgentActivityPaths('codex', '/checkout')).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
    rmSync(tmp, { recursive: true, force: true });
  }
});

it('S-BTN-468: the stub launches the snapshot agent or the opted-in host agent, but never Codex on reads_only', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'baton-host-harness-'));
  try {
    const checkout = join(tmp, 'checkout');
    const bin = join(tmp, 'bin');
    mkdirSync(join(checkout, '.baton'), { recursive: true });
    mkdirSync(bin);
    const log = join(tmp, 'spawn.json');
    for (const name of ['opencode', 'codex']) {
      writeFileSync(join(bin, name), `#!${process.execPath}\nrequire('node:fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify({name:${JSON.stringify(name)}, args:process.argv.slice(2), id:process.env.BATON_TICKET_ID}));\n`, { mode: 0o700 });
    }
    const git = (...args: string[]) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim();
    git('init', '-q');
    const override = '.baton/courses/test/legs/review.run.mjs';
    mkdirSync(join(checkout, '.baton/courses/test/legs'), { recursive: true });
    writeFileSync(join(checkout, override), 'export const run = (ctx, standard) => standard(ctx);\n');
    writeFileSync(join(checkout, '.baton', 'baton.json'), JSON.stringify({ agent_command: 'opencode run repo-prompt', host_harness: true }));
    git('add', '.baton');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'settings');
    const stub = makeLeg({ course: 'test', leg: 'review', reads: 'markers', spec: { position: { reached: 'done', next: null } },
      overridePath: override, shipped: { instructions: null } });
    const ctx = { checkout, ticket: { id: 'T-1' }, leg: 'review', snapshot: { sha: git('rev-parse', 'HEAD') }, claim: { station: 'start' } };
    vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
    vi.stubEnv('BATON_AGENT_COMMAND', codex.agentCommand);
    vi.stubEnv('BATON_HOST_AGENT_COMMAND', undefined);
    await stub.run(ctx);
    expect(JSON.parse(readFileSync(log, 'utf8'))).toEqual({ name: 'opencode', args: ['run', 'repo-prompt', 'T-1', 'review', checkout] });
    vi.stubEnv('BATON_HOST_AGENT_COMMAND', codex.agentCommand);
    await stub.run(ctx);
    const args = splitWords(codex.agentCommand).slice(1);
    expect(args.slice(0, -1)).toEqual(['exec', '--sandbox', 'danger-full-access', '-c', 'approval_policy="never"', '--']);
    expect(args.at(-1)).toContain('BATON_TICKET_ID identifies the ticket');
    expect(JSON.parse(readFileSync(log, 'utf8'))).toEqual({ name: 'codex', args, id: 'T-1' });
    writeFileSync(log, 'not launched');
    await expect(stub.run({ ...ctx, reads_only: true, review_store: checkout })).rejects.toThrow('reads_only refuses Codex');
    expect(readFileSync(log, 'utf8')).toBe('not launched');
  } finally {
    vi.unstubAllEnvs();
    rmSync(tmp, { recursive: true, force: true });
  }
});

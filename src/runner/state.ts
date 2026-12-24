// state.ts — the runner's local state (BATON_SPEC §6.4): one JSON file per session under
// `~/.cache/immediately-run/baton/`, mode 0600, holding the runner id, the runner secret, the
// active claim, the time of the last successful heartbeat, the lease the server granted and the
// sidecar's lease-lost flag — everything a harness hook or a leg session reads through
// `BATON_STATE` (read-only for them) and everything the fence computes from (R-BTN-26). The
// spool of transcript pointers and activity rows sits beside it (never in it, R-BTN-20).
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AdvanceAnswer, ClaimAnswer, NextLegs } from '../shared/runner-wire';
import type { CapabilityWithdrawal } from '../core/validate';

export interface RunnerState {
  /** Private supervisor record. Never included in hookView. */
  controller?: { target: string; generation: number };
  confirmed_runs?: { at: number; runs: Record<number, string> };
  event_cursors?: Record<string, number>;
  runner_id: number | null;
  incarnation: number | null;
  secret: string;
  /** The active claim as the runner knows it: id, ticket, nonce — the oldest of `claims`, kept
   *  because harness hooks and `BATON_STATE` readers read it (B-188). */
  claim: { id: number; ticket_id: string; nonce: string } | null;
  /** R-BTN-4, R-BTN-72 (B-188): every claim the runner holds, oldest first, each with what a
   *  restart within the lease needs to reattach to its running leg (`run_id`, the executor's
   *  `handle`, and the leg's place). Absent in a file written before B-188: its `claim` alone. */
  claims?: PersistedClaim[];
  /** S-BTN-210: cleanup-only handles, private even after their claim ends. */
  kept_sessions_to_stop?: KeptSessionCleanup[];
  /** S-BTN-210: an end prepared after hand-off, retained until delivery, independent of stop. */
  kept_claim_ends?: Record<number, Record<string, unknown>>;
  /** S-BTN-20: withdrawals that must stay declared through delivery of a saved end. */
  kept_end_withdrawals?: Record<number, CapabilityWithdrawal>;
  /** One claim request at a time; a response and its slot replace this intent atomically. */
  claiming?: { request: { request_id: string; ticket_id?: string; legs?: string[] }; checkout: string; start_before?: number } | null;
  /** Epoch ms of the last heartbeat Baton answered (R-BTN-6). */
  last_ok: number | null;
  /** The lease the server granted, in seconds. */
  lease_timeout_s: number | null;
  /** Set when the sidecar's own computation — or a refused heartbeat — lost the lease. */
  lease_lost: boolean;
  lease_lost_because: string | null;
  /** B-86: the capabilities the last answered heartbeat declared — what `--capabilities`
   *  chose, narrowed from the grant. Null until a beat answers. */
  declared: string[] | null;
}

export interface KeptSessionCleanup {
  claim_id: number;
  handle: Record<string, unknown>;
}

export type DispatchBounds = { legs?: string[]; maxLegs?: number; until?: number };

/** R-BTN-72 (B-188): one held claim as the state file keeps it — the claim, and, while a leg
 *  runs, its run and the executor's handle (its JSON data), the leg's place and its ctx: what a
 *  restart within the lease reattaches with. */
export interface PersistedClaim {
  id: number;
  ticket_id: string;
  nonce: string;
  /** The claim's `request_id`: a claim retried by it answers the same claim (G-BTN-2). */
  request_id?: string;
  /** The working tree the claim's legs run in (its own clone, or the home at one claim). */
  checkout?: string;
  claim_answer?: ClaimAnswer;
  /** Null records an originally unbounded invocation; absence is legacy state. */
  dispatch_bounds?: DispatchBounds | null;
  /** Last operation boundary for an executor using receipt recovery. */
  operation?: RecoveryOperation;
  /** Receipt for an arrival which finished the run before the handoff. */
  arrival?: { station: string; run_id: string };
  /** Concurrent raises never overwrite the pending executor call. */
  raises?: Record<string, { run_id: string; question_id?: string; request: Record<string, unknown>; condition_id?: number }>;
  /** Accepted channel ending, committed before the socket acknowledges it. */
  channel_result?: { run_id: string; result: unknown };
  /** Completed run and settlement hooks, retained while another operation is outstanding. */
  exec_result?: { run_id: string; result: unknown };
  hook_results?: { run_id: string; close?: { result: string | null }; handoff?: { result: string | null } };
  /** R-BTN-183: verified source text for a course with reads_only legs, private to the runner. */
  verified_ticket_text?: string;
  /** Runner-owned input directory of an in-flight read-only leg, retained for reattach. */
  review_ticket_dir?: string;
  run_id?: string | null;
  seq?: number | null;
  leg?: string | null;
  leg_started_at?: number;
  /** The station the running leg leaves. */
  at?: string | null;
  handle?: Record<string, unknown> | null;
  /** Host path copied into this leg's sandbox when the executor allocated it. */
  session_wrapper?: string;
  ctx?: Record<string, unknown> | null;
  /** S-BTN-210: the saved handle/ctx still name the finished leg, not this successor. */
  kept?: {
    script: string;
    leg: string;
    at: string;
    next: NextLegs;
    runId: string | null;
    seq: number | null;
    run: number | null;
    inputs: AdvanceAnswer['inputs'];
    since: number;
    advance_at?: number;
    advice?: unknown;
    evidence?: string;
  };
}

export interface RecoveryOperation {
  sent_at?: number;
  successor_script?: string;
  id: string;
  kind: 'advance' | 'start' | 'exec' | 'close' | 'handoff';
  run_id: string | null;
  session_id?: string;
  request: Record<string, unknown>;
  phase: 'pending' | 'answered';
  reply?: unknown;
}

export const emptyState = (): RunnerState => ({ runner_id: null, incarnation: null, secret: '', claim: null, last_ok: null, lease_timeout_s: null, lease_lost: false, lease_lost_because: null, declared: null });

/** §6.3's margin (R-BTN-6): two missed beats of the 2-minute cadence. */
export const LEASE_MARGIN_MS = 4 * 60_000;

/** Whether the lease is lost from the wall clock alone (R-BTN-26): every fence computes this
 * itself from the state file, never trusting only the sidecar's flag. */
export function leaseLostFrom(s: RunnerState, now: number): boolean {
  if (s.lease_lost) return true;
  if (s.last_ok == null || s.lease_timeout_s == null) return false;
  return now - s.last_ok >= s.lease_timeout_s * 1000 - LEASE_MARGIN_MS;
}

export interface StateBacking {
  read(): RunnerState;
  write(state: RunnerState): void;
  failed(): boolean;
  legacyPath: string | null;
}

/** An allowlist, including nested claims: no private data can hitch a ride on a new field. */
export function hookView(s: RunnerState) {
  const claim = ({ id, ticket_id, nonce, run_id, leg, at }: PersistedClaim) => ({ id, ticket_id, nonce, run_id, leg, at });
  return { runner_id: s.runner_id, claim: s.claim && claim(s.claim), claims: s.claims?.map(claim),
    last_ok: s.last_ok, lease_timeout_s: s.lease_timeout_s, lease_lost: s.lease_lost };
}

/** A state file at `path`, created on first write with mode 0600 (§6.4). */
export class StateFile {
  private s: RunnerState;
  constructor(readonly path: string, private readonly backing?: StateBacking) {
    this.s = backing ? backing.read() : existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as RunnerState) : emptyState();
  }
  get(): RunnerState {
    return { ...this.s, lease_lost: this.s.lease_lost || this.failed, claim: this.s.claim ? { ...this.s.claim } : null, ...(Array.isArray(this.s.claims) ? { claims: this.s.claims.map((c) => ({ ...c })) } : {}) };
  }
  /** Update and persist atomically enough for one machine's own readers. */
  set(patch: Partial<RunnerState>): void {
    if (this.backing) {
      const next = { ...this.s, ...patch };
      this.backing.write(next);
      this.s = next;
      return;
    }
    this.s = { ...this.s, ...patch };
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    writeFileSync(`${this.path}.tmp`, JSON.stringify(this.s), { mode: 0o600 });
    chmodSync(`${this.path}.tmp`, 0o600);
    renameSync(`${this.path}.tmp`, this.path);
    const { secret: _secret, claims, kept_sessions_to_stop: _stops, kept_claim_ends: _ends, kept_end_withdrawals: _withdrawals, ...view } = this.s;
    const publicClaims = claims?.map(({ id, ticket_id, nonce, run_id, leg, at }) => ({ id, ticket_id, nonce, run_id, leg, at }));
    writeFileSync(`${this.view}.tmp`, JSON.stringify({ ...view, claims: publicClaims }), { mode: 0o600 });
    renameSync(`${this.view}.tmp`, this.view);
  }
  rememberKeptStop(claim_id: number, handle: Record<string, unknown> | null, end?: Record<string, unknown>, withdrawal?: CapabilityWithdrawal): void {
    const stops = this.s.kept_sessions_to_stop ?? [];
    const addStop = handle != null && !stops.some((s) => s.handle.session_id === handle.session_id);
    const patch: Partial<RunnerState> = {};
    if (addStop) patch.kept_sessions_to_stop = [...stops, { claim_id, handle }];
    if (end) {
      patch.kept_claim_ends = { ...this.s.kept_claim_ends, [claim_id]: end };
      if (withdrawal || this.s.kept_end_withdrawals?.[claim_id]) {
        const withdrawals = { ...this.s.kept_end_withdrawals };
        if (withdrawal) withdrawals[claim_id] = withdrawal;
        else delete withdrawals[claim_id];
        patch.kept_end_withdrawals = withdrawals;
      }
    }
    if (addStop || end) this.set(patch);
  }
  keptEnd(claimId: number): Record<string, unknown> | undefined {
    return this.s.kept_claim_ends?.[claimId];
  }
  forgetKeptEnd(claimId: number): void {
    if (!this.keptEnd(claimId)) return;
    const ends = { ...this.s.kept_claim_ends };
    delete ends[claimId];
    const withdrawals = { ...this.s.kept_end_withdrawals };
    delete withdrawals[claimId];
    this.set({ kept_claim_ends: ends, kept_end_withdrawals: withdrawals });
  }
  forgetKeptStop(session: unknown): void {
    const stops = this.s.kept_sessions_to_stop;
    if (stops?.some((s) => s.handle.session_id === session)) {
      this.set({ kept_sessions_to_stop: stops.filter((s) => s.handle.session_id !== session) });
    }
  }
  get view(): string { return `${this.path}.view`; }
  get failed(): boolean { return this.backing?.failed() ?? false; }
  get installed(): boolean { return this.backing !== undefined; }
  get spoolSources(): string[] {
    const legacy = this.backing?.legacyPath;
    return [this.spool, `${this.view}.spool.jsonl`, ...(legacy ? [`${legacy}.spool.jsonl`, `${legacy}.view.spool.jsonl`] : [])];
  }
  /** The spool beside the state file (§6.8): JSON lines a leg session appends, the runner drains. */
  get spool(): string {
    return join(`${this.path}.spool.jsonl`);
  }
}

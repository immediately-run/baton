#!/usr/bin/env node
// check-traces.mjs — replay each scenario's trace through the formal model (R3-1244; BATON_SPEC
// §15 R-BTN-29–31): test/integration/trace.ts writes one ITF trace per scenario test, the
// steps Baton took with the state projection after each; this turns each into a deterministic
// Quint run of model/baton.qnt — Baton's action, with the environment's steps that make it
// possible (the holder's push, git moving, time passing), then the projection the model must
// have reached — and fails naming the scenario, the step and the model action that would not
// accept it. A rejected trace is a step the implementation took that the checked model forbids.
//
// What the model abstracts (model/README.md, "Not modelled": other repositories, other
// courses, course changes, held histories and grants) the recorder already leaves out
// of the projection. A step the model has no action for — a claim the harness wrote itself, a
// course file that is not the model's, a required bar changed under a run — ends the part of
// the trace the model can judge; the checked prefix and the reason are printed for every trace,
// every such stop is pinned in test/integration/trace-scope.json (a new or moved one fails), and
// nothing is filtered to make a trace pass. `--write-scope` rewrites that list from a run.
//
//   node scripts/check-traces.mjs [trace files or directories]   (default: test/.traces)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { MAX_CLAIMS_CAP } from '../src/shared/runnerLimits.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'test', '.traces', '.qnt');

// ── the model's course and constants (model/baton.qnt) ───────────────────────────────────
export const START = 'filed';
/** R-BTN-35's git statuses that end an item (src/core/claims.ts GIT_ENDS). */
const GIT_ENDS = ['done', 'superseded', 'deferred', 'deprioritized'];
export const LEGS = ['implement', 'review', 'fix', 'adjudicate', 'merge'];
export const FROM = { implement: ['filed'], review: ['pr-open', 'fixed'], fix: ['reviewed'], adjudicate: ['reviewed'], merge: ['reviewed', 'adjudicated'] };
export const TO = { implement: 'pr-open', review: 'reviewed', fix: 'fixed', adjudicate: 'adjudicated', merge: 'merged' };
const TIMEOUT = 4;
/** R-BTN-62: Baton voids an outstanding observation number at this age (src/core/observations.ts). */
const OBSERVATION_TTL_MS = 10 * 60_000;
const stationOf = (path) => path.reduce((_, l) => TO[l], START);
const COURSE = JSON.parse(readFileSync(join(ROOT, 'test', 'fixtures', 'courses', 'roadmap-pr', 'course.json'), 'utf8'));
// Deadlines do not change the model's graph. The trace maps their wall-clock intervals to ticks.
const withoutDeadlines = ({ legs, ...course }) => ({ ...course, legs: Object.fromEntries(Object.entries(legs)
  .map(([name, { max_duration, deadline_s, ...leg }]) => [name, leg])) });
const COURSE_SHAPE = JSON.stringify(withoutDeadlines(COURSE));

// ── ITF back to JSON ─────────────────────────────────────────────────────────────────────
/** @param {unknown} v @returns {unknown} */
export function fromItf(v) {
  if (Array.isArray(v)) return v.map(fromItf);
  if (v && typeof v === 'object') {
    if ('#bigint' in v) return Number(v['#bigint']);
    if ('#set' in v) return v['#set'].map(fromItf);
    if ('#map' in v) return Object.fromEntries(v['#map'].map(([k, x]) => [fromItf(k), fromItf(x)]));
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fromItf(x)]));
  }
  return v;
}

/** @typedef {{kind: import('../test/integration/trace').Step['kind'], now: number, method?: string, path?: string, status?: number, body?: unknown, response?: unknown, state: import('../test/integration/trace').Projection}} TraceStep */
/** @typedef {{scenario: string, test: string, steps: TraceStep[]}} Trace */
/** @param {string} file @returns {Trace} */
export function readTrace(file) {
  const t = JSON.parse(readFileSync(file, 'utf8'));
  return { scenario: t['#meta']?.source ?? basename(dirname(file)), test: t['#meta']?.description ?? basename(file), steps: t.states.map((s) => ({ ...s['#meta'], state: fromItf(s.baton) })) };
}

// ── Quint literals ───────────────────────────────────────────────────────────────────────
const q = (s) => JSON.stringify(String(s));
const qList = (xs) => `List(${xs.map(q).join(', ')})`;
const qSet = (xs) => (xs.length ? `Set(${[...new Set(xs)].sort().map(q).join(', ')})` : 'Set()');
const sameSet = (a, b) => JSON.stringify([...new Set(a)].sort()) === JSON.stringify([...new Set(b)].sort());

/** The model's `kind` for an end reason (§6.5). */
/** @param {string | null | undefined} endReason */
export function kindOf(endReason) {
  if (endReason == null) return '';
  if (endReason === 'done') return 'done';
  if (endReason.startsWith('suspended:')) return 'suspended';
  if (endReason === 'released:stale-board') return 'stale';
  if (endReason === 'released:leg-timeout') return 'timeout';
  if (endReason.startsWith('released:')) return 'release';
  if (endReason.startsWith('reaped:')) return 'reap';
  return `?${endReason}`;
}

/** The shortest legs from where `path` leaves a ticket to an end station, along edges. */
function toEnd(path) {
  const seen = new Set([stationOf(path)]);
  let frontier = [[...path]];
  while (frontier.length) {
    const next = [];
    for (const p of frontier) {
      const st = stationOf(p);
      if (COURSE.end.includes(st)) return p;
      for (const l of LEGS) if (FROM[l].includes(st) && !seen.has(TO[l])) { seen.add(TO[l]); next.push([...p, l]); }
    }
    frontier = next;
  }
  return null;
}

/** The legs a required bar covers in the model's course (R-BTN-67). */
function requiredLegs(required) {
  const legs = new Set();
  for (const r of required) {
    if (r.course !== '*' && r.course !== 'roadmap-pr') continue;
    if (r.leg === '*') for (const l of LEGS) { if (!(r.except ?? []).includes(l)) legs.add(l); }
    else legs.add(r.leg);
  }
  return [...legs].sort();
}

// ── one trace → one Quint run ────────────────────────────────────────────────────────────

/**
 * Translate a trace into model steps. Returns `{ consts, steps: [{ index, label, actions,
 * expect: [[name, expr]] }], end: { index, reason } | null }`: `end` is the first step the model
 * has no action for; the steps before it are the trace's checked part.
 */
/** @typedef {[label: string, expression: string]} Expectation */
/** @typedef {{index: number, label: string, actions: string[], expect: Expectation[]}} ModelStep */
/** @typedef {{index: number, reason: string}} Stop */
/** @typedef {{consts: Record<string, string | number>, steps: ModelStep[], end: Stop | null, reject?: Stop & {label: string}, total: number}} Translation */
/** @param {{steps: readonly TraceStep[]}} trace @returns {Translation} */
export function translate(trace) {
  const states = trace.steps.map((s) => s.state);
  const empty = { counter: 0, lastAccepted: 0, outstanding: false, tickets: {}, claims: {}, held: {}, ownerBars: [], runners: {}, required: [], courseFile: null };
  // The constants: every ticket and runner the trace names; each runner's tags as it first
  // acts; the required bar in force at the first runner action.
  const tickets = new Set();
  const runners = new Set();
  for (const s of states) {
    for (const t of Object.keys(s.tickets)) tickets.add(t);
    for (const t of Object.keys(s.held)) tickets.add(t);
    for (const c of Object.values(s.claims)) { tickets.add(c.ticket); runners.add(String(c.runner)); }
  }
  const W = (id) => `w${id}`;
  const tags = {};
  for (const w of runners) {
    const first = states.find((s) => Object.values(s.claims).some((c) => String(c.runner) === w));
    tags[w] = first?.runners[w] ?? [];
  }
  const firstAct = states.findIndex((s) => Object.keys(s.claims).length > 0);
  const required = firstAct >= 0 ? states[firstAct].required : (states.at(-1)?.required ?? []);
  const prefixes = required.map((r) => r.tag_prefix);
  const allTags = new Set();
  for (const s of states) {
    for (const ts of Object.values(s.runners)) ts.forEach((t) => allTags.add(t));
    for (const tv of Object.values(s.tickets)) Object.values(tv.bars).flat().forEach((t) => allTags.add(t));
    for (const c of Object.values(s.claims)) c.legBars.forEach((t) => allTags.add(t));
    for (const b of s.ownerBars) allTags.add(b.tag);
  }
  const REQUIRED = requiredLegs(required);
  const FAMILIES = [...allTags].filter((t) => prefixes.some((p) => t.startsWith(p)));
  const T = tickets.size ? [...tickets].sort() : ['t0'];
  const WS = runners.size ? [...runners].sort((a, b) => a - b).map(W) : ['w0'];
  const claimIds = Object.keys(states.at(-1)?.claims ?? {}).length;
  const consts = {
    TICKETS: `Set(${T.map(q).join(', ')})`,
    RUNNERS: `Set(${WS.map(q).join(', ')})`,
    SLOTS: 'Set(1, 2)',
    MAX_CLAIMS: claimIds + 2,
    GIT_BUDGET: 100000,
    OWNER_BUDGET: 100000,
    FAMILIES: qSet(FAMILIES),
    TAGS: `Map(${WS.map((w) => `${q(w)} -> ${qSet(tags[w.slice(1)] ?? [])}`).join(', ')})`,
    REQUIRED: qSet(REQUIRED),
    MAX_TIME: 100000,
    // retries per leg (R-BTN-122) and blocked ends (R-BTN-126) are off: the core keeps §6.10's
    // per-ticket policy, whose holds the traces carry as the owner's (setHold)
    MAX_ATTEMPTS: 100000,
    BACKOFF: 0,
    MAX_BLOCKED: 100000,
    // the fleet (R3-1254 part 2b): no capability requirements and no needs — the traces carry
    // neither, so the model counts no capability or resource rows for them
    DECLARED: `Map(${WS.map((w) => `${q(w)} -> Set()`).join(', ')})`,
    GRANTED: `Map(${WS.map((w) => `${q(w)} -> Set()`).join(', ')})`,
    REQUIRES: `Map(${T.map((t) => `${q(t)} -> Set()`).join(', ')})`,
    RESOURCES: 'Set()',
    NEEDS: 'Map("implement" -> Set(), "review" -> Set(), "fix" -> Set(), "adjudicate" -> Set(), "merge" -> Set())',
    // R-BTN-178 (B-106): the traces carry no seats — no capability has a capacity in a replay.
    CAPPED: 'Set()',
    SEATCAP: 'Map()',
  };

  // The environment the model has and Baton cannot see: git, each sync run's phase, the claim
  // ids the model hands out.
  const env = {
    git: Object.fromEntries(T.map((t) => [t, []])),
    deps: Object.fromEntries(T.map((t) => [t, []])),
    checkedDeps: Object.fromEntries(T.map((t) => [t, new Map()])),
    withdrawn: Object.fromEntries(T.map((t) => [t, false])),
    posted: Object.fromEntries(T.map((t) => [t, []])),
    gone: Object.fromEntries(T.map((t) => [t, false])),
    bars: Object.fromEntries(T.map((t) => [t, []])),
    // the queued leg each ticket's last accepted post carried (R-BTN-83); the model starts every
    // ticket at its course's start_leg; null for a ticket no longer posted
    queued: Object.fromEntries(T.map((t) => [t, 'implement'])),
    seen: Object.fromEntries(T.map((t) => [t, false])),
    slots: { 1: { phase: 'idle', obs: 0, voided: false, at: 0 }, 2: { phase: 'idle', obs: 0, voided: false, at: 0 } },
    ids: {},
    nextId: 1,
  };
  const out = [];
  let prev = empty;
  for (let i = 0; i < trace.steps.length; i++) {
    const step = trace.steps[i];
    const r = translateStep(step, prev, env, { W, tags, required, REQUIRED });
    if (r.reject) return { consts, steps: out, end: null, reject: { index: i, label: label(step), reason: r.reject }, total: trace.steps.length };
    if (r.end) return { consts, steps: out, end: { index: i, reason: r.end }, total: trace.steps.length };
    out.push({ index: i, label: label(step), actions: r.actions, expect: expectations(step.state, env, T, W) });
    prev = step.state;
  }
  return { consts, steps: out, end: null, total: trace.steps.length };
}

const label = (s) => (s.kind === 'request' ? `${s.method} ${s.path} → ${s.status}` : s.kind);

/** The model actions one recorded step stands for, or `{end: reason}`. */
function translateStep(step, P, env, k) {
  const Q = step.state;
  const acts = [];
  const path = step.path ?? '';
  const origin = step.kind === 'request' ? path.replace(/\?.*$/, '') : step.kind;
  const course = Q.courseFile && JSON.parse(Q.courseFile);
  if (course && (!course.legs || JSON.stringify(withoutDeadlines(course)) !== COURSE_SHAPE)) return { end: 'a roadmap-pr course file other than the model’s (R-BTN-64, course changes: not modelled)' };
  if (Object.keys(Q.claims).length && JSON.stringify(Q.required) !== JSON.stringify(k.required)) return { end: 'the required bar changed under a run (the model’s REQUIRED is constant)' };
  // A runner's tags matter to the model only at its own claims and advances (rule 8, R-BTN-67):
  // there they must be the tags it first claimed with.
  const sameTags = (runner) => JSON.stringify(Q.runners[String(runner)] ?? []) === JSON.stringify(k.tags[String(runner)] ?? []);
  for (const b of Q.ownerBars) if (b.legs.length) return { end: 'an owner bar on named legs (the model’s owner bars bar every leg)' };
  if (step.kind === 'harness' && JSON.stringify(P.claims) !== JSON.stringify(Q.claims)) return { end: 'the harness wrote a claim (a state Baton did not reach)' };
  // Validate the wall-clock boundary before translating to the model's abstract ticks.
  const heartbeatEnd = (c) => {
    const l = Q.liveness?.[String(c.runner)];
    return l ? l.lastSeen + l.lease : Infinity;
  };
  const activeEnd = (c, recoveredAt = c.leaseRecoveredAt) => c.apiLeaseCapAt ??
    Math.max(heartbeatEnd(c), (recoveredAt ?? -Infinity) + (Q.liveness?.[String(c.runner)]?.lease ?? 0));
  const fenceEnd = (c) => c.fenceDeadline ?? c.apiLeaseCapAt ?? heartbeatEnd(c);
  for (const [id, d] of Object.entries(Q.claims)) {
    const c = P.claims[id];
    // R-BTN-35's other "taken away": docs' interim status at one
    // that ends the item (claims.ts GIT_ENDS) — only when the post shows one (round 1, 1-A-3).
    // The status may have been posted earlier, by a reading not numbered after the claim.
    if (c?.status === 'active' && d.endReason === 'released:stale-board' && Q.tickets[d.ticket]?.present) {
      const after = Q.tickets[d.ticket];
      if (GIT_ENDS.includes(after.status)) {
        return { end: `claim ${id} released stale on its ticket's interim status (R-BTN-35; interim statuses are not modelled)` };
      }
      return { reject: `claim ${id} released stale with its ticket still posted with no ending status` };
    }
    // docs' interim confirmation by the post's own list, naming this claim (round 1, 1-A-3)
    if (c && !c.confirmed && d.confirmed && origin === '/v1/sync/board' && step.body?.state
      && (step.body.confirmations ?? []).some((x) => String(x?.claim_id) === id)) {
      return { end: `claim ${id} confirmed by the interim post's confirmations (docs' interim shape, not modelled)` };
    }
  }

  // Owner acts — holds and owner bars (§8, R-BTN-67).
  for (const t of new Set([...Object.keys(P.held), ...Object.keys(Q.held)])) {
    if (!!P.held[t] !== !!Q.held[t]) acts.push(`setHold(${q(t)}, ${!!Q.held[t]})`);
  }
  const barKey = (b) => `${b.tag}|${b.applies}`;
  const pb = [...new Set(P.ownerBars.map(barKey))].sort();
  const qb = [...new Set(Q.ownerBars.map(barKey))].sort();
  if (JSON.stringify(pb) !== JSON.stringify(qb)) {
    if (pb.length) acts.push('liftOwnerBars');
    for (const b of qb) { const [tag, applies] = b.split('|'); acts.push(`setOwnerBar(${q(tag)}, ${q(applies)})`); }
  }

  // The sync: numbers handed out (R-BTN-62). One outstanding at a time: an earlier number is
  // voided only once it is 10 minutes old by Baton's clock (round 1, 1-A-1).
  for (let n = P.counter + 1; n <= Q.counter; n++) {
    if (origin !== '/v1/sync/observation') return { reject: `observation ${n} handed out by ${origin}` };
    for (const s of [1, 2]) {
      const sl = env.slots[s];
      if ((sl.phase === 'numbered' || sl.phase === 'read') && !sl.voided) {
        if (step.now - sl.at < OBSERVATION_TTL_MS) return { reject: `observation ${n} handed out while ${sl.obs} is outstanding and under 10 minutes old (R-BTN-62: sync-busy)` };
        acts.push(`syncVoid(${s})`);
        sl.voided = true;
      }
    }
    let s = [1, 2].find((x) => env.slots[x].phase === 'idle');
    if (!s) {
      // both runs hold voided numbers: one posts and is refused, freeing its slot
      s = 1;
      if (env.slots[1].phase === 'numbered') acts.push(`syncRead(1, ${barsMap(env)}, ${firstLegs(env)})`);
      acts.push('syncPost(1)');
    }
    acts.push(`syncNumber(${s})`);
    env.slots[s] = { phase: 'numbered', obs: n, voided: false, at: step.now };
  }

  // A board post: accepted whole, or refused (R-BTN-62, §7.1).
  if (origin === '/v1/sync/board') {
    const n = step.body?.observation;
    const s = [1, 2].find((x) => env.slots[x].phase !== 'idle' && env.slots[x].obs === n);
    if (s) {
      if (Q.lastAccepted === n && n > P.lastAccepted) {
        const r = applyPost(Q, env, k);
        if (r.end || r.reject) return r;
        acts.push(...r.acts, `syncRead(${s}, ${barsMap(env)}, ${queuedMap(env)})`, `syncPost(${s})`);
      } else {
        if (env.slots[s].phase === 'numbered') acts.push(`syncRead(${s}, ${barsMap(env)}, ${firstLegs(env)})`);
        if (!env.slots[s].voided) acts.push(`syncVoid(${s})`);
        acts.push(`syncPost(${s})`);
      }
      env.slots[s] = { phase: 'idle', obs: 0, voided: false, at: 0 };
    } else if (Q.lastAccepted !== P.lastAccepted || JSON.stringify(Q.tickets) !== JSON.stringify(P.tickets)) {
      return { reject: `a post with observation ${n}, which no sync run holds, changed the board` };
    }
  } else if (Q.lastAccepted !== P.lastAccepted || JSON.stringify(Q.tickets) !== JSON.stringify(P.tickets)) {
    if (step.kind === 'harness') return { end: 'the harness wrote the board (a state Baton did not reach)' };
    return { reject: `the board changed outside a board post (${origin})` };
  }

  // Claims (R-BTN-4, R-BTN-63, R-BTN-71, §6.6).
  let ticked = false;
  const tick = () => { if (!ticked) { for (let x = 0; x < TIMEOUT; x++) acts.push('tick'); ticked = true; } };
  for (const id of Object.keys(Q.claims).sort((a, b) => a - b)) {
    const d = Q.claims[id];
    const c = P.claims[id];
    const w = q(k.W(d.runner));
    if (!c) {
      if (origin === '/v1/ui/cutover') return { end: `claim ${id} imported at cutover (a legacy claim; §16.1, not modelled)` };
      if (step.kind !== 'request' || origin !== '/v1/runner/claim') return { reject: `claim ${id} made by ${origin}, which is no runner's claim` };
      if (!sameTags(d.runner)) return { end: `runner ${d.runner} claims with other tags than at its first claim (the model’s TAGS are constant)` };
      if (d.leg !== '' || d.finished.length || d.status !== 'active') return { reject: `claim ${id} created already advanced or ended` };
      env.ids[id] = env.nextId++;
      acts.push(`heartbeat(${w})`, `claim(${w}, ${q(d.ticket)})`);
      continue;
    }
    const m = env.ids[id];
    if (m == null) continue; // a claim from before the checked part (none: claims are made in it)
    if (d.apiLeaseCapAt != null && d.apiLeaseCapAt !== c.apiLeaseCapAt) {
      // Only disabling API keys writes a cap, once. An active claim freezes its lease end and its
      // last authorized heartbeat; a pending fence freezes the heartbeat and keeps its own deadline.
      const atDisable = c.apiLeaseCapAt == null && step.body?.api_keys === false &&
        origin === `/v1/owner/${d.ticket.split(':')[0]}/settings`;
      const frozen = c.status === 'active' ? d.apiLeaseCapAt === activeEnd(c) && d.fenceDeadline === heartbeatEnd(c)
        : c.status === 'reaped' && c.fencePending && d.apiLeaseCapAt === heartbeatEnd(c) && d.fenceDeadline === c.fenceDeadline;
      if (!atDisable || !frozen) return { reject: `claim ${id} did not freeze its authorized lease and heartbeat deadlines at policy disable` };
    } else if (c.fencePending && d.fencePending && d.fenceDeadline !== c.fenceDeadline) {
      return { reject: `claim ${id}'s pending fence changed its deadline (${origin})` };
    }
    if (c.status === 'active' && d.status === 'active' && (d.leg !== c.leg || d.finished.length !== c.finished.length)) {
      if (!/\/advance$/.test(origin)) return { reject: `claim ${id}'s legs changed by ${origin}` };
      if (!sameTags(d.runner)) return { end: `runner ${d.runner} advances with other tags than at its first claim (the model’s TAGS are constant)` };
      // the bars are the ones the holder SENT (round 1, 1-B-2): a store that kept others is rejected
      const sent = step.body?.bars ?? []; // absent is none (validate.ts)
      if (!Array.isArray(sent)) return { reject: `claim ${id} advanced by a request whose bars are not a list` };
      if (!sameSet(sent, d.legBars)) return { reject: `claim ${id}'s leg stored bars ${JSON.stringify(d.legBars)}, not the ${JSON.stringify(sent)} the holder sent` };
      acts.push(`heartbeat(${w})`);
      if (c.leg !== '') acts.push(`pushEvidence(${w}, false)`);
      const deadlineS = course?.legs?.[d.leg]?.deadline_s ?? course?.legs?.[d.leg]?.max_duration;
      if (deadlineS != null && d.deadlineAt !== step.now + deadlineS * 1000) return { reject: `claim ${id}'s advance armed the wrong deadline` };
      acts.push(deadlineS == null ? `advance(${w}, ${q(d.leg)}, ${qSet(sent)})` : `advanceRun(${w}, ${q(d.leg)}, ${qSet(sent)}, 2)`);
    } else if (c.status === 'active' && d.status !== 'active' && /\/end$/.test(origin)) {
      const reached = d.finished.length > c.finished.length;
      acts.push(`heartbeat(${w})`);
      if (reached) acts.push(`pushEvidence(${w}, false)`);
      acts.push(`endClaim(${w}, ${q(kindOf(d.endReason))}, ${reached})`);
    } else if (c.status === 'active' && d.status === 'reaped') {
      if (origin === 'alarm' && d.endReason === 'reaped:release-unacknowledged') return { end: `claim ${id} reaped on an unacknowledged release (§9; messages are not modelled)` };
      if (origin === 'alarm' && d.endReason === 'reaped:leg-timeout') {
        const deliveredAt = c.timeoutRelease?.deliveredAt;
        if (deliveredAt == null || step.now < deliveredAt + 900_000 || step.now >= activeEnd(c, d.leaseRecoveredAt)) return { reject: `claim ${id} reaped before the leg-timeout grace elapsed or after lease loss` };
        if (!d.fencePending || d.fenceDeadline !== step.now + Q.liveness?.[d.runner]?.lease) return { reject: `claim ${id} reaped for leg-timeout without its fixed fence (R-BTN-90)` };
        acts.push(`heartbeat(${w})`, 'tick', 'tick', `timeoutReap(${m})`);
      } else if (origin === 'alarm') {
        // the lease ran out by Baton's clock (round 1, 1-A-0)
        if (step.now < activeEnd(c, d.leaseRecoveredAt)) return { reject: `claim ${id} reaped by the alarm before runner ${d.runner}'s lease ran out` };
        tick();
        acts.push(`alarmReap(${m})`);
      } else if (/\/reap$/.test(origin)) {
        if (d.fencePending && step.now < fenceEnd(c) && d.fenceDeadline === c.fenceDeadline) acts.push(`forceReap(${w})`);
        // R-BTN-19: a runner already silent past its lease is not fenced — the fence, timed out
        else if (!d.fencePending && step.now >= fenceEnd(c)) { acts.push(`forceReap(${w})`); tick(); acts.push(`fenceTimeout(${m})`); }
        else return { reject: `claim ${id} force-reaped with the wrong fence for its heartbeat deadline (R-BTN-19)` };
      } else return { reject: `claim ${id} reaped by ${origin}` };
    } else if (c.status === 'active' && d.status === 'released' && d.endReason === 'released:stale-board') {
      if (origin !== '/v1/sync/board') return { reject: `claim ${id} released stale by ${origin}` };
    } else if (c.status === 'completed' && d.status === 'released' && /\/resolve$/.test(origin)) {
      return { end: `the owner released claim ${id}'s unconfirmed completion (§6.7; the model's owner only confirms)` };
    } else if (c.status !== d.status && !(c.status === 'active' && origin === '/v1/sync/board')) {
      return { reject: `claim ${id} went ${c.status} → ${d.status} by ${origin}, which no model action does` };
    }
    if (c.status === 'active' && d.status === 'active' && d.leg === c.leg && d.finished.length === c.finished.length) {
      if (!c.timeoutRelease && d.timeoutRelease) {
        if (origin !== 'alarm' || c.deadlineAt == null || step.now < c.deadlineAt) return { reject: `claim ${id} queued a leg-timeout before its deadline` };
        acts.push('4.reps(_ => tick)', `queueTimeout(${m})`);
      } else if ((c.timeoutRelease && !d.timeoutRelease) || d.deadlineAt !== c.deadlineAt) {
        if (origin !== '/v1/runner/heartbeat') return { reject: `claim ${id}'s deadline changed outside a finishing beat` };
        const finished = step.body?.legs_finished;
        const namedRun = Array.isArray(finished) && finished.slice(0, MAX_CLAIMS_CAP)
          .some((f) => Number.isInteger(f?.claim_id) && f.claim_id === Number(id) && f.seq === c.runningSeq);
        const loneRun = step.body?.leg_finished === c.runningSeq && Object.values(P.claims)
          .filter((x) => x.runner === c.runner && x.status === 'active').length === 1;
        if (c.runningSeq == null || !(namedRun || loneRun)) return { reject: `claim ${id}'s finishing beat did not name its current run` };
        if (d.deadlineAt !== c.deadlineAt && (c.deadlineAt == null || d.deadlineAt !== step.now + 40 * 60_000)) {
          return { reject: `claim ${id}'s finishing beat re-armed the wrong deadline` };
        }
        acts.push(`legFinished(${w})`);
      } else if (c.timeoutRelease?.deliveredAt == null && d.timeoutRelease?.deliveredAt != null) {
        if (origin !== '/v1/runner/heartbeat' || d.timeoutRelease.deliveredAt !== step.now) return { reject: `claim ${id} delivered a leg-timeout outside a heartbeat` };
        acts.push(`deliverTimeout(${w})`);
      }
    }
    if (c.fencePending && !d.fencePending) {
      if (origin === '/v1/runner/heartbeat') acts.push(`fenceCleared(${w})`);
      else if (origin === 'alarm') {
        if (step.now < fenceEnd(c)) return { reject: `claim ${id}'s fence timed out before its expiry` };
        tick();
        acts.push(`fenceTimeout(${m})`);
      } else if (/\/fence-clear$/.test(origin)) acts.push(`adminFenceClear(${m})`);
      else return { reject: `claim ${id}'s fence cleared by ${origin}` };
    }
    if (!c.confirmed && d.confirmed && /\/resolve$/.test(origin)) acts.push(`ownerResolve(${m})`);
  }
  for (const id of Object.keys(P.claims)) if (!Q.claims[id]) return { reject: `claim ${id} vanished` };
  return { actions: dedupeHeartbeats(acts) };
}

/** A runner heartbeats once before its actions in one step. */
function dedupeHeartbeats(acts) {
  const out = [];
  for (const a of acts) if (!(a.startsWith('heartbeat(') && out.at(-1) === a)) out.push(a);
  return out;
}

/** Git as an accepted post shows it: the environment's steps that move the model's git there,
 *  and the posted state the model will take from it. */
function applyPost(Q, env, k) {
  const acts = [];
  for (const t of Object.keys(env.git)) {
    const v = Q.tickets[t];
    let target = env.git[t];
    let gone = false;
    if (v?.present) target = v.path;
    else if (v?.closed === 'done') {
      target = toEnd(env.posted[t]);
      if (!target) return { reject: `${t} closed done from a station with no route to an end` };
    } else if (v?.closed === 'withdrawn' || env.seen[t]) gone = true;
    // regress to the common prefix, then push the rest (any pusher may, R-BTN-66)
    let g = env.git[t];
    let common = 0;
    while (common < g.length && common < target.length && g[common] === target[common]) common++;
    for (let x = g.length; x > common; x--) acts.push(`regress(${q(t)})`);
    g = g.slice(0, common);
    for (const l of target.slice(common)) {
      if (!FROM[l]?.includes(stationOf(g))) return { end: `${t}'s posted path ${target.join(',')} is off the course graph (§5.3: git can hold it; Baton logs off-graph — not modelled)` };
      acts.push(`foreignPush(${q(t)}, ${q(l)})`);
      g = [...g, l];
    }
    env.git[t] = g;
    if (gone && !env.withdrawn[t]) {
      if (COURSE.end.includes(stationOf(g))) return { reject: `${t} withdrawn at an end station` };
      acts.push(`withdraw(${q(t)})`);
      env.withdrawn[t] = true;
    }
    if (!gone && env.withdrawn[t]) return { end: `${t} returned after it was withdrawn (a closure undone; the model's withdrawal is final)` };
    // the model's one bar set per ticket stands for its covered legs' (R-BTN-67)
    let bars = [];
    if (v?.present && k.REQUIRED.length) {
      const sets = k.REQUIRED.filter((l) => v.bars[l]).map((l) => v.bars[l]);
      if (sets.some((s) => !sameSet(s, sets[0]))) return { end: `${t}'s covered legs posted different bars (the model has one set per ticket)` };
      bars = sets[0] ?? [];
    }
    env.bars[t] = bars;
    env.queued[t] = v?.present ? (v.queued ?? '') : null;
    env.posted[t] = g;
    env.gone[t] = env.withdrawn[t];
    if (v?.present) env.seen[t] = true;
    const deps = (Q.dependencies?.[t]?.entries ?? []).map((e) => {
      const mode = ['at', 'reached', 'done', 'withdrawn', 'closed'].find((m) => m in e);
      const other = e.ticket.includes(':') ? e.ticket : `docs:${e.ticket}`;
      if (!Q.tickets[other]) return null; // visibility, consent and unknown targets are not modelled
      const stations = [...new Set(Array.isArray(e[mode]) ? e[mode] : [])].sort();
      const leg = e.leg ?? '';
      const ref = `${other}@${mode}${stations.length ? `:${stations.join(',')}` : ''}`;
      return { leg, ref, expr: `{ leg: ${q(leg)}, other: ${q(other)}, mode: ${q(mode)}, stations: ${qSet(stations)} }` };
    }).filter(Boolean);
    const old = new Set(env.deps[t].map((d) => d.expr));
    const next = new Set(deps.map((d) => d.expr));
    for (const d of old) if (!next.has(d)) acts.push(`gitDepends(${q(t)}, ${d}, false)`);
    for (const d of next) if (!old.has(d)) acts.push(`gitDepends(${q(t)}, ${d}, true)`);
    env.deps[t] = deps;
    for (const d of deps) env.checkedDeps[t].set(d.expr, d);
  }
  return { acts };
}

const barsMap = (env) => `Map(${Object.keys(env.bars).map((t) => `${q(t)} -> ${qSet(env.bars[t])}`).join(', ')})`;
/** The queued legs an accepted post carried (R-BTN-83); a ticket it no longer posts gets the
 *  model's first leg out of git's station, a value the read accepts and nothing reads. */
const queuedMap = (env) => `Map(${Object.keys(env.queued).map((t) => `${q(t)} -> ${env.queued[t] == null ? `firstLeg(st.gitPath.get(${q(t)}))` : q(env.queued[t])}`).join(', ')})`;
/** A refused post's read: any valid queued legs, since a refused post sets none. */
const firstLegs = (env) => `Map(${Object.keys(env.queued).map((t) => `${q(t)} -> firstLeg(st.gitPath.get(${q(t)}))`).join(', ')})`;

/** What the model's state must be after the step: the projection, in the model's names. */
/** @returns {Expectation[]} */
function expectations(Q, env, T, W) {
  /** @type {Expectation[]} */
  const e = [
    ['counter', `st.counter == ${Q.counter}`],
    ['lastAccepted', `st.lastAccepted == ${Q.lastAccepted}`],
  ];
  for (const t of T) {
    e.push([`posted ${t}`, `st.posted.get(${q(t)}) == ${qList(env.posted[t])}`]);
    e.push([`postedGone ${t}`, `st.postedGone.get(${q(t)}) == ${env.gone[t]}`]);
    e.push([`postedBars ${t}`, `st.postedBars.get(${q(t)}) == ${qSet(env.bars[t])}`]);
    if (env.queued[t] != null) e.push([`queued ${t}`, `st.queued.get(${q(t)}) == ${q(env.queued[t])}`]);
    e.push([`held ${t}`, `st.held.get(${q(t)}) == ${!!Q.held[t]}`]);
    for (const d of env.checkedDeps[t].values()) {
      const blocked = (Q.dependencies?.[t]?.blocks ?? []).some((b) => b.ref === d.ref && b.leg === d.leg);
      e.push([`ticket block ${t} ${d.leg} ${d.ref}`, `ticketRowsIn(st, ${q(t)}).contains(${d.expr}) == ${blocked}`]);
    }
  }
  const bars = [...new Set(Q.ownerBars.map((b) => `{ tag: ${q(b.tag)}, applies: ${q(b.applies)} }`))];
  e.push(['ownerBars', bars.length ? `st.ownerBars == Set(${bars.join(', ')})` : 'st.ownerBars.size() == 0']);
  const ids = Object.keys(Q.claims).map((id) => env.ids[id]).filter((x) => x != null);
  e.push(['claims', ids.length ? `st.claims.keys() == Set(${ids.join(', ')})` : 'st.claims.keys().size() == 0']);
  for (const [id, c] of Object.entries(Q.claims)) {
    const m = env.ids[id];
    if (m == null) continue;
    const g = `st.claims.get(${m})`;
    e.push(
      [`claim ${id} ticket`, `${g}.ticket == ${q(c.ticket)}`],
      [`claim ${id} runner`, `${g}.runner == ${q(W(c.runner))}`],
      [`claim ${id} status`, `${g}.status == ${q(c.status)}`],
      [`claim ${id} kind`, `${g}.kind == ${q(kindOf(c.endReason))}`],
      [`claim ${id} station`, `${g}.station == ${q(c.station)}`],
    );
    // a reaped claim keeps its leg in the model, as its runner's view; Baton keeps no runner's view
    if (c.status === 'active') e.push([`claim ${id} leg`, `${g}.leg == ${q(c.leg)}`]);
    e.push(
      [`claim ${id} finished`, `${g}.finished == ${qList(c.finished)}`],
      [`claim ${id} startPath`, `${g}.startPath == ${qList(c.startPath)}`],
      [`claim ${id} claimObs`, `${g}.claimObs == ${c.claimObs}`],
      [`claim ${id} endObs`, `${g}.endObs == ${c.endObs}`],
      [`claim ${id} confirmed`, `${g}.confirmed == ${c.confirmed}`],
      [`claim ${id} fencePending`, `${g}.fencePending == ${c.fencePending}`],
    );
  }
  return e;
}

// ── Quint ────────────────────────────────────────────────────────────────────────────────

/** Group translated traces by every constant in the model import, not by scenario or test name. */
export function groupTraces(traces) {
  const groups = new Map();
  for (const t of traces) {
    const key = JSON.stringify(Object.entries(t.consts).sort());
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  return [...groups.values()];
}

const header = (consts) => `module replay {
  import baton(${Object.entries(consts).map(([k, v]) => `${k} = ${v}`).join(', ')}).* from "../../../../model/baton"
  action start: bool = initWith(RUNNERS.mapBy(w => 0))
`;
const chain = (steps, upto, withExpect = true) => {
  let s = '    start';
  for (const st of steps.slice(0, upto)) {
    for (const a of st.actions) s += `\n      .then(${a})`;
    if (withExpect) s += `\n      .expect(${st.expect.map(([, x]) => x).join(' and ')})`;
  }
  return s;
};

const testName = (i) => `trace${i}Test`;

function batchModule(group) {
  return header(group[0].consts) + group.map((t, i) => `  run ${testName(i)} =\n${chain(t.steps, t.steps.length)}\n`).join('') + '}\n';
}

/** On a rejection: the run of the first `k` steps — the checker searches for the smallest `k`
 *  that fails — and then one run per expectation of that step, so the field is named too. */
function prefixModule(t, k) {
  return `${header(t.consts)}  run prefixTest =\n${chain(t.steps, k)}\n}\n`;
}
/** The first `i` steps, step `i`'s actions, then the expectations `only` of step `i`. */
function stepModule(t, i, only) {
  let actions = '';
  for (const a of t.steps[i].actions) actions += `\n      .then(${a})`;
  const expect = only.length ? `\n      .expect(${only.map((j) => t.steps[i].expect[j][1]).join(' and ')})` : '';
  return `${header(t.consts)}  run stepTest =\n${chain(t.steps, i)}${actions}${expect}\n}\n`;
}

function quintTest(file) {
  return new Promise((done) => {
    const p = spawn('npx', ['quint', 'test', relative(ROOT, file), '--main=replay', '--backend=typescript', '--max-samples=1', '--verbosity=2'], { cwd: ROOT });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => (stdout += d));
    p.stderr.on('data', (d) => (stderr += d));
    p.on('error', (e) => (stderr += e.message));
    p.on('close', (code) => done({ code, stdout: stripVTControlCharacters(stdout), stderr: stripVTControlCharacters(stderr) }));
  });
}

/** Only retry compile errors located in generated runs, not in the shared import or model. */
function isRunCompileError(stderr, file) {
  if (!/^error: (?:parsing|typechecking) failed$/m.test(stderr)) return false;
  const locations = [...stderr.matchAll(/^  at (.+):(\d+):\d+$/gm)];
  return locations.length > 0 && locations.every(([, source, line]) =>
    resolve(ROOT, source) === file && Number(line) > header({}).split('\n').length - 1);
}

async function checkGroup(group, report) {
  mkdirSync(OUT, { recursive: true });
  const dir = mkdtempSync(join(OUT, 'batch-'));
  try {
    const file = join(dir, 'batch.qnt');
    writeFileSync(file, batchModule(group));
    const { code, stdout, stderr } = await quintTest(file);
    // Quint 0.33 reports a line per executed test. Missing, ignored or duplicate results
    // (e.g. a batch that did not compile) must not pass or be bisected as model rejections.
    const runs = [...stdout.matchAll(/^    (?:ok (trace\d+Test) passed|\d+\) (trace\d+Test) failed after) \d+ test\(s\)$/gm)];
    const passed = new Map(runs.map(([, ok, failed]) => [ok ?? failed, !!ok]));
    if (runs.length !== group.length || !group.every((_, i) => passed.has(testName(i))) ||
        code !== ([...passed.values()].every(Boolean) ? 0 : 1)) {
      const runCompileError = code === 1 && runs.length === 0 && isRunCompileError(stderr, file);
      if (runCompileError && group.length > 1) {
        const mid = Math.floor(group.length / 2);
        // Keep retries inside the worker's slot; only branches that fail to compile split again.
        await checkGroup(group.slice(0, mid), report);
        await checkGroup(group.slice(mid), report);
        return;
      }
      const summary = runCompileError ? 'Quint could not compile the generated trace run'
        : 'Quint returned incomplete or inconsistent batch results';
      const error = `${summary} (exit ${code})\n${(stdout + stderr).slice(-1500)}`;
      for (const t of group) {
        t.result.failure = { error };
        report(t.result);
      }
      return;
    }
    for (const [i, t] of group.entries()) {
      if (passed.get(testName(i))) t.result.ok = true;
      else t.result.failure = await diagnose(t, join(dir, `trace${i}`));
      report(t.result);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Name the step (the shortest failing prefix), the action and the field. */
async function diagnose(t, path) {
  if (!t.steps.length) return { error: 'Quint rejected the initial state (no trace steps)' };
  const dq = `${path}.prefix.qnt`;
  let lo = 0;
  let hi = t.steps.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    writeFileSync(dq, prefixModule(t, mid));
    if ((await quintTest(dq)).code === 0) lo = mid;
    else hi = mid;
  }
  const first = hi - 1;
  const st = t.steps[first];
  const fq = `${path}.step.qnt`;
  const holds = async (only) => {
    writeFileSync(fq, stepModule(t, first, only));
    return (await quintTest(fq)).code === 0;
  };
  const actionRefused = !(await holds([]));
  // the failing expectations, by halving
  const failing = async (js) => {
    if (await holds(js)) return [];
    if (js.length === 1) return js;
    const mid = js.length >> 1;
    return [...(await failing(js.slice(0, mid))), ...(await failing(js.slice(mid)))];
  };
  const fields = actionRefused ? [] : (await failing(st.expect.map((_, j) => j))).map((j) => st.expect[j][0]);
  return { step: st.index, label: st.label, actions: st.actions, actionRefused, fields };
}

/** Check trace files in instance batches; return one report per file, in input order. */
export async function checkTraces(files, report = () => {}) {
  const traces = files.map((file) => {
    const trace = readTrace(file);
    const t = translate(trace);
    const result = { file, scenario: trace.scenario, test: trace.test, checked: t.steps.length, total: t.total, end: t.end, ok: false };
    // A translation rejection stands on its own (round 1, 1-A-2); no Quint run is needed.
    if (t.reject) {
      result.failure = { step: t.reject.index, label: t.reject.label, actions: [], actionRefused: true, fields: [], reason: t.reject.reason };
      report(result);
    }
    return { ...t, result };
  });
  await pool(groupTraces(traces.filter((t) => !t.reject)), Number(process.env.TRACE_JOBS ?? 4), (group) => checkGroup(group, report));
  return traces.map((t) => t.result);
}

export async function checkTrace(file) {
  const [result] = await checkTraces([file]);
  return result;
}

async function pool(items, n, fn) {
  if (!Number.isInteger(n) || n < 1) throw new Error('TRACE_JOBS must be a positive integer');
  let i = 0;
  const workers = await Promise.allSettled(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
  const failed = workers.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
}

function traceFiles(args) {
  const roots = args.length ? args : [join(ROOT, 'test', '.traces')];
  const files = [];
  const walk = (p) => {
    if (!existsSync(p)) return;
    if (statSync(p).isDirectory()) { for (const f of readdirSync(p)) if (f !== '.qnt') walk(join(p, f)); }
    else if (p.endsWith('.itf.json')) files.push(p);
  };
  roots.forEach(walk);
  return files.sort();
}

// ── the truncation allowlist (round 1, 1-B-5) ────────────────────────────────────────────
// Every trace the model cannot judge to its end is listed in test/integration/trace-scope.json
// with the step it stops at and the reason, so a new truncation, a moved one, or a trace the
// checker judges nothing of fails the run instead of passing quietly.
export const SCOPE = join(ROOT, 'test', 'integration', 'trace-scope.json');
const keyOf = (r) => `${r.scenario} › ${r.test}`;

/** The scope errors for accepted results against the allowlist; `whole` also checks stale entries.
 * @param {readonly {scenario: string, test: string, ok: boolean, checked: number, end?: {index: number, reason: string} | null}[]} results
 * @param {Record<string, {at: number, reason: string}>} scope
 */
export function scopeErrors(results, scope, whole = true) {
  const errors = [];
  const seen = new Set();
  for (const r of results) {
    const key = keyOf(r);
    seen.add(key);
    if (!r.ok) continue;
    const want = scope[key];
    if (r.checked === 0) errors.push(`${key}: no step checked (the model judges nothing of it)`);
    if (!r.end) { if (want) errors.push(`${key}: listed as stopping at step ${want.at}, but is judged whole — remove the entry`); continue; }
    if (!want) errors.push(`${key}: stops at step ${r.end.index} (${r.end.reason}), which trace-scope.json does not list`);
    else if (want.at !== r.end.index || want.reason !== r.end.reason) errors.push(`${key}: stops at step ${r.end.index} (${r.end.reason}), not the listed step ${want.at} (${want.reason})`);
  }
  if (whole) for (const key of Object.keys(scope)) if (!seen.has(key)) errors.push(`${key}: listed in trace-scope.json, but no accepted trace has that name`);
  return errors;
}

async function main(args) {
  const writeScope = args.includes('--write-scope');
  args = args.filter((a) => a !== '--write-scope');
  const files = traceFiles(args);
  if (!files.length) {
    console.error('check-traces: no traces — run the scenarios with trace recording enabled (see model/full.mjs)');
    return 1;
  }
  let bad = 0;
  let full = 0;
  const results = await checkTraces(files, report);
  function report(r) {
    const where = `${r.scenario} › ${r.test}`;
    if (!r.ok) {
      bad++;
      const f = r.failure;
      if (f?.label) {
        console.log(`✗ ${where}\n    step ${f.step} (${f.label}): ${f.reason ? `no model action does this: ${f.reason}` : f.actionRefused ? `the model refuses ${f.actions.join(' → ')}` : `after ${f.actions.join(' → ') || 'no action'}, the model's state differs: ${f.fields.join(', ')}`}`);
      } else console.log(`✗ ${where}\n${f?.error ?? ''}`);
      return;
    }
    if (!r.end) full++;
    console.log(`✓ ${where} — ${r.checked}/${r.total} steps${r.end ? `; step ${r.end.index} on is outside the model: ${r.end.reason}` : ''}`);
  }
  console.log(`\n${results.length} traces: ${results.length - bad} accepted (${full} whole), ${bad} rejected`);
  if (writeScope) {
    const scope = Object.fromEntries(results.filter((r) => r.ok && r.end).map((r) => [keyOf(r), { at: r.end.index, reason: r.end.reason }]).sort(([a], [b]) => (a < b ? -1 : 1)));
    writeFileSync(SCOPE, `${JSON.stringify(scope, null, 2)}\n`);
    console.log(`wrote ${relative(ROOT, SCOPE)}: ${Object.keys(scope).length} truncated traces`);
    return bad ? 1 : 0;
  }
  const errors = scopeErrors(results, existsSync(SCOPE) ? JSON.parse(readFileSync(SCOPE, 'utf8')) : {}, !args.length);
  for (const e of errors) console.log(`✗ scope: ${e}`);
  return bad || errors.length ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e); process.exit(2); });
}

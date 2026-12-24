import type { AttestationBlock } from './attestationRequirements';
import type { FlowRefusal } from './courseFlow';
import type { BlockKind } from './blocks';
// gates.ts — what stays a gate (BATON_SPEC §7.2, R-BTN-45): the rules refused at a claim and at an
// advance whatever the runner decides, in one pure function. The matching query (claims.ts) is
// its mirror, and G-BTN-40 checks the two against each other. Everything else Baton says about
// scheduling — the order, the expedite lane's bound, a course's advice — is advice and never
// refuses (`advice-overridden`). No rule reads what a leg, a station or a tag means.
import { capabilitiesOf } from '../shared/vocabulary.mjs';
import { refusalEnvelope, type RefusalEnvelope, type RefusalReason } from '../shared/refusals';
import { LEGACY_RUNNER_PROTOCOL, RUNNER_LEG_KIND, type RunnerProtocol } from '../shared/runnerProtocol';

/** R-BTN-121: the built-in a person meets, compared as a string. */
const HUMAN_OPERATOR = 'human-operator';

/** Who asks: the runner as its heartbeat declared it (§5, R-BTN-60). */
export interface GateRunner {
  declared?: string[];
  /** Database-backed callers pass the expanded rows, minus any holdings lost since the heartbeat. */
  holdings?: ReadonlySet<string>;
  tags: string[];
  courses: { repository: string; course: string; version: number }[];
  /** R-BTN-58: the key's grants by repository, each with the capabilities it may use there; null
   *  for a key no owner or administrator granted — a bearer token or a BATON_KEYS seed key, which
   *  keep their interim reach until the seed retires (spec-silent, recorded on R3-1240). */
  grants: Record<string, { capabilities: string[] }> | null;
  /** R-BTN-107: the isolation its heartbeat declared; `process` when none. */
  isolation?: 'attached' | 'process' | 'session';
  protocol?: RunnerProtocol;
  /** R-BTN-374 (B-329): the leg an open join request its claim names asks for. For that claim's
   *  run of that leg alone the request stands for the runner's declaration of `human-operator`,
   *  which its grant must still admit; never at an advance. Until B-332 no claim names one. */
  joinRequestLeg?: string | null;
}

/** R-BTN-372: a person's session claim asks instead of a runner. Rule 7 is its admission, which
 *  the caller checked; rules 9 and 11 do not bind it; rule 4's set is `human-operator` and every
 *  capability of a type the arena's courses declare `"from": "executor"` (B-329); `isolation`
 *  reads it as `attached`; and rule `sessions` asks that the leg admit sessions and the arena's
 *  policy admit writer `session` for `std:arrival@1`. */
export interface GateSession {
  session: true;
  /** The capability types the arena's courses declare `"from": "executor"` (R-BTN-121). */
  executorTypes: ReadonlySet<string>;
  /** Whether the arena's policy admits writer `session` for `std:arrival@1` (R-BTN-188). */
  arrivalAdmitted: boolean;
}

/** What is asked for: the ticket's filter fields (R-BTN-33). */
export interface GateTicket {
  repository: string;
  course: string;
  /** The clause's names, null with none (rule 4). */
  requires: string[] | null;
  /** Shown, never read: rule 6 is retired (R-BTN-121 as amended, B-104), so an operator-only
   *  ticket is held by rule 4's `human-operator` literal like any capability. */
  operator_only: boolean;
}

/** The leg: at a claim the ticket's queued leg as posted; at an advance the leg being started. */
export interface GateLeg {
  name: string;
  /** As the latest snapshot posted it; null when no snapshot posts the leg (an advance into a
   *  leg no sync has posted yet is fine, R-BTN-63). */
  state: 'ready' | 'waiting' | null;
  /** The tags the sync posted barred from this leg of the ticket (`ticket_bars`). */
  bars: string[];
  /** R-BTN-106 (B-168): the course file's `no_chain_from` for this leg, as current leg names. */
  noChainFrom?: string[];
  /** R-BTN-107: the course file's floor, `session`, or null. */
  isolation?: 'session' | null;
  /** R-BTN-120, R-BTN-121: the capabilities the leg requires of whoever takes it — rule 4's own
   *  input beside the ticket's clause (`spec/BATON_SPEC.md` §2e); empty or absent, nothing extra.
   *  Capabilities only, never a role name: `graphOf` expands the course's `capability_roles` and
   *  the vocabulary (§12.5), and rule 4 checks each one as the clause's names are checked. The one
   *  literal name is `human-operator`, which R-BTN-121 compares as a string; rule 4 checks it as
   *  rule 6 checks the ticket side (review round 6, finding 0). */
  requires?: string[];
  /** R-BTN-116: a person's leg, which no runner may take (rule `person`), at a claim or an
   *  advance. */
  person?: boolean;
  standardOutputs?: string[];
  /** R-BTN-372: the course file's `"sessions": "allow"` — a person's session may claim it. */
  sessions?: boolean;
  /** R-BTN-121 (B-329): false at a leg of a course with operator legs that is not one of them,
   *  where the ticket's `human-operator` (from `OP` or its `requires`) does not count at rule 4.
   *  Absent or true, it counts. The leg's own `requires` is the leg's, and always counts. */
  humanOperatorCounts?: boolean;
}

export interface GateContext {
  flow?: FlowRefusal;
  /** On a diagnostic read, collect the missing rule-4 names without changing its verdict. */
  missingCapabilities?: (names: string[]) => void;
  now: number;
  /** The ticket's claims; at an advance, without the advancing one. */
  claims: { status: string; confirmed_at: number | null; fence_pending: number }[];
  override: { hold: number; retry_after: number | null } | null;
  /** The ticket's course's (rule 9). */
  minRunnerVersion: number;
  /** §6.7: the repository head's observation, and the newest `end_observation` of the ticket's
   *  claims (-1 with none): claimable only after a sync since the last end. */
  headObservation: number;
  lastEndObservation: number;
  /** At an advance, the tags the holder bars from the new leg itself (R-BTN-63). */
  holderBars?: string[];
  /** Rule 1 rows, already filtered to the phase (R-BTN-75 / R-BTN-78). */
  blocks?: { kind: BlockKind; leg: string }[];
  attestationBlocks?: AttestationBlock[];
  /** R-BTN-106: the legs the asking runner's credential has run on the ticket, in any claim
   *  (`claim_legs` through each claim's runner to its credential), as current leg names. */
  ranByKey?: string[];
  /** R-BTN-178 (§6.11): the capabilities with a capacity in rule 4's set for this leg, each with
   *  its capacity and the seats claims other than the asking one hold on it — a claim's own seat
   *  never counts against it, so the caller excludes the advancing claim before it builds the
   *  fact. Counted across every repository: one pool, one name (R-BTN-137). */
  seats?: Record<string, { capacity: number; held: number }>;
}

export type Phase = 'claim' | 'advance';

/** An exhaustive inventory at the refusal boundary, including the kinds outside the graph. */
export const RULE_ONE_BLOCKS = {
  ticket: 'ticket-wait',
  condition: 'dependency-or-non-ticket-condition',
  decision: 'outside-graph',
  need: 'outside-graph',
  capability: 'separate-gate',
  attestation: 'separate-gate',
} as const satisfies Record<BlockKind, string>;

type RuleOneBlockKind = { [K in BlockKind]: typeof RULE_ONE_BLOCKS[K] extends 'separate-gate' ? never : K }[BlockKind];

// Bind one value per kind in the hot SQL predicates: expanding JSON there adds
// reads to the candidate scan (S-BTN-243). Keep these bindings exhaustive.
export const RULE_ONE_BLOCK_BINDINGS = {
  block_ticket: 'ticket', block_condition: 'condition', block_decision: 'decision', block_need: 'need',
} as const satisfies { [K in RuleOneBlockKind as `block_${K}`]: K };

/** A numbered rule of §7.2, or one §2m names: `chain` (R-BTN-106), `isolation` (R-BTN-107). */
export type GateRule = keyof typeof GATE_CODES | 'chain' | 'isolation' | 'person' | 'sessions' | 'runner-protocol' | FlowRefusal['code'];

export type GateCode = (typeof GATE_CODES)[keyof typeof GATE_CODES] | (typeof EXTRA_GATE_CODES)[number];
export type GateVerdict = { ok: true } | ({ ok: false; rule: GateRule; code: GateCode; flow?: FlowRefusal; capability?: string; blocks?: AttestationBlock[]; missingProtocol?: string[] } & RefusalEnvelope);

/** The refusal code of each rule (§7.2, §11). Rule 6 is retired (R-BTN-121 as amended, B-104)
 * and never refuses; its number stays unused, like 12's. */
export const GATE_CODES = {
  1: 'not-ready',
  3: 'claimed',
  7: 'not-granted',
  4: 'missing-capability',
  8: 'barred-tag',
  9: 'stale-skills',
  10: 'backing-off',
  11: 'capacity-full',
} as const;

export const EXTRA_GATE_CODES = ['blocked', 'held', 'sessions', 'chain', 'isolation', 'person', 'runner-protocol', 'leg-full', 'station-pressure', 'awaiting-sync'] as const;

// The furthest gate reached wins. The snapshot clause is checked last by gatesFor.
export const GATE_ORDER: readonly GateCode[] = [GATE_CODES[1], 'blocked', GATE_CODES[3], 'held', 'sessions', GATE_CODES[7],
  GATE_CODES[4], GATE_CODES[8], 'chain', 'isolation', 'person', GATE_CODES[9], 'runner-protocol', GATE_CODES[10], GATE_CODES[11], 'leg-full', 'station-pressure', 'awaiting-sync'];

function refuse(rule: GateRule, code: GateCode = typeof rule === 'number' ? GATE_CODES[rule] : rule,
  reason: RefusalReason = code === 'not-granted' ? 'arena-not-granted' : code, retryAt?: number): Exclude<GateVerdict, { ok: true }> {
  return { ok: false, rule, code, ...refusalEnvelope(reason, retryAt) };
}

/** Whether a claim row still holds its ticket (rule 3): active, completed but unconfirmed (§6.7),
 *  or reaped while its runner was alive and not yet fenced (R-BTN-19). */
export function claimHolds(c: { status: string; confirmed_at: number | null; fence_pending: number }): boolean {
  return c.status === 'active' || (c.status === 'completed' && c.confirmed_at == null) || (c.status === 'reaped' && !!c.fence_pending);
}

/** Rule 9 (R-BTN-22): a missing declaration or course floor cannot admit a new claim. */
export function meetsCourseFloor(version?: number | null, floor?: number | null): boolean {
  return version != null && floor != null && version >= floor;
}

/**
 * Whether `runner` may take `leg` of `ticket` now, at a claim or at an advance, naming the first
 * rule that refuses. At a claim: the leg is ready and a sync has run since the ticket's last end
 * (rule 1), the lease (3), the grant (7), capabilities (4), the
 * barred tags — posted and owner bars — (8), `chain` and `isolation` (§2m), the course version
 * (9) and the backoff (10). At an advance only the rules that bind a holder (§7.2): the hold
 * (3), 4–7, 8 with the holder's own bars and the owner bars that apply at advances joined,
 * `chain`, `isolation` and 10 — rule 1 is the
 * edge and run limit the caller checks against the course file, the lease is the holder's own,
 * and rule 9 is not re-checked, so a course change never strands a claim halfway (R-BTN-22).
 * Rule 11 (R-BTN-178) holds at both: the seats other claims hold, never the asking one's own.
 */
export function gatesFor(asker: GateRunner | GateSession | null, ticket: GateTicket, leg: GateLeg, phase: Phase, facts: GateContext): GateVerdict {
  const session = asker && 'session' in asker ? asker : null;
  const runner = session ? null : asker as GateRunner | null;
  // Rule 1's blocks (R-BTN-75, R-BTN-78): an open dependency refuses a claim; an open decision on
  // the whole ticket or on the leg refuses a claim of it and an advance into it — never fails open.
  const blocked = facts.blocks?.some((b) => Object.hasOwn(RULE_ONE_BLOCKS, b.kind) && RULE_ONE_BLOCKS[b.kind] !== 'separate-gate' && (b.leg === '' || b.leg === leg.name));
  const attestation = facts.attestationBlocks?.filter((b) => b.binds === 'gate') ?? [];
  if (attestation.length) return { ...refuse(1, 'blocked'), blocks: attestation };
  if (phase === 'claim') {
    if (leg.state !== 'ready') return refuse(1);
    if (blocked) return refuse(1, 'blocked');
    if (facts.claims.some(claimHolds)) return refuse(3);
  } else if (blocked) {
    return refuse(1, 'blocked');
  }
  if (facts.override?.hold) return refuse(3, 'held');

  // R-BTN-121 (B-329): the ticket's `human-operator` counts only at its course's operator legs,
  // on a course that has any.
  const ticketNeeds = capabilitiesOf(ticket.requires);
  if (leg.humanOperatorCounts === false) ticketNeeds.delete(HUMAN_OPERATOR);
  const needs = new Set([...ticketNeeds, ...(leg.requires ?? [])]);
  if (session) {
    // R-BTN-372: rule `sessions` — the leg admits a person's session, and the arena's policy
    // counts the arrival its move carries (writer `session`, R-BTN-188).
    if (!leg.sessions || !session.arrivalAdmitted) return refuse('sessions');
    // Rule 4 (R-BTN-372, R-BTN-121): a person meets `human-operator` — they are the person — and
    // every capability of a type the courses declare `"from": "executor"` — their own session's
    // model — and nothing else.
    const missing = [...needs].filter((need) => need !== HUMAN_OPERATOR && !session.executorTypes.has(need.split(':')[0]));
    if (missing.length) {
      facts.missingCapabilities?.(missing);
      return refuse(4);
    }
    // R-BTN-106: `chain` counts the person once, whichever form their claims took.
    const ran = new Set(facts.ranByKey ?? []);
    if ((leg.noChainFrom ?? []).some((l) => ran.has(l))) return refuse('chain');
    // R-BTN-107: the claim reads as `attached`, which no floor of `session` admits.
    if (leg.isolation) return refuse('isolation');
  }
  if (runner) {
    // Rule 7 (R-BTN-58): the key holds a grant for the ticket's repository.
    const grant = runner.grants ? runner.grants[ticket.repository] ?? null : undefined;
    if (grant === null) return refuse(7);

    // Rule 4 (R-BTN-174): capabilities are matched by name against what the runner has for this
    // repository — its declared holdings, minus what its grant does not admit (R-BTN-58), its
    // declared `runner:` capabilities beside them (R-BTN-133). Nothing is derived: a capability
    // a runner means to offer is one it declares. The leg's own `requires.capabilities` is rule
    // 4's input beside the ticket's clause (R-BTN-120, B-86); both arrive expanded, capabilities
    // only (§12.5), `human-operator` included as the literal R-BTN-121 compares — rule 6 is
    // retired, so it is met by declaring it and granted like any capability (R-BTN-121 as
    // amended).
    const declaredHeld = runner.holdings ?? capabilitiesOf(runner.declared);
    // R-BTN-374 (B-329): a claim naming an open join request for this leg declares
    // `human-operator` for this run alone; the grant below must still admit it.
    const held = phase === 'claim' && runner.joinRequestLeg != null && runner.joinRequestLeg === leg.name
      ? new Set([...declaredHeld, HUMAN_OPERATOR]) : declaredHeld;
    const granted = grant ? new Set(grant.capabilities) : null;
    // R-BTN-58: a grant entry `<type>:*` admits every holding of that type.
    const admits = (capability: string) => granted ? granted.has(capability) || granted.has(`${capability.split(':')[0]}:*`) : true;
    // R-BTN-178: rule 11 reads the same set — every capability with a capacity in it holds a seat.
    const missing = [...needs].filter((need) => !held.has(need) || !(need.startsWith('runner:') || admits(need)));
    if (missing.length) {
      facts.missingCapabilities?.(missing);
      return refuse(4, GATE_CODES[4], held.has(missing[0]) ? 'capability-not-granted' : 'missing-capability');
    }


    // Rule 6 is retired (R-BTN-121 as amended): `human-operator` is a runner's own statement,
    // checked by rule 4 like any capability — declared by that name and granted by that name.

    const barred = new Set([...leg.bars, ...(phase === 'advance' ? facts.holderBars ?? [] : [])]);
    if (runner.tags.some((t) => barred.has(t))) return refuse(8);

    // R-BTN-106: the key that ran a leg this one names may not take it — at a claim or an advance.
    const ran = new Set(facts.ranByKey ?? []);
    if ((leg.noChainFrom ?? []).some((l) => ran.has(l))) return refuse('chain');

    // R-BTN-107: a leg's isolation floor, against the runner's own word.
    if (leg.isolation && (runner.isolation ?? 'process') !== leg.isolation) return refuse('isolation');
  }

  // Rule `person` (R-BTN-116): a person's leg is answered by a person, never run — no runner may
  // claim it or advance into it, whatever else it holds.
  if (leg.person) return refuse('person');

  if (phase === 'claim' && runner) {
    const declared = runner.courses.find((c) => c.repository === ticket.repository && c.course === ticket.course);
    if (!meetsCourseFloor(declared?.version, facts.minRunnerVersion)) return refuse(9);
    const protocol = runner.protocol ?? LEGACY_RUNNER_PROTOCOL;
    const missingProtocol = leg.standardOutputs?.filter((id) => !protocol.output_schemas.includes(id));
    if (!protocol.leg_kinds.includes(RUNNER_LEG_KIND)) {
      return { ...refuse('runner-protocol'), missingProtocol: [`leg kind ${RUNNER_LEG_KIND}`, ...(missingProtocol ?? [])] };
    }
    if (missingProtocol?.length) return { ...refuse('runner-protocol'), missingProtocol };
  }

  if (facts.override?.retry_after != null && facts.override.retry_after > facts.now) return refuse(10, GATE_CODES[10], GATE_CODES[10], facts.override.retry_after);

  // Rule 11 (R-BTN-178, §6.11): every capability with a capacity in rule 4's set for this leg
  // has a seat no other claim holds. The fact's `held` already excludes the asking claim's own
  // seats, so an advance into a leg with the same requirements never refuses itself.
  // R-BTN-372: a person's capabilities take no seat.
  const seats = session ? undefined : facts.seats;
  if (seats) {
    for (const need of needs) {
      const s = seats[need];
      if (s && s.held >= s.capacity) return { ...refuse(11), capability: need };
    }
  }

  const flow = facts.flow;
  if (flow) return { ...refuse(flow.code), flow };

  // §6.7, checked last so a ticket that fails a gate says which: a ticket is claimable again only
  // after a snapshot observed after its last end, so its next claimant is never offered legs from
  // before the holder's last push.
  if (phase === 'claim' && facts.headObservation <= facts.lastEndObservation) return refuse(1, 'awaiting-sync');

  return { ok: true };
}

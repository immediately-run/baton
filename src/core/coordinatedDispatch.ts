import type { BatonCore } from './baton';
import { BatonError } from './http';
import { randomHex } from './db';
import { checkCursor, mintCursor } from './cursor';
import { sha256HexSync } from './policy';
import { dispatchChoice, dispatchWitness } from './dispatchChoice';
import { DISPATCH_TTL, DISPATCH_VERSION, type DispatchRequest, type DispatchScope } from './dispatchWire';
import { dispatchBalances, observeOccupancy, occupancyTicketRef } from './runnerOccupancy';
import { runnerKeyAllowed } from './runnerKeyPolicy';
import { liveRunnerSql } from './runnerLiveness';
import { schedulingVersion } from './stateVersion';
import { repositoryOf } from './validate';

type Core = Pick<BatonCore, 'sql' | 'store' | 'claims' | 'now' | 'blocks' | 'queueHealth'>;
type State = { generation: string; seal_key: string; open_request: string; next_round: number; enabled: number; receipt: string | null; host_report: string | null };
type Receipt = { generation: string; round: number; scope: string; request: string; runner?: number; incarnation?: number; result: Result; acknowledged?: true };
type Result = { outcome: 'committed'; claim_id: number; runner: number; incarnation: number }
  | { outcome: 'stale' | 'closed' | 'empty' };
type Winner = { runner: number; incarnation: number; binding: string; arena: string; ticket: string; leg: string; course: string };
type Proof = { runner: number | null; selection: string; observations: string; until: number; position_version: number };

const conflict = (message: string): never => { throw new BatonError('conflict', message); };
const forbidden = (): never => { throw new BatonError('forbidden', 'dispatch identity or scope unavailable'); };
const digest = (v: unknown) => sha256HexSync(JSON.stringify(v));

function decide(c: Core, key: string, scope: DispatchScope, readOnly = false) {
  const now = c.now();
  const current = new Map(c.sql<{ id: number; incarnation: number; live: number }>(`
    SELECT w.id, w.incarnation, (${liveRunnerSql('w.')}) AS live FROM json_each(?) j
    JOIN runners w ON w.id = j.value WHERE w.credential_id = ? AND w.kind != 'legacy'`,
  now, JSON.stringify(scope.members.map(m => m.runner)), key).map(w => [w.id, w]));
  if (current.size !== scope.members.length) forbidden();
  const grants = c.sql<{ id: string; ceiling: number; weight: number; last: number }>(`
    SELECT r.id, g.max_claims AS ceiling, r.weight, COALESCE(d.last_claim, 0) AS last
    FROM runner_grants g JOIN repositories r ON r.id = g.repository_id
    LEFT JOIN coordinated_dispatch_grants d ON d.key = g.credential_id AND d.arena = r.id
    WHERE g.credential_id = ? AND g.revoked_at IS NULL AND r.retired_at IS NULL`, key);
  const held = c.sql<{ n: number }>(`SELECT count(*) AS n FROM runners w INDEXED BY runners_by_secret
    JOIN claims c ON c.runner_id = w.id AND c.status = 'active' WHERE w.credential_id = ?`, key)[0].n;
  const ceilings = new Set(grants.map(g => g.ceiling));
  const mixed = ceilings.size > 1;
  const limit = mixed ? 0 : Math.max(0, Math.min(scope.room, (grants[0]?.ceiling ?? 0) - held));
  const declared = new Set(c.sql<{ runner_id: number; repository_id: string }>(`SELECT DISTINCT d.runner_id, d.repository_id
    FROM json_each(?) j JOIN runner_courses d ON d.runner_id = j.value`, JSON.stringify(scope.members.map(m => m.runner)))
    .map(r => `${r.runner_id}\0${r.repository_id}`));
  const bindings = scope.members.flatMap(({ runner, incarnation, arenas }) => arenas.map(a => ({ runner, incarnation, ...a })));
  const allowed = new Set(grants.filter(g => runnerKeyAllowed(c.store, key, g.id)).map(g => g.id));
  const valid = bindings.filter(m => current.get(m.runner)!.incarnation === m.incarnation && current.get(m.runner)!.live
    && allowed.has(m.arena) && declared.has(`${m.runner}\0${m.arena}`));
  const invalid = valid.length !== bindings.length;
  const reads = limit > 0 && !invalid ? c.claims.dispatchOffers(valid, readOnly) : [];
  const eligible = new Map(reads.map(r => [`${r.member.runner}\0${r.member.arena}`, r]));
  const considered = bindings.map(m => {
    const r = eligible.get(`${m.runner}\0${m.arena}`);
    return { ...m, status: !r?.available ? 'unknown' : r.offers.length ? 'eligible' : 'empty' };
  });
  const offers = reads.flatMap(m => m.offers);
  const { scores, rates } = dispatchBalances(c.store, key, now);
  const room = new Map<number, number>();
  for (const m of reads) room.set(m.member.runner, Math.max(room.get(m.member.runner) ?? 0, m.room));
  const arenas = grants.map(g => ({ ...g, balance: BigInt(scores.find(s => s.arena === g.id)?.balance ?? 0),
    occupied: rates.find(r => r.arena === g.id)?.actual ?? 0 }));
  const choice = dispatchChoice(offers, arenas, room, limit);
  const selected = choice ? eligible.get(`${choice.runner}\0${choice.arena}`)!.member : null;
  const winner: Winner | null = choice && selected ? { runner: choice.runner, incarnation: selected.incarnation, binding: selected.binding,
    arena: choice.arena, ticket: choice.ticket, leg: choice.leg, course: choice.course } : null;
  const offered = [...new Set(offers.map(o => o.arena))];
  // An unexamined declaration or narrowed filter cannot establish arena-wide absence.
  const empty = [...new Set(considered.filter(m => m.status === 'empty' && !m.legs && m.before === undefined).map(m => m.arena))]
    .filter(arena => considered.filter(m => m.arena === arena).every(m => m.status === 'empty' && !m.legs && m.before === undefined)
      && !c.sql(`SELECT 1 FROM runner_courses d JOIN runners w ON w.id = d.runner_id
        WHERE d.repository_id = ? AND w.credential_id = ? AND ${liveRunnerSql('w.')} AND w.kind != 'legacy'
          AND w.id NOT IN (SELECT value FROM json_each(?)) LIMIT 1`, arena, key, now,
      JSON.stringify(considered.filter(m => m.arena === arena).map(m => m.runner))).length);
  return { winner, considered, invalid, mixed, offered, empty, approximate: reads.some(r => r.truncated), sample: () => {
    let estimated = reads.some(r => r.truncated);
    const limits = Object.fromEntries(offered.map(arena => {
      const candidates = offers.filter(o => o.arena === arena);
      let witness = dispatchWitness(candidates, room, limit);
      if (choice?.arena === arena && !witness.pairs.includes(choice)) {
        const fixed = dispatchWitness(candidates, room, limit, choice);
        estimated ||= fixed.estimated;
        if (fixed.pairs.length >= witness.pairs.length) witness = fixed;
      }
      estimated ||= witness.estimated;
      return [arena, (arenas.find(a => a.id === arena)?.occupied ?? 0) + witness.pairs.length];
    }));
    // Keep alternative edges of every available runner, not only the runner
    // that happened to win this round. Active samples are immutable here.
    const runners = new Map(reads.filter(r => r.offers.length).map(r => [r.member.runner, r.capacity]));
    const ordered = offers.slice().sort((a, b) => Number(b === choice) - Number(a === choice) || a.place - b.place);
    return { runners: [...runners].map(([id, capacity]) => ({ id, capacity })), limits,
      offers: ordered.map(o => ({ runner: o.runner, arena: o.arena, ticket: occupancyTicketRef(o.ticket) })), estimated };
  } };
}

function binding(key: string, generation: string, round: number, scope: DispatchScope) {
  return { caller: key, action: 'runner.dispatch.v1', query: { generation, round: String(round), scope: digest(scope) } };
}

function finalize(c: Core, key: string, receipt: Receipt) {
  c.store.exec('UPDATE coordinated_dispatch SET receipt = ?, next_round = ? WHERE key = ?', JSON.stringify(receipt), receipt.round + 1, key);
  return receipt.result;
}

export function coordinatedDispatch(c: Core, key: string, r: DispatchRequest, secretHash: string | null) {
  return c.store.transaction(() => {
    if (!c.sql(`SELECT 1 FROM credentials WHERE id = ? AND kind = 'runner' AND revoked_at IS NULL`, key).length) forbidden();
    const s = c.sql<State>('SELECT * FROM coordinated_dispatch WHERE key = ?', key)[0];
    const receipt = s?.receipt ? JSON.parse(s.receipt) as Receipt : null;
    const status = () => ({ version: DISPATCH_VERSION, generation: s?.generation ?? null, enabled: !!s?.enabled,
      next_round: s?.next_round ?? 1, result: receipt && !receipt.acknowledged ? { generation: receipt.generation, round: receipt.round, ...receipt.result } : null });
    if (r.action === 'status') {
      // Null is discovery; a named generation may check that it lost control.
      return status();
    }
    if (r.action === 'open') {
      const request = digest(r);
      if (s?.open_request === request) return status();
      if (r.generation !== (s?.generation ?? null)) return conflict('dispatch generation changed');
      const generation = crypto.randomUUID();
      c.store.exec(`INSERT INTO coordinated_dispatch (key, generation, seal_key, open_request, enabled)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET generation = excluded.generation, seal_key = excluded.seal_key,
        open_request = excluded.open_request, enabled = excluded.enabled, host_report = NULL`, key, generation, randomHex(32), request, +r.enabled);
      if (Boolean(s?.enabled) !== r.enabled) observeOccupancy(c.store, key, c.now(), { offers: [], empty: [] }, r.enabled);
      return { ...status(), generation, enabled: r.enabled };
    }
    if (!s || s.generation !== r.generation) return conflict('dispatch generation changed');
    if (r.action === 'ack') {
      if (receipt?.generation !== r.resultGeneration || receipt.round !== r.round) return conflict('dispatch result changed');
      if (!receipt.acknowledged) c.store.exec('UPDATE coordinated_dispatch SET receipt = ? WHERE key = ?', JSON.stringify({ ...receipt, acknowledged: true }), key);
      return { acknowledged: true };
    }
    if (r.action === 'observe') {
      if (r.round !== s.next_round && r.round !== s.next_round - 1) return conflict('dispatch round changed');
      const runners = [...r.report.missing, ...r.report.paused, ...r.report.failed];
      if (runners.length !== c.sql(`SELECT w.id FROM json_each(?) j JOIN runners w ON w.id = j.value
        WHERE w.credential_id = ? AND w.kind != 'legacy'`, JSON.stringify(runners), key).length) forbidden();
      const report = JSON.stringify({ round: r.round, ...r.report });
      if (s.host_report === report) return { observed: true };
      if (s.host_report && JSON.parse(s.host_report).round >= r.round) return conflict('dispatch observation already recorded');
      c.store.exec('UPDATE coordinated_dispatch SET host_report = ? WHERE key = ?', report, key);
      return { observed: true };
    }
    if (!s.enabled) return conflict('coordinated dispatch is disabled');
    const actor = r.action === 'commit' ? c.sql<{ id: number; incarnation: number }>(`SELECT id, incarnation FROM runners
      WHERE credential_id = ? AND secret_hash = ? AND reaped_at IS NULL AND kind != 'legacy'`, key, secretHash)[0] : null;
    if (r.action === 'commit' && !actor) return forbidden();
    if (r.action === 'commit' && !r.scope.members.some(m => m.runner === actor!.id)) return forbidden();
    const canonical = digest(r);
    if (receipt?.generation === r.generation && receipt.round === r.round) {
      if (r.action === 'close' && receipt.request !== canonical && (receipt.runner != null || r.scope == null)) return { result: receipt.result };
      if (receipt.request !== canonical || (actor && (receipt.runner !== actor.id || receipt.incarnation !== actor.incarnation))) return conflict('dispatch request changed');
      return { result: receipt.result };
    }
    if (r.round !== s.next_round || (receipt && !receipt.acknowledged)) return conflict('dispatch round unavailable');
    if (r.action === 'advise') {
      const d = decide(c, key, r.scope, true);
      if (d.invalid) return forbidden();
      const proof: Proof = { runner: d.winner?.runner ?? null, selection: digest(d.winner), observations: digest(d.considered), until: c.now() + DISPATCH_TTL,
        position_version: schedulingVersion(c.store) };
      return { winner: d.winner, until: proof.until, position_version: proof.position_version, considered: d.considered,
        estimated: d.approximate, ...(d.mixed ? { diagnostic: 'mixed-ceilings' } : {}),
        advice: mintCursor(s.seal_key, binding(key, r.generation, r.round, r.scope), proof) };
    }
    const finish = (result: Result) => finalize(c, key, { generation: r.generation, round: r.round, request: canonical,
      scope: r.scope ? digest(r.scope) : '', ...(actor ? { runner: actor.id, incarnation: actor.incarnation } : {}), result });
    if (!r.scope) return { result: finish({ outcome: 'closed' }) };
    const proof = r.advice ? checkCursor<Proof>(s.seal_key, binding(key, r.generation, r.round, r.scope), r.advice) : null;
    if (r.action === 'commit') {
      if (proof && proof.runner !== actor!.id) return forbidden();
      if (!proof && r.scope.members.length !== 1) throw new BatonError('invalid-params', 'multi-runner commit requires advice');
      const now = c.now();
      if (r.deadline <= now || r.deadline > (proof?.until ?? now + DISPATCH_TTL)) return { result: finish({ outcome: 'stale' }) };
    } else if (!proof || proof.runner !== null) throw new BatonError('invalid-params', 'empty round closure requires empty advice');
    if (r.action === 'commit') c.blocks.lapseAttestations(false);
    const d = decide(c, key, r.scope);
    const stale = d.invalid || (proof && (proof.until <= c.now() || proof.position_version !== schedulingVersion(c.store)
      || proof.selection !== digest(d.winner) || (r.action === 'close' && proof.observations !== digest(d.considered))))
      || (r.action === 'commit' && d.winner && d.winner.incarnation !== actor!.incarnation);
    if (stale) return { result: finish({ outcome: 'stale' }) };
    if (r.action === 'close' || !d.winner) {
      if (d.empty.length) observeOccupancy(c.store, key, c.now(), { offers: [], empty: d.empty, sessionsPresent: true });
      return { result: finish({ outcome: 'empty' }), considered: d.considered, ...(d.mixed ? { diagnostic: 'mixed-ceilings' } : {}) };
    }
    const w = d.winner;
    if (w.runner !== actor?.id) return forbidden();
    observeOccupancy(c.store, key, c.now(), { offers: d.offered, empty: d.empty, sessionsPresent: true });
    const opportunity = d.sample();
    const claim = c.claims.claim(w.runner, { ticket_id: w.ticket, request_id: `dispatch:${r.generation}:${r.round}:${r.request}` }, () => {
      c.queueHealth.claimed(w.runner, w.ticket, []);
      return opportunity;
    }, { leg: w.leg });
    const claimId = Number(claim.claim_id);
    const standing = c.sql<{ control_json: string }>('SELECT control_json FROM signed_control WHERE repository_id = ?', repositoryOf(w.ticket))[0];
    c.store.exec('UPDATE claims SET control_json = ? WHERE id = ?', standing?.control_json ?? '', claimId);
    c.store.exec(`INSERT INTO coordinated_dispatch_grants (key, arena, last_claim) VALUES (?, ?, ?)
      ON CONFLICT (key, arena) DO UPDATE SET last_claim = excluded.last_claim`, key, w.arena, claimId);
    return { result: finish({ outcome: 'committed', claim_id: claimId, runner: w.runner, incarnation: w.incarnation }), claim, considered: d.considered };
  });
}

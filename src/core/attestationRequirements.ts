import { ticketInputs } from './contracts';
import type { Graph } from './graph';
// R-BTN-181 / S-BTN-181: course requirements narrow the arena's authority.
import { parseSchemaId } from '../shared/schema.mjs';
import type { Store } from './ports';
import { subjectJson, writerAllowed, type WorkSubject } from './attestations';

const OPS = ['eq', 'in', 'glob', 'superset-of', 'gte', 'lte'] as const;
const FIELD = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const field = (v: unknown): v is string => typeof v === 'string' && v.length <= 128 && FIELD.test(v);
export interface Predicate { path: string; op: typeof OPS[number]; value?: unknown; leg_input?: string }
export interface WorkRequirement {
  type: string; subject: 'work'; head?: boolean; run?: 'this';
  writers?: string[]; where?: Predicate[]; count?: number; distinct?: string;
  binds?: 'gate' | 'advice'; missing?: 'allow' | 'block';
}
export function validRequirement(raw: unknown, trusted: boolean): raw is WorkRequirement {
  if (!isObject(raw) || Object.keys(raw).some((k) => !['type', 'subject', 'head', 'run', 'writers', 'where', 'count', 'distinct', 'binds', 'missing'].includes(k))) return false;
  const { type, subject, head, run, writers, where, count, distinct, binds, missing } = raw;
  return typeof type === 'string' && !!parseSchemaId(type) && subject === 'work'
    && (head === undefined || typeof head === 'boolean') && (run === undefined || run === 'this')
    && (writers === undefined || Array.isArray(writers) && writers.length <= 32 && writers.every((w) => typeof w === 'string' && /^[a-z][A-Za-z0-9:+/_-]{0,100}$/.test(w)))
    && (where === undefined || Array.isArray(where) && where.length <= 32 && where.every((w) => isObject(w)
      && Object.keys(w).every((k) => ['path', 'op', 'value', 'leg_input'].includes(k)) && field(w.path)
      && OPS.includes(w.op as Predicate['op']) && (Object.hasOwn(w, 'value') ? !Object.hasOwn(w, 'leg_input') : field(w.leg_input))))
    && (count === undefined || typeof count === 'number' && Number.isInteger(count) && count >= 1 && count <= 32)
    && (distinct === undefined || field(distinct)) && (binds === undefined || binds === 'gate' || binds === 'advice')
    && (missing === undefined || missing === 'block' || missing === 'allow')
    && (!trusted || binds !== 'advice' && missing !== 'allow');
}

export function unsafeWriters(legs: Iterable<{ trusted: boolean; attestations?: WorkRequirement[] }>, policy: Record<string, readonly string[]>) {
  return [...new Set([...legs].flatMap((leg) => leg.trusted ? (leg.attestations ?? []).map((r) => r.type) : []))]
    .filter((type) => policy[type]?.some((w) => w !== 'human' && w !== 'baton' && !w.startsWith('service:')));
}

function at(value: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((v, k) => (isObject(v) || Array.isArray(v)) && Object.hasOwn(v, k) ? (v as Record<string, unknown>)[k] : undefined, value);
}

function key(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(key).join(',')}]`;
  if (isObject(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${key(v[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? '';
}

// A bounded wildcard match without invoking the host's backtracking regex engine.
function glob(text: string, pattern: string): boolean {
  let i = 0, j = 0, star = -1, restart = 0;
  while (i < text.length) {
    if (pattern[j] === '*') { star = j++; restart = i; }
    else if (pattern[j] === '?' || pattern[j] === text[i]) { i++; j++; }
    else if (star >= 0) { j = star + 1; i = ++restart; }
    else return false;
  }
  return /^\**$/.test(pattern.slice(j));
}

export function matchesPredicate(value: unknown, p: Predicate, inputs: unknown): boolean {
  const x = at(value, p.path);
  const y = p.leg_input === undefined ? p.value : at(inputs, p.leg_input);
  if (x === undefined || y === undefined) return false;
  switch (p.op) {
    case 'eq': return key(x) === key(y);
    case 'in': return Array.isArray(y) && y.some((e) => key(x) === key(e));
    case 'glob': return typeof x === 'string' && typeof y === 'string' && glob(x, y);
    case 'superset-of': return Array.isArray(x) && Array.isArray(y) && y.every((e) => x.some((f) => key(e) === key(f)));
    case 'gte': return typeof x === 'number' && typeof y === 'number' && x >= y;
    case 'lte': return typeof x === 'number' && typeof y === 'number' && x <= y;
  }
}

export interface AttestationBlock { kind: 'attestation'; ref: string; leg: string; binds: 'gate' | 'advice'; why: string }
export function unmetAttestations(store: Store, reqs: readonly WorkRequirement[], evaluation: {
  subject: WorkSubject; leg: string; now: number; policy: Record<string, readonly string[]>; inputs: () => unknown;
}): AttestationBlock[] {
  const out: AttestationBlock[] = [];
  for (const [i, r] of reqs.entries()) {
    const binds = r.binds ?? 'gate';
    const allowMissing = (r.missing ?? (binds === 'advice' ? 'allow' : 'block')) === 'allow';
    const policy = evaluation.policy[r.type] ?? [];
    const rows = store.exec<{ subject_json: string; value_json: string; writer_class: string; writer_key: string; lapsed: number; revoked: number }>(`
      SELECT a.subject_json, a.value_json, a.writer_class, a.writer_key,
        COALESCE(a.lapses_at <= ?, 0) AS lapsed,
        (a.revoked_at IS NOT NULL OR EXISTS (SELECT 1 FROM credentials c WHERE c.revoked_at IS NOT NULL AND c.id = CASE WHEN a.writer_class = 'baton' THEN json_extract(a.value_json, '$.runner_key') ELSE a.writer_key END)
          OR EXISTS (SELECT 1 FROM human_keys h WHERE h.fingerprint = a.writer_key AND h.revoked_at IS NOT NULL)
          OR (a.writer_class = 'owner' AND NOT EXISTS (SELECT 1 FROM repository_owners o WHERE o.repository_id = a.repository_id AND o.fingerprint = a.writer_key AND o.removed_at IS NULL))
          OR EXISTS (SELECT 1 FROM sync_keys s WHERE s.fingerprint = a.writer_key AND s.revoked_at IS NOT NULL)) AS revoked
      FROM attestations a WHERE a.ticket_id = ? AND a.type = ? AND a.superseded_by IS NULL`, evaluation.now, evaluation.subject.ticket, r.type).toArray();
    const expected = subjectJson({ ticket: evaluation.subject.ticket, head: r.head ? evaluation.subject.head : undefined, run: r.run ? evaluation.subject.run : undefined });
    const exact = (r.head && !evaluation.subject.head || r.run && !evaluation.subject.run) ? [] : rows.filter((a) => a.subject_json === expected);
    const admitted = exact.filter((a) => {
      const writer = { kind: a.writer_class, key: a.writer_key };
      return writerAllowed(policy, writer) && (!r.writers || writerAllowed(r.writers, writer));
    });
    const active = admitted.filter((a) => !a.revoked && !a.lapsed);
    const inputs = r.where?.some((p) => p.leg_input !== undefined) ? evaluation.inputs() : undefined;
    const matched = active.map((a) => JSON.parse(a.value_json) as unknown).filter((value) => r.where?.every((p) => matchesPredicate(value, p, inputs)) ?? true);
    const distinct = r.distinct;
    const count = distinct ? new Set(matched.map((v) => at(v, distinct)).filter((v) => v !== undefined).map(key)).size : matched.length;
    if (count >= (r.count ?? 1)) continue;
    const why = !policy.length || exact.length && !admitted.length ? 'writer-not-allowed'
      : active.length ? 'failed-where' : admitted.length ? admitted.some((a) => a.revoked) ? 'revoked' : 'lapsed'
        : rows.length ? 'other-subject' : 'missing';
    if (allowMissing && ['missing', 'revoked', 'lapsed'].includes(why)) continue;
    out.push({ kind: 'attestation', ref: `${r.type}#${i + 1}`, leg: evaluation.leg, binds, why });
  }
  return out;
}

export function workHead(store: Store, ticket: string): string | undefined {
  return store.exec<{ head: string }>('SELECT head FROM ticket_work_heads WHERE ticket_id = ?', ticket).toArray()[0]?.head;
}

export function legAttestationBlocks(store: Store, graph: Graph | null, ticket: string, leg: string, now: number, policy: Record<string, readonly string[]>): AttestationBlock[] {
  const requirements = graph?.legs.get(leg)?.attestations;
  if (!requirements?.length || !graph) return [];
  const head = requirements.some((r) => r.head) ? workHead(store, ticket) : undefined;
  return unmetAttestations(store, requirements, { subject: { ticket, head }, leg, now, policy,
    inputs: () => Object.fromEntries(ticketInputs(store, ticket, graph, leg).inputs.map((input) => [input.name, input.value])) });
}

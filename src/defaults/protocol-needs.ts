import { protocolCapabilities, stampedProtocolEntry, type ProtocolEntry } from '../shared/protocol.mjs';
import { baseChain, type Resolve, type Schema } from '../shared/schema.mjs';
import { stdSchema } from '../shared/std.mjs';

// S-BTN-383: the common runtime paths and the additional messages of individual legs.
const IDs = (kind: string, names: readonly string[]) => names.map((name) => `${kind}:${name}@1`);
const optional = (names: readonly string[]) => IDs('?ctx', names);
const common = [...IDs('ctx', ['checkout', 'ticket', 'leg', 'claim.station', 'claim.nonce', 'snapshot', 'sourced_course']), ...optional(['run_id', 'signed_control', 'source_course_settings', 'course_sha'])];
const agent = [...IDs('ctx', ['run', 'instructions', 'signal']), ...optional(['reads_only', 'review_store', 'review_head', 'agent_activity', 'passes']), 'result:conclusion@1'];
const decision = [...optional(['inputs', 'has_decide']), 'std:decision@1'];
// A sourced course's reconcile leg reads its destinations from the fetched tree, or from the graph
// the runner passes for a built-in source.
const reconcile = optional(['fetched_course', 'graph']);
const rows: Readonly<Record<string, readonly string[]>> = {
  'create-pr/implement': ['?ctx:can_interact@1', 'std:ticket-dependency@1', 'result:needs@1'],
  'create-pr/review': ['?ctx:replay@1', '?ctx:has_decide@1', '?ctx:fetched_course@1', '?ctx:graph@1', 'std:review-question@1'],
  'create-pr/review-resolution': ['?ctx:replay@1'],
  'create-pr/fix': ['?ctx:can_interact@1', 'ctx:claim.offered_leg@1', 'std:git.commit@1', 'std:review-question@1', ...decision],
  'create-pr/merge': ['result:finished_self_loop@1', ...decision, ...reconcile, 'std:owner-question@1', 'std:merge-conflict@1'],
  'create-pr/run-tests': ['result:finished_self_loop@1', 'ctx:signal@1', ...optional(['deadline_at', 'runner_host']), 'std:host-flaky@1', ...decision, 'std:owner-question@1', 'std:head-question@1'],
};

export function legProtocolIds(course: string, leg: string): readonly string[] {
  const key = `${course}/${leg}`;
  return [...common, ...IDs('result', ['reached', 'next', 'suspend', 'end', 'detail', 'release', 'outputs']),
    ...(key === 'create-pr/run-tests' ? [] : agent), ...(leg === 'reconcile' ? reconcile : []), ...(rows[key] ?? [])];
}

export function protocolNeeds(stamp: readonly string[], schemas: readonly string[] = [], resolve: Resolve = stdSchema) {
  const ids = new Set([...stamp, ...schemas.flatMap((id) => baseChain(id, resolve)).filter((id) => id.startsWith('std:'))]);
  const entries: ProtocolEntry[] = [];
  const unknown: string[] = [];
  for (const id of ids) {
    const entry = stampedProtocolEntry(id);
    if (entry) entries.push(entry);
    else unknown.push(id);
  }
  return { capabilities: [...new Set(protocolCapabilities(entries))], unknown };
}

export function protocolSchemaResolver(schemas: readonly { id: string; schema: unknown }[]): Resolve {
  const pool = new Map(schemas.map(({ id, schema }) => [id, schema as Schema]));
  return (id) => pool.get(id) ?? stdSchema(id);
}

/** Use the same graph contracts for the generator and the course kit (R-BTN-82). */
export function graphProtocolNeeds(file: { legs: Record<string, unknown> }, id: string, stamp: readonly string[], resolve: Resolve = stdSchema) {
  const leg = file.legs[id] as {
    outputs?: Record<string, { schema: string }>;
    inputs?: Record<string, { from: string }>;
    suspend_output?: { schema: string };
  };
  const schemas = Object.values(leg.outputs ?? {}).map(({ schema }) => schema);
  if (leg.suspend_output) schemas.push(leg.suspend_output.schema);
  for (const input of Object.values(leg.inputs ?? {})) {
    const [producer, output] = input.from.split('.');
    const schema = (file.legs[producer] as typeof leg | undefined)?.outputs?.[output]?.schema;
    if (schema) schemas.push(schema);
  }
  return protocolNeeds(stamp, schemas, resolve);
}

export function withProtocolNeeds<T extends { legs: Record<string, unknown> }>(course: string, file: T, resolve: Resolve = stdSchema): T {
  const legs = { ...file.legs };
  for (const id of Object.keys(legs)) {
    const raw = legs[id] as { kind?: string; arrives?: unknown; requires?: { capabilities?: string[] } };
    if (raw.kind === 'person' || raw.arrives) continue;
    const { capabilities, unknown } = graphProtocolNeeds(file, id, legProtocolIds(course, id), resolve);
    if (unknown.length) throw new Error(`${course}/${id} lists unknown protocol entries: ${unknown.join(', ')}`);
    const old = raw.requires?.capabilities ?? [];
    const needs = [...old.filter((cap) => !/^runner:(?:std|ctx|result|channel):/.test(cap)), ...capabilities];
    if (needs.length || old.length) legs[id] = { ...raw, requires: { ...raw.requires, capabilities: needs } };
  }
  return { ...file, legs };
}

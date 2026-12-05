// R-BTN-133, S-BTN-380: the leg/runner wire, independent of any home or course.
import { STD } from './std.mjs';

const string = { type: 'string' };
const number = { type: 'number' };
const integer = { type: 'integer' };
const boolean = { type: 'boolean' };
const nullable = (schema) => ({ ...schema, type: [schema.type, 'null'] });
const array = (items) => ({ type: 'array', items });
const object = (properties, required = [], additionalProperties = false) => ({ type: 'object', properties, required, additionalProperties });
const textMap = { type: 'object', additionalProperties: string };
const literal = (value) => ({ const: value });
const output = object({ name: string, schema: string, value: {}, uri: string, digest: string }, ['name', 'schema']);
const result = {
  reached: string, next: nullable(string), bars: array(string), session: string, not_before: number,
  outputs: array(output), suspend: literal(true), end: literal('done'), detail: string, release: string,
  conclusion: { oneOf: [
    object({ cause: literal('agent_concluded_idle'), idle_ms: number, quiet_signals: array(string) }, ['cause', 'idle_ms', 'quiet_signals']),
    object({ cause: literal('agent_concluded_absolute'), ceiling_ms: number }, ['cause', 'ceiling_ms']),
  ] },
  finished_self_loop: boolean,
};
const request = (op, properties = {}, required = []) => object({ op: literal(op), ...properties }, ['op', ...required]);
const channel = {
  raise: request('raise', { type: string, subject: string, body: string, severity: nullable(string), restarts: {}, default: string }, ['type', 'subject']),
  status: request('status'),
  output: request('output', { name: string, value: {}, uri: string, digest: string }, ['name']),
  done: request('done', { result: object({ reached: string, next: result.next, end: result.end, suspend: result.suspend, release: string, outputs: result.outputs, detail: string }, ['reached']), reached: string, next: result.next }),
  release: request('release', { reason: string }, ['reason']),
  suspend: request('suspend', { reached: string, next: result.next }, ['reached']),
};
// For optional baseline fields, paths include starts where absence is already supported.
const all = ['claim', 'offline', 'replay'];
const live = ['claim', 'offline'];
const claim = ['claim'];
const ctx = {
  inputs: [array({}), ['claim', 'replay']],
  ticket: [object({ id: string, home: string, path: nullable(string), version: string, file: string }, ['id', 'home']), all],
  'claim.id': [nullable(integer), all], 'claim.nonce': [nullable(string), all], 'claim.station': [nullable(string), all],
  'claim.offered_leg': [string, claim],
  leg: [string, all], run: [integer, all], run_id: [string, all], passes: [integer, all],
  snapshot: [object({ sha: string, path: array(object({ leg: string, reached: string }, ['leg', 'reached'])), next: array({}) }, ['sha', 'path', 'next']), all],
  sourced_course: [literal(true), all], sourced_course_id: [string, all], fetched_course: [object({ id: string, blobs: textMap }, ['id', 'blobs']), all],
  signed_control: [textMap, all],
  checkout: [string, all], session: [nullable(string), all], state: [string, live], runner: [nullable(integer), live],
  local_order: [object({ by: string, ran_at: string }, ['by', 'ran_at']), ['offline']],
  replay: [object({ recorded: { type: 'object' }, against: string }, ['recorded']), all],
  reads_only: [literal(true), all], review_store: [string, all], review_head: [string, all], agent_activity: [object({ command: string, paths: array(string) }), all],
  can_interact: [boolean, all], instructions: [string, all],
  // In-process values, added by the wrapper; their JS interfaces are not JSON-serialized.
  signal: [{}, all], raise: [{}, all],
};

// Freeze the baseline at b3b9123^, not at the date this manifest ships. New library schemas
// must be classified explicitly, never picked up as baseline by enumerating the registry.
const baselineStd = ['git.commit', 'git.file', 'forge.change', 'forge.comment', 'forge.check', 'object', 'url', 'effect', 'decision', 'api-capacity'];
const entry = (kind, name, schema, since = 'baseline', paths) => ({
  id: `${kind}:${name}@1`, kind, name, version: 1, schema, since, ...(paths ? { paths } : {}),
});
export const PROTOCOL = Object.freeze(Object.fromEntries([
  ...baselineStd.map((name) => entry('std', name, STD[`std:${name}@1`])),
  ...['review-question', 'ticket-dependency'].map((name) => entry('std', name, STD[`std:${name}@1`], 1)),
  ...Object.entries(result).map(([name, schema]) => entry('result', name, schema, name === 'finished_self_loop' ? 1 : 'baseline')),
  ...Object.entries(channel).map(([name, schema]) => entry('channel', name, schema)),
  ...Object.entries(ctx).map(([name, [schema, paths]]) => entry('ctx', name, schema, name === 'claim.offered_leg' ? 1 : 'baseline', paths)),
].map((e) => [e.id, e])));

export const protocolEntry = (id) => Object.hasOwn(PROTOCOL, id) ? PROTOCOL[id] : undefined;
export const protocolCapability = ({ kind, name, version }) => `runner:${kind}:${name.replace(/[_.]/g, '-')}.${version}`;
export const protocolCapabilities = (entries = Object.values(PROTOCOL)) => entries.filter((e) => e.since !== 'baseline').map(protocolCapability);
export function runnerProtocolCapabilities(entries = Object.values(PROTOCOL)) {
  const caps = protocolCapabilities(entries);
  if (caps.length > 32) throw new Error('runner protocol has more than 32 non-baseline entries');
  return caps;
}

const STAMP = '// baton-protocol:';
export const protocolStamp = (ids) => `${STAMP}${ids.length ? ` ${[...new Set(ids)].sort().join(' ')}` : ''}\n`;
export function readProtocolStamp(firstLine) {
  return firstLine.startsWith(STAMP) ? firstLine.slice(STAMP.length).trim().split(/\s+/).filter(Boolean) : null;
}

/** A stamp is data, never evaluated. Non-leg scripts have their own context, not a leg start path. */
export function unsupportedProtocol(ids, path) {
  return ids?.find((id) => {
    const e = protocolEntry(id);
    return !e || (e.kind === 'ctx' && path != null && !e.paths.includes(path));
  });
}

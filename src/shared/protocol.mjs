// R-BTN-133, S-BTN-383: the leg/runner wire, independent of any home or course.
import { STD } from './std.mjs';
import { GIT_POINTER, HTTPS_POINTER, HTTPS_POINTER_MAX_LENGTH, POINTER_DIGEST, POINTER_MAX_LENGTH, S3_POINTER } from './contractPointerShapes.mjs';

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
// checkLegNeeds also enforces plain text and the syntax of exact release specs.
const needs = { ...array(object({ kind: { enum: ['person', 'release'] }, text: { ...string, minLength: 1, maxLength: 128 } }, ['kind', 'text'])), minItems: 1, maxItems: 32 };
const result = {
  reached: string, next: nullable(string), bars: array(string), session: string, not_before: number,
  outputs: array(output), suspend: literal(true), end: literal('done'), detail: string, release: string,
  conclusion: { oneOf: [
    object({ cause: literal('agent_concluded_idle'), idle_ms: number, quiet_signals: array(string) }, ['cause', 'idle_ms', 'quiet_signals']),
    object({ cause: literal('agent_concluded_absolute'), ceiling_ms: number }, ['cause', 'ceiling_ms']),
  ] },
  finished_self_loop: boolean, needs,
};
const request = (op, properties = {}, required = []) => object({ op: literal(op), ...properties }, ['op', ...required]);
const channelResult = { reached: result.reached, next: result.next, outputs: result.outputs, detail: result.detail };
const doneResults = [null, 'end', 'suspend', 'release'].map((ending) => object(
  { ...channelResult, ...(ending ? { [ending]: result[ending] } : {}) }, ['reached', ...(ending ? [ending] : [])],
));
const doneWithNeeds = request('done', { result: object({ ...channelResult, suspend: result.suspend, needs }, ['reached', 'suspend', 'needs']) }, ['result']);
// R-BTN-82: only a content-addressed Git pointer may omit its digest.
const pointerDigest = { type: 'string', pattern: POINTER_DIGEST.source };
const pointerUri = (regex, maxLength, allowAstral = false) => {
  const length = String.raw`(?=[\s\S]{0,${maxLength}}$)`;
  let astralLength = '';
  if (allowAstral) {
    // UTF-16 length = code points + astral code points. For each k, reject
    // >= k astral points and >= maxLength - k + 1 total points. The astral
    // class cannot match in flagless mode, where `length` already counts units.
    const astral = String.raw`[\u0000-\uFFFF]*[^\u0000-\uFFFF]`;
    const half = Math.floor(maxLength / 2);
    const overflow = Array.from({ length: half + 1 }, (_, i) =>
      String.raw`(?=[\s\S]{${maxLength - i}})(?:${astral}){${i + 1}}`,
    ).join('|');
    astralLength = String.raw`(?!(?=[\s\S]{${half + 1}})(?=${astral})(?:${overflow}))`;
  }
  return { type: 'string', maxLength, pattern: `^${length}${astralLength}${regex.source}` };
};
const channel = {
  raise: request('raise', { type: string, subject: string, body: string, severity: nullable(string), restarts: {}, default: string }, ['type', 'subject']),
  status: request('status'),
  output: { oneOf: [
    request('output', { name: string, value: {} }, ['name', 'value']),
    request('output', { name: string, uri: pointerUri(GIT_POINTER, POINTER_MAX_LENGTH), digest: pointerDigest }, ['name', 'uri']),
    request('output', { name: string, uri: pointerUri(HTTPS_POINTER, HTTPS_POINTER_MAX_LENGTH, true), digest: pointerDigest }, ['name', 'uri', 'digest']),
    request('output', { name: string, uri: pointerUri(S3_POINTER, POINTER_MAX_LENGTH, true), digest: pointerDigest }, ['name', 'uri', 'digest']),
  ] },
  done: { oneOf: [request('done', { reached: string, next: result.next }, ['reached']),
    ...doneResults.map((schema) => request('done', { result: schema }, ['result']))] },
  release: request('release', { reason: string }, ['reason']),
  suspend: request('suspend', { reached: string, next: result.next }, ['reached']),
};
// Paths describe producers, not readers. Conditional producers (e.g. sourced courses)
// do not promise a value every time that start path runs.
const all = ['claim', 'offline', 'replay'];
const live = ['claim', 'offline'];
const claim = ['claim'];
const ctx = {
  inputs: [array({}), ['claim', 'replay']],
  has_decide: [boolean, claim],
  source_course_settings: [{ type: 'object' }, all, true],
  // Only a claim's handoff on an unroutable result adds this diagnostic.
  bug: [string, claim, true],
  ticket: [object({ id: string, home: string, path: nullable(string), version: string, file: string }, ['id', 'home']), all],
  'claim.id': [nullable(integer), all], 'claim.nonce': [nullable(string), all], 'claim.station': [nullable(string), all],
  'claim.offered_leg': [string, claim],
  deadline_at: [number, claim, true], runner_host: [string, claim, true],
  leg: [string, all], run: [integer, all], run_id: [string, ['claim', 'replay'], true], passes: [integer, claim, true],
  snapshot: [object({ sha: string, path: array(object({ leg: string, reached: string, evidence: nullable(string) }, ['leg', 'reached'])), next: array({}) }, ['sha', 'path', 'next']), all],
  // B-583: a runner with a fixed course pin names the commit, and the course, it reads at.
  course_sha: [string, all, true], course: [string, all, true],
  sourced_course: [literal(true), all, true], sourced_course_id: [string, all, true], fetched_course: [object({ id: string, blobs: textMap }, ['id', 'blobs']), all, true],
  // B-428: a built-in source's graph, synthesized by the runner when no fetched tree carries one.
  graph: [{ type: 'object' }, all, true],
  signed_control: [textMap, claim, true],
  checkout: [string, all], session: [nullable(string), all], state: [string, live], runner: [nullable(integer), live],
  local_order: [object({ by: string, ran_at: string }, ['by', 'ran_at']), ['offline']],
  replay: [object({ recorded: { type: 'object' }, against: string }, ['recorded']), ['replay']],
  reads_only: [literal(true), live, true], review_store: [string, live, true],
  // Supplied by a snapshot override, not by any runner start path (R-BTN-183).
  review_head: [string, [], true],
  agent_activity: [object({ command: string, paths: array(string) }), live, true],
  can_interact: [boolean, live], instructions: [string, all, true],
  // In-process values, added by the wrapper; their JS interfaces are not JSON-serialized.
  signal: [{}, all], raise: [{}, all],
};

// Freeze the baseline at b3b9123^, not at the date this manifest ships. New library schemas
// must be classified explicitly, never picked up as baseline by enumerating the registry.
const baselineStd = ['git.commit', 'git.file', 'forge.change', 'forge.comment', 'forge.check', 'object', 'url', 'effect', 'decision', 'api-capacity'];
const entry = (kind, name, schema, since = 'baseline', paths, conditional = false, version = 1) => ({
  id: `${kind}:${name}@${version}`, kind, name, version, schema, since, ...(paths ? { paths, conditional } : {}),
});
export const PROTOCOL = Object.freeze(Object.fromEntries([
  ...baselineStd.map((name) => entry('std', name, STD[`std:${name}@1`])),
  ...['review-question', 'ticket-dependency', 'host-flaky', 'owner-question', 'head-question',
    'wrote', 'review', 'approval', 'arrival', 'evidence', 'checks', 'branch-deletion', 'work-head',
    'git.evidence', 'git.implied', 'git.readiness', 'git.output', 'roster'].map((name) => entry('std', name, STD[`std:${name}@1`], 1)),
  ...Object.entries(result).map(([name, schema]) => entry('result', name, schema, name === 'needs' ? 2 : name === 'finished_self_loop' ? 1 : 'baseline')),
  ...Object.entries(channel).map(([name, schema]) => entry('channel', name, schema)),
  entry('channel', 'done', { oneOf: [...channel.done.oneOf, doneWithNeeds] }, 2, undefined, false, 2),
  ...Object.entries(ctx).map(([name, [schema, paths, conditional]]) => entry('ctx', name, schema,
    ['claim.offered_leg', 'deadline_at', 'runner_host', 'has_decide', 'source_course_settings', 'course_sha', 'course', 'graph'].includes(name) ? 1 : 'baseline', paths, conditional)),
].map((e) => [e.id, e])));

export const protocolEntry = (id) => Object.hasOwn(PROTOCOL, id) ? PROTOCOL[id] : undefined;
// An optional context read has a fallback when a start path does not supply the value.
// It still requires a runner that knows the entry, and still contributes its capability.
export const stampedProtocolEntry = (id) => {
  const optional = id.startsWith('?');
  const entry = protocolEntry(optional ? id.slice(1) : id);
  return !optional || entry?.kind === 'ctx' ? entry : undefined;
};
export const protocolCapability = ({ kind, name, version }) => `runner:${kind}:${name.replace(/[_.]/g, '-')}.${version}`;
const messagesByStem = new Map();
for (const entry of Object.values(PROTOCOL)) {
  const stem = protocolCapability({ ...entry, version: 1 }).slice(0, -2);
  const entries = messagesByStem.get(stem) ?? [];
  entries.push(entry);
  messagesByStem.set(stem, entries);
}
export function protocolCapabilityLabel(capability) {
  const ref = /^(runner:(?:std|ctx|result|channel):[a-z0-9][a-z0-9-]*)\.([1-9][0-9]*)$/.exec(capability);
  if (!ref) return undefined;
  const [, stem, version] = ref;
  const entries = messagesByStem.get(stem) ?? [];
  const exact = entries.filter((entry) => String(entry.version) === version);
  if (exact.length === 1) return exact[0].id;
  // The ref loses dots and underscores. Reuse a known name for a newer version only
  // when every manifest entry with that stem agrees on the name.
  const first = entries[0];
  if (first && entries.every((entry) => entry.name === first.name && Number(version) > entry.version)) {
    return `${first.kind}:${first.name}@${version}`;
  }
  return `unknown protocol capability ${capability}`;
}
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
  const missing = ids?.find((id) => {
    const e = stampedProtocolEntry(id);
    return !e || (e.kind === 'ctx' && path != null && !id.startsWith('?') && !e.paths.includes(path));
  });
  return missing?.replace(/^\?/, '');
}

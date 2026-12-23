import { expect, it } from 'vitest';
import type { ChannelRequest } from '../../src/runner/channel';
import type { LegResult } from '../../src/runner/protocol';
import { checkedOutputs, decide } from '../../src/runner/protocol';
import { checkAdvance, checkEnd, checkTicketDependency } from '../../src/core/validate';
import { graphOf } from '../../src/core/graph';
import { detailProblem } from '../../src/core/detailSchema';
import { stdSchema } from '../../src/shared/std.mjs';
import { PROTOCOL, protocolCapabilityLabel, unsupportedProtocol } from '../../src/shared/protocol.mjs';
import { unboundedAt, validate, type Schema } from '../../src/shared/schema.mjs';
import messages from '../fixtures/protocol/messages.json';
import { withCore } from '../helpers';

const schema = (id: string) => PROTOCOL[id]?.schema ?? null;

it('S-BTN-461: uses canonical protocol names and labels unknown refs without guessing', () => {
  expect(protocolCapabilityLabel('runner:ctx:claim-offered-leg.1')).toBe('ctx:claim.offered_leg@1');
  expect(protocolCapabilityLabel('runner:ctx:claim-offered-leg.2')).toBe('ctx:claim.offered_leg@2');
  expect(protocolCapabilityLabel('runner:ctx:new-field.2')).toBe('unknown protocol capability runner:ctx:new-field.2');
  expect(protocolCapabilityLabel('runner:some-other-feature')).toBeUndefined();
});

const keys = <T>(values: T) => Object.keys(values as object).sort();
// Test JSON Schema unions branch by branch. Trusted pointer patterns use ECMAScript regexes,
// not the restricted (no lookaround) dialect Baton accepts from course authors.
const acceptsBranch = (value: unknown, id: string, branch: Schema, flags: string) => {
  const properties = branch.properties as Record<string, Schema> | undefined;
  const uri = properties?.uri;
  if (!uri?.pattern) return !validate(value, id, () => branch).length;
  const { pattern, ...uriSchema } = uri;
  const text = (value as { uri?: unknown } | null)?.uri;
  return typeof text === 'string' && typeof pattern === 'string' && new RegExp(pattern, flags).test(text)
    && !validate(value, id, () => ({ ...branch, properties: { ...properties, uri: uriSchema } })).length;
};
const accepts = (value: unknown, id: string, flags = 'u') => {
  const branches = schema(id)?.oneOf as Schema[] | undefined;
  return branches ? branches.filter((branch) => acceptsBranch(value, id, branch, flags)).length === 1 : !validate(value, id, schema).length;
};

type Examples = { valid: unknown[]; invalid: unknown[]; in_process?: string };
const fixtures: Record<string, Examples> = messages;
const graph = graphOf({ start: 'filed', end: ['closed'], stations: { filed: {}, 'pr-open': {}, closed: {} }, legs: {
  implement: { from: ['filed'], to: 'pr-open' }, review: { from: ['pr-open'], to: 'closed' },
} });
const go = (field: string, value: unknown) => decide({ reached: 'pr-open', next: 'review', [field]: value }, graph, 'implement', 'filed');
const suspend = (field: string, value: unknown) => decide({ reached: 'filed', suspend: true, next: 'implement', [field]: value }, graph, 'implement', 'filed');
const end = (fields: object) => checkEnd({ end_reason: 'suspended:filed', ...fields });
const advance = (fields: object) => checkAdvance({ leg: 'review', ...fields });
const legal = (check: () => unknown) => { try { check(); return true; } catch { return false; } };
const has = (result: object, key: string, value: unknown) => Object.hasOwn(result, key)
  && JSON.stringify((result as Record<string, unknown>)[key]) === JSON.stringify(value);
const moved = (field: string, value: unknown) => 'kind' in go(field, value);

// Exhaustive independently of the manifest schema. Check each boundary separately so that
// one rejection cannot mask another boundary accepting the same invalid fixture.
const resultBoundaries: Record<string, Record<string, (value: unknown) => boolean>> = {
  reached: { runner: (v) => moved('reached', v), checkAdvance: (v) => legal(() => advance({ reached: v })),
    checkEnd: (v) => legal(() => checkEnd({ end_reason: 'done', reached: v })) },
  next: { runner: (v) => moved('next', v), checkAdvance: (v) => legal(() => advance({ next: v })), checkEnd: (v) => legal(() => end({ next: v })) },
  bars: { runner: (v) => has(go('bars', v), 'bars', v), checkAdvance: (v) => legal(() => advance({ bars: v })) },
  session: { runner: (v) => has(go('session', v), 'session', v) },
  not_before: { runner: (v) => has(go('not_before', v), 'notBefore', v) },
  outputs: { runner: (v) => legal(() => checkedOutputs(v, stdSchema, () => 'std:url@1')),
    checkAdvance: (v) => legal(() => advance({ outputs: v })), checkEnd: (v) => legal(() => end({ outputs: v })) },
  suspend: { runner: (v) => has(suspend('suspend', v), 'kind', 'suspend') },
  end: { runner: (v) => has(decide({ reached: 'pr-open', end: v }, graph, 'implement', 'filed'), 'kind', 'done'), checkEnd: (v) => legal(() => checkEnd({ end_reason: v })) },
  detail: { runner: (v) => has(suspend('detail', v), 'detail', v), checkEnd: (v) => legal(() => end({ detail: v })) },
  release: { runner: (v) => has(go('release', v), 'reason', v) },
  // The runner uses conclusion for logging, not validation. finished_self_loop is consumed by
  // ClaimRun's exact-true check on a completed self-loop, rather than by decide().
  conclusion: {},
  finished_self_loop: { checkEnd: (v) => legal(() => end({ finished_self_loop: v, ended_at_sha: 'a'.repeat(40) })) },
  needs: { runner: (v) => has(suspend('needs', v), 'needs', v), checkEnd: (v) => legal(() => end({ next: 'implement', needs: v })) },
};

it('S-BTN-452: result fixtures reach the runner and Baton checks that consume them', () => {
  expect(Object.keys(resultBoundaries).map((field) => `result:${field}@1`).sort()).toEqual(
    Object.values(PROTOCOL).filter((entry) => entry.kind === 'result').map((entry) => entry.id).sort());
  for (const [field, boundaries] of Object.entries(resultBoundaries)) {
    const id = `result:${field}@1`;
    for (const [boundary, check] of Object.entries(boundaries)) {
      for (const value of fixtures[id].valid) expect(check(value), `${boundary} accepts ${id}`).toBe(true);
      for (const value of fixtures[id].invalid) expect(check(value), `${boundary} refuses ${id}`).toBe(false);
    }
  }
});

it("S-BTN-452: standard outputs reach Baton's output value checker", async () => {
  const outputs = Object.values(PROTOCOL).filter(({ kind }) => kind === 'std');
  // API capacity is a resource detail, not an output. Other unbounded schemas are carried
  // by pointer; at this boundary Baton only checks their pointer, not the pointed-to value.
  await withCore((core) => {
    for (const { id } of outputs) {
      const { valid, invalid } = fixtures[id];
      if (id === 'std:api-capacity@1') {
        const detail = stdSchema(id) as Parameters<typeof detailProblem>[0][number];
        for (const value of valid) expect(detailProblem([detail], value), id).toBeNull();
        for (const value of invalid) expect(detailProblem([detail], value), id).not.toBeNull();
        continue;
      }
      const output = (value: unknown) => ({ name: 'fixture', schema: id, value });
      const check = (v: unknown) => core.claims['checkOutputValues']('fixture', checkAdvance({ leg: 'review', outputs: [v] }).outputs);
      if (unboundedAt(id, stdSchema)) {
        const pointer = { name: 'fixture', schema: id, uri: `git:example/repo#blob=${'a'.repeat(40)}` };
        expect(() => check(pointer), id).not.toThrow();
        for (const value of [...valid, ...invalid]) expect(() => check(output(value)), id).toThrow();
      } else {
        for (const value of valid) expect(() => check(output(value)), id).not.toThrow();
        for (const value of invalid) expect(() => check(output(value)), id).toThrow();
      }
    }
  });
});

it('S-BTN-452: every manifest entry has independent positive and negative fixtures', () => {
  expect(Object.keys(fixtures).filter((id) => id !== 'claim:decision_answers').sort()).toEqual(Object.keys(PROTOCOL).sort());
  for (const [id, entry] of Object.entries(PROTOCOL)) {
    const { valid, invalid, in_process } = fixtures[id];
    expect(valid.length, id).toBeGreaterThan(0);
    expect(invalid.length, id).toBeGreaterThan(0);
    for (const [values, expected] of [[valid, true], [invalid, false]] as const) {
      for (const value of values) {
        // The leg wrapper adds these in-process values; they never cross the JSON wire.
        if (in_process) {
          expect(entry.schema, id).toEqual({});
          expect(value === (id === 'ctx:signal@1' ? 'abort-signal' : 'raise-callback'), id).toBe(expected);
        } else {
          expect(accepts(value, id), id).toBe(expected);
        }
        if (id === 'std:ticket-dependency@1') {
          expect(legal(() => checkTicketDependency(value)), `checkTicketDependency: ${id}`).toBe(expected);
        }
        if (entry.kind === 'std' && id !== 'std:api-capacity@1' && !unboundedAt(id, stdSchema)) {
          expect(legal(() => checkedOutputs([{ name: 'fixture', schema: id, value }], stdSchema, () => id)), `checkedOutputs: ${id}`).toBe(expected);
        }
      }
    }
  }
});
type Field<T> = T extends unknown ? keyof T : never;
type Value<T, K extends PropertyKey> = T extends unknown ? K extends keyof T ? Exclude<T[K], undefined> : never : never;
const resultFields = {
  reached: 'filed', next: null, bars: ['busy'], session: 'session', not_before: 123,
  outputs: [{ name: 'url', schema: 'std:url@1', value: { url: 'https://example.test' } }],
  suspend: true, end: 'done', detail: 'done', release: 'released:requested',
  needs: [{ kind: 'person', text: 'Sign the form' }],
  conclusion: { cause: 'agent_concluded_idle', idle_ms: 10, quiet_signals: ['stdout'] }, finished_self_loop: true,
} satisfies { [K in Field<LegResult>]: Value<LegResult, K> };

const requests = {
  raise: { op: 'raise', type: 'interact', subject: 'question', body: 'text', severity: null, restarts: [], default: 'yes' },
  status: { op: 'status' },
  output: { op: 'output', name: 'url', value: 42 },
  done: { op: 'done', reached: 'filed', next: null },
  release: { op: 'release', reason: 'released:requested' },
  suspend: { op: 'suspend', reached: 'filed', next: null },
} satisfies { [K in ChannelRequest['op']]: Extract<ChannelRequest, { op: K }> };

const reached = 'filed';
const doneVariants = [
  { op: 'done', result: { reached, next: 'implement', outputs: [] } },
  { op: 'done', result: { reached, end: 'done', detail: 'done' } },
  { op: 'done', result: { reached, suspend: true } },
  { op: 'done', result: { reached, release: 'requested' } },
] satisfies ChannelRequest[];

it('S-BTN-383: manifest result fields match the typed LegResult fields', () => {
  expect(Object.values(PROTOCOL).filter((entry) => entry.kind === 'result').map((entry) => entry.name).sort()).toEqual(keys(resultFields));
  for (const [field, sample] of Object.entries(resultFields)) {
    expect(accepts(sample, `result:${field}@1`), field).toBe(true);
    expect(accepts({}, `result:${field}@1`), field).toBe(false);
  }
  expect(accepts({ cause: 'agent_concluded_absolute', ceiling_ms: 100 }, 'result:conclusion@1')).toBe(true);
});

it('S-BTN-383: manifest channel schemas match the typed request variants', () => {
  expect([...new Set(Object.values(PROTOCOL).filter((entry) => entry.kind === 'channel').map((entry) => entry.name))].sort()).toEqual(keys(requests));
  for (const request of Object.values(requests)) {
    const id = `channel:${request.op}@1`;
    expect(accepts(request, id)).toBe(true);
    expect(accepts({ ...request, op: 'unknown' }, id)).toBe(false);
    expect(accepts({ ...request, extra: true }, id)).toBe(false);
  }
  for (const request of doneVariants) expect(accepts(request, 'channel:done@1')).toBe(true);
  for (const request of [
    { op: 'done' }, { op: 'done', result: {} }, { op: 'done', reached, result: { reached } },
    { op: 'done', result: { reached, end: 'done', suspend: true } },
    { op: 'done', result: { reached, end: 'done', release: 'requested' } },
    { op: 'done', result: { reached, suspend: true, release: 'requested' } },
  ]) expect(accepts(request, 'channel:done@1'), JSON.stringify(request)).toBe(false);
});

it('S-BTN-383 and S-BTN-72: only the new channel entry carries a suspension with needs', () => {
  const needs = resultFields.needs;
  const result = { reached, next: 'implement', suspend: true, needs } as const;
  const request = { op: 'done', result } satisfies ChannelRequest;
  expect(accepts(request, 'channel:done@1')).toBe(false);
  expect(accepts(request, 'channel:done@2')).toBe(true);
  for (const baseline of doneVariants) expect(accepts(baseline, 'channel:done@2')).toBe(true);
  expect(accepts({ ...request, result: { ...result, needs: [] } }, 'channel:done@2')).toBe(false);
  expect(accepts({ op: 'done', result: { reached, end: 'done', needs } }, 'channel:done@2')).toBe(false);
  expect(accepts([{ ...needs[0], met: true }], 'result:needs@1')).toBe(false);
});

it('S-BTN-383: known context entries are refused on paths without a producer unless the read has a fallback', () => {
  expect(unsupportedProtocol(['ctx:replay@1'], 'claim')).toBe('ctx:replay@1');
  expect(unsupportedProtocol(['ctx:replay@1'], 'replay')).toBeUndefined();
  expect(unsupportedProtocol(['?ctx:replay@1'], 'claim')).toBeUndefined();
  expect(unsupportedProtocol(['ctx:can_interact@1'], 'replay')).toBe('ctx:can_interact@1');
  expect(unsupportedProtocol(['ctx:can_interact@1'], 'offline')).toBeUndefined();
  expect(unsupportedProtocol(['ctx:claim.offered_leg@1'], 'offline')).toBe('ctx:claim.offered_leg@1');
  expect(unsupportedProtocol(['?ctx:unknown@1'], 'claim')).toBe('ctx:unknown@1');
});

it('S-BTN-383: an output request carries exactly one inline value or pointer', () => {
  const id = 'channel:output@1';
  const name = 'url';
  const value = { url: 'https://example.test/work' };
  const uri = `git:example/repo#blob=${'a'.repeat(40)}` as const;
  const commit = `git:example/repo@${'b'.repeat(40)}:dir/.file` as const;
  const https = 'https://example.test/work';
  const s3 = 's3://example-bucket/work?versionId=v1';
  const digest = `sha256:${'a'.repeat(64)}` as const;
  const valid: ChannelRequest[] = [
    { op: 'output', name, value }, { op: 'output', name, uri }, { op: 'output', name, uri, digest },
    { op: 'output', name, uri: commit },
    { op: 'output', name, uri: https, digest }, { op: 'output', name, uri: s3, digest },
  ];
  const invalid: ChannelRequest[] = [
    // @ts-expect-error Raw JSON can omit both variants.
    { op: 'output', name },
    // @ts-expect-error Raw JSON can mix the inline and pointer forms.
    { op: 'output', name, value, uri },
    // @ts-expect-error A digest is only valid on the pointer form.
    { op: 'output', name, value, digest },
    // @ts-expect-error HTTPS pointers require a digest.
    { op: 'output', name, uri: https },
    // @ts-expect-error S3 pointers require a digest.
    { op: 'output', name, uri: s3 },
    // @ts-expect-error Git requires a commit and path or a blob.
    { op: 'output', name, uri: 'git:example/repo' },
    // @ts-expect-error S3 requires a versionId.
    { op: 'output', name, uri: 's3://example-bucket/work', digest },
    { op: 'output', name, uri: `${commit}/../work` },
    { op: 'output', name, uri: `${commit}//work` },
    { op: 'output', name, uri: `${commit}${'x'.repeat(512)}` },
    { op: 'output', name, uri: 'git:example/repo#blob=main' },
    { op: 'output', name, uri: 's3://example-bucket/work?versionId=', digest },
    { op: 'output', name, uri: 'https://example.test/with space', digest },
  ];
  for (const request of valid) expect(accepts(request, id), JSON.stringify(request)).toBe(true);
  for (const request of invalid) expect(accepts(request, id), JSON.stringify(request)).toBe(false);
  expect(accepts({ op: 'output', name, uri: https, digest: 'sha256:abc' }, id)).toBe(false);
});

it('S-BTN-383: output pointer schemas enforce the runner UTF-16 bound in both regex modes', () => {
  for (const [prefix, suffix, limit] of [
    ['https://example.test/', '', 1000],
    ['s3://example-bucket/', '?versionId=v1', 1024],
  ] as const) {
    const room = limit - prefix.length - suffix.length;
    for (const part of ['x', '\u{1f600}', 'x\u{1f600}', '\uD800x\uDC00\u{1f600}']) {
      const body = part.repeat(Math.floor(room / part.length)) + 'x'.repeat(room % part.length);
      for (const extra of ['', 'x', '\u{1f600}']) {
        const uri = prefix + body + extra + suffix;
        const request = { op: 'output', name: 'url', uri, digest: `sha256:${'a'.repeat(64)}` };
        for (const flags of ['u', '']) {
          expect(accepts(request, 'channel:output@1', flags), `${prefix} ${flags} ${uri.length} units (${part})`).toBe(uri.length === limit);
        }
      }
    }
  }
});

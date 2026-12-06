import { expect, it } from 'vitest';
import type { ChannelRequest } from '../../src/runner/channel';
import type { LegResult } from '../../src/runner/protocol';
import { PROTOCOL, unsupportedProtocol } from '../../src/shared/protocol.mjs';
import { validate, type Schema } from '../../src/shared/schema.mjs';

const schema = (id: string) => PROTOCOL[id]?.schema ?? null;
const keys = <T>(values: T) => Object.keys(values as object).sort();
// Baton's envelope validator supports a constrained schema dialect; the protocol's conclusion
// is a JSON Schema union, so test its disjoint alternatives with that same validator.
const accepts = (value: unknown, id: string) => {
  const branches = schema(id)?.oneOf as Schema[] | undefined;
  return branches ? branches.filter((branch) => !validate(value, id, () => branch).length).length === 1 : !validate(value, id, schema).length;
};
type Field<T> = T extends unknown ? keyof T : never;
type Value<T, K extends PropertyKey> = T extends unknown ? K extends keyof T ? Exclude<T[K], undefined> : never : never;
const resultFields = {
  reached: 'filed', next: null, bars: ['busy'], session: 'session', not_before: 123,
  outputs: [{ name: 'url', schema: 'std:url@1', value: { url: 'https://example.test' } }],
  suspend: true, end: 'done', detail: 'done', release: 'released:requested',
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
  expect(Object.values(PROTOCOL).filter((entry) => entry.kind === 'channel').map((entry) => entry.name).sort()).toEqual(keys(requests));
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
  const https = 'https://example.test/work';
  const s3 = 's3://example-bucket/work?versionId=v1';
  const digest = `sha256:${'a'.repeat(64)}`;
  const valid: ChannelRequest[] = [
    { op: 'output', name, value }, { op: 'output', name, uri }, { op: 'output', name, uri, digest },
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
  ];
  for (const request of valid) expect(accepts(request, id), JSON.stringify(request)).toBe(true);
  for (const request of invalid) expect(accepts(request, id), JSON.stringify(request)).toBe(false);
  expect(accepts({ op: 'output', name, uri: https, digest: 'sha256:abc' }, id)).toBe(false);
});

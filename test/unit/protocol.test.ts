import { expect, it } from 'vitest';
import type { ChannelRequest } from '../../src/runner/channel';
import type { LegResult } from '../../src/runner/protocol';
import { PROTOCOL } from '../../src/shared/protocol.mjs';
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
  output: { op: 'output', name: 'url', value: 42, uri: 'https://example.test', digest: 'sha256:example' },
  done: { op: 'done', reached: 'filed', next: null, result: { reached: 'filed', next: null, end: 'done', suspend: true, release: 'released:requested', outputs: [], detail: 'done' } },
  release: { op: 'release', reason: 'released:requested' },
  suspend: { op: 'suspend', reached: 'filed', next: null },
} satisfies { [K in ChannelRequest['op']]: Required<Extract<ChannelRequest, { op: K }>> };

it('S-BTN-380: manifest result fields match the typed LegResult fields', () => {
  expect(Object.values(PROTOCOL).filter((entry) => entry.kind === 'result').map((entry) => entry.name).sort()).toEqual(keys(resultFields));
  for (const [field, sample] of Object.entries(resultFields)) {
    expect(accepts(sample, `result:${field}@1`), field).toBe(true);
    expect(accepts({}, `result:${field}@1`), field).toBe(false);
  }
  expect(accepts({ cause: 'agent_concluded_absolute', ceiling_ms: 100 }, 'result:conclusion@1')).toBe(true);
});

it('S-BTN-380: manifest channel schemas match the typed request variants', () => {
  expect(Object.values(PROTOCOL).filter((entry) => entry.kind === 'channel').map((entry) => entry.name).sort()).toEqual(keys(requests));
  for (const request of Object.values(requests)) {
    const id = `channel:${request.op}@1`;
    expect(validate(request, id, schema)).toEqual([]);
    expect(keys(schema(id)?.properties)).toEqual(keys(request));
    expect(validate({ ...request, op: 'unknown' }, id, schema)).not.toEqual([]);
    expect(validate({ ...request, extra: true }, id, schema)).not.toEqual([]);
  }
});

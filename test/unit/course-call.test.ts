import { describe, expect, it } from 'vitest';
import { validateCourse } from '../../src/core/course';
import { checkCallInput, checkCallPublication, checkCallSlots, type ArenaCallRestriction, type CallPublication } from '../../src/core/courseCall';
import { signatureOf } from '../../src/core/graph';
import type { Resolve } from '../../src/shared/schema.mjs';

const arena: ArenaCallRestriction = {
  version: 1, creation: 'either', allow_later_publication: false,
  require_file_merge: false, record_on_failure: false, forbid_descendant_publication: false,
};
const internal: CallPublication = { version: 1, creation: 'internal', later_publication: false };

describe('S-BTN-487 call publication', () => {
  const matrix = [
    { path: 'source-first', later: false, allowed: ['either', 'source-only'] },
    { path: 'source-first', later: true, allowed: [] },
    { path: 'internal', later: false, allowed: ['either', 'internal-only'] },
    { path: 'internal', later: true, allowed: ['either', 'internal-only'] },
  ] as const;
  const flags = [false, true] as const;

  it.each(matrix)('checks $path with later=$later across arena policies and ancestry', ({ path, later, allowed }) => {
    for (const creation of ['either', 'source-only', 'internal-only'] as const) {
      for (const bits of Array.from({ length: 32 }, (_, i) => i)) {
        const [allowLater, fileMerge, failureRecord, forbidBelow, inherited] = Array.from({ length: 5 }, (_, i) => flags[(bits >> i) & 1]);
        const restriction = {
          ...arena, creation, allow_later_publication: allowLater, require_file_merge: fileMerge,
          record_on_failure: failureRecord, forbid_descendant_publication: forbidBelow,
        };
        const result = checkCallPublication({ version: 1, creation: path, later_publication: later }, restriction, inherited);
        const expected = (allowed as readonly string[]).includes(creation)
          && (path === 'source-first' ? !inherited : !(fileMerge || failureRecord))
          && (!later || (allowLater && !inherited));
        expect(result.ok, JSON.stringify({ restriction, inherited })).toBe(expected);
        if (result.ok) expect(result.value).toEqual({
          version: 1, creation: path, later_publication: later, require_file_merge: fileMerge,
          record_on_failure: failureRecord, forbid_descendant_publication: forbidBelow || inherited,
        });
      }
    }
  });

  it('keeps the legacy path but rechecks a plan against policy changes', () => {
    expect(checkCallPublication(undefined, undefined, false)).toMatchObject({ ok: true, value: { creation: 'source-first' } });
    expect(checkCallPublication(internal, undefined, false).ok).toBe(false);
    expect(checkCallPublication(undefined, { ...arena, creation: 'internal-only' }, false).ok).toBe(false);
    expect(checkCallPublication(internal, arena, false).ok).toBe(true);
    expect(checkCallPublication(internal, { ...arena, require_file_merge: true }, false).ok).toBe(false);
    expect(checkCallPublication(internal, { ...arena, record_on_failure: true }, false).ok).toBe(false);
  });

  it('carries a prohibition through an internal caller even when the arena relaxes', () => {
    const ancestor = checkCallPublication(internal, { ...arena, forbid_descendant_publication: true }, false);
    if (!ancestor.ok) throw new Error(ancestor.reason);
    const caller = checkCallPublication(internal, arena, ancestor.value.forbid_descendant_publication);
    if (!caller.ok) throw new Error(caller.reason);
    expect(checkCallPublication(undefined, arena, caller.value.forbid_descendant_publication).ok).toBe(false);
    expect(checkCallPublication({ ...internal, later_publication: true }, { ...arena, allow_later_publication: true }, caller.value.forbid_descendant_publication).ok).toBe(false);
  });

  it('refuses unknown or malformed declarations and restrictions', () => {
    for (const call of [null, { ...internal, version: 2 }, { ...internal, allow_later_publication: true }, { ...internal, later_publication: 'false' }]) {
      expect(checkCallPublication(call, arena, false).ok).toBe(false);
    }
    for (const restriction of [null, { ...arena, version: 2 }, { ...arena, creation: 'anything' }, { ...arena, record_on_failure: null }]) {
      expect(checkCallPublication(internal, restriction, false).ok).toBe(false);
    }
  });
});

const hash = (digit: string) => `sha256:${digit.repeat(64)}`;
const brief = { name: 'brief', schema: 'child:brief@1', digest: hash('b') };
const fixture = {
  version: 1, course: 'child', course_version: 7, parent_brief_version: 'revision-3',
  reader_ref: 'tracker-brief', content_digest: hash('a'), fields: [brief],
};
const target = {
  course: fixture.course, course_version: fixture.course_version, reader_ref: fixture.reader_ref,
  input: signatureOf({ start: 'filed', stations: { filed: { entry: [{ output: brief.name, schema: brief.schema }] } } }).input,
};
const schemas: Record<string, ReturnType<Resolve>> = {
  'child:brief@1': { type: 'string' },
  'child:brief@2': { type: 'string', 'x-baton-base': 'child:brief@1' },
  'child:unrelated@1': { type: 'string' },
};
const resolve: Resolve = (id) => schemas[id];
const checked = (raw = fixture, selected = target) => {
  const result = checkCallInput(raw, selected, resolve);
  if (!result.ok) throw new Error(result.reason);
  return result.value;
};

describe('S-BTN-487 call input', () => {
  it('matches the canonical reference digests and keeps slot order significant', () => {
    const { digest } = checked();
    expect(digest).toBe('sha256:b891a8c95280c6a174a5893adad1e7f2a187dadf4a595e3e0f0e52d6d3e49eb1');
    const patch = { slot: 'patch', input_digest: digest };
    const check = { slot: 'check', input_digest: digest };
    expect(checkCallSlots([patch])).toEqual({ ok: true, value: 'sha256:2bb4d9450378671dce6dea3e4e0889f291930d1d347cae08d1621693af2d33d8' });
    expect(checkCallSlots([patch, check])).not.toEqual(checkCallSlots([check, patch]));
    for (const bad of [[], [patch, patch], [{ ...patch, input_digest: 'wrong' }], Array(33).fill(patch)]) {
      expect(checkCallSlots(bad).ok).toBe(false);
    }
  });

  it('binds the target, brief version, authorized reader and every digest', () => {
    const original = checked().digest;
    for (const change of [{ course: 'other' }, { course_version: 8 }, { reader_ref: 'other-reader' }]) {
      expect(checkCallInput({ ...fixture, ...change }, target, resolve).ok).toBe(false);
      expect(checked({ ...fixture, ...change }, { ...target, ...change }).digest).not.toBe(original);
    }
    for (const change of [{ parent_brief_version: 'revision-4' }, { content_digest: hash('c') }, { fields: [{ ...brief, digest: hash('c') }] }]) {
      expect(checked({ ...fixture, ...change }).digest).not.toBe(original);
    }
  });

  it('uses the ordinary start signature including refinement, and canonicalizes field order', () => {
    const refined = { ...brief, schema: 'child:brief@2' };
    const extra = { ...brief, name: 'another' };
    expect(checked({ ...fixture, fields: [refined, extra] })).toEqual(checked({ ...fixture, fields: [extra, refined] }));
    for (const fields of [[], [extra], [{ ...brief, schema: 'child:unrelated@1' }], [{ ...brief, schema: 'child:unknown@1' }]]) {
      expect(checkCallInput({ ...fixture, fields }, target, resolve).ok).toBe(false);
    }
  });

  it.each([17, 64])('accepts all %i fields of a valid start signature', (count) => {
    const fields = Array.from({ length: count }, (_, i) => ({ ...brief, name: `field-${i}` }));
    const course = {
      start: 'filed', start_leg: 'finish', end: ['done'],
      stations: { filed: { entry: fields.map(({ name, schema }) => ({ output: name, schema })) }, done: {} },
      legs: { finish: { from: ['filed'], to: 'done' } },
    };
    expect(validateCourse(course)).toEqual([]);
    const selected = { ...target, input: signatureOf(course).input };
    expect(selected.input).toHaveLength(count);
    expect(checkCallInput({ ...fixture, fields }, selected, resolve).ok).toBe(true);
    expect(checkCallInput({ ...fixture, fields: fields.slice(1) }, selected, resolve).ok).toBe(false);
    if (count === 64) {
      const oversized = [...fields, brief];
      expect(checkCallInput({ ...fixture, fields: oversized }, selected, resolve)).toEqual({ ok: false, reason: 'invalid call input descriptor' });
    }
  });

  it('refuses malformed or oversized descriptors without carrying values or endpoints', () => {
    for (const change of [
      { version: 2 }, { course_version: -1 }, { course_version: 7.5 }, { course_version: 1_000_000_001 },
      { parent_brief_version: 'x'.repeat(129) }, { reader_ref: 'https://tracker.example/api' },
      { content_digest: hash('A') }, { credential: 'not-allowed' }, { body: 'not-allowed' },
      { fields: [brief, brief] }, { fields: [null] },
      { fields: [{ ...brief, schema: 'child:brief' }] }, { fields: [{ ...brief, value: 'not-allowed' }] },
    ]) expect(checkCallInput({ ...fixture, ...change }, target, resolve).ok, JSON.stringify(change)).toBe(false);
  });
});

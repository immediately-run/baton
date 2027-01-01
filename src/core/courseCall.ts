// R-BTN-111 (B-751): pure preflight contracts. Nothing here resolves a reader,
// records an approval, writes to a source, or admits a call.
import { baseChain, parseSchemaId, type Resolve } from '../shared/schema.mjs';
import { POINTER_DIGEST } from '../shared/contractPointerShapes.mjs';
import { CONTRACT_NAME, COURSE_ID } from './course';
import { OUTPUTS_MAX } from './contractPointers';
import type { EntryRequirement } from './graph';
import { canonicalJson, sha256HexSync } from './policy';
import { COURSE_VERSION_MAX } from './validate';

export interface CallPublication {
  version: 1;
  creation: 'source-first' | 'internal';
  later_publication: boolean;
}

export interface ArenaCallRestriction {
  version: 1;
  creation: 'either' | 'source-only' | 'internal-only';
  allow_later_publication: boolean;
  require_file_merge: boolean;
  record_on_failure: boolean;
  forbid_descendant_publication: boolean;
}

type Checked<T> = { ok: true; value: T } | { ok: false; reason: string };
const refuse = (reason: string): Checked<never> => ({ ok: false, reason });
const exact = (v: unknown, ...keys: string[]): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length
    && keys.every((key) => Object.hasOwn(v, key));

const legacyCall: CallPublication = { version: 1, creation: 'source-first', later_publication: false };
const legacyArena: ArenaCallRestriction = {
  version: 1, creation: 'source-only', allow_later_publication: false,
  require_file_merge: false, record_on_failure: false, forbid_descendant_publication: false,
};

/** Pass only the registered leg declaration, arena policy from Baton and recorded ancestry.
 * Run again against current restrictions before any effect; success is not authorization. */
export function checkCallPublication(
  declaration: unknown, restriction: unknown, ancestorForbidsPublication: boolean,
): Checked<CallPublication & {
  require_file_merge: boolean; record_on_failure: boolean; forbid_descendant_publication: boolean;
}> {
  const call = declaration === undefined ? legacyCall : declaration;
  const arena = restriction === undefined ? legacyArena : restriction;
  if (!exact(call, 'version', 'creation', 'later_publication') || call.version !== 1
    || (call.creation !== 'source-first' && call.creation !== 'internal') || typeof call.later_publication !== 'boolean') {
    return refuse('invalid call publication declaration');
  }
  if (!exact(arena, 'version', 'creation', 'allow_later_publication', 'require_file_merge', 'record_on_failure', 'forbid_descendant_publication')
    || arena.version !== 1 || (arena.creation !== 'either' && arena.creation !== 'source-only' && arena.creation !== 'internal-only')
    || typeof arena.allow_later_publication !== 'boolean' || typeof arena.require_file_merge !== 'boolean'
    || typeof arena.record_on_failure !== 'boolean' || typeof arena.forbid_descendant_publication !== 'boolean') {
    return refuse('invalid arena call restriction');
  }
  if (typeof ancestorForbidsPublication !== 'boolean') return refuse('unknown ancestor restriction');
  if (arena.creation === 'internal-only' && (arena.require_file_merge || arena.record_on_failure)) {
    return refuse('internal-only restriction requires a source record');
  }
  const source = call.creation === 'source-first';
  if (arena.creation === (source ? 'internal-only' : 'source-only')) return refuse('creation path excluded by arena');
  if (source && call.later_publication) return refuse('source-first cannot request later publication');
  if (!source && (arena.require_file_merge || arena.record_on_failure)) return refuse('arena requires a source record');
  if (ancestorForbidsPublication && (source || call.later_publication)) return refuse('ancestor forbids publication');
  if (call.later_publication && !arena.allow_later_publication) return refuse('arena forbids later publication');
  return { ok: true, value: {
    version: 1, creation: call.creation, later_publication: call.later_publication,
    require_file_merge: arena.require_file_merge, record_on_failure: arena.record_on_failure,
    forbid_descendant_publication: ancestorForbidsPublication || arena.forbid_descendant_publication,
  } };
}

interface CallField {
  name: string;
  schema: string;
  digest: string;
}

export interface CallInputDescriptor {
  version: 1;
  course: string;
  course_version: number;
  parent_brief_version: string;
  reader_ref: string;
  content_digest: string;
  fields: CallField[];
}

interface CallTarget {
  course: string;
  course_version: number;
  reader_ref: string;
  input: readonly EntryRequirement[];
}

const opaqueRef = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const matches = (v: unknown, pattern: RegExp): v is string => typeof v === 'string' && pattern.test(v);
const digestOf = (v: unknown): string => `sha256:${sha256HexSync(canonicalJson(v))}`;

/** The target (including its authorized reader) and schemas come from Baton, not the request.
 * The ordinary course entry check establishes schema identity, not validity of unread bytes. */
export function checkCallInput(raw: unknown, target: CallTarget, resolve: Resolve): Checked<{
  descriptor: CallInputDescriptor; digest: string;
}> {
  if (!exact(raw, 'version', 'course', 'course_version', 'parent_brief_version', 'reader_ref', 'content_digest', 'fields')
    || raw.version !== 1 || !matches(raw.course, COURSE_ID) || typeof raw.course_version !== 'number'
    || !Number.isInteger(raw.course_version) || raw.course_version < 0 || raw.course_version > COURSE_VERSION_MAX
    || !matches(raw.parent_brief_version, opaqueRef) || !matches(raw.reader_ref, opaqueRef)
    || !matches(raw.content_digest, POINTER_DIGEST) || !Array.isArray(raw.fields) || raw.fields.length > OUTPUTS_MAX) {
    return refuse('invalid call input descriptor');
  }
  if (raw.course !== target.course || raw.course_version !== target.course_version) return refuse('wrong target course version');
  if (raw.reader_ref !== target.reader_ref) return refuse('unauthorized reader reference');
  const fields = new Map<string, CallField>();
  for (const field of raw.fields) {
    if (!exact(field, 'name', 'schema', 'digest') || !matches(field.name, CONTRACT_NAME)
      || typeof field.schema !== 'string' || !parseSchemaId(field.schema) || !matches(field.digest, POINTER_DIGEST)
      || fields.has(field.name)) return refuse('invalid or duplicate call input field');
    if (!resolve(field.schema)) return refuse('unknown call input schema');
    fields.set(field.name, { name: field.name, schema: field.schema, digest: field.digest });
  }
  for (const entry of target.input) {
    const field = fields.get(entry.output);
    if (!field || !baseChain(field.schema, resolve).includes(entry.schema)) return refuse('call inputs do not meet the course signature');
  }
  const descriptor: CallInputDescriptor = {
    version: 1, course: raw.course, course_version: raw.course_version,
    parent_brief_version: raw.parent_brief_version, reader_ref: raw.reader_ref, content_digest: raw.content_digest,
    fields: [...fields.values()].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  };
  return { ok: true, value: { descriptor, digest: digestOf(descriptor) } };
}

/** Bind the already checked descriptor digests to the ordered child slots of one invocation. */
export function checkCallSlots(raw: unknown): Checked<string> {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 32) return refuse('expected 1-32 call slots');
  const slots = new Map<string, string>();
  for (const slot of raw) {
    if (!exact(slot, 'slot', 'input_digest') || !matches(slot.slot, opaqueRef)
      || !matches(slot.input_digest, POINTER_DIGEST) || slots.has(slot.slot)) return refuse('invalid or duplicate call slot');
    slots.set(slot.slot, slot.input_digest);
  }
  return { ok: true, value: digestOf({ version: 1, slots: [...slots].map(([slot, input_digest]) => ({ slot, input_digest })) }) };
}

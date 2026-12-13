// R-BTN-121: one table of declared types, checked with R-BTN-108's bounded pattern engine.
import { compilePattern } from '../shared/schema.mjs';
import type { CourseViolation } from './course';

export type CapabilityTypes = Record<string, { description: string; values: string; from?: 'executor' }>;
const TYPES_MAX = 64;
const VALUES_PATTERN = /^[\x20-\x7e]{1,256}$/;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function parseCapabilityTypes(types: unknown) {
  const definitions: CapabilityTypes = Object.create(null);
  const violations: CourseViolation[] = [];
  const add = (rule: 'shape', path: string, message: string) => violations.push({ rule, path, message });
  const valueMatches = new Map<string, ReturnType<typeof compilePattern>>();
  if (!isObject(types)) add('shape', 'capability_types', 'capability_types is an object of type declarations');
  else if (Object.keys(types).length > TYPES_MAX) add('shape', 'capability_types', `at most ${TYPES_MAX} capability types`);
  else for (const [type, def] of Object.entries(types)) {
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(type) || type === 'runner' || type === 'human-operator') {
      add('shape', `capability_types.${type}`, 'a type id matches ^[a-z][a-z0-9-]{0,31}$ and is neither "runner" nor "human-operator" (R-BTN-121)');
      continue;
    }
    if (!isObject(def) || typeof def.description !== 'string' || def.description.length < 1 || def.description.length > 200
      || typeof def.values !== 'string' || !VALUES_PATTERN.test(def.values)
      || Object.keys(def).some((key) => key !== 'description' && key !== 'values' && key !== 'from')) {
      add('shape', `capability_types.${type}`, 'a type is {description: 1-200 chars, values: a pattern of at most 256 chars} (R-BTN-121)');
    } else if (Object.hasOwn(def, 'from') && def.from !== 'executor') {
      add('shape', `capability_types.${type}.from`, 'from, when given, is "executor" (R-BTN-121)');
    } else {
      try {
        valueMatches.set(type, compilePattern(def.values));
        definitions[type] = { description: def.description, values: def.values, ...(def.from === 'executor' ? { from: 'executor' } : {}) };
      }
      catch { add('shape', `capability_types.${type}.values`, 'must be a valid capability value pattern'); }
    }
  }
  return { definitions, valueMatches, violations };
}

export type ParsedCapabilityTypes = ReturnType<typeof parseCapabilityTypes>;

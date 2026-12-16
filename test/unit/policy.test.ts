// policy.test.ts — the repository policy's pure side (BATON_SPEC §12.8 R-BTN-188/R-BTN-189,
// B-145): the canonical JSON and the synchronous SHA-256, every knob's schema (the presets
// validate, the refusals refuse), `diff`, each guarantee's condition against the presets, and
// the git-repository folds of `plain-git`. Runs on both hosts' shared unit set (cloudflare).
import { describe, it, expect } from 'vitest';
import {
  canonicalJson, sha256HexSync, validatePolicyDocument, projectStoredPolicy, diffPolicies, guaranteesOf,
  legStateOf, humanOnlyList, COOPERATIVE, PROTECTED, PROTECTED_HARDWARE, PLAIN_GIT, PRESETS, GUARANTEE_NAMES, KNOBS,
} from '../../src/core/policy';
import { BatonError } from '../../src/core/http';

const sha256Async = async (text: string) => {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
};

describe('the repository policy (R-BTN-188, R-BTN-189)', () => {
  it('projects retired ref knobs out of historical versions without adding a replacement (S-BTN-50)', () => {
    const old = { ...COOPERATIVE, refs: { tags: Array(5).fill('human'), baton: ['mirror'] } };
    expect(() => validatePolicyDocument(old, { forge: 'github' })).toThrow(/policy.refs.tags/);
    const projected = validatePolicyDocument(projectStoredPolicy(old), { forge: 'github', stored: true });
    expect(projected).toEqual(COOPERATIVE);
    expect(old.refs.baton).toEqual(['mirror']);

    const oldWithCheck = { ...old, outbox: { ...old.outbox, 'forge-check': { deliverers: [], trust: 'any' } } };
    expect(validatePolicyDocument(projectStoredPolicy(oldWithCheck), { forge: 'github', stored: true })).toEqual(projected);
    expect(oldWithCheck.outbox).toHaveProperty(['forge-check']);
  });

  it('S-BTN-50: historical projection still validates retained policy fields', () => {
    const old = { ...COOPERATIVE, refs: { tags: ['mirror'] }, paths: { ...COOPERATIVE.paths, control: 'unknown' } };
    expect(() => validatePolicyDocument(projectStoredPolicy(old), { forge: 'github', stored: true })).toThrow(/policy.paths.control/);
  });

  it('canonicalJson sorts keys and drops whitespace, recursively', () => {
    expect(canonicalJson({ b: 1, a: [true, null, 'x'] })).toBe('{"a":[true,null,"x"],"b":1}');
    expect(canonicalJson({ z: { d: 2, c: 1 }, a: {} })).toBe('{"a":{},"z":{"c":1,"d":2}}');
    // Key order alone is not a different document.
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });

  it('sha256HexSync agrees with WebCrypto, over strings longer than a block too', async () => {
    for (const text of ['', 'x', 'baton-policy@1\n{"a":1}', JSON.stringify(COOPERATIVE), `${'k'.repeat(1000)}\n${'v'.repeat(55)}`]) {
      expect(sha256HexSync(text)).toBe(await sha256Async(text));
    }
  });

  it('every preset validates against the knob schemas, on a forge', () => {
    for (const [name, doc] of Object.entries(PRESETS)) {
      if (name === 'plain-git') continue; // a git repository's, below
      expect(() => validatePolicyDocument(doc, { forge: 'github' })).not.toThrow();
    }
  });

  it('an unknown knob, a value outside its schema, and a bad writer are refused', () => {
    const refuse = (doc: unknown, forge: 'github' | 'git' = 'github') => {
      try {
        validatePolicyDocument(doc, { forge });
        return 'accepted';
      } catch (e) {
        expect(e).toBeInstanceOf(BatonError);
        return (e as BatonError).message;
      }
    };
    expect(refuse({ ...COOPERATIVE, landing: 'cooperative' })).toContain('landing');
    expect(refuse({ ...COOPERATIVE, human_key: 'software' })).toContain('human_key');
    expect(refuse({ ...COOPERATIVE, approvers: { ...COOPERATIVE.approvers, policy: [] } })).toContain('approvers.policy');
    expect(refuse({ ...COOPERATIVE, approvers: { ...COOPERATIVE.approvers, policy: ['delegated'] } })).toContain('approvers.policy');
    expect(refuse({ ...COOPERATIVE, merge: { ...COOPERATIVE.merge, reviews: { count: 2, distinct: ['hostname'] } } })).toContain('distinct');
    expect(refuse({ ...COOPERATIVE, attestations: { ...COOPERATIVE.attestations, 'std:review@1': ['runner'] } })).toContain('std:review@1');
    expect(refuse({ ...COOPERATIVE, readings: { '*': { writers: ['owner'] } } })).toContain('readings.*');
    // B-168: an old document's `signed` is tolerated and dropped (a reading carries no signature).
    expect(validatePolicyDocument({ ...COOPERATIVE, readings: { '*': { writers: ['admin'], signed: true } } }, { forge: 'github' }).readings).toEqual({ '*': { writers: ['admin'] } });
    // …and a version stored before B-168 with it differs in no knob from the same one without.
    expect(diffPolicies({ ...COOPERATIVE, readings: { '*': { writers: ['admin', 'instrument', 'runner'], signed: false } } } as never, COOPERATIVE)).toEqual([]);
  });

  it('plain-git is cooperative and refuses the retired conversation knob', () => {
    expect(PLAIN_GIT).toEqual(COOPERATIVE);
    expect(validatePolicyDocument(PLAIN_GIT, { forge: 'git' })).toEqual(PLAIN_GIT);
    expect(() => validatePolicyDocument({ ...PLAIN_GIT, leg_state: 'forge' }, { forge: 'git' })).toThrow(/leg_state/);
  });

  it('S-BTN-214: claim conversation follows the forge', () => {
    expect(legStateOf('github')).toBe('forge');
    expect(legStateOf('gitea')).toBe('forge');
    expect(legStateOf('git')).toBe('branch');
  });

  it('B-182: a git home whose course reads PR facts keeps its rounds in the PR conversation', () => {
    // R-BTN-190 as amended: `forge` when the home is on a forge or the claimed ticket's course
    // reads PR facts (facts: ["prs"], R-BTN-134) — a `git` home's PR course among them — else
    // `branch`; an explicit knob still chooses.
    expect(legStateOf('git', true)).toBe('forge');
    expect(legStateOf('git', false)).toBe('branch');
    expect(legStateOf('git', true)).toBe('forge');
  });

  it('diff lists the knobs a change touches, in the table order, and nothing on a no-op', () => {
    const changed = diffPolicies(COOPERATIVE, PROTECTED);
    // In the table's order, and symmetric.
    expect([...changed].sort((a, b) => KNOBS.indexOf(a) - KNOBS.indexOf(b))).toEqual(changed);
    expect(diffPolicies(PROTECTED, COOPERATIVE).slice().sort()).toEqual([...changed].sort());
    expect(changed).toContain('approvers.policy');
    expect(changed).toContain('outbox.source');
    expect(changed).not.toContain('paths.protected'); // both []
    expect(changed).not.toContain('leg_state'); // both unset
    expect(diffPolicies(PROTECTED, { ...PROTECTED })).toEqual([]);
    expect(diffPolicies(COOPERATIVE, { ...COOPERATIVE, human_key: 'hardware' })).toEqual(['human_key']);
  });

  it('S-BTN-190: each preset yields the specified guarantees on a markdown board', () => {
    for (const [name, doc] of Object.entries(PRESETS)) {
      for (const g of GUARANTEE_NAMES) {
        expect(guaranteesOf(doc, { markdown: true })[g], `${name}: ${g}`).toBe(name.startsWith('protected') && g !== 'human-gates-hardware');
      }
    }
    expect(guaranteesOf(PROTECTED)['tickets-approved']).toBe(false);
    expect(guaranteesOf({ ...PROTECTED, tickets: { created: 'filed' } })['independent-review']).toBe(false);
    expect(guaranteesOf({ ...PROTECTED, attestations: { ...PROTECTED.attestations, 'std:review@1': ['human'] } })['independent-review']).toBe(false);
    expect(guaranteesOf({ ...PROTECTED, attestations: { ...PROTECTED.attestations, 'std:arrival@1': ['sync'] } })['board-from-trusted']).toBe(false);
    expect(PROTECTED_HARDWARE.human_key).toBe('hardware');
    expect(guaranteesOf({ ...PROTECTED, merge: { ...PROTECTED.merge, reviews: { count: 1 } } })['independent-review']).toBe(false);
    expect(guaranteesOf({ ...PROTECTED, attestations: { ...PROTECTED.attestations, 'std:decision@1': ['sync', 'human'] } })['board-from-trusted']).toBe(false);
    expect(guaranteesOf({ ...PROTECTED, attestations: { ...PROTECTED.attestations, 'std:approval@1': ['baton'] } }, { markdown: true })['tickets-approved']).toBe(false);
  });

  it('a human-only list is every entry human or naming a human_only key', () => {
    const key = `key:SHA256:${'B'.repeat(43)}` as const;
    const list = (...entries: ('human' | typeof key)[]) => entries;
    expect(humanOnlyList(list('human'), new Set())).toBe(true);
    expect(humanOnlyList(list('owner' as 'human'), new Set())).toBe(false);
    expect(humanOnlyList(list(key), new Set())).toBe(false);
    expect(humanOnlyList(list(key), new Set([key.slice(4)]))).toBe(true);
    expect(humanOnlyList(list('human', 'owner' as 'human'), new Set())).toBe(false);
  });
});

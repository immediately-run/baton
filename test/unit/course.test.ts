// course.test.ts — R3-1231: the course file's rules (BATON_SPEC §2e R-BTN-69). The real
// `roadmap-pr` file, captured as a test fixture,
// passes; each rule has a file that breaks only it.
import { describe, it, expect } from 'vitest';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';
import { validateCourse, type CourseRule } from '../../src/core/course';
import { graphOf, operatorLegsOf } from '../../src/core/graph';

type Course = Record<string, any>;
const copy = (): Course => JSON.parse(JSON.stringify(roadmapPr));
const rules = (c: unknown) => validateCourse(c).map((v) => `${v.rule} ${v.path}`);
const only = (c: unknown, rule: CourseRule) => {
  const v = validateCourse(c);
  expect(v.length).toBeGreaterThan(0);
  expect(new Set(v.map((x) => x.rule))).toEqual(new Set([rule]));
  return v;
};

describe('validateCourse (R-BTN-69)', () => {
  it('S-BTN-456: validates watermarks and hard assignment limits independently', () => {
    const c = copy();
    c.stations.filed.high_watermark = 3;
    c.legs.review.max_concurrency = 2;
    expect(validateCourse(c)).toEqual([]);
    expect(graphOf(c).thresholds.get('filed')).toEqual({ high: 3, low: 2 });
    c.stations.filed.low_watermark = 3;
    c.stations.fixed.low_watermark = 0;
    c.stations.merged.high_watermark = 1;
    c.legs.implement.max_concurrency = 0;
    c.legs.review.max_concurrency = 1.5;
    expect(rules(c)).toEqual(expect.arrayContaining(['bound stations.filed.low_watermark',
      'bound stations.fixed.high_watermark', 'bound stations.merged.high_watermark',
      'bound legs.implement.max_concurrency', 'bound legs.review.max_concurrency']));
  });
  it('passes the real roadmap-pr course file', () => {
    expect(validateCourse(roadmapPr)).toEqual([]);
  });

  it('accepts forward and check, including a check with an additional outcome', () => {
    const c = copy();
    c.legs.implement.drawn_as = 'forward';
    c.legs.review.to = ['pr-open', 'fixed', 'reviewed'];
    c.legs.review.drawn_as = 'check';
    expect(validateCourse(c)).toEqual([]);
  });

  it.each(['loop', null, false])('refuses drawn_as: %s at the leg field', (drawn_as) => {
    const c = copy();
    c.legs.review.drawn_as = drawn_as;
    expect(validateCourse(c)).toMatchObject([{ rule: 'shape', path: 'legs.review.drawn_as', message: expect.stringContaining('legs.review.drawn_as: expected') }]);
  });

  it('refuses check when one of its from stations is not an outcome', () => {
    const c = copy();
    c.legs.review.to = ['fixed', 'reviewed'];
    expect(validateCourse(c)).toEqual([]);
    c.legs.review.drawn_as = 'check';
    expect(only(c, 'shape')).toMatchObject([{ path: 'legs.review.drawn_as', message: expect.stringContaining('legs.review.drawn_as: check requires every from station in to') }]);
  });

  it.each([
    ['person', { to: 'pr-open', kind: 'person', asks: 'owner' }],
    ['fact', { to: 'pr-open', arrives: { fact: 'pr-opened' } }],
    ['reconcile', { reconciles: { to: { merged: null } } }],
  ])('refuses check on a %s leg even with an in-place outcome', (name, fields) => {
    const c = copy();
    c.legs[name] = { from: ['pr-open'], max_runs: 2, ...fields, drawn_as: 'forward' };
    expect(validateCourse(c)).toEqual([]);
    c.legs[name].drawn_as = 'check';
    expect(only(c, 'shape')).toMatchObject([{ path: `legs.${name}.drawn_as`, message: expect.stringContaining(`legs.${name}.drawn_as: check is not allowed`) }]);
  });

  it('passes a leg with outcomes, a contract, bounds and renames', () => {
    const c = copy();
    c.stations['changes-requested'] = { label: 'Changes requested' };
    c.stations.approved = { label: 'Approved', renamed_from: 'okayed' };
    c.legs.review = { from: ['pr-open', 'fixed'], to: ['changes-requested', 'approved'], max_runs: 3, max_duration: 3600, max_queue: 50, version: 2, outputs: { findings: { schema: 'roadmap-pr:findings@2' } } };
    c.legs.fix = { from: ['changes-requested'], to: 'fixed', max_runs: 2, inputs: { findings: { from: 'review.findings', accepts: [2], required: true } }, renamed_from: ['patch'] };
    c.legs.merge = { from: ['approved', 'adjudicated'], to: 'merged', replay_safe: false };
    c.legs.adjudicate = { from: ['changes-requested'], to: 'adjudicated' };
    delete c.stations.reviewed;
    expect(validateCourse(c)).toEqual([]);
  });

  it('no_chain_from names legs of this course, and isolation is "session" (R-BTN-106, R-BTN-107)', () => {
    const c = copy();
    c.legs.review.no_chain_from = ['implement', 'fix'];
    c.legs.review.isolation = 'session';
    expect(validateCourse(c)).toEqual([]);
    c.legs.review.no_chain_from = ['implement', 'ghost'];
    expect(rules(c)).toEqual(['no-chain-from legs.review.no_chain_from.1']);
    c.legs.review.no_chain_from = 'implement';
    expect(rules(c)).toEqual(['no-chain-from legs.review.no_chain_from']);
    c.legs.review.no_chain_from = Array.from({ length: 65 }, () => 'implement');
    expect(rules(c)).toEqual(['no-chain-from legs.review.no_chain_from']);
    delete c.legs.review.no_chain_from;
    c.legs.review.isolation = 'process';
    expect(rules(c)).toEqual(['bound legs.review.isolation']);
  });

  it('a leg requires capabilities and the course names capability roles (R-BTN-120, B-86)', () => {
    const c = copy();
    // What the runner reads: the names rule 4 must find among its declaration, roles included.
    c.legs.review.requires = { capabilities: ['create-pr', 'deployer'] };
    c.capability_roles = { deployer: ['vpn:corp', 'credential:DEPLOY_TOKEN'] };
    expect(validateCourse(c)).toEqual([]);
    // Absent and empty are fine — a leg that requires nothing, a course with no roles.
    delete c.legs.review.requires;
    expect(validateCourse(c)).toEqual([]);
    c.legs.review.requires = {};
    c.capability_roles = {};
    expect(validateCourse(c)).toEqual([]);
  });

  it('S-BTN-91: rejects the retired resource prerequisite even with valid resource names', () => {
    const c = copy();
    c.legs.review.requires = { resources: ['llm:x'] };
    expect(rules(c)).toEqual(['unknown-key legs.review.requires.resources']);
  });

  it('a leg\'s requires and a course\'s capability_roles are checked in shape (R-BTN-120, B-86)', () => {
    const c = copy();
    c.legs.review.requires = { tickets: [] };
    c.legs.deploy = { from: ['adjudicated'], to: 'merged', requires: { capabilities: ['create-pr'] } };
    c.capability_roles = { deployer: ['vpn:corp', ''], empty: [], tooMany: Array.from({ length: 65 }, () => 'x'), notList: 'create-pr' };
    // Per element, as `stationList` reports a station list: the empty and non-list roles are the
    // list's own fault, the single bad name is the name's.
    expect(rules(c)).toEqual([
      'shape capability_roles.deployer.1',
      'shape capability_roles.empty',
      'shape capability_roles.notList',
      'shape capability_roles.tooMany',
    ]);
    // A requires that is not an object, a capability list that is empty or holds a non-name.
    c.capability_roles = {};
    delete c.legs.deploy;
    c.legs.review.requires = 'create-pr';
    expect(rules(c)).toEqual(['shape legs.review.requires']);
    c.legs.review.requires = { capabilities: [] };
    expect(rules(c)).toEqual(['shape legs.review.requires.capabilities']);
    c.legs.review.requires = { capabilities: ['ok', 7] };
    expect(rules(c)).toEqual(['shape legs.review.requires.capabilities.1']);
    c.legs.review.requires = { capabilities: 'create-pr' };
    expect(rules(c)).toEqual(['shape legs.review.requires.capabilities']);
  });

  it('S-BTN-72 accepts only parent and posted, with exactly one ticket predicate', () => {
    const c = copy();
    for (const select of ['children', 'run', '*', '', null]) {
      c.legs.review.requires = { tickets: [{ select, done: true }] };
      expect(rules(c)).toEqual(['shape legs.review.requires.tickets.0']);
    }
    c.legs.review.requires = { tickets: [{ select: 'parent', done: true, closed: true }] };
    expect(rules(c)).toEqual(['shape legs.review.requires.tickets.0']);
    c.legs.review.requires = { tickets: [{ select: 'parent', reached: ['filed'] }, { select: 'posted', done: true }] };
    expect(rules(c)).toEqual([]);
  });

  it('S-BTN-73 checks declared type values after a role expands', () => {
    const c = copy();
    c.capability_types = { vpn: { description: 'Network', values: '^corp$' } };
    c.capability_roles = { deployer: ['vpn:corp'] };
    c.legs.review.requires = { capabilities: ['deployer', 'runner:leg-trees'] };
    expect(rules(c)).toEqual([]);
    c.capability_roles.deployer = ['vpn:public', 'other:corp'];
    expect(rules(c)).toEqual(['shape capability_roles.deployer.0', 'shape capability_roles.deployer.1']);
  });

  it('S-BTN-64 a need of an executor type is accepted with the type declared and refused without it', () => {
    const c = copy();
    c.capability_types = { vpn: { description: 'Network', values: '^corp$' } };
    c.legs.review.requires = { capabilities: ['inference:review'] };
    expect(rules(c)).toEqual(['shape legs.review.requires.capabilities.0']);
    c.capability_types = { inference: { description: 'A class of model', values: '^[a-z][a-z0-9-]{0,31}$', from: 'executor' } };
    expect(rules(c)).toEqual([]);
    c.capability_types.inference.from = 'grant';
    expect(rules(c)).toContain('shape capability_types.inference.from');
  });

  it('S-BTN-73 enforces an explicit credential value pattern over the built-in type', () => {
    const c = copy();
    c.capability_types = { credential: { description: 'Deployment credential', values: '^DEPLOY_TOKEN$' } };
    c.legs.review.requires = { capabilities: ['credential:OTHER_TOKEN'] };
    expect(rules(c)).toEqual(['shape legs.review.requires.capabilities.0']);
    c.legs.review.requires = { capabilities: ['credential:DEPLOY_TOKEN'] };
    expect(rules(c)).toEqual([]);
  });

  it('a capability role naming a role holds the file (R-BTN-121, R-BTN-157)', () => {
    const c = copy();
    // A role expands once, to capabilities: one naming a vocabulary role — or the built-in
    // human-operator — would put a role inside a role, and a role never reaches a grant.
    c.capability_roles = { human: ['human-operator'], venue: ['agent-venue', 'create-pr'] };
    expect(rules(c)).toEqual(['role-in-roles capability_roles.human.0', 'role-in-roles capability_roles.venue.0']);
    // A role named as a role: the key itself — and one named a name the vocabulary already means
    // (review round 7, finding 3): a bare capability, `none`, or `human-operator`. Each would
    // redefine a leg's reading of that name while a ticket clause kept the vocabulary's.
    c.capability_roles = { 'agent-venue': ['llm-call'], 'human-operator': ['llm-call'] };
    expect(rules(c)).toEqual(['role-in-roles capability_roles.agent-venue', 'role-in-roles capability_roles.human-operator']);
    for (const name of ['create-pr', 'llm-call', 'authentication', 'drivable-browser', 'none']) {
      c.capability_roles = { [name]: ['vpn:corp'] };
      expect([name, rules(c)]).toEqual([name, [`role-in-roles capability_roles.${name}`]]);
    }
    // An ordinary named list is the whole point and passes.
    c.capability_roles = { deployer: ['vpn:corp', 'credential:DEPLOY_TOKEN'] };
    expect(validateCourse(c)).toEqual([]);
    // Review round 6, finding 1: a value naming another role of the same file too — it would be
    // stored unexpanded and read by rule 4 as a literal capability no grant holds.
    c.capability_roles = { deployer: ['admin'], admin: ['vpn:corp'] };
    expect(rules(c)).toEqual(['role-in-roles capability_roles.deployer.0']);
    // A key that is neither a vocabulary role nor a value of another role is a plain name.
    c.capability_roles = { deployer: ['vpn:corp'], architecture: ['create-pr'] };
    expect(validateCourse(c)).toEqual([]);
    // A namespaced name is nobody else's either way (R-BTN-121's `<type>:<value>`).
    c.capability_roles = { 'vpn:corp': ['llm-call'] };
    expect(validateCourse(c)).toEqual([]);
  });

  it('a station names its entry outputs by name and schema id; a legacy path-form output schema is refused shape, the window closed (R-BTN-108, R-BTN-109)', () => {
    const c = copy();
    c.stations.reviewed.entry = [{ output: 'findings', schema: 'roadmap-pr:findings@2' }, { output: 'change', schema: 'std:forge.change@1' }];
    c.legs.review.outputs = { findings: { schema: 'roadmap-pr:findings@2' }, notes: { schema: 'roadmap-pr:notes@1' } };
    expect(validateCourse(c)).toEqual([]);
    // The legacy relative-path form is gone: a path is a shape violation like any other non-id
    // string (history, Migrations: Legacy schema forms, deleted with the close).
    c.legs.review.outputs = { findings: { schema: 'schemas/notes.json' } };
    expect(rules(c)).toEqual(['shape legs.review.outputs.findings.schema']);
    c.stations.reviewed.entry = [{ output: 'findings', schema: 'findings.json' }, { output: 'findings', schema: 'std:url@1' }, { output: 'x', schema: 'std:url@1', why: 1 }, 'x'];
    expect(rules(c)).toEqual(['shape legs.review.outputs.findings.schema', 'entry stations.reviewed.entry.0.schema', 'entry stations.reviewed.entry.1.output', 'unknown-key stations.reviewed.entry.2.why', 'entry stations.reviewed.entry.3']);
    c.stations.reviewed.entry = 'findings';
    expect(rules(c)).toEqual(['shape legs.review.outputs.findings.schema', 'entry stations.reviewed.entry']);
  });

  it('a leg declares the children it files: spawns, with what it provides and their lifetime (R-BTN-111, R-BTN-168)', () => {
    const c = copy();
    c.legs.implement.spawns = { course: 'spec-to-tickets', provides: ['brief', 'evidence'], lifetime: 'parent' };
    expect(validateCourse(c)).toEqual([]);
    c.legs.implement.spawns = { course: ['spec-to-tickets', 'epic'], provides: [] };
    expect(validateCourse(c)).toEqual([]);
    c.legs.implement.spawns = { course: '*', provides: ['brief'] };
    expect(validateCourse(c)).toEqual([]);
    // lifetime is validated, never acted on (B-65's): one of parent or station.
    c.legs.implement.spawns = { course: '*', provides: [], lifetime: 'forever' };
    expect(rules(c)).toEqual(['spawns legs.implement.spawns.lifetime']);
    // one id or a list of distinct ones, never empty, never "*" beside others
    for (const bad of [null, 7, [], ['spec-to-tickets', 'spec-to-tickets'], ['spec-to-tickets', 'Not-An-Id'], '', ['*']]) {
      c.legs.implement.spawns = { course: bad, provides: [] };
      expect([JSON.stringify(bad), rules(c)]).toEqual([JSON.stringify(bad), ['spawns legs.implement.spawns.course']]);
    }
    // provides is a list of output names
    for (const bad of ['brief', [1], ['ok', 'not a name!'], Array.from({ length: 65 }, () => 'brief')]) {
      c.legs.implement.spawns = { course: 'epic', provides: bad };
      expect([JSON.stringify(bad), rules(c)]).toEqual([JSON.stringify(bad), ['spawns legs.implement.spawns.provides']]);
    }
    c.legs.implement.spawns = 'spec-to-tickets';
    expect(rules(c)).toEqual(['spawns legs.implement.spawns']);
    c.legs.implement.spawns = { course: 'epic', provides: [], unknown: 1 };
    expect(rules(c)).toEqual(['unknown-key legs.implement.spawns.unknown']);
  });

  it('a station no leg reaches is unreachable', () => {
    const c = copy();
    c.stations.orphan = { label: 'Nobody gets here' };
    c.legs.leave = { from: ['orphan'], to: 'merged' };
    expect(only(c, 'unreachable').map((v) => v.path)).toEqual(['stations.orphan']);
  });

  it('a station with no way on is no-end', () => {
    const c = copy();
    c.stations.stuck = { label: 'Stuck' };
    c.legs.wedge = { from: ['pr-open'], to: 'stuck' };
    expect(only(c, 'no-end').map((v) => v.path)).toEqual(['stations.stuck']);
  });

  it('a leg leaving an end station is terminal: a ticket there is done, so it is never offered', () => {
    const c = copy();
    c.legs.reopen = { from: ['merged'], to: 'filed', max_runs: 1 };
    expect(only(c, 'terminal').map((v) => v.path)).toEqual(['legs.reopen.from']);
  });

  it('a cycle with no max_runs is unbounded, once per cycle; a bounded leg anywhere in it suffices', () => {
    const c = copy();
    delete c.legs.review.max_runs;
    delete c.legs.fix.max_runs;
    const v = only(c, 'unbounded-cycle');
    expect(v).toHaveLength(1);
    expect(v[0].message).toContain('"fix", "review"');
    const half = copy();
    delete half.legs.review.max_runs; // fix still bounds the reviewed ↔ fixed loop
    expect(validateCourse(half)).toEqual([]);
    const self = copy();
    self.legs.poke = { from: ['pr-open'], to: 'pr-open' };
    expect(only(self, 'unbounded-cycle').map((x) => x.path)).toEqual(['legs.poke']);
    self.legs.poke.max_runs = 5;
    expect(validateCourse(self)).toEqual([]);
  });

  it('a from or to that names no station', () => {
    const one = copy();
    one.legs.implement.from = ['filed', 'nowhere'];
    expect(only(one, 'unknown-station').map((v) => v.path)).toEqual(['legs.implement.from.1']);
    const c = copy();
    c.legs.implement.from = ['filed', 'nowhere'];
    c.legs.adjudicate.to = 'elsewhere';
    // …and with adjudicate's outcome gone, nothing reaches `adjudicated` any more.
    expect(rules(c)).toEqual(['unknown-station legs.adjudicate.to', 'unknown-station legs.implement.from.1', 'unreachable stations.adjudicated']);
  });

  it('start_leg must be a leg that leaves start', () => {
    const c = copy();
    c.start_leg = 'merge';
    expect(only(c, 'start-leg')[0].message).toContain('does not leave');
    c.start_leg = 'launch';
    expect(only(c, 'start-leg')[0].message).toContain('is not a leg');
  });

  it('an input must read a declared output of a leg', () => {
    const c = copy();
    c.legs.review.outputs = { findings: { schema: 'std:url@1' } };
    c.legs.fix.inputs = { findings: { from: 'review.nope' } };
    expect(rules(c)).toEqual(['input legs.fix.inputs.findings.from']);
    c.legs.fix.inputs = { findings: { from: 'ghost.findings' } };
    expect(validateCourse(c)[0].message).toContain('"ghost" is not a leg');
    c.legs.fix.inputs = { findings: { from: 'findings' } };
    expect(rules(c)).toEqual(['input legs.fix.inputs.findings.from']);
    // A schema is a named id (R-BTN-108); the legacy path window is closed, so a path — or any
    // non-id string — is a shape violation (review gate 2-A-3's cases, kept as they were).
    const s = copy();
    for (const bad of ['.', '..', '...x/..', 'a//b', 'a/./b', 'a/', '/a', '', 'schemas/findings.v2.json']) {
      s.legs.review.outputs = { findings: { schema: bad } };
      expect([bad, rules(s)]).toEqual([bad, ['shape legs.review.outputs.findings.schema']]);
    }
    s.legs.review.outputs = { findings: { schema: 'roadmap-pr:findings.v2@2' } };
    expect(validateCourse(s)).toEqual([]);
    // An inherited property is no declared output (review gate 1-A-0, 1-B-0).
    for (const name of ['toString', 'constructor', 'hasOwnProperty', '__proto__', 'valueOf']) {
      c.legs.fix.inputs = { findings: { from: `review.${name}` } };
      expect([name, rules(c)]).toEqual([name, ['input legs.fix.inputs.findings.from']]);
    }
  });

  it('each of id, unknown-key and bound alone', () => {
    const id = copy();
    id.short_waits = ['ci', 'bad label'];
    expect(only(id, 'id').map((v) => v.path)).toEqual(['short_waits.1']);
    const key = copy();
    key.legs.review.max_run = 3;
    expect(only(key, 'unknown-key').map((v) => v.path)).toEqual(['legs.review.max_run']);
    const bound = copy();
    bound.legs.merge.max_duration = 30;
    expect(only(bound, 'bound').map((v) => v.path)).toEqual(['legs.merge.max_duration']);
    const shape = copy();
    shape.end = [];
    expect(only(shape, 'shape').map((v) => v.path)).toEqual(['end']);
  });

  it('labels are §10.4 free text (review gate 1-A-2)', () => {
    const c = copy();
    c.stations.filed.label = '<b>{x}</b>';
    c.legs.review.label = '';
    expect(rules(c)).toEqual(['bound legs.review.label', 'bound stations.filed.label']);
    c.stations.filed.label = 'a\u009bb'; // a C1 control: CSI (review gate 2-A-1)
    expect(rules(c)).toContain('bound stations.filed.label');
    c.stations.filed.label = 'x'.repeat(500);
    delete c.legs.review.label;
    expect(validateCourse(c)).toEqual([]);
  });

  it('short_waits labels and input and output names are not station ids (review gate 1-B-2)', () => {
    const c = copy();
    c.short_waits = ['ci', 'review_seats', 'CI', 'ci:main'];
    c.legs.review.outputs = { pr_url: { schema: 'std:url@1' }, Findings: { schema: 'std:url@1' } };
    c.legs.fix.inputs = { pr_url: { from: 'review.pr_url' } };
    expect(validateCourse(c)).toEqual([]);
    c.legs.review.outputs = { 'a.b': { schema: 'std:url@1' } };
    expect(rules(c)).toContain('id legs.review.outputs.a.b');
  });

  it('S-BTN-48: contract output declarations fit the wire envelope limit and require schemas', () => {
    const c = copy();
    c.legs.review.outputs = { findings: {} };
    expect(rules(c)).toContain('shape legs.review.outputs.findings.schema');
    c.legs.review.outputs = Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`o${i}`, { schema: 'std:url@1' }]));
    expect(rules(c)).toContain('shape legs.review.outputs');
  });

  it('a repeated station in a from or to names the same edge (review gate 1-B-3)', () => {
    const c = copy();
    c.legs.review.from = ['pr-open', 'fixed', 'pr-open'];
    c.legs.merge.to = ['merged', 'merged'];
    expect(validateCourse(c)).toEqual([]);
  });

  it('a hostile file stays within its caps, quickly (review gate 1-A-1, 1-B-1)', () => {
    const big = copy();
    big.legs.implement.from = Array(8000).fill('filed');
    big.legs.implement.to = Array(8000).fill('pr-open');
    let t = Date.now();
    // Both lists are refused as shapes (the graph then misses implement's edge, as it should).
    expect(rules(big).filter((r) => r.startsWith('shape'))).toEqual(['shape legs.implement.from', 'shape legs.implement.to']);
    expect(Date.now() - t).toBeLessThan(1000);
    // Faults beyond the result's size cost nothing (review gate 3-A-0): a million unknown ends,
    // and as many unknown keys, keep the result at its 100.
    const ends = copy();
    ends.end = Array(1_000_000).fill('x');
    t = Date.now();
    expect(rules(ends).filter((r) => r.startsWith('shape end'))).toEqual(['shape end']);
    const keys = copy();
    for (let i = 0; i < 200_000; i++) keys[`k${i}`] = 1;
    expect(validateCourse(keys)).toHaveLength(100);
    expect(Date.now() - t).toBeLessThan(3000);
    const wide = copy();
    for (let i = 0; i < 5000; i++) wide.stations[`s${i}`] = {};
    for (let i = 0; i < 5000; i++) wide.legs[`l${i}`] = { from: ['filed'], to: [`s${i}`] };
    t = Date.now();
    expect(rules(wide).slice(0, 2)).toEqual(['shape legs', 'shape stations']);
    expect(Date.now() - t).toBeLessThan(1000);
    const full = copy();
    for (let i = 0; i < 94; i++) full.stations[`s${i}`] = {};
    const all = Object.keys(full.stations);
    // The file's own legs plus these stay at COURSE_LEGS_MAX exactly (B-110 added run-tests to
    // the fixture, so the loose legs are one fewer).
    for (let i = 0; i < 200 - Object.keys(full.legs).length; i++) full.legs[`l${i}`] = { from: all, to: all, max_runs: 1 };
    t = Date.now();
    validateCourse(full);
    expect(Date.now() - t).toBeLessThan(2000);
    // The same file with no max_runs runs the cycle pass at the caps (review gate 2-A-0): one
    // component holding all the loose legs, kept as station pairs, not per leg.
    for (const l of Object.values(full.legs) as Record<string, unknown>[]) delete l.max_runs;
    full.legs.review.max_runs = 3;
    full.legs.fix.max_runs = 2;
    t = Date.now();
    const loops = validateCourse(full).filter((v) => v.rule === 'unbounded-cycle');
    expect(Date.now() - t).toBeLessThan(2000);
    expect(loops).toHaveLength(1);
    expect(loops[0].message).toContain('"l0"');
  });

  it('ids, unknown keys and bounds together', () => {
    const c = copy();
    c.stations.Bad_Id = { label: 'x' };
    c.legs.implement.to = 'pr-open';
    c.legs.leave = { from: ['Bad_Id'], to: 'merged' };
    c.legs.review.max_run = 3; // a typo must not silently drop the bound
    c.legs.fix.max_runs = 0;
    c.legs.merge.max_duration = 30;
    expect(rules(c)).toContain('id stations.Bad_Id');
    expect(rules(c)).toContain('unknown-key legs.review.max_run');
    expect(rules(c)).toContain('bound legs.fix.max_runs');
    expect(rules(c)).toContain('bound legs.merge.max_duration');
  });

  it('renamed_from may not name a current id nor be claimed twice', () => {
    const c = copy();
    c.legs.fix.renamed_from = 'review';
    c.legs.adjudicate.renamed_from = ['old'];
    c.legs.merge.renamed_from = 'old';
    expect(rules(c)).toEqual(['renamed-from legs.fix.renamed_from', 'renamed-from legs.merge.renamed_from']);
  });

  it('returns every violation of a file at once, in a fixed order', () => {
    const c = copy();
    c.stations.orphan = {};
    c.legs.leave = { from: ['orphan'], to: 'merged' };
    c.start_leg = 'merge';
    c.legs.review.max_run = 3;
    const v = rules(c);
    expect(v).toEqual(['start-leg start_leg', 'unknown-key legs.review.max_run', 'unreachable stations.orphan'].sort((a, b) => a.split(' ')[1].localeCompare(b.split(' ')[1])));
    expect(rules(c)).toEqual(v);
  });

  it('a malformed file is a shape violation, never a throw', () => {
    for (const bad of [null, 7, 'course', [], {}, { stations: [], legs: {} }, { stations: { a: 1 }, legs: { b: 'x' }, start: 'a', start_leg: 'b', end: ['a'] }]) {
      expect(() => validateCourse(bad)).not.toThrow();
      expect(validateCourse(bad).length).toBeGreaterThan(0);
    }
  });
});

// B-7 (R-BTN-116): a person's leg — `kind: "person"` with `asks`, and at most an `expires` naming
// one of its own outcomes. `asks` is required on a person's leg and refused on any other; a
// `call` leg (R-BTN-165) is not built, so the kind is refused rather than kept unread; and a
// person's leg carries no deadline (R-BTN-167) — its clock is its `expires`.
describe('a leg\'s passes (B-433)', () => {
  it('S-BTN-369 takes {count: 2..4, on: first-run | every-run}, and refuses any other count, on or key', () => {
    for (const passes of [{ count: 2, on: 'first-run' }, { count: 4, on: 'every-run' }]) {
      const c = copy();
      c.legs.review = { ...c.legs.review, passes };
      expect(validateCourse(c)).toEqual([]);
    }
    for (const passes of [{ count: 1, on: 'first-run' }, { count: 5, on: 'first-run' }, { count: 2.5, on: 'first-run' }, { count: 2, on: 'later' }, { count: 2 }, { count: 2, on: 'first-run', model: 'x' }, 2, null]) {
      const c = copy();
      c.legs.review = { ...c.legs.review, passes };
      expect([passes, rules(c)]).toEqual([passes, ['bound legs.review.passes']]);
    }
  });
});

describe('person legs (R-BTN-116)', () => {
  const personCourse = (): Course => {
    const c = copy();
    c.stations.parked = { label: 'Parked' };
    c.legs.merge = { ...c.legs.merge, from: ['reviewed', 'adjudicated', 'parked'] };
    c.legs.decide = { from: ['reviewed'], to: ['adjudicated', 'parked'], kind: 'person', asks: 'owner' };
    return c;
  };

  it('passes a person leg with asks, and one with expires naming an outcome', () => {
    expect(validateCourse(personCourse())).toEqual([]);
    const withExpiry = personCourse();
    withExpiry.legs.decide = { ...withExpiry.legs.decide, expires: { after_s: 3600, reached: 'parked' } };
    expect(validateCourse(withExpiry)).toEqual([]);
  });

  it('asks is required on a person leg, and refused on any other', () => {
    const noAsks = personCourse();
    delete (noAsks.legs.decide as Record<string, unknown>).asks;
    expect(rules(noAsks)).toEqual(['shape legs.decide.asks']);
    const agentLeg = personCourse();
    agentLeg.legs.fix = { ...agentLeg.legs.fix, asks: 'runner' };
    expect(rules(agentLeg)).toEqual(['shape legs.fix.asks']);
  });

  it('kind is "person" — a call leg is refused, not kept unread (R-BTN-165)', () => {
    const call = personCourse();
    call.legs.decide = { from: ['reviewed'], to: ['adjudicated', 'parked'], kind: 'call' };
    expect(rules(call)).toEqual(['shape legs.decide.kind']);
  });

  it('expires sits only on a person leg, within 60 s–30 d, naming one of its outcomes', () => {
    const agent = personCourse();
    agent.legs.fix = { ...agent.legs.fix, expires: { after_s: 3600, reached: 'fixed' } };
    expect(rules(agent)).toEqual(['shape legs.fix.expires']);
    for (const after_s of [59, 0, -60, 30 * 86_400 + 1]) {
      const bound = personCourse();
      bound.legs.decide = { ...bound.legs.decide, expires: { after_s, reached: 'parked' } };
      expect(rules(bound)).toEqual([`bound legs.decide.expires.after_s`]);
    }
    const outcome = personCourse();
    outcome.legs.decide = { ...outcome.legs.decide, expires: { after_s: 3600, reached: 'filed' } };
    expect(rules(outcome)).toEqual(['shape legs.decide.expires.reached']);
  });

  it('a person leg carries no deadline: its clock is its expires (R-BTN-167)', () => {
    const deadline = personCourse();
    deadline.legs.decide = { ...deadline.legs.decide, max_duration: 3600 };
    expect(rules(deadline)).toEqual(['bound legs.decide.max_duration']);
  });
});

// B-329 (R-BTN-121, S-BTN-413): `operator_legs`, the runner legs a person works.
describe('operator legs (S-BTN-413)', () => {
  const operable = () => {
    const c = copy();
    c.legs.implement = { ...c.legs.implement, max_duration: 3600, sessions: 'allow' };
    c.legs.fix = { ...c.legs.fix, max_duration: 3600, sessions: 'allow' };
    return c;
  };

  it('accepts runner legs with a deadline that admit sessions, and [] naming none', () => {
    const c = operable();
    c.operator_legs = ['implement', 'fix'];
    expect(validateCourse(c)).toEqual([]);
    expect(operatorLegsOf(c)).toEqual(['implement', 'fix']);
    c.operator_legs = [];
    expect(validateCourse(c)).toEqual([]);
    expect(operatorLegsOf(c)).toEqual([]);
  });

  it('refuses an operator leg that is autonomous, trusted, a person\'s, unknown, without a deadline, without sessions, or narrowing conditions without interact', () => {
    const refused = (change: (c: Course) => void) => {
      const c = operable();
      c.operator_legs = ['implement'];
      change(c);
      return validateCourse(c).filter((v) => v.rule === 'operator-legs').map((v) => v.message);
    };
    expect(refused(() => {})).toEqual([]);
    expect(refused((c) => { c.legs.implement.autonomous = true; })).toEqual([expect.stringContaining('is autonomous')]);
    expect(refused((c) => { c.legs.implement.trusted = true; delete c.legs.implement.sessions; })).toEqual([expect.stringContaining('is trusted')]);
    expect(refused((c) => { delete c.legs.implement.max_duration; })).toEqual([expect.stringContaining('no run deadline')]);
    expect(refused((c) => { delete c.legs.implement.sessions; })).toEqual([expect.stringContaining('"sessions": "allow"')]);
    expect(refused((c) => { c.legs.implement.conditions = ['warning']; })).toEqual([expect.stringContaining('without interact')]);
    expect(refused((c) => { c.legs.implement.conditions = ['warning', 'interact']; })).toEqual([]);
    expect(refused((c) => { c.operator_legs = ['ghost']; })).toEqual([expect.stringContaining('is not a leg')]);
    expect(refused((c) => { c.legs.adjudicate = { from: ['reviewed'], to: 'adjudicated', kind: 'person', asks: { question: 'q?', options: ['ok'] } }; c.operator_legs = ['adjudicate']; }))
      .toEqual([expect.stringContaining('is not a runner leg')]);
    const shape = operable();
    shape.operator_legs = 'implement';
    expect(rules(shape)).toContain('shape operator_legs');
  });

  it('with no operator_legs, the start leg is the operator leg when it qualifies, and none otherwise', () => {
    expect(operatorLegsOf(operable())).toEqual(['implement']);
    expect(operatorLegsOf(copy())).toEqual([]);
    const auto = operable();
    auto.legs.implement.autonomous = true;
    expect(operatorLegsOf(auto)).toEqual([]);
    expect(graphOf(operable()).operatorLegs).toEqual(new Set(['implement']));
  });
});

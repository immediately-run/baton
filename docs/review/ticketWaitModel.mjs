// B-667, R-BTN-68: archived design experiment, not a test of Baton or a CI gate.
import assert from 'node:assert/strict';

const ids = ['A', 'B', 'C'];
const split = [0, 1, 0];
const localAB = [0, 0, 1];
const free = [[]]; // One way to proceed, requiring nothing.
const wait = (to, fact = 'done', source = 'scoped', leg = 'start') => ({ to, fact, source, leg });
const literal = to => ({ to, source: 'literal', leg: 'any' });
const snapshot = (rules = [free, free, free], arena = split) => ({
  phase: ['start', 'start', 'start'], head: [0, 0], seen: [0, 0], rules, arena,
});
const post = (name, ticket, rules, parent, head, observation) => ({
  kind: 'post', name, ticket, rules, parent, head, observation,
});
const active = phase => phase === 'start' || phase === 'next';
const closed = phase => phase === 'done' || phase === 'withdrawn';
const applies = (w, phase) => w.leg === 'any' || w.leg === phase;

function met(state, { to, fact, source }) {
  if (source === 'literal') return false; // Only a post can remove a listed block.
  return fact === 'closed' ? closed(state.phase[to]) : state.phase[to] === fact;
}

// Edge membership via return paths, rather than core's component algorithm.
function cycleEdges(edges) {
  function reaches(from, to, seen) {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return edges.some(([a, b]) => a === from && reaches(b, to, seen));
  }
  return edges.filter(([from, to]) => reaches(to, from, new Set()));
}

function structural(state, source, retainClosed = false) {
  return state.rules.flatMap((ways, from) => {
    if (ways.length !== 1 || (!retainClosed && closed(state.phase[from]))) return [];
    return ways[0].filter(w => w.source === source && (retainClosed || !closed(state.phase[w.to])))
      .map(w => [from, w.to]);
  });
}

function diagnose(state, mutant) {
  const mandatory = state.rules.flatMap((ways, from) => {
    if (!active(state.phase[from])) return [];
    const blockers = ways.map(way => new Set(way.filter(w =>
      applies(w, state.phase[from]) && w.fact !== 'start' && active(state.phase[w.to]) && !met(state, w)
      && !(mutant === 'drop-source' && w.source === 'literal')).map(w => w.to)));
    return [...blockers[0]].filter(to => blockers.every(set => set.has(to))).map(to => [from, to]);
  });
  return cycleEdges(mandatory);
}

function step(state, action, mutant) {
  const { kind, ticket: i } = action;
  const next = structuredClone(state);
  const phase = state.phase[i];
  const board = state.arena[i];
  const refuse = why => ({ state, why });
  if (kind === 'post') {
    if (action.parent !== state.head[board] || action.observation <= state.seen[board]) return refuse('stale');
    next.head[board] = action.head;
    next.seen[board] = action.observation;
    next.rules[i] = action.rules;
    if (phase === 'withdrawn' || (phase === 'done' && mutant === 'reopen')) next.phase[i] = 'start';
    if (cycleEdges(structural(next, 'admission')).length) {
      return mutant === 'leak' ? { state: next, why: 'cycle' } : refuse('cycle');
    }
  } else if (kind === 'run') {
    if (!active(phase)) return refuse('not-current');
    const policy = cycleEdges(structural(state, 'scoped', mutant === 'retain-closed'));
    const ways = state.rules[i].map(way => way.filter(w => applies(w, phase)));
    const choices = mutant === 'any-as-all' ? [ways.flat()] : ways;
    if (!choices.some(way => way.every(w => met(state, w) && (w.source !== 'scoped'
      || !policy.some(([from, to]) => from === i && to === w.to))))) return refuse('blocked');
    next.phase[i] = phase === 'start' ? 'next' : 'pending';
  } else if (kind === 'return' && phase === 'next') {
    next.phase[i] = 'start';
  } else if (kind === 'confirm' && phase === 'pending') {
    // A later matching observation, not the board's posted station or the end itself.
    next.seen[board]++;
    next.phase[i] = 'done';
  } else if (kind === 'withdraw' && !closed(phase)) {
    next.phase[i] = 'withdrawn';
  } else {
    return refuse('not-current');
  }
  return { state: next };
}

function closure(edges) {
  const reach = ids.map(() => ids.map(() => false));
  for (const [from, to] of edges) reach[from][to] = true;
  for (const k of ids.keys()) for (const i of ids.keys()) for (const j of ids.keys()) {
    reach[i][j] ||= reach[i][k] && reach[k][j];
  }
  return reach;
}

// For each live target, ask whether every way has a live-target wait on it.
// A literal edge names the target of the source's gate, not a way to clear the gate in core.
// Grant dynamic station predicates and non-internal facts optimistically: they can block a
// gate, but cannot create an edge in this projection of automatic work.
function expectedCycles(state) {
  const edges = [];
  for (const from of ids.keys()) {
    if (!active(state.phase[from])) continue;
    for (const to of ids.keys()) {
      if (!active(state.phase[to])) continue;
      const couldProceedWithout = state.rules[from].some(way => way.every(w =>
        !applies(w, state.phase[from]) || w.fact === 'start' || w.to !== to || met(state, w)));
      if (!couldProceedWithout) edges.push([from, to]);
    }
  }
  const reach = closure(edges);
  return edges.filter(([from, to]) => reach[to][from]);
}

function expectedRun(state, i) {
  if (!active(state.phase[i])) return false;
  const policy = closure(structural(state, 'scoped'));
  return state.rules[i].some(way => way.every(w => {
    if (!applies(w, state.phase[i])) return true;
    if (w.source === 'scoped' && policy[w.to][i] && !closed(state.phase[w.to])) return false;
    return met(state, w);
  }));
}

const key = state => JSON.stringify(state);
const edgeList = edges => edges.map(([a, b]) => `${ids[a]}->${ids[b]}`).sort();
const name = action => action.name ?? `${action.kind} ${ids[action.ticket]}`;

function verifyStep(before, action, result) {
  const { state: after, why } = result;
  if (why && key(before) !== key(after)) return 'refusal rollback';
  if (before.phase.some((phase, i) => phase === 'done' && after.phase[i] !== phase)) return 'closure finality';
  if (after.phase.some((phase, i) => phase === 'done' && before.phase[i] !== 'done'
    && (action.kind !== 'confirm' || action.ticket !== i || before.phase[i] !== 'pending'
      || after.seen[before.arena[i]] <= before.seen[before.arena[i]]))) return 'unconfirmed closure';
  if (action.kind === 'run' && (why === undefined) !== expectedRun(before, action.ticket)) return 'gate or escape lost';
  if (action.kind === 'post') {
    const board = before.arena[action.ticket];
    const candidate = {
      ...before,
      rules: before.rules.map((ways, i) => i === action.ticket ? action.rules : ways),
      phase: before.phase.map((phase, i) => i === action.ticket && phase === 'withdrawn' ? 'start' : phase),
    };
    const cyclic = closure(structural(candidate, 'admission')).some((row, i) => row[i]);
    const stale = before.head[board] !== action.parent || before.seen[board] >= action.observation;
    const expected = stale ? 'stale' : cyclic ? 'cycle' : undefined;
    if (why !== expected) return 'post admission';
    if (!why && (after.head[board] !== action.head || after.seen[board] !== action.observation
      || key(after.rules) !== key(candidate.rules) || key(after.phase) !== key(candidate.phase))) return 'incomplete commit';
  }
  return null;
}

function explore(initial, posts, mutant) {
  const checkScope = (from, ways) => {
    for (const w of ways.flat()) if (w.source === 'literal') assert.equal(initial.arena[from], initial.arena[w.to]);
  };
  initial.rules.forEach((ways, from) => checkScope(from, ways));
  for (const { ticket, rules } of posts) checkScope(ticket, rules);
  const actions = [...posts, ...ids.flatMap((_, ticket) =>
    ['run', 'return', 'confirm', 'withdraw'].map(kind => ({ kind, ticket })))];
  const queue = [{ state: initial, trace: [] }];
  const seen = new Set([key(initial)]);
  let attempts = 0;
  for (const { state, trace } of queue) {
    const expected = edgeList(expectedCycles(state));
    const actual = edgeList(diagnose(state, mutant));
    if (String(expected) !== String(actual)) {
      return { failure: `mandatory cycle: expected [${expected}], got [${actual}]`, trace };
    }
    for (const action of actions) {
      attempts++;
      const result = step(structuredClone(state), action, mutant);
      const failure = verifyStep(state, action, result);
      if (failure) return { failure, trace: [...trace, `${name(action)}${result.why ? ` (${result.why})` : ''}`] };
      const k = key(result.state);
      if (!seen.has(k)) {
        seen.add(k);
        queue.push({ state: result.state, trace: [...trace, name(action)] });
      }
    }
  }
  return { states: seen.size, attempts };
}

const connectA = post('post A->B', 0, [[wait(1, 'closed', 'admission')]], 0, 1, 1);
const connectB = post('post B->A', 1, [[wait(0, 'closed', 'admission')]], 0, 1, 1);
const rivalA = post('rival post A->C', 0, [[wait(2)]], 0, 2, 2);
const selfA = post('post A->A', 0, [[wait(0, 'closed', 'admission')]], 1, 2, 3);
const incident = post('post legacy A->B', 0, [[literal(1)]], 0, 1, 1);
const repair = post('remove legacy A->B', 0, free, 1, 2, 3);
const retainB = post('retain B->A', 1, [[wait(0)]], 0, 1, 3);
const liveC = post('post C live', 2, free, 0, 1, 1);
const choice = [[wait(1, 'done', 'choice')], [wait(2, 'done', 'choice')]];

const fixtures = {
  competing: [snapshot(), [connectA, connectB, rivalA, selfA]],
  incident: [snapshot([free, [[wait(0)]], free], localAB), [incident, repair]],
  'literal-retention': [snapshot(undefined, localAB), [incident, repair]],
  retained: [snapshot([[[wait(1)]], free, free]), [retainB]],
  alternative: [snapshot([choice, [[wait(0)]], free]), []],
  station: [snapshot([free, [[wait(0, 'start')]], free]), []],
  policy: [snapshot([[[wait(1, 'start')]], [[wait(0, 'done', 'scoped', 'next')]], free]), []],
  withdrawal: [snapshot([[[wait(2, 'closed')]], [[wait(2)]], free]), [liveC]],
};

// Pin readable traces in addition to visiting every reachable state of each fixture.
function replay(fixture, ...events) {
  let [state] = fixtures[fixture];
  const trace = [];
  for (const [action, why] of events) {
    const result = step(state, action);
    assert.equal(result.why, why, name(action));
    trace.push(`${name(action)}${why ? ` (${why})` : ''}`);
    state = result.state;
  }
  console.log(`${fixture}: ${trace.join('; ')}`);
  return state;
}

const act = (kind, ticket) => ({ kind, ticket });
const run = ticket => act('run', ticket);
const confirm = ticket => act('confirm', ticket);
for (const [fixture, [initial, posts]] of Object.entries(fixtures)) {
  const result = explore(initial, posts);
  assert.ok(!result.failure, JSON.stringify(result));
  console.log(`${fixture}: ${result.states} states, ${result.attempts} attempts`);
}
replay('competing', [connectA], [connectB, 'cycle'], [rivalA, 'stale'], [selfA, 'cycle']);
replay('competing', [connectB], [connectA, 'cycle']);
replay('competing', [run(2)], [run(2)], [confirm(2)], [connectA, 'stale'], [rivalA]);
const stalled = replay('incident', [incident], [run(0), 'blocked'], [run(1), 'blocked']);
assert.deepEqual(edgeList(diagnose(stalled)), ['A->B', 'B->A']);
replay('incident', [incident], [repair], [run(0)], [run(1), 'blocked']);
replay('literal-retention', [incident], [run(1)], [run(1)], [confirm(1)],
  [run(0), 'blocked'], [repair], [run(0)]);
replay('retained', [run(1)], [run(1)], [run(0), 'blocked'], [confirm(1)], [retainB], [run(0)]);
replay('alternative', [run(2)], [run(2)], [confirm(2)], [run(0)], [run(0)], [confirm(0)], [run(1)]);
replay('station', [run(0)], [run(1), 'blocked'], [act('return', 0)], [run(1)]);
replay('policy', [run(0), 'blocked'], [run(1)]);
replay('withdrawal', [act('withdraw', 2)], [run(0)], [run(1), 'blocked']);
replay('withdrawal', [act('withdraw', 2)], [liveC], [run(0), 'blocked'], [run(1), 'blocked'], [run(2)]);

for (const [mutant, fixture, expected] of [
  ['drop-source', 'incident', 'mandatory cycle'],
  ['retain-closed', 'retained', 'gate or escape lost'],
  ['any-as-all', 'alternative', 'gate or escape lost'],
  ['leak', 'competing', 'refusal rollback'],
  ['reopen', 'retained', 'closure finality'],
]) {
  const result = explore(...fixtures[fixture], mutant);
  assert.ok(result.failure?.startsWith(expected), JSON.stringify(result));
  console.log(`${mutant}: ${result.failure} after ${result.trace.join('; ')}`);
}

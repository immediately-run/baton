// B-763, R-BTN-68: archived design experiment, not a verification gate.
import assert from 'node:assert/strict';

const commands = [
  ['a', 0, 'a'], ['a', 0, 'a'], // a lost reply gives no new operation ID
  ['b', 0, 'b'], ['replace', 1, 'b'], ['cancel-a', 1, null],
];

function explore(remaining, generation = 0, owner = null, accepted = new Set()) {
  for (const [i, [key, expected, next]] of remaining.entries()) {
    const rest = remaining.filter((_, j) => i !== j);
    if (accepted.has(key) || expected !== generation) {
      explore(rest, generation, owner, accepted);
      continue;
    }
    if (key === 'cancel-a') assert.equal(owner, 'a');
    explore(rest, generation + 1, next, new Set([...accepted, key]));
  }
}

// Rollback must name the exact owner as well as the generation: b could have won generation 1.
assert.throws(() => explore(commands));
function guarded(remaining, generation = 0, owner = null, accepted = new Set()) {
  const eligible = remaining.filter(([key]) => key !== 'cancel-a' || owner === 'a');
  for (const command of eligible) {
    const [key, expected, next] = command;
    const rest = remaining.filter((item) => item !== command);
    const effect = !accepted.has(key) && expected === generation;
    if (effect && key === 'cancel-a') assert.equal(owner, 'a');
    guarded(rest, generation + Number(effect), effect ? next : owner,
      effect ? new Set([...accepted, key]) : accepted);
  }
}
guarded(commands);

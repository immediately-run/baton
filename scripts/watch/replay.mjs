// S-BTN-289. Synthetic, offline replay of a testing backlog. No persisted
// publication, authority, provider or private deployment needed.
import { DatabaseSync } from 'node:sqlite';
import { brief } from './brief.mjs';
import { journal, publisher, recall } from './journal.mjs';

const scope = { tenant: 'demo', instance: 'local', repository: 'factory', course: 'create-pr',
  version: 7, leg: 'run-tests', host: 'example' };
const time = Date.UTC(2026, 11, 23, 17, 43);
const db = new DatabaseSync(':memory:'), cases = new DatabaseSync(':memory:');
const state = journal(db, scope);
const book = publisher(cases, scope);
const lookup = recall(cases, scope);
book.record({ repository: scope.repository, course: scope.course, leg: scope.leg,
  id: 'example', signal: 'capacity', revision: 'demo-1', symptoms: 'No offers for sampled tickets',
  diagnosis: 'All compatible sessions were busy.', intervention: 'Compared job limits and recorded gates.',
  outcome: 'A new test started but the cause of the delay remained unclear.', verdict: 'inconclusive',
  source: 'Example incident', outcomeSource: 'Example observation', reviewer: 'example',
  verifiedAt: time - 3600000, expires: time + 3600000 }, time - 3600000);
for (let i = 2; i >= 0; i--) {
  const at = time - i * 60000;
  state.observe('course', {
    scope, time: at, ready: 18, depth: 22, held: 4, limit: 15, running: 2, courseStalls: 0,
    fleet: { live: 12, sampled: 12, checked: 18, withoutOffer: 18, busy: 18, protocol: 18 },
    hours: [null, null], retry: { at: time - 3600000, tickets: 21, started: 0,
      duration: 3600000 - i * 60000, before: 0, after: 0 },
  }, at);
}
console.log('Synthetic replay · illustrative capacity checks and comparison windows\n');
console.log(brief(state.digest(time, lookup)));
console.log('\nAfter three minutes without new evidence\n');
console.log(brief(state.digest(time + 180000, lookup)));
db.close();
cases.close();

import { expect, it } from 'vitest';
import { CREATE_PR_COURSE, stationsPr, type PrFact } from '../../src/defaults/course-pr';
import { outsideWorkRecord } from '../../src/core/sync';
import { ticketsMarkdown } from '../../src/defaults/tickets-markdown';
import { RUNNER_LEG_KIND } from '../../src/shared/runnerProtocol';
import { STD } from '../../src/shared/std.mjs';
import { advance, claimItem, course, cutover, endClaim, evidenceFound, Git, INFERS, placed, register, rows, withCore } from '../helpers';

const id = 'B-1';
const ticketId = `docs:${id}`;
const repository = 'org/home';
const sibling = 'org/code';
const sha = (c: string) => c.repeat(40);
const base = sha('a');
const moved = sha('b');
const head = sha('c');
const marker = sha('d');

async function waitingReview() {
  const graph = CREATE_PR_COURSE;
  const git = new Git();
  git.registry = [course(3, 2, { course: graph })];
  expect(await git.add(id, { repos: [sibling] }).post()).toMatchObject({ status: 200 });
  await cutover();
  const runner = await register('vm-a', { ...INFERS, protocol: { leg_kinds: [RUNNER_LEG_KIND], output_schemas: Object.keys(STD) },
    courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }] });
  const claim = () => claimItem('vm-a', runner.secret, { ticket_id: ticketId });
  const started = await claim();
  expect(started).toMatchObject({ status: 200, json: { legs: ['implement'] } });
  const claimId = started.json.claim_id;
  expect(await advance('vm-a', runner.secret, claimId, { leg: 'implement' })).toMatchObject({ status: 200 });
  expect(await advance('vm-a', runner.secret, claimId, { reached: 'pr-open', leg: 'run-tests' })).toMatchObject({ status: 200 });
  expect(await endClaim('vm-a', runner.secret, claimId, {
    reached: 'pr-open', end_reason: 'suspended:pr-open', next: 'review', finished_self_loop: true, ended_at_sha: marker,
  }))
    .toMatchObject({ status: 200 });

  const { tickets } = ticketsMarkdown([{ path: `tickets/${id}.md`, text: `---\nid: ${id}\ntitle: First review\nrepos: [${sibling}]\n---\n` }]);
  const pr: PrFact = { number: 1, state: 'open', head: `claude/${id}-work`, pushedAt: 2, checks: ['success'], reviews: [], repository };
  const evidence = evidenceFound(claimId, marker, id);
  const sync = async (defaultHead: string, check: string | null, pushed = false, readable = true) => {
    const baton = await withCore((core) => ({ ...core.claims.syncRecord('docs'), outside: { ...outsideWorkRecord(core, 'docs', null), sha: git.head } }));
    const nonce = baton.legs.find((leg) => leg.evidence === marker)?.claim_nonce;
    expect(nonce).toBeTruthy();
    const commits = [
      { sha: head, at: 1, parent: null, empty: false, message: 'implementation' },
      { sha: marker, at: 2, parent: head, empty: true,
        message: `baton: tests green\n\nBaton-Tests: green\nBaton-Tested: ${head}\nBaton-Tested-Base: ${base}\nBaton-Claim: ${nonce}` },
    ];
    if (pushed) commits.push({ sha: sha('e'), at: 3, parent: marker, empty: false, message: 'new content' });
    const { stations } = stationsPr({ tickets, facts: [{ ...pr, pushedAt: commits.at(-1)!.at, ...(readable ? { commits } : {}) }, { ...pr, repository: sibling, checks: [check] }],
      closed: new Set(), repository, graph, baton, defaultHead });
    expect(await git.place(id, stations[id]).refresh(evidence)).toMatchObject({ status: 200 });
    return stations[id];
  };
  const readiness = () => rows(`SELECT s.next_leg AS leg, n.state, n.waiting_on FROM ticket_stations s
    JOIN ticket_next_legs n ON n.ticket_id = s.ticket_id AND n.leg = s.next_leg WHERE s.ticket_id = ?`, ticketId);
  expect((await sync(base, null)).next).toEqual([{ leg: 'review', state: 'waiting', waiting_on: 'ci' }]);
  expect(await readiness()).toEqual([{ leg: 'review', state: 'waiting', waiting_on: 'ci' }]);
  expect((await claim()).status).not.toBe(200);
  return { git, evidence, claim, sync, readiness };
}

it.each([false, true])('S-BTN-439: claims first review after the base moves and CI passes (legacy post: %s)', async (legacy) => {
  const { git, evidence, claim, sync, readiness } = await waitingReview();
  if (legacy) {
    // The old sync posted only run-tests after the base moved, leaving Baton to copy the CI wait.
    const old = placed('pr-open', [['implement', 'pr-open'], ['run-tests', 'pr-open']], [['run-tests', 'ready']]);
    expect(await git.place(id, old).post(evidence)).toMatchObject({ status: 200 });
    expect(await readiness()).toEqual([{ leg: 'review', state: 'waiting', waiting_on: 'ci' }]);
  } else {
    expect((await sync(moved, null)).next).toEqual([{ leg: 'review', state: 'waiting', waiting_on: 'ci' }]);
    expect((await claim()).status).not.toBe(200);
  }
  expect((await sync(moved, 'success')).next).toEqual([{ leg: 'review', state: 'ready', waiting_on: null }]);
  expect(await readiness()).toEqual([{ leg: 'review', state: 'ready', waiting_on: null }]);
  expect(await claim()).toMatchObject({ status: 200, json: { legs: ['review'] } });
});

it('S-BTN-439: a content push replaces the queued first review with run-tests', async () => {
  const { claim, sync, readiness } = await waitingReview();
  expect(await sync(moved, 'success', true)).toMatchObject({ station: 'pr-open', next_leg: 'run-tests' });
  expect(await readiness()).toEqual([{ leg: 'run-tests', state: 'ready', waiting_on: null }]);
  expect(await claim()).toMatchObject({ status: 200, json: { legs: ['run-tests'] } });
});

it('S-BTN-439: a sync that cannot read the home head keeps the queued first review', async () => {
  const { claim, sync, readiness } = await waitingReview();
  await sync(moved, 'success', false, false);
  expect(await readiness()).toEqual([{ leg: 'review', state: 'waiting', waiting_on: 'ci' }]);
  expect((await claim()).status).not.toBe(200);
  await sync(moved, 'success');
  expect(await readiness()).toEqual([{ leg: 'review', state: 'ready', waiting_on: null }]);
  expect(await claim()).toMatchObject({ status: 200, json: { legs: ['review'] } });
});

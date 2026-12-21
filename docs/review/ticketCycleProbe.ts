// Reproduce the observations in docs/review/2026-12-21-ticket-cycles.mdx on 4ecb1bfba.
// Historical assertions, including defects. See the review's Replay section for how to run them.
import { beforeEach, expect, it } from 'vitest';
import {
  Git,
  rows,
  setAdminKeys,
  setClock,
  course,
  syncToken,
  withCore,
  cutover,
  register,
  INFERS,
  advance,
  claimItem,
  endClaim,
} from '../../test/helpers';
import { CREATE_PR_COURSE } from '../../src/defaults/course-pr';
import { ticketsMarkdown } from '../../src/defaults/tickets-markdown';
import { makeKey } from '../../test/lib/sshKeys';

beforeEach(async () => {
  await setClock(Date.parse('2026-10-16T12:00:00Z'));
  const admin = await makeKey('ssh-ed25519', 'admin');
  await setAdminKeys(admin);
});
const notices = () =>
  rows("SELECT seq FROM events WHERE json_extract(detail_json, '$.type') = 'baton.prerequisite-cycle'");
const blocks = () => rows("SELECT ticket_id, ref FROM ticket_blocks WHERE kind = 'ticket' AND binds = 'gate'");

it('dropping an invalid parent leaves its reverse block intact', async () => {
  const { tickets } = ticketsMarkdown(
    [{ path: 'T-1.mdx', text: '---\nid: T-1\nstatus: available\nparent: T-1\n---\n' }],
    { batonClosure: true },
  );
  const [{ id, parent, blocked_by }] = tickets;
  expect(blocked_by).toEqual([id]);
  expect(await new Git().add(id, { parent, blocked_by }).post()).toMatchObject({ status: 200 });
  expect(await rows('SELECT parent FROM tickets')).toEqual([{ parent: null }]);
  expect(await blocks()).toEqual([{ ticket_id: 'docs:T-1', ref: 'docs:T-1' }]);
  expect(await notices()).toHaveLength(0);
});

const coordinated = { source: { kind: 'markdown', baton_closure: true } };
async function closeInPlace(git: Git, ticket: string) {
  git.registry = [course(3, 3, { course: CREATE_PR_COURSE, step_kinds: Object.keys(CREATE_PR_COURSE.legs) })];
  expect(await git.post(coordinated)).toMatchObject({ status: 200 });
  await cutover();
  expect(
    await git.refresh({
      ...coordinated,
      attestations: [
        { type: 'std:arrival@1', ticket, ref: 'a'.repeat(40), value: { leg: 'merged-by-hand', reached: 'merged' } },
      ],
    }),
  ).toMatchObject({ status: 200 });
}

it('a confirmed child can still block its parent in a coordinated store', async () => {
  const git = new Git().add('P', { blocked_by: ['C'] }).add('C', { parent: 'P' });
  await closeInPlace(git, 'C');
  expect(await git.post(coordinated)).toMatchObject({ status: 200 });
  expect(await rows("SELECT closed_as FROM closed_tickets WHERE ticket_id='docs:C'")).toEqual([{ closed_as: 'done' }]);
  expect(await blocks()).toEqual([{ ticket_id: 'docs:P', ref: 'docs:C' }]);
  git.add('P', { depends_at: [{ ticket: 'C', done: true }] });
  expect(await git.post(coordinated)).toMatchObject({ status: 200 });
  expect(await blocks()).toEqual([]);
});

it('a confirmed ticket can complete a structural cycle on a later post', async () => {
  const git = new Git().add('A').add('B');
  await closeInPlace(git, 'B');
  git
    .add('A', { depends_at: [{ ticket: 'B', done: true, leg: 'implement' }] })
    .add('B', { depends_at: [{ ticket: 'A', done: true, leg: 'implement' }] });
  expect(await git.post(coordinated)).toMatchObject({ status: 200 });
  expect(await rows("SELECT closed_as FROM closed_tickets WHERE ticket_id='docs:B'")).toEqual([{ closed_as: 'done' }]);
  expect(await notices()).toHaveLength(1);
  expect(await rows("SELECT why FROM ticket_dependents WHERE ticket_id='docs:A'")).toEqual([
    { why: 'prerequisite-cycle' },
  ]);
});

it('enumerate every labelled ring with one to three tickets at implement', async () => {
  const git = new Git();
  // H: legacy block, S: start leg, W: whole ticket. Each word has its own disjoint ring.
  const labels = ['H', 'S', 'W'];
  const pairs = labels.flatMap((x) => labels.map((y) => x + y));
  const words = [...labels, ...pairs, ...pairs.flatMap((xy) => labels.map((z) => xy + z))];
  for (const w of words)
    for (let i = 0; i < w.length; i++) {
      const ticket = `${w}${(i + 1) % w.length}`;
      git.add(
        `${w}${i}`,
        w[i] === 'H'
          ? { blocked_by: [ticket] }
          : { depends_at: [{ ticket, done: true, ...(w[i] === 'S' ? { leg: 'implement' } : {}) }] },
      );
    }
  const result = await git.post();
  expect(result).toMatchObject({ status: 200 });
  const bs = await blocks();
  const cs = await notices();
  const marked = await rows<{ ticket_id: string }>('SELECT ticket_id FROM ticket_dependents WHERE cycle = 1');
  const markedRings = new Set(marked.map((r) => r.ticket_id.slice('docs:'.length, -1)));
  expect(bs).toHaveLength(102);
  expect(await rows('SELECT id FROM tickets WHERE blocked_since IS NOT NULL')).toHaveLength(102);
  expect(cs).toHaveLength(14);
  expect(words.filter((w) => !markedRings.has(w))).toEqual(words.filter((w) => w.includes('H')));
  // Remove one edge per ring. All other targets remain unfinished.
  for (const w of words) git.add(w + '0');
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await rows('SELECT ref FROM ticket_dependents WHERE cycle = 1')).toHaveLength(0);
  expect(await blocks()).toHaveLength(63);
});

it('an explicit parent selector combines with a whole-ticket child block', async () => {
  const base = course(),
    file = structuredClone(base.course);
  const git = new Git().add('P', { blocked_by: ['C'] }).add('C', { parent: 'P' });
  git.registry = [
    {
      ...base,
      course: {
        ...file,
        legs: {
          ...file.legs,
          implement: {
            ...file.legs.implement,
            requires: { tickets: [{ select: 'parent', done: true, allow_empty: true }] },
          },
        },
      },
    },
  ];
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await blocks()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ ticket_id: 'docs:C', ref: 'docs:P@done' }),
      expect.objectContaining({ ticket_id: 'docs:P', ref: 'docs:C' }),
    ]),
  );
  expect(await notices()).toHaveLength(0);
});

it('the same completion ring gets different treatment at admission and after translation', async () => {
  const git = new Git().add('A', { depends_on: ['B'] }).add('B', { depends_on: ['A'] });
  expect(await git.post()).toMatchObject({ status: 400 });
  git
    .add('A', { depends_at: [{ ticket: 'B', done: true, leg: 'implement' }] })
    .add('B', { depends_at: [{ ticket: 'docs:A', done: true, leg: 'implement' }] });
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await blocks()).toHaveLength(2);
  expect(await notices()).toHaveLength(1);
});

it('a future leg can close a structural cycle even with a satisfied current requirement', async () => {
  const git = new Git()
    .add('A', { depends_at: [{ ticket: 'B', at: ['filed'], leg: 'implement' }] })
    .add('B', { depends_at: [{ ticket: 'A', done: true, leg: 'review' }] });
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await rows('SELECT id FROM tickets WHERE blocked_since IS NOT NULL')).toEqual([{ id: 'docs:A' }]);
  expect(await notices()).toHaveLength(1);
});

it('a child block can complete a cycle across two equally visible arenas', async () => {
  const baton = new Git(
    await syncToken({
      repository: 'immediately-run/baton',
      job_workflow_ref: 'immediately-run/baton/.github/workflows/baton-sync.yml@refs/heads/main',
    }),
  );
  const docs = new Git().add('P', { blocked_by: ['C'] }).add('C', { parent: 'P' });
  expect(await docs.post()).toMatchObject({ status: 200 });
  baton.add('B', { repos: ['immediately-run/baton'], depends_at: [{ ticket: 'docs:P', done: true }] });
  expect(await baton.post()).toMatchObject({ status: 200 });
  docs.add('C', { parent: 'P', depends_at: [{ ticket: 'baton:B', done: true, leg: 'implement' }] });
  expect(await docs.post()).toMatchObject({ status: 200 });
  expect(await blocks()).toHaveLength(3);
  expect(await rows('SELECT why FROM ticket_dependents ORDER BY ticket_id')).toEqual([
    { why: 'not-done' },
    { why: 'not-done' },
  ]);
  expect(await notices()).toHaveLength(0);
  docs.add('P', { depends_at: [{ ticket: 'C', done: true }] });
  expect(await docs.post()).toMatchObject({ status: 200 });
  expect(await notices()).toHaveLength(1);
});

it('a dependency question can complete an automatic wait cycle, with an owner escape', async () => {
  const git = new Git().add('B-166').add('B-167', { depends_at: [{ ticket: 'B-166', done: true, leg: 'implement' }] });
  git.registry = [course(3, 2, { course: CREATE_PR_COURSE })];
  expect(await git.post()).toMatchObject({ status: 200 });
  await cutover();
  const runner = await register('vm-a', {
    ...INFERS,
    courses: [{ repository: 'docs', course: 'roadmap-pr', version: 3 }],
  });
  const claim = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:B-166' });
  expect(claim.status).toBe(200);
  const claimId = claim.json.claim_id;
  expect(await advance('vm-a', runner.secret, claimId, { leg: 'implement' })).toMatchObject({ status: 200 });
  expect(
    await endClaim('vm-a', runner.secret, claimId, {
      reached: 'filed',
      end_reason: 'suspended:filed',
      next: 'implement',
      outputs: [
        {
          name: CREATE_PR_COURSE.legs.implement.suspend_output.name,
          schema: 'std:ticket-dependency@1',
          value: { ticket: 'B-167', evidence: 'Missing API in the checkout' },
        },
      ],
    }),
  ).toMatchObject({ status: 200 });
  expect(await git.refresh()).toMatchObject({ status: 200 });
  expect(
    await rows("SELECT ticket_id,kind FROM ticket_blocks WHERE kind IN ('condition','ticket') ORDER BY ticket_id"),
  ).toEqual([
    { ticket_id: 'docs:B-166', kind: 'condition' },
    { ticket_id: 'docs:B-167', kind: 'ticket' },
  ]);
  const ask = (ticket_id: string) => claimItem('vm-a', runner.secret, { ticket_id });
  for (const id of ['docs:B-166', 'docs:B-167']) expect((await ask(id)).status).not.toBe(200);
  expect(await notices()).toHaveLength(0);
  const answer = (restart: string) =>
    withCore((core) =>
      core.store.transaction(() => core.claims.resolveCondition('owner:owner', 'docs:B-166', { restart })),
    );
  await answer('go-on');
  expect((await ask('docs:B-166')).status).toBe(200);
});

it('the owner answer depend misses a synced start-leg dependency', async () => {
  const git = new Git().add('A').add('B');
  expect(await git.post()).toMatchObject({ status: 200 });
  await withCore((core) =>
    core.store.transaction(() =>
      core.conditions.raiseBlocking(
        'baton.dependency',
        'docs:A',
        { depend: 'Depend on B' },
        { reason: 'Requires B' },
        'docs:B',
      ),
    ),
  );
  git.add('A', { depends_at: [{ ticket: 'B', leg: 'implement', done: true }] });
  expect(await git.post()).toMatchObject({ status: 200 });
  expect(await blocks()).toHaveLength(1);
  await expect(
    withCore((core) =>
      core.store.transaction(() => core.claims.resolveCondition('owner:owner', 'docs:A', { restart: 'depend' })),
    ),
  ).rejects.toThrow('land and sync B');
});

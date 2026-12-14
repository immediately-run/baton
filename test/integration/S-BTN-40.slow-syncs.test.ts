// S-BTN-40 slow and stale syncs, end to end (BATON_SPEC §15, §5.3, R-BTN-10, R-BTN-62; R3-1232): W1
// runs filed → merged through two review loops and archives; every sync is slow, one arrives
// during a held force-push, and the archive's sync takes its number before W1's /end. Must hold:
// every advance is accepted as an edge; no sync ends the claim stale; the held post's stations are
// accepted; the done end is confirmed from a later reading of the closure; the ticket is never offered to
// another runner in between. (A stale checkout posting nothing, and the schedule covering a lost
// delivery, are the CLI's and the workflow's: S-BTN-13 and R-BTN-73.) Runs on both hosts.
import { describe, it, expect, beforeEach } from 'vitest';
import { advance, claimItem, claimRow, course, cutover, endClaim, evidenceFound, Git, observe, placed, recommended, register, rows, setClock, syncCall, seedPosition } from '../helpers';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';

const T0 = Date.parse('2026-10-16T12:00:00Z');
let git: Git;

beforeEach(async () => {
  await setClock(T0);
  git = new Git().add('T-1');
  await git.post();
  await cutover();
});

describe('S-BTN-40 slow and stale syncs, end to end', () => {
  it('two review loops under one claim, the syncs always behind; done confirmed from the closure', async () => {
    const w1 = await register('vm-a', { lease_timeout_s: 86_400 });
    const w2 = await register('vm-b', { lease_timeout_s: 86_400 });
    const { json: c } = await claimItem('vm-a', w1.secret);
    const never = async () => expect(await recommended(w2.id)).toEqual([]);

    // [advance, the path a slow sync then posts — always one leg or more behind the holder]
    const run: [Record<string, unknown>, [string, string][] | null][] = [
      [{ leg: 'implement' }, null],
      [{ reached: 'pr-open', leg: 'review' }, []],
      [{ reached: 'reviewed', leg: 'fix' }, [['implement', 'pr-open']]],
      [{ reached: 'fixed', leg: 'review' }, [['implement', 'pr-open'], ['review', 'reviewed']]],
      [{ reached: 'reviewed', leg: 'fix' }, [['implement', 'pr-open'], ['review', 'reviewed'], ['fix', 'fixed']]],
      [{ reached: 'fixed', leg: 'review' }, [['implement', 'pr-open'], ['review', 'reviewed'], ['fix', 'fixed'], ['review', 'reviewed']]],
      [{ reached: 'reviewed', leg: 'merge' }, [['implement', 'pr-open'], ['review', 'reviewed'], ['fix', 'fixed'], ['review', 'reviewed'], ['fix', 'fixed']]],
    ];
    let t = T0;
    for (const [body, lagging] of run) {
      t += 10 * 60_000;
      await setClock(t);
      expect([body.leg, (await advance('vm-a', w1.secret, c.claim_id, body)).status]).toEqual([body.leg, 200]);
      if (!lagging) continue;
      const station = lagging.length ? lagging[lagging.length - 1][1] : 'filed';
      // a sync always queues a leg short of an end (R-BTN-83): here the one the claim took next
      git.place('T-1', placed(station, lagging, [[String(run[lagging.length][0].leg), 'ready']]));
      expect(await git.refresh()).toMatchObject({ status: 200, stale_released: 0 });
      await never();
    }
    // A force-push rewrites main meanwhile: the post is held, but its stations — which no commit
    // orders — are a refresh against the head.
    git.place('T-1', placed('reviewed', run[6][1]!.concat([['review', 'reviewed']]), [['merge', 'ready']]));
    const held = await syncCall('/v1/sync/board', git.body('d'.repeat(40), 'e'.repeat(40), { force: true }));
    expect(held.status).toBe(409);
    expect(await rows(`SELECT station, path_len FROM ticket_stations WHERE ticket_id = 'docs:T-1'`)).toEqual([{ station: 'reviewed', path_len: 6 }]);
    expect(await claimRow(c.claim_id)).toMatchObject({ status: 'active' });
    await never();

    // The merge leg archives the ticket; the archive's sync takes its number and posts it before
    // W1's /end arrives (git first, R-BTN-8).
    git.close('T-1', 'done');
    git.add('T-2', { depends_at: [{ ticket: 'T-1', at: ['merged'] }, { ticket: 'T-1', reached: ['merged'] }] });
    expect(await git.post()).toMatchObject({ status: 200, stale_released: 0 });
    await never();
    // The earlier closure does not confirm the end. The next accepted read sees it absent.
    expect((await endClaim('vm-a', w1.secret, c.claim_id, { end_reason: 'done', reached: 'merged' })).status).toBe(200);
    expect(await claimRow(c.claim_id)).toMatchObject({ status: 'completed', end_reason: 'done', confirmed_at: null });
    expect(await recommended(w2.id)).toEqual(['docs:T-2']);
    expect(await git.refresh()).toMatchObject({ confirmed: 1 });
    expect((await claimRow(c.claim_id)).confirmed_at).toBe(t);
    expect(await recommended(w2.id)).toEqual(['docs:T-2']);
    expect(await rows(`SELECT kind FROM events WHERE claim_id = ? AND kind = 'advanced'`, c.claim_id)).toHaveLength(7);

    // The archive preceded /end, but if the ticket returns it is already at Baton's end.
    const position = () => rows(`SELECT station, path, next_leg FROM ticket_stations WHERE ticket_id = 'docs:T-1'`);
    const path = [...run[6][1]!, ['review', 'reviewed'], ['merge', 'merged']].map(([leg, reached]) => ({ leg, reached }));
    const merged = [{ station: 'merged', path: JSON.stringify(path), next_leg: null }];
    expect(await position()).toEqual(merged);
    git.add('T-1'); // The repost implies filed, not merged.
    expect(await git.post({ closed: [] })).toMatchObject({ status: 200 });
    expect(await position()).toEqual(merged);
    expect(await recommended(w2.id)).toEqual(['docs:T-2']);
  });

  it('a closure reported before the claim’s latest advance does not confirm a later done: only a newer one does', async () => {
    const w1 = await register('vm-a');
    const { json: c } = await claimItem('vm-a', w1.secret);
    await advance('vm-a', w1.secret, c.claim_id, { leg: 'implement' });
    // A snapshot reports T-1 closed (someone archived it); W1 then advances anyway and ends done.
    git.close('T-1', 'done');
    await git.post();
    await rows(`UPDATE claims SET claim_observation = (SELECT last_handed_out FROM board_head WHERE repository_id = 'docs') WHERE id = ?`, c.claim_id);
    await endClaim('vm-a', w1.secret, c.claim_id, { end_reason: 'done', reached: 'pr-open' });
    expect((await claimRow(c.claim_id)).confirmed_at).toBeNull();
    // The next snapshot, observed after the end, has the ticket absent: that confirms it.
    expect(await git.refresh()).toMatchObject({ confirmed: 1 });
  });
  it('a posted end station is not evidence, even in a reading after the end', async () => {
    const loop: [string, string][] = [['implement', 'pr-open'], ['review', 'reviewed']];
    await seedPosition('docs:T-1', placed('reviewed', loop, [['merge', 'ready']]));
    git.place('T-1', placed('reviewed', loop, [['merge', 'ready']]));
    await git.refresh();
    const w1 = await register('vm-a');
    const { json: c } = await claimItem('vm-a', w1.secret);
    expect((await advance('vm-a', w1.secret, c.claim_id, { leg: 'merge' })).status).toBe(200);
    const older = (await observe()).json.observation;
    const sha = 'a'.repeat(40);
    expect((await endClaim('vm-a', w1.secret, c.claim_id, { end_reason: 'done', reached: 'merged', ended_at_sha: sha })).status).toBe(200);
    const position = () => rows(`SELECT station, path_len, next_leg FROM ticket_stations WHERE ticket_id = 'docs:T-1'`);
    const merged = [{ station: 'merged', path_len: 3, next_leg: null }];
    expect(await position()).toEqual(merged);
    git.place('T-1', placed('merged', [...loop, ['merge', 'merged']], []));
    expect(await git.refresh({ observation: older, ...evidenceFound(c.claim_id, sha) })).toMatchObject({ status: 200, confirmed: 0 });
    expect(await git.refresh()).toMatchObject({ status: 200, confirmed: 0 });
    expect((await claimRow(c.claim_id)).confirmed_at).toBeNull();
    git.place('T-1', placed('reviewed', loop, [['merge', 'ready']]));
    expect(await git.refresh(evidenceFound(c.claim_id, sha))).toMatchObject({ status: 200, confirmed: 1 });
    expect(await position()).toEqual(merged);
  });

  it('a confirming post cannot extend an ordinary course’s suspended path', async () => {
    const w = await register('vm-a');
    const { json: c } = await claimItem('vm-a', w.secret);
    expect((await advance('vm-a', w.secret, c.claim_id, { leg: 'implement' })).status).toBe(200);
    const sha = 'a'.repeat(40);
    expect((await endClaim('vm-a', w.secret, c.claim_id, {
      end_reason: 'suspended:pr-open', reached: 'pr-open', next: 'review', ended_at_sha: sha,
    })).status).toBe(200);
    const position = () => rows(`SELECT station, path, next_leg FROM ticket_stations WHERE ticket_id = 'docs:T-1'`);
    const arrival = [{ station: 'pr-open', path: JSON.stringify([{ leg: 'implement', reached: 'pr-open' }]), next_leg: 'review' }];
    expect(await position()).toEqual(arrival);

    // At the actual station the sync can still update the queued leg's readiness.
    git.place('T-1', placed('pr-open', [['implement', 'pr-open']], [['review', 'waiting', 'ci']]));
    expect(await git.refresh()).toMatchObject({ status: 200, confirmed: 0 });
    expect(await position()).toEqual(arrival);
    const readiness = () => rows(`SELECT leg, state, waiting_on FROM ticket_next_legs WHERE ticket_id = 'docs:T-1'`);
    expect(await readiness()).toEqual([{ leg: 'review', state: 'waiting', waiting_on: 'ci' }]);

    // Git posts a valid extension, but it does not belong to this end.
    git.place('T-1', placed('reviewed', [['implement', 'pr-open'], ['review', 'reviewed']], [['merge', 'ready']]));
    expect(await git.refresh(evidenceFound(c.claim_id, sha))).toMatchObject({ status: 200, confirmed: 1 });
    expect(await position()).toEqual(arrival);
    expect(await readiness()).toEqual([{ leg: 'review', state: 'waiting', waiting_on: 'ci' }]);
  });

  it.each([
    { postedLeg: 'merge', fixName: 'fix' },
    { postedLeg: 'old-fix', fixName: 'old-fix' },
    { postedLeg: 'merge', fixName: 'old-fix' },
  ])('confirmation keeps fix queued when the post queues $postedLeg and marks $fixName waiting', async ({ postedLeg, fixName }) => {
    const loop: [string, string][] = [['implement', 'pr-open'], ['review', 'reviewed']];
    git.registry = [course(4, 3, { course: { ...roadmapPr, legs: { ...roadmapPr.legs,
      fix: { ...roadmapPr.legs.fix, renamed_from: 'old-fix' },
    } } })];
    await seedPosition('docs:T-1', placed('pr-open', loop.slice(0, 1), [['review', 'ready']]));
    git.place('T-1', placed('pr-open', loop.slice(0, 1), [['review', 'ready']]));
    expect(await git.post()).toMatchObject({ status: 200 });
    const w = await register('vm-a');
    const { json: c } = await claimItem('vm-a', w.secret);
    expect((await advance('vm-a', w.secret, c.claim_id, { leg: 'review' })).status).toBe(200);
    const sha = 'a'.repeat(40);
    expect((await endClaim('vm-a', w.secret, c.claim_id, {
      end_reason: 'suspended:reviewed', reached: 'reviewed', next: 'fix', ended_at_sha: sha,
    })).status).toBe(200);
    const position = () => rows(`SELECT station, path, next_leg FROM ticket_stations WHERE ticket_id = 'docs:T-1'`);
    const arrival = [{ station: 'reviewed', path: JSON.stringify(placed('reviewed', loop, []).path), next_leg: 'fix' }];
    expect(await position()).toEqual(arrival);

    git.place('T-1', placed('reviewed', loop, [['merge', 'ready'], [fixName, 'waiting', 'ci']], { next_leg: postedLeg }));
    expect(await git.refresh(evidenceFound(c.claim_id, sha))).toMatchObject({ status: 200, confirmed: 1 });
    expect(await position()).toEqual(arrival);
    expect(await rows(`SELECT leg, state, waiting_on FROM ticket_next_legs WHERE ticket_id = 'docs:T-1' ORDER BY leg`))
      .toEqual([{ leg: 'fix', state: 'waiting', waiting_on: 'ci' },
        { leg: 'merge', state: 'ready', waiting_on: null }]);
  });
});

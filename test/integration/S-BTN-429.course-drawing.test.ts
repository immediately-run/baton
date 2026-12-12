// S-BTN-429 (R-BTN-69, R-BTN-50): check tags are display metadata, not transitions.
import { expect, it } from 'vitest';
import chore from '../fixtures/courses/chore/course.json';
import { adminSession, advance, claimItem, course, cutover, endClaim, Git, placed, register, rows, sessionCall, setAdminKeys, setClock } from '../helpers';
import { makeKey } from '../lib/sshKeys';

const T0 = Date.parse('2026-12-08T12:00:00Z');

it.each([false, true])('S-BTN-429: the same path completes with drawn_as hints: %s', async (withHints) => {
  await setClock(T0);
  const file = withHints ? {
    ...chore,
    legs: {
      do: { ...chore.legs.do, drawn_as: 'forward' },
      redo: { ...chore.legs.redo, drawn_as: 'check' },
      verify: { ...chore.legs.verify, drawn_as: 'forward' },
    },
  } : chore;
  const git = new Git();
  git.registry = [course(1, 1, { id: 'chore', course: file })];
  git.add('C-1', { course_id: 'chore' }, placed('open', [], [['do', 'ready']]));
  expect((await git.post()).status).toBe(200);
  await cutover();
  const w = await register('vm-a', { courses: [{ repository: 'docs', course: 'chore', version: 1 }] });
  const { status, json: claim } = await claimItem('vm-a', w.secret, { ticket_id: 'docs:C-1' });
  expect(status).toBe(200);
  expect(claim).toMatchObject({ station: 'open', legs: ['do'] });
  expect((await advance('vm-a', w.secret, claim.claim_id, { leg: 'do' })).status).toBe(200);
  for (const leg of ['redo', 'verify']) {
    const result = await advance('vm-a', w.secret, claim.claim_id, { reached: 'done-once', leg });
    expect(result).toMatchObject({ status: 200, json: { station: 'done-once' } });
  }
  expect((await endClaim('vm-a', w.secret, claim.claim_id, { end_reason: 'done', reached: 'checked' })).status).toBe(200);
  expect(await rows('SELECT leg, to_station FROM claim_legs WHERE claim_id = ? ORDER BY rowid', claim.claim_id)).toEqual([
    { leg: 'do', to_station: 'done-once' },
    { leg: 'redo', to_station: 'done-once' },
    { leg: 'verify', to_station: 'checked' },
  ]);
  git.place('C-1', placed('checked', [['do', 'done-once'], ['redo', 'done-once'], ['verify', 'checked']], []));
  expect(await git.post()).toMatchObject({ status: 200, confirmed: 1 });
});

it('S-BTN-429: sync retains the accepted course and names the bad hint', async () => {
  await setClock(T0);
  const git = new Git();
  git.registry = [course(1, 1, { id: 'chore', course: chore })];
  expect((await git.post()).status).toBe(200);

  const bad = { ...chore, legs: { ...chore.legs, verify: { ...chore.legs.verify, drawn_as: 'check' } } };
  git.registry = [course(2, 1, { id: 'chore', course: bad })];
  expect((await git.post()).status).toBe(200);
  const admin = await makeKey('ssh-ed25519', 'admin');
  await setAdminKeys(admin);
  const cookie = await adminSession(admin);
  const res = await sessionCall(cookie, '/v1/repositories/docs/courses/chore?summary=1');
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    course: { version: 1, file: chore },
    refused: { version: 2, reason: expect.stringContaining('legs.verify.drawn_as') },
  });
});

// S-BTN-418's CLI half (R-BTN-372, R-BTN-26; B-328): `baton session claim` in a real checkout,
// with a person's own key. Must hold: the claim checks out the ticket's branch from the claim's
// snapshot and installs the pre-push fence; the holder serves the leg's channel (`status`) and
// renews the lease; the fence lets the person's push to the branch through while they hold the
// claim; when the lease lapses the claim is reaped with no failed attempt, the holder stops at its
// next renewal, and the fence refuses the person's next push. Node only: it runs git and serves a
// Unix socket (the S-BTN-41 pattern).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { call as hostCall } from '#host';
import { GitRepo } from '../lib/gitRepo';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';
import { callChannel } from '../../src/runner/channel';
import { fence, sessionMain, startHolder, type SessionIo } from '../../src/session/main';
import { Git, ORIGIN, SYNC_REPO_PATH, course, cutover, makeApiKey, rows, seedRepositoryOwner, setClock, syncCall, tick } from '../helpers';

const T0 = Date.parse('2026-12-08T12:00:00Z');
const sessionsCourse = { ...roadmapPr, legs: { ...roadmapPr.legs, implement: { ...roadmapPr.legs.implement, sessions: 'allow' } } };

let repo: GitRepo;
let keyFile: string;
let out: string[];
let io: Partial<SessionIo>;

beforeEach(async () => {
  await setClock(T0);
  const owner = await makeApiKey('session owner');
  await seedRepositoryOwner({ repository_id: 'docs', public_key: owner.line, fingerprint: owner.fingerprint, added_by: 'admin:test', added_at: T0 });
  keyFile = join(mkdtempSync(join(tmpdir(), 'baton-418-key-')), 'key');
  writeFileSync(keyFile, `${owner.key}\n`, { mode: 0o600 });
  await cutover();

  // The home: the course (its implement leg admitting session claims) and the leg's instructions.
  repo = new GitRepo('baton-418-', { origin: true });
  repo.write('.baton/baton.json', `${JSON.stringify({ courses: [{ id: 'roadmap-pr', version: 3 }] }, null, 2)}\n`);
  repo.write('.baton/courses/roadmap-pr/course.json', `${JSON.stringify(sessionsCourse, null, 2)}\n`);
  repo.write('.baton/courses/roadmap-pr/legs/implement.md', 'Implement the ticket.\n');
  const sha = repo.commit('the home');
  repo.git('push', '-q', 'origin', 'main');
  const git = new Git();
  git.registry = [course(3, 3, { course: sessionsCourse })];
  git.add('T-1');
  expect((await syncCall('/v1/sync/board', git.body(sha, null))).status).toBe(200);

  out = [];
  io = {
    cwd: repo.dir, env: {}, out: (l) => out.push(l), err: (l) => out.push(l), now: () => T0, cli: 'baton',
    fetch: ((url: string | URL | Request, init?: RequestInit) => hostCall(new Request(url, init))) as typeof fetch,
  };
});

afterEach(() => repo.dispose());

const push = (branch: string, sha: string) => `refs/heads/${branch} ${sha} refs/heads/${branch} ${'0'.repeat(40)}\n`;
const FORGE = `https://github.com/${SYNC_REPO_PATH}.git`;

describe('S-BTN-418 a session claim\'s lease from the CLI', () => {
  it('claims, serves the channel, fences the branch, and refuses the push after a lapse', async () => {
    expect(await sessionMain(['claim', 'docs:T-1', '-i', keyFile, '--url', ORIGIN, '--no-hold'], io)).toBe(0);
    const text = out.join('\n');
    expect(text).toContain('claim ');
    expect(text).toContain('instructions: .baton/courses/roadmap-pr/legs/implement.md');
    expect(text).toContain('Implement the ticket.');
    expect(repo.git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('claude/T-1-session');
    const hook = readFileSync(join(repo.dir, '.git/hooks/pre-push'), 'utf8');
    expect(hook).toContain('session fence');

    const stateDir = join(repo.dir, '.git/baton-session');
    expect(existsSync(join(stateDir, 'fence.json'))).toBe(true);
    const stateFile = join(stateDir, readdirSync(stateDir).find((n) => /^claim-\d+\.json$/.test(n))!);
    const claim = (await rows<{ id: number; status: string; person: string }>('SELECT id, status, person FROM claims'))[0];
    expect(claim.status).toBe('active');

    const holder = await startHolder({ ...io } as SessionIo, stateFile);
    const st = JSON.parse(readFileSync(stateFile, 'utf8')) as { socket: string; branch: string };
    const status = await callChannel(st.socket, { op: 'status' });
    expect(status).toMatchObject({ ok: true, leg: 'implement', station: 'filed' });

    // While the claim is held, the person's push to the ticket's branch passes the fence.
    repo.write('work.txt', 'work\n');
    const head = repo.commit('work');
    expect(await fence(io as SessionIo, ['origin', FORGE], push(st.branch, head))).toBe(0);
    // A branch that maps to no ticket is not the fence's.
    expect(await fence(io as SessionIo, ['origin', FORGE], push('feature/unrelated', head))).toBe(0);

    // The lease lapses (ticks within it first, so no downtime is recovered — R-BTN-9).
    for (const at of [T0 + 300_000, T0 + 600_000, T0 + 899_999]) { await setClock(at); await tick(); }
    await setClock(T0 + 900_000);
    await tick();
    const reaped = (await rows<{ status: string; end_reason: string }>('SELECT status, end_reason FROM claims WHERE id = ?', claim.id))[0];
    expect(reaped).toEqual({ status: 'reaped', end_reason: 'reaped:session' });

    // The holder's next renewal finds the claim ended and stops; the fence refuses the next push.
    await holder.renew();
    await holder.finished;
    expect(existsSync(st.socket)).toBe(false);
    expect(await fence(io as SessionIo, ['origin', FORGE], push(st.branch, head))).toBe(1);
    expect(out.join('\n')).toContain('you hold no live session claim');
  });

  it('status reads the claim and release gives it back', async () => {
    expect(await sessionMain(['claim', 'docs:T-1', '--url', ORIGIN, '--no-hold'],
      { ...io, env: { ...io.env, BATON_KEY_FILE: keyFile } })).toBe(0);
    out.length = 0;
    expect(await sessionMain(['status'], io)).toBe(0);
    expect(out.join('\n')).toMatch(/docs:T-1 claim \d+: active · implement at filed/);
    expect(await sessionMain(['release'], io)).toBe(0);
    const c = (await rows<{ status: string; end_reason: string }>('SELECT status, end_reason FROM claims'))[0];
    expect(c).toEqual({ status: 'released', end_reason: 'released:requested' });
    out.length = 0;
    expect(await sessionMain(['status'], io)).toBe(0);
    expect(out.join('\n')).toContain('no session claims');
  });
});

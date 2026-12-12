// S-BTN-106 a ticket's PRs in other repositories (BATON_SPEC §15 S-BTN-106, R-BTN-74, R-BTN-96,
// R-BTN-131; B-29, B-35): a repository whose ticket names two other repositories in `repos:` — its
// home (docs) gets no PR — syncs against a recorded GitHub. Must hold: the sync reads the home
// and the two repositories the live ticket names, and no other; the ticket is placed from their
// PRs; the run-tests gate, which cannot test PRs outside the home itself, is decided by their own
// CI — green queues the round with nothing asked of the owner (B-255, S-BTN-230); a verdict
// written on one PR moves the whole change to `reviewed`; one PR merged leaves it
// short of `merged`; both merged ends it. Node only: it writes a real repository and runs git.
import { boardCapture } from '../lib/boardCapture';
import { keepLegacyPrPlacement } from '../lib/legacy-pr-course';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { call as hostCall } from '#host';

const proposed = boardCapture(hostCall);
import { initMain, parseSyncArgs, syncMain } from '../../src/defaults/cli';
import { ORIGIN, rows, seedRecordedReview, setClock, syncToken, SYNC_REPO_PATH } from '../helpers';
import { githubFake } from '../githubFake';

const T0 = Date.parse('2026-10-18T12:00:00Z');
let dir: string;
let minutes = 0;
const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
const commit = () => {
  git('add', '-A');
  git('commit', '--allow-empty', '-qm', 'step');
};

/** A recorded GitHub: each repository's PR list, and each read PR's detail. */
let github: Record<string, unknown> = {};
const asked: string[] = [];
const pull = (number: number, merged = false) => ({ number, head: { ref: 'claude/A-1-x', sha: `s${number}`, repo: { id: 17 } }, base: { repo: { id: 17 } }, state: merged ? 'closed' : 'open', merged_at: merged ? '2026-10-18T13:00:00Z' : null });
const detail = (repo: string, number: number, comments: unknown[] = []) => ({
  [`/repos/${repo}/commits/s${number}/check-runs`]: { check_runs: [{ conclusion: 'success' }] },
  [`/repos/${repo}/pulls/${number}/commits`]: [{ sha: `c${number}w`, commit: { message: 'the work', committer: { date: '2026-10-18T11:00:00Z' } } }],
  [`/repos/${repo}/pulls/${number}/reviews`]: [],
  [`/repos/${repo}/issues/${number}/comments`]: comments,
});
const verdictAt = '2026-10-18T12:30:00Z';
const verdict = { user: { login: 'baton' }, author_association: 'MEMBER', body: '<!-- baton:verdict approve -->\nbaton: docs:A-1 review', created_at: verdictAt, updated_at: verdictAt, html_url: 'https://github.com/o/sdk/pull/3#issuecomment-1' };

const sync = async () => {
  setClock(T0 + (minutes += 11) * 60_000);
  const token = await syncToken();
  const args = parseSyncArgs(['--root', dir, '--url', ORIGIN], {});
  await syncMain({ ...args, auth: () => ({ Authorization: `Bearer ${token}` }), transport: proposed.transport, log: () => {} });
};
const at = async () => (await rows<{ station: string; next_leg: string | null }>('SELECT station, next_leg FROM ticket_stations WHERE ticket_id = ?', 'docs:A-1'))[0];

beforeEach(async () => {
  minutes = 0;
  await setClock(T0);
  dir = mkdtempSync(join(tmpdir(), 'baton-s106-'));
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 's106@test'], ['config', 'user.name', 's106'], ['remote', 'add', 'origin', `https://github.com/${SYNC_REPO_PATH}.git`]]) git(...a);
  expect(await initMain(['--own'], { root: dir, log: () => {} })).toBe(0);
  keepLegacyPrPlacement(dir);
  mkdirSync(join(dir, 'tickets'), { recursive: true });
  writeFileSync(join(dir, 'tickets', 'a1.md'), '---\nid: A-1\ntitle: Change the site and the SDK\nrepos: [o/site, o/sdk]\n---\n');
  mkdirSync(join(dir, 'tickets', 'archive'), { recursive: true });
  writeFileSync(join(dir, 'tickets', 'archive', 'b1.md'), '---\nid: B-1\ntitle: Done long ago\nstatus: done\nrepos: [o/old]\n---\n');
  commit();
  process.env.GITHUB_TOKEN = 't';
  asked.length = 0;
  // REST lists, and owned PR details over GraphQL from the same routes (B-517).
  vi.stubGlobal('fetch', (url: string, init?: { body?: string }) => githubFake(github, asked)(url, init));
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.GITHUB_TOKEN;
  rmSync(dir, { recursive: true, force: true });
});

describe('S-BTN-106 a ticket\'s PRs in other repositories', () => {
  it('reads the repositories the live ticket names, places it from their PRs, and reads them together as one change', async () => {
    github = { [ `/repos/${SYNC_REPO_PATH}/pulls?state=all` ]: [], '/repos/o/site/pulls?state=all': [pull(3)], '/repos/o/sdk/pulls?state=all': [pull(3)], ...detail('o/site', 3), ...detail('o/sdk', 3) };
    await sync();
    // The home and the two repositories A-1 names — never the closed ticket's o/old.
    const repoOf = (k: string) => (k.startsWith('graphql ') ? k.split(' ')[1] : k.split('/').slice(2, 4).join('/'));
    expect([...new Set(asked.map(repoOf))].sort()).toEqual([SYNC_REPO_PATH, 'o/sdk', 'o/site']);
    // B-517: each repository's owned PR in one request of the shared detail document.
    expect(asked.filter((k) => k.startsWith('graphql '))).toEqual(['graphql o/site 3', 'graphql o/sdk 3']);
    // B-255 (S-BTN-230): the run-tests gate tests the home repository's PR branch, and A-1's PRs
    // are all elsewhere — so their own CI is the gate: every check green on both heads, the round
    // queues, and the owner is asked nothing.
    expect(await at()).toMatchObject({ station: 'filed', next_leg: 'implement' });
    expect(proposed.station('A-1')).toMatchObject({ station: 'pr-open', next_leg: 'review' });
    expect(proposed.next('A-1')).toEqual([{ leg: 'review', state: 'ready', waiting_on: null }]);
    expect(await rows('SELECT decision_id FROM ticket_decisions WHERE ticket_id = ?', 'docs:A-1')).toEqual([]);

    // The review wrote its verdict line on the SDK's PR alone: the change is reviewed.
    // Its author can push to the SDK (R-BTN-139, B-119): the verdict counts.
    await seedRecordedReview('docs:A-1', verdict.html_url, Date.parse(verdict.created_at));
    github = { ...github, ...detail('o/sdk', 3, [verdict]), '/repos/o/sdk/collaborators/baton/permission': { permission: 'write' } };
    await sync();
    expect(proposed.station('A-1')).toMatchObject({ station: 'reviewed', next_leg: 'merge' });

    // The site's PR merged, the SDK's open: not yet merged.
    github = { ...github, '/repos/o/site/pulls?state=all': [pull(3, true)] };
    await sync();
    expect(proposed.station('A-1')).toMatchObject({ station: 'reviewed', next_leg: 'merge' });

    // Both merged: the change is merged, the end station.
    github = { ...github, '/repos/o/sdk/pulls?state=all': [pull(3, true)] };
    await sync();
    expect(proposed.station('A-1')).toMatchObject({ station: 'merged', next_leg: null });
  }, 120_000);
});

import { afterEach, expect, it, vi } from 'vitest';
import { readMerges, type MergeCursor, type MergeTicket } from '../../src/defaults/merge-reader';
import { mergeLookup } from '../../src/defaults/forges';
import { CODE_REPO, createPrForge, PR_URL } from '../lib/createPrForge';
import { githubFake } from '../githubFake';

const base = '0'.repeat(40);
const landed = '1'.repeat(40);
const branchHead = 'f'.repeat(40);
const webBase = `https://github.com/${CODE_REPO}`;
const ticket: MergeTicket = { id: 'T-1', repos: [], patterns: ['claude/{ticket}-*'], claimPrs: [], claimShas: [] };
let fake: Awaited<ReturnType<typeof createPrForge>> | undefined;
afterEach(async () => { await fake?.close(); fake = undefined; });

async function setup(subject: string, match = true, head = 'claude/T-1-fixture') {
  fake = await createPrForge(branchHead, () => 10_000);
  Object.assign(fake.pr, { state: 'closed', merged_at: '2026-01-01T00:00:00Z', merge_commit_sha: landed });
  fake.pr.head.ref = head;
  fake.routes[`/repos/${CODE_REPO}/commits/${landed}/pulls`] = match ? [fake.pr] : [];
  const fetchFake = githubFake(fake.routes, fake.calls);
  const forge = mergeLookup({ forge: 'github', path: CODE_REPO, webBase }, {
    env: { GH_TOKEN: 'fixture' }, fetchImpl: (url) => fetchFake(String(url)),
  });
  return { path: CODE_REPO, home: CODE_REPO, base: 'main', webBase, forge, cursor: { sha: base }, tickets: [ticket],
    history: { head: () => landed, ancestor: (from: string, to: string) => from === base || from === branchHead && to === landed,
      commits: () => [landed], subject: () => subject }, save: vi.fn(), attest: vi.fn(), rewrite: vi.fn(), log: vi.fn() };
}

it.each([
  ['ordinary merge', 'Merge pull request #7 from acme/branch', true],
  ['squash title', 'Implement work (#7)', false],
  ['edited squash', 'Implement work', false],
])('attests the verified %s once', async (_name, message, report) => {
  const input = await setup(message);
  if (report) input.tickets = [{ ...ticket, claimPrs: [PR_URL], claimShas: [branchHead] }];
  await readMerges(input);
  expect(input.attest).toHaveBeenCalledExactlyOnceWith(input.tickets[0], PR_URL);
  expect(input.save).toHaveBeenLastCalledWith({ sha: landed });
});

it('S-BTN-468: a rebase association does not establish an earlier landing, but its exact tip does', async () => {
  const input = await setup('Rebased work');
  const earlier = '2'.repeat(40);
  fake!.routes[`/repos/${CODE_REPO}/commits/${earlier}/pulls`] = [fake!.pr];
  await readMerges({ ...input, history: { ...input.history, commits: () => [earlier, landed] } });
  expect(input.log).toHaveBeenCalledWith(expect.stringContaining(`${earlier}: #7 did not verify`));
  expect(input.attest).toHaveBeenCalledExactlyOnceWith(ticket, PR_URL);
  expect(input.save.mock.calls).toEqual([[{ sha: earlier }], [{ sha: landed }]]);
});

it.each([
  ['filing PR', 'Merge pull request #7 from acme/branch', true, 'baton-ticket/T-1'],
  ['unassociated commit', 'Unassociated commit', false, 'claude/T-1-fixture'],
  ['forged message', 'Unassociated commit (#7)', true, 'claude/T-1-fixture'],
  ['wrong base', 'Unassociated commit (#7)', true, 'claude/T-1-fixture'],
])('attests nothing for a %s', async (name, message, match, branch) => {
  const input = await setup(message, match, branch);
  if (name === 'forged message') fake!.pr.merge_commit_sha = base;
  if (name === 'wrong base') fake!.pr.base.ref = 'not-main';
  await readMerges(input);
  expect(input.attest).not.toHaveBeenCalled();
  expect(input.save).toHaveBeenLastCalledWith({ sha: landed });
});

it('drains three landings on restart and retries the interrupted commit before advancing', async () => {
  const input = await setup('');
  const commits = ['1', '2', '3'].map((n) => n.repeat(40));
  const pr = fake!.pr;
  commits.forEach((sha, i) => {
    const data = { ...pr, number: 7 + i, merge_commit_sha: sha };
    fake!.routes[`/repos/${CODE_REPO}/pulls/${7 + i}`] = data;
    fake!.routes[`/repos/${CODE_REPO}/commits/${sha}/pulls`] = [data];
  });
  let cursor: MergeCursor = { sha: base };
  const received = new Set<string>();
  let fail = true;
  const poll = () => readMerges({ ...input, cursor, save: (c) => { cursor = c; },
    history: { ...input.history, head: () => commits[2], ancestor: () => true,
      commits: (from) => commits.slice(commits.indexOf(from) + 1) },
    async attest(_ticket, ref) {
      received.add(ref);
      if (fail && ref.endsWith('/8')) throw new Error('lost response');
    },
  });
  await expect(poll()).rejects.toThrow('lost response');
  expect(cursor.sha).toBe(commits[0]);
  fail = false;
  await poll();
  await poll();
  expect(cursor.sha).toBe(commits[2]);
  expect([...received]).toEqual([PR_URL, `${webBase}/pull/8`, `${webBase}/pull/9`]);
});

it('latches a rewrite even if the old history returns before the next poll', async () => {
  const input = await setup('');
  const saved = { sha: base, rewrittenTo: landed };
  await readMerges({ ...input, history: { ...input.history, ancestor: () => false } });
  expect(input.save).toHaveBeenCalledExactlyOnceWith(saved);
  await readMerges({ ...input, cursor: saved });
  expect(input.rewrite).toHaveBeenCalledTimes(2);
  expect(input.attest).not.toHaveBeenCalled();
});

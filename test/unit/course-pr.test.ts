// course-pr.test.ts — the `pr` course's default station function (BATON_SPEC §2f R-BTN-74;
// R3-1249): every station from recorded PR facts — a merged PR before and after the file says
// done, two PRs, a closed unmerged PR, a red check, a head with no checks, a comment-only
// review with and without a verdict line, one identity authoring and reviewing — and the
// three-fix limit. Pure and host-neutral.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { CREATE_PR_CAPABILITY_TYPES, CREATE_PR_COURSE, REVIEW_PR_COURSE, branchMatches, matchPatterns, prRefs, stationsPr, stationsReviewPr, ticketOwns, type BatonRecord, type PrFact } from '../../src/defaults/course-pr';
import type { BranchCommit, RecordedLeg } from '../../src/defaults/pr-markers';
import { parseCapabilityTypes } from '../../src/core/capabilityTypes';
import { validateCourse } from '../../src/core/course';
import { legNeedsOf } from '../../src/core/graph';
import { dependencyGitState, deliveredDetail, findDelivered, mappedHomePr, ticketRepositories, verifyDelivered, verifyNoDependencyWork, verifyPrOpen, verifyPrsMerged, type PrExec } from '../../src/defaults/pr-verify';
import type { SourceTicket as PostedTicket } from '../../src/defaults/tickets-markdown';

const T0 = 1_000_000;
const ticket = (id: string, over: Partial<PostedTicket> = {}): PostedTicket => ({ id, course_id: 'pr', path: `tickets/${id}.md`, title: id, requires: [], operator_only: false, expedite: false, depends_on: [], blocked_by: [], repos: [], rank: null, ...over });
const pr = (over: Partial<PrFact> & { number: number }): PrFact => ({ head: `claude/A-${over.number}`, state: 'open', pushedAt: T0 - 1000, checks: ['success'], reviews: [], ...over });
const verdictRef = (at: number) => `https://github.com/o/home/pull/1#issuecomment-${at}`;
const reviewRun = (review: PrFact['reviews'][number]): RecordedLeg => ({ ticket: 'A', leg: 'review', claim_nonce: 'review-claim', evidence: verdictRef(review.submittedAt) });
const run = (tickets: PostedTicket[], facts: PrFact[], closed = new Set<string>(), more: { done?: Set<string>; branchPatterns?: string[]; repository?: string } = {}) =>
  stationsPr({ tickets, facts, closed, graph: { legs: { review: { max_runs: 4 } } }, ...more }).stations;

it('S-BTN-309 / B-442: dependency waits require a complete ref and PR check of mapped repositories', async () => {
  const ask = { checkout: '/test', ticket: { id: 'B-166' }, repositories: ['org/sibling'],
    prRefs: ['https://github.com/org/sibling/pull/42'], branchPatterns: ['work/{ticket}-*'] };
  const sha = 'a'.repeat(40);
  let branch = '';
  let branchReadFails = false;
  let explicit: unknown = { number: 42, state: 'closed', head: { ref: 'deleted', sha }, base: { ref: 'main' } };
  const read: PrExec = (cmd, args) => {
    if (cmd === 'gh') {
      if (args.at(-1) === 'repos/org/sibling/pulls/42') return JSON.stringify(explicit);
      expect(args.at(-1)).toMatch(/pulls\?state=all&sort=updated&direction=desc/);
      return '[]';
    }
    if (args[0] === 'ls-remote' && args.at(-1)?.endsWith('sibling.git')) {
      if (branchReadFails) throw Object.assign(new Error('git failed'), { status: 128, stderr: 'fatal: connection reset' });
      return branch;
    }
    if (args[0] === 'remote') return args.length === 1 ? 'origin' : 'https://github.com/org/home.git';
    return args[0] === 'rev-parse' ? sha : '';
  };
  const before = dependencyGitState(ask.checkout, read);
  const check = (prRefs?: string[]) => verifyNoDependencyWork({ ...ask, prRefs }, before, T0, read);
  await expect(check()).resolves.toBeUndefined();
  branch = `${sha}\trefs/heads/work/B-166-wip`;
  await expect(check()).rejects.toThrow('mapped remote work branch exists in org/sibling');
  branch = '';
  await expect(check(ask.prRefs)).rejects.toThrow('mapped PR exists in org/sibling');
  explicit = { message: 'unreadable' };
  await expect(check(ask.prRefs)).rejects.toThrow('could not read PRs in org/sibling');
  branchReadFails = true;
  await expect(check()).rejects.toMatchObject({
    type: 'error.transient',
    message: 'cannot accept dependency verdict: could not read branches in org/sibling: exit 128: fatal: connection reset',
  });
});

it('S-BTN-309 / B-442: dependency waits ignore large unrelated history but need a complete recent PR reading', async () => {
  const ask = { checkout: '/test', ticket: { id: 'B-166' }, branchPatterns: ['work/{ticket}-*'] };
  const sha = 'a'.repeat(40);
  const pages: number[] = [];
  let mapped = false;
  let allRecent = false;
  const read: PrExec = (cmd, args) => {
    if (cmd === 'gh') {
      const url = new URL(args.at(-1)!, 'https://api.github.com/');
      expect(url.searchParams.get('state')).toBe('all');
      expect(url.searchParams.get('sort')).toBe('updated');
      expect(url.searchParams.get('direction')).toBe('desc');
      const page = Number(url.searchParams.get('page'));
      pages.push(page);
      const first = (page - 1) * 100;
      // 5,200 closed PRs: the previous all-history scan exceeded the 50-page budget.
      return JSON.stringify(Array.from({ length: Math.min(100, 5200 - first) }, (_, i) => {
        const index = first + i;
        const head = mapped && index === 100 ? 'work/B-166-deleted' : 'unrelated';
        return { number: index + 1, state: 'closed', head: { ref: head, sha, repo: { id: 1 } }, base: { repo: { id: 1 } },
          updated_at: new Date(allRecent || index <= 100 ? T0 : T0 - 120_000).toISOString() };
      }));
    }
    if (args[0] === 'remote') return args.length === 1 ? 'origin' : 'https://github.com/org/home.git';
    return args[0] === 'rev-parse' ? sha : '';
  };
  const before = dependencyGitState(ask.checkout, read);
  const check = () => verifyNoDependencyWork(ask, before, T0, read);
  await expect(check()).resolves.toBeUndefined();
  expect(pages).toEqual([1, 2]);
  mapped = true;
  await expect(check()).rejects.toMatchObject({ type: 'error.contract-output', message: expect.stringContaining('mapped PR exists in org/home') });
  mapped = false;
  allRecent = true;
  await expect(check()).rejects.toMatchObject({ type: 'error.transient', message: expect.stringContaining('GitHub exceeded the bounded PR list') });
});

it('B-580: a dependency verdict reads a forge list whose update order is not strict', async () => {
  // GitHub's sort=updated and the updated_at it answers disagree by minutes; such a list is read.
  const ask = { checkout: '/test', ticket: { id: 'B-166' } };
  const sha = 'a'.repeat(40);
  const at = (ms: number) => new Date(ms).toISOString();
  const read: PrExec = (cmd, args) => {
    if (cmd === 'gh') return JSON.stringify([
      { number: 829, state: 'closed', head: { ref: 'unrelated', sha, repo: { id: 1 } }, base: { repo: { id: 1 } }, updated_at: at(T0 - 30_000) },
      { number: 830, state: 'closed', head: { ref: 'unrelated', sha, repo: { id: 1 } }, base: { repo: { id: 1 } }, updated_at: at(T0 + 120_000) },
      { number: 813, state: 'closed', head: { ref: 'unrelated', sha, repo: { id: 1 } }, base: { repo: { id: 1 } }, updated_at: at(T0 - 600_000) },
    ]);
    if (args[0] === 'remote') return args.length === 1 ? 'origin' : 'https://github.com/org/home.git';
    return args[0] === 'rev-parse' ? sha : '';
  };
  await expect(verifyNoDependencyWork(ask, dependencyGitState(ask.checkout, read), T0, read)).resolves.toBeUndefined();
});

it('S-BTN-309 / B-421: a reserved ticket-only proposal does not prevent dependency suspension', async () => {
  const ask = { checkout: '/test', ticket: { id: 'B-166' } };
  const head = 'baton-ticket/depends-B-166-10000000-0000-4000-8000-000000000001';
  const sha = 'a'.repeat(40);
  const read: PrExec = (cmd, args) => {
    if (cmd === 'gh') return JSON.stringify([{ number: 42, state: 'open', head: { ref: head, sha, repo: { id: 1 } },
      base: { repo: { id: 1 } }, updated_at: new Date(T0).toISOString() }]);
    if (args[0] === 'ls-remote') return `${sha}\trefs/heads/${head}`;
    if (args[0] === 'remote') return args.length === 1 ? 'origin' : 'https://github.com/org/home.git';
    return args[0] === 'rev-parse' ? sha : '';
  };
  await expect(verifyNoDependencyWork(ask, dependencyGitState(ask.checkout, read), T0, read)).resolves.toBeUndefined();
  expect(run([ticket('B-166')], [pr({ number: 42, head })])['B-166']).toMatchObject({ station: 'filed', next_leg: 'implement' });
});

it('S-BTN-64: the shipped course leaves models to the executor, and its agent legs need a class of one', () => {
  expect(validateCourse(CREATE_PR_COURSE)).toEqual([]);
  // B-551 stage 1: the course's own declaration is the one `repo init` seeds into the arena, so
  // it is accepted beside it.
  expect(CREATE_PR_COURSE.capability_types).toEqual(CREATE_PR_CAPABILITY_TYPES);
  expect(validateCourse(CREATE_PR_COURSE, parseCapabilityTypes(CREATE_PR_CAPABILITY_TYPES))).toEqual([]);
  expect(CREATE_PR_COURSE.capability_types.inference).toMatchObject({ values: '^[a-z][a-z0-9-]{0,31}$', from: 'executor' });
  const needs = Object.fromEntries(Object.entries(legNeedsOf(CREATE_PR_COURSE))
    .map(([leg, capabilities]) => [leg, capabilities.filter((cap) => !cap.startsWith('runner:'))]));
  expect(Object.fromEntries(Object.entries(needs).filter(([, n]) => n.length))).toEqual({
    implement: ['inference:codegen-implement'], fix: ['inference:codegen-implement'], merge: ['inference:codegen-implement'],
    review: ['inference:review'], 'review-resolution': ['inference:review'],
  });
});

describe('no PR, or a closed unmerged one', () => {
  it('no PR is filed; implement waits while a dependency is not closed done, ready after', () => {
    const out = run([ticket('A', { depends_on: ['B'] }), ticket('B')], [], new Set(['B']));
    expect(out.A).toMatchObject({ station: 'filed', next_leg: 'implement', next: [{ leg: 'implement', state: 'ready', waiting_on: null }] });
    const waiting = run([ticket('A', { depends_on: ['B'] }), ticket('B')], []);
    // The queued leg is implement even while it waits (R-BTN-83: the queue is the queued leg).
    expect(waiting.A).toMatchObject({ station: 'filed', next_leg: 'implement', next: [{ leg: 'implement', state: 'waiting', waiting_on: 'dependencies' }] });
  });

  it('a dependency closed withdrawn is not done: implement still waits', () => {
    const out = run([ticket('A', { depends_on: ['B'] })], [], new Set(['B']), { done: new Set() });
    expect(out.A.next[0]).toMatchObject({ state: 'waiting', waiting_on: 'dependencies' });
  });

  it('a closed unmerged PR counts as none; an open child waits implement on children', () => {
    const out = run([ticket('A')], [pr({ number: 1, state: 'closed' })]);
    expect(out.A).toMatchObject({ station: 'filed', next_leg: 'implement' });
    // Listed in the ticket's prs too, a closed PR is none — not a station, not a crash.
    const listed = run([ticket('A', { course: { prs: ['1'] } })], [pr({ number: 1, state: 'closed' })]);
    expect(listed.A).toMatchObject({ station: 'filed', next_leg: 'implement' });
    const blocked = run([ticket('P', { blocked_by: ['K'] }), ticket('K')], []);
    expect(blocked.P.next[0]).toMatchObject({ state: 'waiting', waiting_on: 'children' });
  });
});

describe('an open PR', () => {
  it('pr-open; review waits on ci while checks run, ready when they finish — red counts as finished, and so does none', () => {
    const out = run([ticket('A')], [pr({ number: 1, checks: [null] })]);
    // The queued leg is review while it waits on ci and once it is ready.
    expect(out.A).toMatchObject({ station: 'pr-open', next_leg: 'review', next: [{ leg: 'review', state: 'waiting', waiting_on: 'ci' }] });
    expect(run([ticket('A')], [pr({ number: 1, checks: ['failure'] })]).A.next[0]).toMatchObject({ state: 'ready', waiting_on: null });
    expect(run([ticket('A')], [pr({ number: 1, checks: [] })]).A.next[0]).toMatchObject({ state: 'ready', waiting_on: null });
  });

  it('a verdict from a review state: approving makes merge ready; changes makes fix ready', () => {
    const approved = run([ticket('A')], [pr({ number: 1, reviews: [{ author: 'r', state: 'APPROVED', submittedAt: T0 - 10 }] })]);
    expect(approved.A).toMatchObject({ station: 'reviewed', next_leg: 'merge', next: [{ leg: 'merge', state: 'ready' }] });
    const changes = run([ticket('A')], [pr({ number: 1, reviews: [{ author: 'r', state: 'CHANGES_REQUESTED', submittedAt: T0 - 10 }] })]);
    expect(changes.A).toMatchObject({ station: 'reviewed', next_leg: 'fix', next: [{ leg: 'fix', state: 'ready' }] });
  });

  it('a comment-only review with a verdict line counts; without one it changes nothing', () => {
    const verdict = run([ticket('A')], [pr({ number: 1, reviews: [{ author: 'me', state: 'COMMENTED', submittedAt: T0 - 10, body: '<!-- baton:verdict approve -->\nlooks good' }] })]);
    expect(verdict.A).toMatchObject({ station: 'reviewed', next_leg: 'merge' });
    const changes = run([ticket('A')], [pr({ number: 1, reviews: [{ author: 'me', state: 'COMMENTED', submittedAt: T0 - 10, body: '<!-- baton:verdict changes -->\none thing' }] })]);
    expect(changes.A).toMatchObject({ station: 'reviewed', next_leg: 'fix' });
    const plain = run([ticket('A')], [pr({ number: 1, reviews: [{ author: 'me', state: 'COMMENTED', submittedAt: T0 - 10, body: 'just a question' }] })]);
    expect(plain.A).toMatchObject({ station: 'pr-open' });
  });

  it('one identity authoring and reviewing: the marker line carries it (GitHub refuses self-approval)', () => {
    const one = run([ticket('A')], [pr({ number: 1, reviews: [{ author: 'same', state: 'COMMENTED', submittedAt: T0 - 10, body: '<!-- baton:verdict approve -->' }] })]);
    expect(one.A).toMatchObject({ station: 'reviewed', next_leg: 'merge' });
  });

  it('a push after the verdict is fixed: review again, and the path counts the rounds', () => {
    const out = run([ticket('A')], [pr({ number: 1, pushedAt: T0 + 5, reviews: [{ author: 'r', state: 'CHANGES_REQUESTED', submittedAt: T0 - 10 }] })]);
    expect(out.A).toMatchObject({ station: 'fixed', next_leg: 'review', next: [{ leg: 'review', state: 'ready', waiting_on: null }] });
    expect(out.A.path).toEqual([{ leg: 'implement', reached: 'pr-open' }, { leg: 'review', reached: 'reviewed' }, { leg: 'fix', reached: 'fixed' }]);
  });

  it('a push after an approval is fixed too: review again, merge is not offered over unreviewed commits', () => {
    const out = run([ticket('A')], [pr({ number: 1, pushedAt: T0 + 5, reviews: [{ author: 'r', state: 'APPROVED', submittedAt: T0 - 10 }] })]);
    expect(out.A).toMatchObject({ station: 'fixed', next_leg: 'review', next: [{ leg: 'review', state: 'ready' }] });
  });

  it('two reviewers of one head are one review: no push between them is no fix, however many verdicts', () => {
    // Three rounds of two reviewers each asking for changes, with no push at all.
    const reviews = [60, 55, 40, 35, 20, 15].map((d, i) => ({ author: i % 2 ? 'b' : 'a', state: 'CHANGES_REQUESTED' as const, submittedAt: T0 - d }));
    const out = run([ticket('A')], [pr({ number: 1, pushedAt: T0 - 100, pushes: [T0 - 100], reviews })]);
    expect(out.A.path.map((s) => s.leg)).toEqual(['implement', 'review']);
    expect(out.A).toMatchObject({ station: 'reviewed', next_leg: 'fix', next: [{ leg: 'fix', state: 'ready' }] });
    // One push between the rounds is one fix.
    const fixedOnce = run([ticket('A')], [pr({ number: 1, pushedAt: T0 - 30, pushes: [T0 - 100, T0 - 30], reviews })]);
    expect(fixedOnce.A.path.map((s) => s.leg)).toEqual(['implement', 'review', 'fix', 'review']);
  });

  it('the three-fix limit: after three fixes, a fourth changes verdict leaves merge waiting on the owner', () => {
    // Three changes verdicts each followed by a fix push (the head's last push at T0-75), then
    // a fourth review asking for changes again: the fixes are spent, merge needs the owner.
    const reviews = [100, 90, 80, 70].map((d) => ({ author: 'r', state: 'CHANGES_REQUESTED' as const, submittedAt: T0 - d }));
    const out = run([ticket('A')], [pr({ number: 1, pushedAt: T0 - 75, pushes: [T0 - 200, T0 - 95, T0 - 85, T0 - 75], reviews })]);
    expect(out.A).toMatchObject({ station: 'reviewed', next_leg: 'merge', next: [{ leg: 'merge', state: 'waiting', waiting_on: 'owner' }] });
    // The whole timeline: implement, then three review → fix rounds, then the fourth review.
    expect(out.A.path.map((s) => s.leg)).toEqual(['implement', 'review', 'fix', 'review', 'fix', 'review', 'fix', 'review']);
  });
});

describe('a ticket\'s PRs in other repositories (B-29)', () => {
  const home = 'o/docs';
  const sib = (over: Partial<PrFact> & { number: number }) => pr({ repository: 'o/site', ...over });
  const placed = (t: PostedTicket, facts: PrFact[]) => run([t], facts, new Set(), { repository: home }).A;

  it('a PR in a repository the ticket names is its own, by branch or by URL; one in a repository it does not name is not', () => {
    const named = ticket('A', { repos: ['o/site'] });
    expect(placed(named, [sib({ number: 3, head: 'claude/A-x' })])).toMatchObject({ station: 'pr-open' });
    expect(placed(ticket('A', { repos: ['O/Site'], course: { prs: ['https://github.com/o/site/pull/9'] } }), [sib({ number: 9, head: 'feature/x' })])).toMatchObject({ station: 'pr-open' });
    expect(placed(ticket('A'), [sib({ number: 3, head: 'claude/A-x' })])).toMatchObject({ station: 'filed' });
    // A bare prs: number is the home's: never another repository's PR of that number.
    expect(placed(ticket('A', { repos: ['o/site'], course: { prs: ['9'] } }), [sib({ number: 9, head: 'feature/x' })])).toMatchObject({ station: 'filed' });
  });

  it('a home with no PR is placed from the others: a verdict on one moves the change; it is merged when every PR is', () => {
    const t = ticket('A', { repos: ['o/site', 'o/sdk'] });
    const verdict = { author: 'r', state: 'COMMENTED' as const, submittedAt: T0, body: '<!-- baton:verdict approve -->' };
    expect(placed(t, [sib({ number: 3, head: 'claude/A-x' }), pr({ number: 3, head: 'claude/A-x', repository: 'o/sdk', reviews: [verdict] })])).toMatchObject({ station: 'reviewed', next_leg: 'merge' });
    expect(placed(t, [sib({ number: 3, head: 'claude/A-x', state: 'merged', reviews: [verdict] }), pr({ number: 3, head: 'claude/A-x', repository: 'o/sdk' })])).toMatchObject({ station: 'reviewed', next_leg: 'merge' });
    expect(placed(t, [sib({ number: 3, head: 'claude/A-x', state: 'merged', reviews: [verdict] }), pr({ number: 3, head: 'claude/A-x', repository: 'o/sdk', state: 'merged' })])).toMatchObject({ station: 'merged', next: [] });
  });

  it('review-pr finds its PR by repository and number, never by number alone', () => {
    const t = (prs: string[]) => ticket('R', { course_id: 'review-pr', repos: ['o/site'], course: { prs } });
    const review = (prs: string[], facts: PrFact[]) => stationsReviewPr({ tickets: [t(prs)], facts, closed: new Set(), repository: home, graph: REVIEW_PR_COURSE }).stations.R;
    const facts = [pr({ number: 5, head: 'x', repository: home, checks: [null] }), sib({ number: 5, head: 'y' })];
    expect(review(['https://github.com/o/site/pull/5'], facts).next[0]).toMatchObject({ leg: 'review', state: 'ready' }); // the sibling's, checks done
    expect(review(['5'], facts).next[0]).toMatchObject({ leg: 'review', state: 'waiting', waiting_on: 'ci' }); // the home's
    // A repository the ticket does not name is not read for it: the URL finds nothing there,
    // as the adapter, which records that repository's PRs without reviews for this ticket.
    const unnamed = ticket('R', { course_id: 'review-pr', course: { prs: ['https://github.com/o/site/pull/5'] } });
    expect(stationsReviewPr({ tickets: [unnamed], facts, closed: new Set(), repository: home, graph: REVIEW_PR_COURSE }).stations.R.next[0]).toMatchObject({ leg: 'review', state: 'waiting', waiting_on: 'pr' });
    expect(ticketOwns(unnamed, sib({ number: 5, head: 'y' }), matchPatterns(), home)).toBe(false);
  });
});

describe('several PRs, and merged ones', () => {
  it('every PR merged is merged — the end station, before the file says done', () => {
    const out = run([ticket('A')], [pr({ number: 1, state: 'merged' }), pr({ number: 2, state: 'merged' })], new Set());
    expect(out.A).toMatchObject({ station: 'merged', next_leg: null, next: [] });
    // A merged PR's path ends review → merge, so it rests at the end station by edges.
    expect(out.A.path).toEqual([{ leg: 'implement', reached: 'pr-open' }, { leg: 'review', reached: 'reviewed' }, { leg: 'merge', reached: 'merged' }]);
  });

  it('returns R-BTN-74\'s shape: stations by id, no markers, empty course data; closed tickets get no station', () => {
    const out = stationsPr({ tickets: [ticket('A'), ticket('Z')], facts: [], closed: new Set(['Z']) });
    expect(Object.keys(out.stations)).toEqual(['A']);
    expect(out).toMatchObject({ markers: [], course_data: {} });
  });

  it('several PRs are one change: a merged sibling does not end it; a verdict on any of them stands for all (B-29)', () => {
    const out = run([ticket('A')], [
      pr({ number: 1, state: 'merged' }),
      pr({ number: 2, reviews: [{ author: 'r', state: 'CHANGES_REQUESTED', submittedAt: T0 - 10 }] }),
    ]);
    expect(out.A).toMatchObject({ station: 'reviewed', next_leg: 'fix' });
    // close writes one verdict line on one PR: the other open PR does not hold the change at pr-open.
    const one = run([ticket('A')], [pr({ number: 1 }), pr({ number: 2, reviews: [{ author: 'r', state: 'COMMENTED', submittedAt: T0, body: '<!-- baton:verdict approve -->' }] })]);
    expect(one.A).toMatchObject({ station: 'reviewed', next_leg: 'merge' });
    // A push on either PR after the verdict is the change's fix.
    const fixed = run([ticket('A')], [pr({ number: 1, pushes: [T0 - 1000, T0 + 5] }), pr({ number: 2, reviews: [{ author: 'r', state: 'COMMENTED', submittedAt: T0, body: '<!-- baton:verdict changes -->' }] })]);
    expect(fixed.A).toMatchObject({ station: 'fixed', next_leg: 'review' });
    // review waits on ci while any open PR's checks run; a merged PR's checks no longer count.
    expect(run([ticket('A')], [pr({ number: 1 }), pr({ number: 2, checks: [null] })]).A.next[0]).toMatchObject({ leg: 'review', state: 'waiting', waiting_on: 'ci' });
    expect(run([ticket('A')], [pr({ number: 1, state: 'merged', checks: [null] }), pr({ number: 2 })]).A.next[0]).toMatchObject({ leg: 'review', state: 'ready' });
  });

  it("a ticket's own prs list counts, and the branch pattern matches any of its PRs", () => {
    const byList = run([ticket('A', { course: { prs: [9] } })], [pr({ number: 9, head: 'feature/unrelated' })]);
    expect(byList.A).toMatchObject({ station: 'pr-open' });
    const byBranch = run([ticket('A')], [pr({ number: 3, head: 'claude/A-runner' })]);
    expect(byBranch.A).toMatchObject({ station: 'pr-open' });
    const foreign = run([ticket('A')], [pr({ number: 4, head: 'claude/B-runner' })]);
    expect(foreign.A).toMatchObject({ station: 'filed' });
  });

  it("prs: takes numbers and this repository's pull-request URLs, never another repository's", () => {
    // Each entry as its repository and number: a bare number is the home's, a URL names its own (B-29).
    expect(prRefs(['#6', 7, 'https://github.com/o/r/pull/10/files', 'https://github.com/x/y/pull/11', 'junk'], 'o/r')).toEqual([
      { repository: 'o/r', number: '6' }, { repository: 'o/r', number: '7' }, { repository: 'o/r', number: '10' }, { repository: 'x/y', number: '11' },
    ]);
    expect(prRefs(['8'])).toEqual([{ repository: null, number: '8' }]); // the repository unknown: recorded facts
    const byUrl = run([ticket('A', { course: { prs: ['https://github.com/o/r/pull/9'] } })], [pr({ number: 9, head: 'feature/unrelated' })], new Set(), { repository: 'O/R' });
    expect(byUrl.A).toMatchObject({ station: 'pr-open' });
    const foreign = run([ticket('A', { course: { prs: ['https://github.com/x/y/pull/9'] } })], [pr({ number: 9, head: 'feature/unrelated' })], new Set(), { repository: 'o/r' });
    expect(foreign.A).toMatchObject({ station: 'filed' });
  });

  it("the course's current and previous patterns both match; {repository} matches this repository's own branches", () => {
    const patterns = ['work/{ticket}/*', 'claude/{ticket}-*'];
    expect(run([ticket('A')], [pr({ number: 1, head: 'work/A/x' })], new Set(), { branchPatterns: patterns }).A).toMatchObject({ station: 'pr-open' });
    expect(run([ticket('A')], [pr({ number: 2, head: 'claude/A-old' })], new Set(), { branchPatterns: patterns }).A).toMatchObject({ station: 'pr-open' });
    // The default pattern is not consulted once the course names its own.
    expect(run([ticket('A')], [pr({ number: 3, head: 'claude/A-old' })], new Set(), { branchPatterns: ['work/{ticket}/*'] }).A).toMatchObject({ station: 'filed' });
    expect(run([ticket('A')], [pr({ number: 4, head: 'baton/docs/A' })], new Set(), { branchPatterns: ['baton/{repository}/{ticket}'] }).A).toMatchObject({ station: 'pr-open' });
  });
});

describe('branchMatches', () => {
  it('stars match any run, never backtracking twice; {ticket} is substituted before', () => {
    expect(branchMatches('claude/a-*', 'claude/a-runner')).toBe(true);
    expect(branchMatches('claude/a-*', 'claude/b-runner')).toBe(false);
    expect(branchMatches('*', 'anything')).toBe(true);
    expect(branchMatches('claude/*/*', 'claude/a/b')).toBe(true);
    expect(branchMatches('fixed', 'fixed')).toBe(true);
  });
});

// S-BTN-439: the two create-pr gate stations and their recorded evidence.
describe('create-pr: the run-tests gate (B-110)', () => {
  const graph = CREATE_PR_COURSE;
  const sha = (n: number) => n.toString(16).padStart(40, '0');
  /** A content commit: it changes the tree. */
  const work = (n: number, at: number, parent: number | null, message = 'work'): BranchCommit => ({ sha: sha(n), at, parent: parent == null ? null : sha(parent), empty: false, message });
  /** The gate's marker on `tested`: an empty-tree commit whose parent is the tested head. */
  const marker = (n: number, at: number, tested: number, tests: 'green' | 'red', nonce = `n${n}`): BranchCommit => ({
    sha: sha(n), at, parent: sha(tested), empty: true,
    message: `baton: tests ${tests} for A\n\n${tests === 'red' ? 'npm run test exited 1; its last lines:\nFAIL\n\n' : ''}Baton-Tests: ${tests}\nBaton-Tested: ${sha(tested)}\nBaton-Claim: ${nonce}`,
  });
  /** Baton's record of a run-tests leg: the claim's nonce, its advance's evidence sha. */
  const recorded = (n: number, nonce = `n${n}`): RecordedLeg => ({ ticket: 'A', leg: 'run-tests', claim_nonce: nonce, evidence: sha(n) });
  const place = (commits: BranchCommit[], legs: RecordedLeg[], over: Partial<PrFact> = {}, answers: BatonRecord['answers'] = []) => {
    const reviews = (over.reviews ?? []).map((r) => ({ ...r, url: verdictRef(r.submittedAt) }));
    return stationsPr({ tickets: [ticket('A')], facts: [pr({ number: 1, pushes: commits.map((c) => c.at), pushedAt: Math.max(...commits.map((c) => c.at)), commits, ...over, reviews })], closed: new Set(), graph, repository: 'o/home', baton: { legs: [...legs, ...reviews.map(reviewRun)], answers } }).stations.A;
  };
  const head = [work(1, T0 - 1000, null)];

  it('no marker is the open gate: run-tests ready at pr-open — no review round starts on an unproven head', () => {
    expect(place(head, [])).toMatchObject({ station: 'pr-open', next_leg: 'run-tests', next: [{ leg: 'run-tests', state: 'ready', waiting_on: null }] });
    expect(place(head, []).path).toEqual([{ leg: 'implement', reached: 'pr-open' }]);
    // A fact whose adapter read no commits has no marker to count: the gate is open, never stalled.
    expect(stationsPr({ tickets: [ticket('A')], facts: [pr({ number: 1 })], closed: new Set(), graph }).stations.A).toMatchObject({ next_leg: 'run-tests' });
  });

  it('green: the path gains its run-tests step and review queues, ci-waited as today', () => {
    const commits = [...head, marker(2, T0, 1, 'green')];
    expect(place(commits, [recorded(2)], { checks: [null] })).toMatchObject({
      station: 'pr-open', path: [{ leg: 'implement', reached: 'pr-open' }, { leg: 'run-tests', reached: 'pr-open' }],
      next: [{ leg: 'review', state: 'waiting', waiting_on: 'ci' }],
    });
    expect(place(commits, [recorded(2)]).next).toEqual([{ leg: 'review', state: 'ready', waiting_on: null }]);
  });

  it.each(['green', 'red'] as const)('S-BTN-439: owner merge runs a %s gate at adjudicated', (tests) => {
    const commits = [...head, work(2, T0 + 2000, 1), work(3, T0 + 4000, 2)];
    const reviews = [1000, 3000, 4500].map((offset) => ({ author: 'r', state: 'CHANGES_REQUESTED' as const, submittedAt: T0 + offset }));
    const answers = [{ ticket: 'A', decision: 'review-rounds-3', answer: 'merge', answered_at: T0 + 5500 }];
    const before = place(commits, [], { reviews }, answers);
    expect(before).toMatchObject({ station: 'adjudicated', next_leg: 'run-tests' });
    const retested = [...commits, marker(4, T0 + 5000, 3, tests)];
    const record = [{ ...recorded(4), reached: 'adjudicated' }];
    const after = place(retested, record, { reviews }, answers);
    expect(after).toMatchObject({ station: 'adjudicated', next_leg: tests === 'green' ? 'merge' : 'fix',
      path: [...before.path, { leg: 'run-tests', reached: 'adjudicated' }] });
    if (tests === 'red') {
      const fixedCommits = [...retested, work(5, T0 + 5000, 4)];
      const fixed = place(fixedCommits, record, { reviews }, answers);
      expect(fixed).toMatchObject({ station: 'fixed', next_leg: 'adjudicate', decisions: [{ id: 'review-rounds-3-after-gate' }],
        path: [...after.path, { leg: 'fix', reached: 'fixed' }] });
      expect(place(fixedCommits, record, { reviews }, [...answers,
        { ticket: 'A', decision: 'review-rounds-3-after-gate', answer: 'round', answered_at: T0 + 6000 }])).toMatchObject({ station: 'fixed', next_leg: 'review' });
    }
  });

  it('S-BTN-439: red at pr-open routes to fix; fixed queues CI-waited review', () => {
    const red = [...head, marker(2, T0, 1, 'red')];
    expect(place(red, [recorded(2)])).toMatchObject({ station: 'pr-open', next_leg: 'fix' });
    expect(place([...red, work(3, T0 + 10, 2)], [recorded(2)], { checks: [null] })).toMatchObject({
      station: 'fixed', next: [{ leg: 'review', state: 'waiting', waiting_on: 'ci' }],
    });
  });

  it.each(['reviewed-by-hand', 'reconcile'])('S-BTN-380: preserves %s approval across a no-push retest', (leg) => {
    const path = [{ leg: 'implement', reached: 'pr-open' }, { leg, reached: 'reviewed' }];
    const commits = [...head];
    const legs: RecordedLeg[] = [];
    const placeOutside = () => stationsPr({
      tickets: [ticket('A')], closed: new Set(), graph,
      facts: [pr({ number: 1, commits, reviews: [{ author: 'r', state: 'APPROVED', submittedAt: T0 - 100 }] })],
      baton: { legs, outside: { sha: null, observed_at: T0, head_accepted_at: null, runner_pushers: null,
        positions: { A: { station: 'reviewed', changed_at: T0, path } }, verdict_refs: {}, claim_prs: {}, claim_shas: {}, merge_refs: {} } },
    }).stations.A;
    const gate = (n: number, tests: 'red' | 'green') => {
      commits.push(marker(n, T0 + n, n - 1, tests));
      legs.unshift({ ...recorded(n), reached: 'reviewed' });
      path.push({ leg: 'run-tests', reached: 'reviewed' });
    };
    gate(2, 'red');
    expect(placeOutside().next_leg).toBe('fix');
    path.push({ leg: 'fix', reached: 'reviewed' });
    legs.unshift({ ticket: 'A', leg: 'fix', claim_nonce: 'f', from: 'reviewed', reached: 'reviewed', evidence: sha(2) });
    expect(placeOutside().next_leg).toBe('run-tests');
    gate(3, 'green');
    expect(placeOutside().next).toEqual([{ leg: 'merge', state: 'ready', waiting_on: null }]);
    commits.push(work(4, T0 + 4, 3));
    expect(placeOutside().next_leg).toBe('review');
    gate(5, 'green');
    expect(placeOutside().next_leg).toBe('review');
    legs.splice(1, 1);
    expect(placeOutside().next_leg).toBe('review');
  });

  it('S-BTN-439: a recorded decide accept requires a pre-merge gate', () => {
    const accepted = [{ leg: 'implement', reached: 'pr-open' }, { leg: 'review', reached: 'reviewed' }, { leg: 'decide', reached: 'adjudicated' }];
    const placeAccepted = (commits: BranchCommit[], legs: RecordedLeg[], path = accepted) => stationsPr({
      tickets: [ticket('A')], facts: [pr({ number: 1, commits })], closed: new Set(), graph,
      baton: { legs, outside: { sha: null, observed_at: T0, head_accepted_at: null, runner_pushers: null,
        positions: { A: { station: 'adjudicated', changed_at: T0, path } }, verdict_refs: {}, claim_prs: {}, claim_shas: {}, merge_refs: {} } },
    }).stations.A;
    expect(placeAccepted(head, [])).toMatchObject({ station: 'adjudicated', next_leg: 'run-tests' });
    const tested = [...accepted, { leg: 'run-tests', reached: 'adjudicated' }];
    const record = [{ ...recorded(2), reached: 'adjudicated' }];
    expect(placeAccepted([...head, marker(2, T0, 1, 'green')], record, tested)).toMatchObject({ next_leg: 'merge' });
    expect(placeAccepted([...head, marker(2, T0, 1, 'red')], record, tested)).toMatchObject({ next_leg: 'fix' });
  });

  it('a push after a green gate re-opens it, whatever the marker said — read by commit order, never dates (finding 17)', () => {
    expect(place([...head, marker(2, T0, 1, 'green'), work(3, T0 + 5, 2)], [recorded(2)])).toMatchObject({
      station: 'pr-open', next: [{ leg: 'run-tests', state: 'ready', waiting_on: null }],
    });
    // The content commit was made BEFORE the marker (offline, cherry-picked, a clock behind) and
    // pushed after it: the marker tested another head, so the gate is open all the same.
    expect(place([...head, marker(2, T0, 1, 'green'), work(3, T0 - 500, 2)], [recorded(2)]).next).toEqual([{ leg: 'run-tests', state: 'ready', waiting_on: null }]);
  });

  it('a forged marker counts for nothing: trailers any pusher can write are not Baton\'s record (finding 3)', () => {
    // An empty commit claiming green, with no run-tests leg in Baton's record: content, a push —
    // the gate stays open.
    expect(place([...head, marker(2, T0, 1, 'green')], []).next).toEqual([{ leg: 'run-tests', state: 'ready', waiting_on: null }]);
    // A real claim's nonce copied onto a forged commit: the record names that claim's own marker
    // sha, not this one.
    const real = [...head, marker(2, T0, 1, 'red'), work(3, T0 + 10, 2), marker(4, T0 + 20, 3, 'green', 'n2')];
    expect(place(real, [recorded(2)]).next).toEqual([{ leg: 'review', state: 'ready', waiting_on: null }]);
    // A marker naming a head it does not sit on (its parent is another commit) is not one.
    const misplaced: BranchCommit = { ...marker(4, T0 + 20, 3, 'green'), parent: sha(1) };
    expect(place([...head, work(3, T0 + 10, 1), misplaced], [recorded(4)]).next).toEqual([{ leg: 'run-tests', state: 'ready', waiting_on: null }]);
    // The forged marker is posted as no marker either: only recorded evidence is.
    const out = stationsPr({ tickets: [ticket('A')], facts: [pr({ number: 1, commits: [...head, marker(2, T0, 1, 'green')] })], closed: new Set(), graph, baton: { legs: [] } });
    expect(out.markers).toEqual([]);
  });

  it('a content commit carrying the trailers is a push, never a marker (finding 18)', () => {
    // The trailers on a commit that changes the tree: it re-opens the gate the real marker closed.
    const content: BranchCommit = { ...marker(3, T0 + 10, 2, 'green'), empty: false };
    expect(place([...head, marker(2, T0, 1, 'green'), content], [recorded(2), recorded(3)]).next).toEqual([{ leg: 'run-tests', state: 'ready', waiting_on: null }]);
  });

  it('S-BTN-439: gate and fix have thirty runs, without adding review rounds', () => {
    expect(graph.legs['run-tests'].from).toEqual(['pr-open', 'reviewed', 'adjudicated']);
    expect(graph.legs.review.from).toContain('fixed');
    expect(graph.legs['run-tests'].max_runs).toBe(30);
    expect(graph.legs.fix.max_runs).toBe(30);
    expect(graph.legs.review.max_runs).toBe(3);
  });

  it('the gate posts its counted markers — evidence in git, the sync\'s placement input', () => {
    const out = stationsPr({ tickets: [ticket('A')], facts: [pr({ number: 1, commits: [...head, marker(2, T0, 1, 'green')] })], closed: new Set(), graph, baton: { legs: [recorded(2)] } });
    expect(out.markers).toEqual([{ ticket: 'A', leg: 'run-tests', ref: sha(2), claim_nonce: 'n2' }]);
  });

  it('S-BTN-230: a PR outside the home is gated by its own CI, never the owner (B-255); old skip does not waive', () => {
    // The ticket's PR is in a code repository (B-182's plain-git home): the stub tests the home
    // repository's branch, so the forge's checks on the PR's head are its gate.
    const elsewhere = { repository: 'o/code', url: 'https://github.com/o/code/pull/1' };
    const onCode = (checks: (string | null)[], answers: BatonRecord['answers'] = []) => stationsPr({ tickets: [ticket('A', { repos: ['o/code'] })], facts: [pr({ number: 1, commits: head, checks, ...elsewhere })], closed: new Set(), graph, repository: 'o/home', baton: { legs: [], answers } }).stations.A;
    // Green on every check (neutral and skipped judge nothing): the round queues, no decision.
    const green = onCode(['success', 'neutral', 'SKIPPED']);
    expect(green).toMatchObject({ station: 'pr-open', path: [{ leg: 'implement', reached: 'pr-open' }], next: [{ leg: 'review', state: 'ready', waiting_on: null }] });
    expect(green.decisions).toBeUndefined();
    // Any concluded red routes to fix, like a red marker — even with other checks still running.
    for (const red of ['failure', 'cancelled', 'timed_out', 'action_required', 'startup_failure', 'stale']) {
      expect(onCode(['success', red, null]).next).toEqual([{ leg: 'fix', state: 'ready', waiting_on: null }]);
    }
    // Still running, or nothing reported yet (CI registers after the push): the round waits on
    // ci, a short wait — never on the owner.
    expect(onCode(['success', null])).toMatchObject({ next: [{ leg: 'review', state: 'waiting', waiting_on: 'ci' }] });
    expect(onCode([])).toMatchObject({ next: [{ leg: 'review', state: 'waiting', waiting_on: 'ci' }] });
    expect(onCode([]).decisions).toBeUndefined();
    // An old ticket-wide skip cannot waive a sibling repository’s CI.
    expect(onCode(['failure'], [{ ticket: 'A', decision: 'run-tests-unreachable', answer: 'skip' }]).next).toEqual([{ leg: 'fix', state: 'ready', waiting_on: null }]);
    // After fix pushed and its CI went green, the round queues at fixed as at pr-open.
    const reviewed = { checks: ['success'], reviews: [{ author: 'r', state: 'CHANGES_REQUESTED' as const, submittedAt: T0, url: verdictRef(T0) }], pushes: [T0 - 1000, T0 + 10], pushedAt: T0 + 10 };
    expect(stationsPr({ tickets: [ticket('A', { repos: ['o/code'] })], facts: [pr({ number: 1, ...reviewed, ...elsewhere })], closed: new Set(), graph, repository: 'o/home', baton: { legs: reviewed.reviews.map(reviewRun) } }).stations.A)
      .toMatchObject({ station: 'fixed', next: [{ leg: 'review', state: 'ready', waiting_on: null }] });
    // Two PRs in the home repository: the stub tests one branch, so the owner is still asked.
    const two = stationsPr({ tickets: [ticket('A')], facts: [pr({ number: 1, head: 'claude/A-1', commits: head }), pr({ number: 2, head: 'claude/A-2', commits: head })], closed: new Set(), graph, repository: 'o/home', baton: { legs: [] } }).stations.A;
    expect(two.next).toEqual([{ leg: 'run-tests', state: 'ready', waiting_on: null }]);
    expect(two.decisions).toBeUndefined();
  });

  it('S-BTN-230: a home PR beside a sibling PR passes only when the home marker and the sibling CI are both green (B-255)', () => {
    const sib = (checks: (string | null)[]) => pr({ number: 7, head: 'claude/A-7', repository: 'o/code', checks, url: 'https://github.com/o/code/pull/7' });
    const mixed = (homeCommits: BranchCommit[], legs: RecordedLeg[], checks: (string | null)[]) => stationsPr({
      tickets: [ticket('A', { repos: ['o/code'] })],
      facts: [pr({ number: 1, pushes: homeCommits.map((c) => c.at), pushedAt: Math.max(...homeCommits.map((c) => c.at)), commits: homeCommits }), sib(checks)],
      closed: new Set(), graph, repository: 'o/home', baton: { legs },
    }).stations.A;
    const green = [...head, marker(2, T0, 1, 'green')];
    const red = [...head, marker(2, T0, 1, 'red')];
    // Home gate open: the tests run first, unless the sibling's CI is already red.
    expect(mixed(head, [], ['success']).next).toEqual([{ leg: 'run-tests', state: 'ready', waiting_on: null }]);
    expect(mixed(head, [], [null]).next).toEqual([{ leg: 'run-tests', state: 'ready', waiting_on: null }]);
    expect(mixed(head, [], ['failure']).next).toEqual([{ leg: 'fix', state: 'ready', waiting_on: null }]);
    // Home red: fix, whatever the sibling says.
    expect(mixed(red, [recorded(2)], ['success']).next).toEqual([{ leg: 'fix', state: 'ready', waiting_on: null }]);
    // Home green: the sibling's CI decides — red fix, running ci, green review.
    expect(mixed(green, [recorded(2)], ['failure']).next).toEqual([{ leg: 'fix', state: 'ready', waiting_on: null }]);
    expect(mixed(green, [recorded(2)], [null]).next).toEqual([{ leg: 'review', state: 'waiting', waiting_on: 'ci' }]);
    expect(mixed(green, [recorded(2)], []).next).toEqual([{ leg: 'review', state: 'waiting', waiting_on: 'ci' }]);
    const both = mixed(green, [recorded(2)], ['success']);
    expect(both.next).toEqual([{ leg: 'review', state: 'ready', waiting_on: null }]);
    expect(both.decisions).toBeUndefined();
  });

  it('S-BTN-230: retire a stale first gate when only a non-draft sibling PR remains', () => {
    const path = [{ leg: 'implement', reached: 'pr-open' }, { leg: 'reconcile', reached: 'pr-open' }];
    const placeSibling = (checks: (string | null)[], draft = false) => stationsPr({
      tickets: [ticket('A', { repos: ['o/code'] })], closed: new Set(), graph, repository: 'o/home',
      facts: [pr({ number: 7, repository: 'o/code', checks, draft, url: 'https://github.com/o/code/pull/7' })],
      baton: { outside: { sha: null, observed_at: T0, head_accepted_at: null, runner_pushers: null,
        positions: { A: { station: 'pr-open', changed_at: T0, path, next_leg: 'run-tests' } },
        verdict_refs: {}, claim_prs: {}, claim_shas: {}, merge_refs: {} } },
    }).stations.A;
    const stale = { leg: 'run-tests', state: 'waiting', waiting_on: 'exhausted' };
    expect(placeSibling(['success']).next).toEqual([{ leg: 'review', state: 'ready', waiting_on: null }, stale]);
    expect(placeSibling([null]).next).toEqual([{ leg: 'review', state: 'waiting', waiting_on: 'ci' }, stale]);
    expect(placeSibling(['failure']).next).toEqual([{ leg: 'fix', state: 'ready', waiting_on: null }, stale]);
    expect(placeSibling(['success'], true).next).toEqual([{ leg: 'run-tests', state: 'ready', waiting_on: null }]);
  });

  it('S-BTN-230: after decide, multiple home PRs wait for pending sibling CI before the next review (B-427)', () => {
    const outside: BatonRecord['outside'] = { sha: null, observed_at: T0, head_accepted_at: null, runner_pushers: null,
      claim_prs: {}, claim_shas: {}, merge_refs: {}, verdict_refs: {}, positions: { A: {
        station: 'fixed', changed_at: T0, path: [{ leg: 'implement', reached: 'pr-open' }, { leg: 'decide', reached: 'fixed' }],
      } } };
    const place = (checks: (string | null)[]) => stationsPr({
      tickets: [ticket('A', { repos: ['o/code'] })], facts: [
        pr({ number: 1 }), pr({ number: 2, head: 'claude/A-2' }),
        pr({ number: 7, head: 'claude/A-7', repository: 'o/code', checks, url: 'https://github.com/o/code/pull/7' }),
      ], closed: new Set(), graph, repository: 'o/home', baton: { legs: [], outside },
    }).stations.A;
    for (const checks of [[], [null]]) {
      expect(place(checks).next).toEqual([{ leg: 'review', state: 'waiting', waiting_on: 'ci' }]);
    }
    expect(place(['success']).next).toEqual([{ leg: 'review', state: 'ready', waiting_on: null }]);
  });

  it('a home PR alone reads exactly as before: its own checks never route to fix (B-255 leaves it be)', () => {
    const commits = [...head, marker(2, T0, 1, 'green')];
    expect(place(commits, [recorded(2)], { checks: ['failure'] }).next).toEqual([{ leg: 'review', state: 'ready', waiting_on: null }]);
    expect(place(commits, [recorded(2)], { checks: [] }).next).toEqual([{ leg: 'review', state: 'ready', waiting_on: null }]);
  });
});

// B-28 (R-BTN-131): `create-pr`, which replaced `pr`, reads its own course file's bounds — review
// three rounds, fix thirty — and hands the third round's blockers to the owner (B-110), who
// answers through Baton, never in git (the owner, 2026-11-03, "Through Baton, not git").
describe('create-pr: three rounds, then the owner', () => {
  const graph = CREATE_PR_COURSE;
  const v = (at: number, verdict: 'approve' | 'changes', author = 'r') => ({ author, state: (verdict === 'approve' ? 'APPROVED' : 'CHANGES_REQUESTED') as 'APPROVED' | 'CHANGES_REQUESTED', submittedAt: at, url: verdictRef(at) });
  const note = (at: number, body: string) => ({ author: 'a', state: 'COMMENTED' as const, submittedAt: at, body });
  const three = [v(T0, 'changes'), v(T0 + 20, 'changes'), v(T0 + 40, 'changes')];
  const pushes = [T0 - 1000, T0 + 10, T0 + 30];
  const place = (reviews: PrFact['reviews'], over: Partial<PrFact> = {}, answers: BatonRecord['answers'] = [], legs = reviews.filter((r) => r.url).map(reviewRun)) =>
    stationsPr({ tickets: [ticket('A')], facts: [pr({ number: 1, pushes, pushedAt: T0 + 30, reviews, url: 'https://github.com/o/home/pull/1', ...over })], closed: new Set(), graph, baton: { answers, legs } }).stations.A;
  const answer = (decision: string, a: string, at = T0 + 50) => [{ ticket: 'A', decision, answer: a, answered_at: at }];

  it('a third round asking for changes queues adjudicate waiting on the owner, the decision naming the question and the PR holding the blockers', () => {
    const at = place(three);
    expect(at).toMatchObject({ station: 'reviewed', next_leg: 'adjudicate', next: [{ leg: 'adjudicate', state: 'waiting', waiting_on: 'owner' }] });
    // The decision the sync posts carries the owner's question to Needs you, links the PR whose
    // rounds hold the blockers, and offers the three answers (finding 7); `round` grants exactly
    // one more review run when Baton accepts it (finding 6, "The answer carries the grant").
    expect(at.decisions).toEqual([{
      id: 'review-rounds-3', leg: 'adjudicate', asks: 'owner', url: 'https://github.com/o/home/pull/1',
      question: '3 failed reviews — manual review or start a 4th round?',
      options: [{ id: 'merge' }, { id: 'owner' }, { id: 'round', grants: { leg: 'review', runs: 1 } }],
    }]);
    expect(at.path.map((s) => s.leg)).toEqual(['implement', 'review', 'fix', 'review', 'fix', 'review']);
    // A second round asking for changes, not yet fixed, still queues the fix.
    expect(place(three.slice(0, 2), { pushes: [T0 - 1000, T0 + 10], pushedAt: T0 + 10 })).toMatchObject({ station: 'reviewed', next_leg: 'fix' });
  });

  it('the owner answers through Baton: merge → gate pending; owner → parked; round → a fourth review round', () => {
    expect(place(three, {}, answer('review-rounds-3', 'merge'))).toMatchObject({
      station: 'adjudicated', next_leg: 'run-tests', next: [{ leg: 'run-tests', state: 'ready', waiting_on: null }],
    });
    expect(place(three, {}, answer('review-rounds-3', 'owner'))).toMatchObject({
      station: 'adjudicated', next: [{ leg: 'merge', state: 'waiting', waiting_on: 'owner' }],
    });
    const round = place(three, {}, answer('review-rounds-3', 'round'));
    expect(round).toMatchObject({ station: 'reviewed', next_leg: 'fix', next: [{ leg: 'fix', state: 'ready', waiting_on: null }] });
    expect(round.decisions).toBeUndefined(); // answered: the decision no longer posts
    const four = place([...three, v(T0 + 70, 'changes')], { pushedAt: T0 + 60, pushes: [...pushes, T0 + 60] }, answer('review-rounds-3', 'round'));
    expect(four.path.map((s) => s.leg)).toEqual(['implement', 'review', 'fix', 'review', 'fix', 'review', 'fix', 'review']);
    expect(four).toMatchObject({ next: [{ leg: 'adjudicate', state: 'waiting', waiting_on: 'owner' }] });
    expect(four.decisions?.[0]).toMatchObject({ id: 'review-rounds-4', question: '4 failed reviews — manual review or start a 5th round?' });
  });

  it('S-BTN-43: counts same-head verdicts once per recorded run, not comments or failures', () => {
    const over = { pushes: [T0 - 1000], pushedAt: T0 - 1000 };
    const runs = three.map(reviewRun);
    const other = v(T0 + 45, 'changes');
    const failed = { ...reviewRun(other), evidence: 'no verdict' };
    expect(place([...three.slice(0, 2), other, three[0]], over, [], [...runs.slice(0, 2), failed]).next_leg).toBe('fix');
    const exhausted = place([...three, other, three[0]], over, [], [...runs, failed, runs[0]]);
    expect(exhausted.path.map((s) => s.leg)).toEqual(['implement', 'review', 'review', 'review']);
    expect(exhausted.decisions?.map((q) => q.id)).toEqual(['review-rounds-3']);
    expect(place([...three, other], over).decisions?.map((q) => q.id)).toEqual(['review-rounds-4']);
  });

  it('S-BTN-43: a replacement PR does not reset spent rounds', () => {
    const graph = { ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs, review: { ...CREATE_PR_COURSE.legs.review, max_runs: 1 } } };
    const refused = pr({ number: 1, head: 'unmapped-old-branch', state: 'closed', pushedAt: T0 - 20, reviews: [three[0]] });
    const replacement = pr({ number: 2, pushedAt: T0 + 10, repository: 'o/code', checks: ['success'] });
    const placed = stationsPr({ tickets: [{ ...ticket('A'), repos: ['o/code'] }], facts: [refused, replacement],
      repository: 'o/home', closed: new Set(), graph, baton: { legs: [reviewRun(three[0])] } }).stations.A;
    expect(placed).toMatchObject({ station: 'fixed', next_leg: 'adjudicate', decisions: [{ id: 'review-rounds-1' }] });
  });

  it('S-BTN-43: a replacement in another repository keeps the round without reading the old repository', () => {
    const graph = { ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs, review: { ...CREATE_PR_COURSE.legs.review, max_runs: 1 } } };
    const replacement = pr({ number: 2, pushedAt: T0 + 10, repository: 'o/new', checks: ['success'] });
    const old = { ...reviewRun(three[0]), evidence: 'https://github.com/o/old/pull/1#issuecomment-1', reached: 'reviewed', finished_at: T0 };
    const place = (leg: RecordedLeg, repos = ['o/new']) => stationsPr({ tickets: [ticket('A', { repos })], facts: [replacement],
      repository: 'o/home', closed: new Set(), graph, baton: { legs: [leg] } }).stations.A;
    expect(place(old)).toMatchObject({ station: 'fixed', next_leg: 'adjudicate', decisions: [{ id: 'review-rounds-1' }] });
    expect(place({ ...old, evidence: 'https://github.com/o/old/pull/1' })).toMatchObject({ station: 'pr-open', next_leg: 'review' });
    expect(place(old, ['o/new', 'o/old'])).toMatchObject({ station: 'pr-open', next_leg: 'review' });
  });

  it.each([[true, 0], [false, 0], [true, 1000], [false, 1000]] as const)(
    'S-BTN-43: replacement pushed before review completion keeps its gate (old verdict readable: %s, push delay: %d)', (readable, pushDelay) => {
      const graph = { ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs, review: { ...CREATE_PR_COURSE.legs.review, max_runs: 1 } } };
      const old = { ...three[0], url: 'https://github.com/o/old/pull/1#issuecomment-1' };
      const refused = pr({ number: 1, repository: 'o/old', state: 'closed', reviews: [old] });
      const replacement = pr({ number: 2, repository: 'o/new', pushedAt: T0 + pushDelay });
      const run = { ...reviewRun(old), evidence: old.url, reached: 'reviewed', finished_at: T0 + (pushDelay ? 2100 : 500) };
      const place = (checks: string[], answers: BatonRecord['answers'] = [], outside?: BatonRecord['outside']) => stationsPr({ tickets: [ticket('A', { repos: ['o/new'] })],
        facts: [...(readable ? [refused] : []), { ...replacement, checks }], repository: 'o/home', closed: new Set(), graph,
        baton: { legs: [run], answers, outside } }).stations.A;
      const red = place(['failure']);
      expect(red).toMatchObject({ station: 'fixed', next_leg: 'fix' });
      expect(red.decisions).toBeUndefined();
      expect(place(['success'])).toMatchObject({ station: 'fixed', next: [{ leg: 'adjudicate', state: 'waiting' }], decisions: [{ id: 'review-rounds-1' }] });
      const grant = answer('review-rounds-1', 'round', T0 + 3000);
      expect(place(['failure'], grant)).toMatchObject({ station: 'fixed', next_leg: 'fix' });
      expect(place([], grant)).toMatchObject({ station: 'fixed', next: [{ leg: 'review', state: 'waiting', waiting_on: 'ci' }] });
      expect(place(['success'], grant)).toMatchObject({ station: 'fixed', next: [{ leg: 'review', state: 'ready' }] });

      const outside: BatonRecord['outside'] = { sha: null, observed_at: T0 + 3000, head_accepted_at: null, runner_pushers: null,
        claim_prs: {}, claim_shas: {}, merge_refs: {}, verdict_refs: {},
        positions: { A: { station: 'reviewed', changed_at: run.finished_at, path: red.path.slice(0, -1) } } };
      const recordedRed = place(['failure'], [], outside);
      expect(recordedRed).toMatchObject({ station: 'reviewed', next_leg: 'fix' });
      expect(recordedRed.decisions).toBeUndefined();
      expect(place(['failure'], grant, outside)).toMatchObject({ station: 'reviewed', next_leg: 'fix' });
    });

  it.each([true, false])('S-BTN-43: same-second active approval wins (old verdict readable: %s)', (readable) => {
    const graph = { ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs, review: { ...CREATE_PR_COURSE.legs.review, max_runs: 2 } } };
    const old = { ...three[0], url: 'https://github.com/o/old/pull/1#issuecomment-1' };
    const approve = { ...v(T0, 'approve'), url: 'https://github.com/o/new/pull/2#issuecomment-2' };
    const refused = pr({ number: 1, repository: 'o/old', state: 'closed', reviews: [old] });
    const replacement = pr({ number: 2, repository: 'o/new', reviews: [approve] });
    const recorded = (review: typeof old, ms: number) => ({ ...reviewRun(review), evidence: review.url, reached: 'reviewed', finished_at: T0 + ms });
    for (const delay of [0, 2000]) {
      const placed = stationsPr({ tickets: [ticket('A', { repos: ['o/new'] })], facts: [...(readable ? [refused] : []), replacement],
        repository: 'o/home', closed: new Set(), graph, baton: { legs: [recorded(approve, delay + 900), recorded(old, delay + (delay ? 100 : 500))] } }).stations.A;
      expect(placed).toMatchObject({ station: 'reviewed', next_leg: 'merge' });
      expect(placed.path.filter((step) => step.leg === 'review')).toHaveLength(2);
    }
  });

  it.each([true, false])('S-BTN-43: a replaced refusal does not revive an older approval (old verdict readable: %s)', (readable) => {
    const graph = { ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs, review: { ...CREATE_PR_COURSE.legs.review, max_runs: 2 } } };
    const approve = { ...v(T0, 'approve'), url: 'https://github.com/o/retained/pull/1#issuecomment-1' };
    const changes = { ...v(T0 + 1000, 'changes'), url: 'https://github.com/o/old/pull/2#issuecomment-2' };
    const retained = pr({ number: 1, repository: 'o/retained', checks: ['success'], reviews: [approve] });
    const refused = pr({ number: 2, repository: 'o/old', state: 'closed', reviews: [changes] });
    const replacement = pr({ number: 3, repository: 'o/new', pushedAt: T0 + 1000 });
    const legs = [changes, approve].map((r) => ({ ...reviewRun(r), evidence: r.url, reached: 'reviewed', finished_at: r.submittedAt + 500 }));
    const outside: BatonRecord['outside'] = { sha: null, observed_at: T0 + 3000, head_accepted_at: null, runner_pushers: null,
      claim_prs: {}, claim_shas: {}, merge_refs: {}, verdict_refs: {}, positions: { A: {
        station: 'reviewed', changed_at: T0 + 1500, path: [{ leg: 'implement', reached: 'pr-open' },
          { leg: 'review', reached: 'reviewed' }, { leg: 'review', reached: 'reviewed' }],
      } } };
    const place = (checks: string[], answers: BatonRecord['answers'] = [], position = true) => stationsPr({
      tickets: [ticket('A', { repos: ['o/retained', 'o/new'] })], facts: [retained, { ...replacement, checks }, ...(readable ? [refused] : [])],
      repository: 'o/home', closed: new Set(), graph, baton: { legs, answers, outside: position ? outside : undefined },
    }).stations.A;
    expect(place(['success'])).toMatchObject({ station: 'reviewed', next: [{ leg: 'adjudicate', state: 'waiting' }], decisions: [{ id: 'review-rounds-2' }] });
    expect(place(['success'], [], false)).toMatchObject({ station: 'fixed', decisions: [{ id: 'review-rounds-2' }] });
    const grant = answer('review-rounds-2', 'round', T0 + 3000);
    const red = place(['failure'], grant);
    expect(red).toMatchObject({ station: 'reviewed', next: [{ leg: 'fix', state: 'ready' }] });
    expect(red.decisions).toBeUndefined();
    expect(place([], grant)).toMatchObject({ next: [{ leg: 'review', state: 'waiting', waiting_on: 'ci' }] });
    expect(place(['success'], grant)).toMatchObject({ next: [{ leg: 'review', state: 'ready' }] });
  });

  it('S-BTN-43: the later recorded verdict wins when forge timestamps tie', () => {
    const approve = v(T0, 'approve');
    const changes = { ...v(T0, 'changes'), url: 'https://github.com/o/code/pull/1#issuecomment-2' };
    const reviews = [approve, changes];
    const runs = reviews.map((r) => ({ ...reviewRun(r), evidence: r.url }));
    const graph = { ...CREATE_PR_COURSE, legs: { ...CREATE_PR_COURSE.legs, review: { ...CREATE_PR_COURSE.legs.review, max_runs: 2 } } };
    const place = (legs: RecordedLeg[]) => stationsPr({ tickets: [ticket('A', { repos: ['o/code'] })],
      facts: [pr({ number: 1, repository: 'o/code', reviews })], repository: 'o/home', closed: new Set(), graph,
      baton: { legs } }).stations.A;
    expect(place([runs[1], runs[0]])).toMatchObject({ station: 'reviewed', next_leg: 'adjudicate', decisions: [{ id: 'review-rounds-2' }] });
    expect(place(runs)).toMatchObject({ station: 'reviewed', next_leg: 'merge' });
  });

  it('a line in git or on the forge is no answer: the comment spelling and an early answer count for nothing (finding 3)', () => {
    // The comment line any pusher can write: still waiting on the owner.
    expect(place([...three, note(T0 + 50, '<!-- baton:adjudicated merge -->\nnothing reproduced')])).toMatchObject({
      station: 'reviewed', next: [{ leg: 'adjudicate', state: 'waiting', waiting_on: 'owner' }],
    });
    // An answer to another round's decision is not this round's.
    expect(place(three, {}, answer('review-rounds-2', 'merge'))).toMatchObject({ station: 'reviewed', next_leg: 'adjudicate' });
    // Before the rounds are spent, an answer changes nothing.
    expect(place(three.slice(0, 2), { pushes: [T0 - 1000, T0 + 10], pushedAt: T0 + 10 }, answer('review-rounds-2', 'merge'))).toMatchObject({ next_leg: 'fix' });
  });

  it('merged after adjudication: the path ends adjudicate, merge', () => {
    const at = place(three, { state: 'merged' }, answer('review-rounds-3', 'merge'));
    expect(at.station).toBe('merged');
    expect(at.path.slice(-2)).toEqual([{ leg: 'adjudicate', reached: 'adjudicated' }, { leg: 'merge', reached: 'merged' }]);
  });

  it('a pr course file (fix three, no adjudicate) keeps the three-fix limit and the owner wait', () => {
    const prGraph = { legs: { review: { max_runs: 4 }, fix: { max_runs: 3 } } };
    const out = stationsPr({ tickets: [ticket('A')], facts: [pr({ number: 1, pushes, pushedAt: T0 + 30, reviews: three })], closed: new Set(), graph: prGraph }).stations.A;
    expect(out).toMatchObject({ next_leg: 'fix' }); // two fixes so far, three allowed
  });
});

// B-28 (R-BTN-131): `review-pr` reviews a PR someone else opened, named in the ticket's `prs:`.
describe('review-pr', () => {
  const t = (prs: string[] = ['5']) => ticket('R', { course_id: 'review-pr', course: { prs } });
  const place = (facts: PrFact[], prs?: string[]) => stationsReviewPr({ tickets: [t(prs)], facts, closed: new Set(), graph: REVIEW_PR_COURSE }).stations.R;
  const fact = (over: Partial<PrFact> = {}) => pr({ number: 5, head: 'someone/feature', ...over });
  const verdict = (at: number, approve: boolean) => ({ author: 'r', state: 'COMMENTED' as const, submittedAt: at, body: `<!-- baton:verdict ${approve ? 'approve' : 'changes'} -->` });

  it('no PR found: requested, review waiting on the pr; found, review ready once checks finish', () => {
    expect(place([], ['9'])).toMatchObject({ station: 'requested', next_leg: 'review', next: [{ leg: 'review', state: 'waiting', waiting_on: 'pr' }] });
    expect(place([fact({ checks: [null] })]).next[0]).toMatchObject({ leg: 'review', state: 'waiting', waiting_on: 'ci' });
    expect(place([fact()])).toMatchObject({ station: 'requested', next_leg: 'review', next: [{ leg: 'review', state: 'ready', waiting_on: null }, { leg: 'conclude', state: 'ready', waiting_on: null }] });
  });

  it('changes requested: the next round waits on the author until a push lands after the verdict', () => {
    const waiting = place([fact({ pushes: [T0 - 1000], reviews: [verdict(T0, false)] })]);
    expect(waiting).toMatchObject({ station: 'changes-requested', path: [{ leg: 'review', reached: 'changes-requested' }], next: [{ leg: 'review', state: 'waiting', waiting_on: 'author' }, { leg: 'conclude', state: 'ready' }] });
    expect(place([fact({ pushes: [T0 - 1000, T0 + 5], reviews: [verdict(T0, false)] })]).next[0]).toMatchObject({ leg: 'review', state: 'ready' });
  });

  it('the first round waits on a dependency not closed done, then on an open child; a later round does not', () => {
    const of = (over: Parameters<typeof ticket>[1], done = new Set<string>(), reviews: PrFact['reviews'] = []) =>
      stationsReviewPr({ tickets: [ticket('R', { course_id: 'review-pr', course: { prs: ['5'] }, ...over })], facts: [fact({ pushes: [T0 + 5], reviews })], closed: done, done, graph: REVIEW_PR_COURSE }).stations.R.next[0];
    expect(of({ depends_on: ['A'] })).toMatchObject({ leg: 'review', state: 'waiting', waiting_on: 'dependencies' });
    expect(of({ depends_on: ['A'] }, new Set(['A']))).toMatchObject({ leg: 'review', state: 'ready' });
    expect(of({ blocked_by: ['C'] })).toMatchObject({ leg: 'review', state: 'waiting', waiting_on: 'children' });
    expect(of({ depends_on: ['A'] }, new Set(), [verdict(T0, false)])).toMatchObject({ leg: 'review', state: 'ready' });
  });

  it('approved is the end; three rounds spent, or the PR merged or closed, offers only conclude; a concluded comment is the other end', () => {
    expect(place([fact({ reviews: [verdict(T0, false), verdict(T0 + 10, true)] })])).toMatchObject({ station: 'approved', next_leg: null, next: [] });
    const spent = place([fact({ pushes: [T0 + 5, T0 + 15, T0 + 25], reviews: [verdict(T0, false), verdict(T0 + 10, false), verdict(T0 + 20, false)] })]);
    const next = [{ leg: 'conclude', state: 'ready', waiting_on: null }, { leg: 'review', state: 'waiting', waiting_on: 'exhausted' }];
    expect(spent).toMatchObject({ station: 'changes-requested', next_leg: 'conclude', next });
    expect(place([fact({ state: 'closed' })])).toMatchObject({ station: 'requested', next_leg: 'conclude', next });
    const done = place([fact({ state: 'merged', reviews: [verdict(T0, false), { author: 'r', state: 'COMMENTED', submittedAt: T0 + 9, body: '<!-- baton:concluded -->\nsummary' }] })]);
    expect(done).toMatchObject({ station: 'concluded', next: [], path: [{ leg: 'review', reached: 'changes-requested' }, { leg: 'conclude', reached: 'concluded' }] });
  });
});

describe('the implement stub\'s PR verification (B-81)', () => {
  const checkout = '/checkout';
  const origin = 'https://github.com/immediately-run/baton.git';
  const HEAD_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const HEAD_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  /** A scripted git: what each query answers; anything not scripted fails, as a real one does. */
  const git = (answers: Record<string, string | Error>): ((args: string[]) => string) => (args) => {
    const answer = answers[args.join(' ')];
    if (answer === undefined) throw new Error(`git ${args.join(' ')}: not scripted`);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  /** A scripted forge: what `gh pr list` answers per repository (`''` the checkout's own; a
   * repository absent fails to read), recording every repository it looked in. */
  const gh = (answers: Record<string, string>): { run: PrExec; repos: (string | null)[] } => {
    const repos: (string | null)[] = [];
    const run: PrExec = (cmd, args) => {
      if (cmd !== 'gh') throw new Error(`unexpected ${cmd} ${args.join(' ')}`);
      const path = /^repos\/(.+)\/pulls\?/.exec(args[1])?.[1];
      const repo = path === '{owner}/{repo}' ? null : path ?? null;
      repos.push(repo);
      const answer = answers[repo ?? ''];
      if (answer === undefined) throw new Error(`gh: cannot read ${repo}`);
      return answer;
    };
    return { run, repos };
  };
  /** The two bound as one PrExec; `over` carries the git answers of the plain case. */
  const bound = (forge: Record<string, string>, answers: Record<string, string | Error> = {}): { run: PrExec; repos: (string | null)[] } => {
    const { run, repos } = gh(forge);
    const plain: Record<string, string | Error> = { 'remote get-url origin': origin, 'branch --show-current': '', ...answers };
    return { run: (cmd, args, cwd) => (cmd === 'gh' ? run(cmd, args, cwd) : git(plain)(args)), repos };
  };
  const ask = (over: Partial<Parameters<typeof verifyPrOpen>[0]> = {}) => ({ checkout, ticket: { id: 'docs:B-81', home: 'docs' }, ...over });
  const pr = (number: number, headRefName: string, headRefOid = HEAD_A): string => JSON.stringify([{ number, head: { ref: headRefName, sha: headRefOid, repo: { id: 1 } }, base: { repo: { id: 1 } } }]);

  it('a matching open PR in the checkout\'s repository passes; the pattern is the course\'s, its {ticket} the bare id', async () => {
    const { run, repos } = bound({ '': pr(7, 'claude/B-81-verify') });
    await expect(verifyPrOpen(ask(), run)).resolves.toBeUndefined();
    expect(repos).toEqual([null]);
  });

  it('S-BTN-106: legacy branch discovery rejects forks and unknown identity, but an explicit PR reference counts', async () => {
    for (const isCrossRepository of [true, undefined]) {
      const { run } = bound({ '': JSON.stringify([{ number: 7, head: { ref: 'claude/B-81-verify', sha: HEAD_A, repo: isCrossRepository ? { id: 2 } : null }, base: { repo: { id: 1 } } }]) });
      await expect(verifyPrOpen(ask(), run)).rejects.toThrow(/no open PR/);
      await expect(verifyPrOpen(ask({ prRefs: ['#7'] }), run)).resolves.toBeUndefined();
    }
  });

  it('a sibling repository\'s PR is the ticket\'s too (B-29): the home may have none', async () => {
    const { run, repos } = bound({ '': '[]', 'immediately-run/site': pr(3, 'claude/B-81-docs') });
    await expect(verifyPrOpen(ask({ repositories: ['immediately-run/site'] }), run)).resolves.toBeUndefined();
    expect(repos).toEqual([null, 'immediately-run/site']);
  });

  it('no matching PR anywhere fails the leg naming the pattern, the ticket and every repository it looked in', async () => {
    const { run } = bound({ '': '[]', 'immediately-run/site': '[]' });
    await expect(verifyPrOpen(ask({ repositories: ['immediately-run/site'] }), run)).rejects.toThrow(
      'no open PR on a branch matching claude/B-81-* for ticket B-81 exists in immediately-run/baton or immediately-run/site',
    );
  });

  it('a repos: entry naming the checkout\'s own repository is the home, read and named once (B-256)', async () => {
    const { run, repos } = bound({ '': '[]' });
    await expect(verifyPrOpen(ask({ repositories: ['immediately-run/baton', 'Immediately-Run/Baton'] }), run)).rejects.toThrow(
      /exists in immediately-run\/baton — open one/,
    );
    expect(repos).toEqual([null]);
  });

  it('a previous branch pattern still matches (R-BTN-51)', async () => {
    const { run } = bound({ '': pr(4, 'glm/B-81-old') });
    await expect(verifyPrOpen(ask({ branchPatterns: ['claude/{ticket}-*', 'glm/{ticket}-*'] }), run)).resolves.toBeUndefined();
  });

  it('a non-matching branch is not the ticket\'s PR', async () => {
    const { run } = bound({ '': pr(5, 'main') });
    await expect(verifyPrOpen(ask(), run)).rejects.toThrow(/no open PR on a branch matching claude\/B-81-\*/);
  });

  it('a forge it cannot read fails the leg naming what it looked for; one read of it is enough (B-29)', async () => {
    // Nothing could be read: the outcome is not verified, whatever the agent said.
    const { run } = bound({}); // every repository's read fails
    await expect(verifyPrOpen(ask({ repositories: ['immediately-run/site'] }), run)).rejects.toThrow(/cannot verify B-81.s PR — no repository the ticket reads could be read: immediately-run\/baton \(gh: cannot read null\); immediately-run\/site \(gh: cannot read immediately-run\/site\)/);
    await expect(verifyPrOpen(ask(), bound({ '': 'not JSON' }).run)).rejects.toThrow(/cannot verify B-81.s PR .* not valid JSON/);
    // The home unreadable, the sibling holding the PR: verified — a ticket's change may sit in any repository it reads.
    const homeDown = bound({ 'immediately-run/site': pr(3, 'claude/B-81-docs') });
    await expect(verifyPrOpen(ask({ repositories: ['immediately-run/site'] }), homeDown.run)).resolves.toBeUndefined();
    // One repository read and empty, one unreadable: the failure names both, never guesses the unread one.
    const { run: partial } = bound({ '': '[]' }); // the sibling's read fails
    await expect(verifyPrOpen(ask({ repositories: ['immediately-run/site'] }), partial)).rejects.toThrow(
      'not all repositories the ticket reads could be read: immediately-run/site (gh: cannot read immediately-run/site)',
    );
  });

  it('the checkout\'s branch feeding the PR is the head the PR shows: equal passes, work the forge lacks fails asking for the push', async () => {
    const forge = { '': pr(7, 'claude/B-81-x') };
    // detached or another branch: nothing to compare, the PR alone decides
    await expect(verifyPrOpen(ask(), bound(forge, { 'branch --show-current': 'main' }).run)).resolves.toBeUndefined();
    await expect(verifyPrOpen(ask(), bound(forge).run)).resolves.toBeUndefined();
    // the checkout at the PR's head
    const at = (headInPr: string | Error) =>
      bound(forge, { 'branch --show-current': 'claude/B-81-x', 'rev-parse HEAD': HEAD_B, [`cat-file -e ${HEAD_A}`]: '', [`merge-base --is-ancestor ${HEAD_B} ${HEAD_A}`]: headInPr }).run;
    await expect(verifyPrOpen(ask(), bound(forge, { 'branch --show-current': 'claude/B-81-x', 'rev-parse HEAD': HEAD_A }).run)).resolves.toBeUndefined();
    // a PR that holds the checkout's work — it moved past it
    await expect(verifyPrOpen(ask(), at(''))).resolves.toBeUndefined();
    // work the forge lacks: ahead of the PR, or diverged from it — the one query cannot tell, and need not
    await expect(verifyPrOpen(ask(), at(Object.assign(new Error('not an ancestor'), { status: 1 })))).rejects.toThrow(`the checkout’s branch claude/B-81-x is at ${HEAD_B.slice(0, 10)}, but its open PR #7 is at ${HEAD_A.slice(0, 10)} — push the branch: the review reads what is pushed`);
    await expect(verifyPrOpen(ask(), at(Object.assign(new Error('git failed'), { status: 128, stderr: 'fatal: bad object' }))))
      .rejects.toMatchObject({ type: 'error.transient', message: 'could not check git ancestry: exit 128: fatal: bad object' });
  });

  it('a PR whose head the checkout never saw is compared against nothing: someone else pushed it', async () => {
    const run = bound({ '': pr(7, 'claude/B-81-x') }, { 'branch --show-current': 'claude/B-81-x', 'rev-parse HEAD': HEAD_B, [`cat-file -e ${HEAD_A}`]: Object.assign(new Error('no such object'), { status: 1 }) }).run;
    await expect(verifyPrOpen(ask(), run)).resolves.toBeUndefined();
  });

  it.each([
    ['branch --show-current', 'could not read the checkout branch to verify the open PR'],
    ['rev-parse HEAD', 'could not read the checkout HEAD to verify the open PR'],
    [`cat-file -e ${HEAD_A}`, 'could not check whether git knows the PR head'],
  ])('S-BTN-375: an open home PR does not pass when git cannot run %s', async (command, refusal) => {
    const { run } = bound({ '': pr(7, 'claude/B-81-x') }, {
      'branch --show-current': 'claude/B-81-x', 'rev-parse HEAD': HEAD_B,
      [command]: Object.assign(new Error('git read timed out'), { code: 'ETIMEDOUT' }),
    });
    await expect(verifyPrOpen(ask(), run)).rejects.toMatchObject({ type: 'error.transient', message: `${refusal}: ETIMEDOUT: git read timed out` });
  });

  it('the repositories a ticket\'s repos: names, resolved as the markdown source resolves them', () => {
    const map = { docs: 'immediately-run/site' };
    expect(ticketRepositories('---\nid: B-81\nrepos:\n  - docs\n  - immediately-run/baton\n---\n', map)).toEqual(['immediately-run/site', 'immediately-run/baton']);
    expect(ticketRepositories('---\nid: B-81\nrepos: [docs]\n---\n', map)).toEqual(['immediately-run/site']);
    expect(ticketRepositories('---\nid: B-81\nrepos: docs\n---\n', map)).toEqual(['immediately-run/site']);
    // a short name the map does not resolve is dropped: the sync fails it when it reads the file
    expect(ticketRepositories('---\nid: B-81\nrepos: [gone]\n---\n', map)).toEqual([]);
    expect(ticketRepositories('---\nid: B-81\n---\n', map)).toEqual([]);
    expect(ticketRepositories(null, map)).toEqual([]);
    expect(ticketRepositories('---\nrepos: [docs]\n---\n')).toEqual([]); // no map, nothing to resolve through
  });
});

// S-BTN-231 (R-BTN-131): the merge stub reads the forge before it reports `merged` — every PR of
// the ticket merged, none open. On 2026-11-23 B-259's merge agent refused PR #357 over red CI and
// exited 0, and the leg reported `merged` with the PR open.
describe('the merge stub\'s merged verification (R-BTN-131)', async () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  const checkout = '/checkout';
  /** A scripted forge: per repository (`''` the checkout's own), what `gh pr list --state open`
   *  and `--state merged` answer; a repository absent fails to read. */
  const forge = (answers: Record<string, { open: unknown[]; merged: unknown[] }>): PrExec => (cmd, args) => {
    if (cmd === 'git') {
      if (args[0] === 'remote') return 'https://github.com/immediately-run/baton.git';
      if (args[0] === 'check-ref-format' || args[0] === 'fetch' || args[0] === 'merge-base') return '';
      if (args[0] === 'rev-parse') return 'c'.repeat(40);
      throw new Error(`git ${args.join(' ')}: not scripted`);
    }
    const endpoint = args.at(-1)!;
    const path = /^repos\/(.+)\/pulls\?/.exec(endpoint)?.[1];
    if (!path) return JSON.stringify({ default_branch: 'main' });
    const repo = path === '{owner}/{repo}' || path === 'immediately-run/baton' ? '' : path;
    const a = answers[repo];
    if (a === undefined) throw new Error(`gh: cannot read ${repo || 'home'}`);
    if (args.includes('--hostname')) return JSON.stringify([...a.open.map((p) => ({ ...(p as object), state: 'open', merged_at: null })), ...a.merged]);
    return JSON.stringify(endpoint.includes('state=open') ? a.open : a.merged);
  };
  const ask = (over: Partial<Parameters<typeof verifyPrsMerged>[0]> = {}) => ({ checkout, ticket: { id: 'baton:B-259', home: 'baton' }, ...over });
  const pr = (number: number, headRefName = 'claude/B-259-export') => ({ number, head: { ref: headRefName, sha: 'a'.repeat(40), repo: { id: 1 } },
    base: { ref: 'main', repo: { id: 1 } }, merged_at: '2026-11-01T00:00:00Z', merge_commit_sha: 'b'.repeat(40) });
  const landed = { number: 357, head: 'a'.repeat(40), merge: 'b'.repeat(40), branch: 'claude/B-259-export', base: 'main',
    origin: 'https://github.com/immediately-run/baton.git',
    target: { forge: 'github' as const, path: 'immediately-run/baton', webBase: 'https://github.com/immediately-run/baton' } };

  it('uses the selected legacy GitLab target and stops on cancellation during a successful read', async () => {
    vi.stubEnv('GITLAB_TOKEN', 'fixture');
    const abort = new AbortController();
    const item = { iid: 357, source_branch: landed.branch, target_branch: 'main', sha: landed.head,
      source_project_id: 17, target_project_id: 17 };
    let cancel = false;
    const reads: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      expect(url).toMatch(/^https:\/\/gitlab\.com\/api\/v4\/projects\/immediately-run%2Fbaton/);
      reads.push(url);
      if (!url.includes('/merge_requests')) return Response.json({ default_branch: 'main' });
      if (url.includes('state=opened')) return Response.json([{ ...item, state: 'opened' }]);
      if (cancel) {
        abort.abort(new Error('released during read'));
        expect(init.signal?.aborted).toBe(true);
      }
      return Response.json([{ ...item, state: 'merged', merge_commit_sha: landed.merge }]);
    });
    const run: PrExec = (cmd, args, dir) => {
      expect(cmd).toBe('git');
      return args[0] === 'remote' ? 'https://gitlab.com/immediately-run/baton.git' : forge({})(cmd, args, dir);
    };
    const selected = await mappedHomePr(ask(), run);
    const delivery = { ...landed, target: selected!.target, origin: 'https://gitlab.com/immediately-run/baton.git', signal: abort.signal };
    await expect(verifyPrsMerged(ask(), run, delivery)).resolves.toEqual(['#357']);
    cancel = true;
    reads.length = 0;
    await expect(verifyPrsMerged(ask(), run, delivery)).rejects.toThrow('released during read');
    expect(reads).toHaveLength(1);
  });

  it('refuses a moved origin and observes a release during the final ancestry read', async () => {
    vi.stubEnv('GH_TOKEN', '').stubEnv('GITHUB_TOKEN', '');
    const abort = new AbortController();
    const run = forge({ '': { open: [], merged: [pr(357)] } });
    const reads = {
      gh: async (args: string[]) => run('gh', args, checkout),
      git: async (args: string[]) => {
        if (args[0] === 'fetch') expect(args.at(-2)).toBe(landed.origin);
        if (args[0] === 'merge-base') {
          await Promise.resolve();
          abort.abort(new Error('released during ancestry'));
        }
        return run('git', args, checkout);
      },
    };
    await expect(verifyPrsMerged(ask(), run, { ...landed, reads, origin: 'different' })).rejects.toThrow('fetch target changed');
    await expect(verifyPrsMerged(ask(), run, { ...landed, reads, origin: landed.origin + ' ' })).rejects.toThrow('fetch target changed');
    await expect(verifyPrsMerged(ask(), run, { ...landed, reads, signal: abort.signal })).rejects.toThrow('released during ancestry');
  });

  it('S-BTN-231: rereads an unchanged open home PR after a push and verifies the exact delivery and siblings', async () => {
    vi.stubEnv('GH_TOKEN', '').stubEnv('GITHUB_TOKEN', '');
    const home = { open: [pr(357)], merged: [] as ReturnType<typeof pr>[] };
    const delays: number[] = [];
    const refresh = async (ms: number) => {
      delays.push(ms);
      home.open = [];
      home.merged = [pr(357)];
    };
    await expect(verifyPrsMerged(ask(), forge({ '': home }), landed, refresh)).resolves.toEqual(['#357']);
    expect(delays).toEqual([2000]);
    home.open = [pr(357)];
    await expect(verifyPrsMerged(ask({ repositories: ['immediately-run/site'] }), forge({
      '': home, 'immediately-run/site': { open: [pr(4)], merged: [] },
    }), landed, refresh)).rejects.toThrow('immediately-run/site#4');
    expect(delays).toEqual([2000, 2000]);
    for (const merged of [[], [pr(358)], [{ ...pr(357), merge_commit_sha: 'd'.repeat(40) }]]) {
      await expect(verifyPrsMerged(ask(), forge({ '': { open: [], merged } }), landed, refresh)).rejects.toThrow('did not confirm');
    }
  });

  it('bounds post-write reads, respects cancellation and never retries a changed head', async () => {
    vi.stubEnv('GH_TOKEN', '').stubEnv('GITHUB_TOKEN', '');
    const delays: number[] = [];
    const pause = async (ms: number) => { delays.push(ms); };
    const stale = forge({ '': { open: [pr(357)], merged: [] } });
    await expect(verifyPrsMerged(ask(), stale, { ...landed, head: 'f'.repeat(40) }, pause)).rejects.toThrow('still open');
    expect(delays).toEqual([]);
    await expect(verifyPrsMerged(ask(), stale, landed, pause)).rejects.toThrow('still reports PR #357 open');
    expect(delays).toEqual([2000, 5000, 10000, 20000]);
    const abort = new AbortController();
    await expect(verifyPrsMerged(ask(), stale, { ...landed, signal: abort.signal },
      async () => abort.abort(new Error('released')))).rejects.toThrow('released');
  });

  it('every matching PR merged and none open passes, naming the merged PRs', async () => {
    await expect(verifyPrsMerged(ask(), forge({ '': { open: [pr(400, 'claude/B-2590-other')], merged: [pr(357), pr(12, 'claude/B-25-x')] } }))).resolves.toEqual(['#357']);
    await expect(verifyPrsMerged(ask({ repositories: ['immediately-run/site'] }), forge({ '': { open: [], merged: [pr(357)] }, 'immediately-run/site': { open: [], merged: [pr(9)] } }))).resolves.toEqual(['#357', 'immediately-run/site#9']);
  });

  it('the agent exited 0 but the PR is still open: the leg fails naming it, never reports merged (B-259)', async () => {
    await expect(verifyPrsMerged(ask(), forge({ '': { open: [pr(357)], merged: [] } }))).rejects.toThrow(
      'the merge agent exited 0, but B-259 has a PR still open — not merged: #357 (claude/B-259-export); the leg reports merged only when every PR of the ticket is');
    // One repository merged and another still open is not merged either (B-29).
    await expect(verifyPrsMerged(ask({ repositories: ['immediately-run/site'] }), forge({ '': { open: [], merged: [pr(357)] }, 'immediately-run/site': { open: [pr(9)], merged: [] } }))).rejects.toThrow(/PR still open — not merged: immediately-run\/site#9 \(claude\/B-259-export\)/);
  });

  it('no merged PR at all, or a forge that does not answer, fails the leg', async () => {
    await expect(verifyPrsMerged(ask(), forge({ '': { open: [], merged: [] } }))).rejects.toThrow(/no merged PR on a branch matching claude\/B-259-\* for ticket B-259 exists in immediately-run\/baton/);
    await expect(verifyPrsMerged(ask({ repositories: ['immediately-run/site'] }), forge({ '': { open: [], merged: [pr(357)] } }))).rejects.toThrow(/cannot verify B-259’s PRs merged — immediately-run\/site \(gh: cannot read immediately-run\/site\) could not be read/);
    await expect(verifyPrsMerged(ask(), () => 'not JSON')).rejects.toThrow(/not valid JSON/);
  });

  it.each([
    ['fetch', 'could not fetch the default branch for #357'],
    ['rev-parse', 'could not read FETCH_HEAD for #357'],
  ])('S-BTN-375: a merged PR does not pass when git cannot run %s', async (command, refusal) => {
    const answer = forge({ '': { open: [], merged: [pr(357)] } });
    const run: PrExec = (cmd, args, cwd) => {
      if (cmd === 'git' && args[0] === command) throw Object.assign(new Error('git failed'), { status: 128, stderr: 'fatal: repository could not be read' });
      return answer(cmd, args, cwd);
    };
    await expect(verifyPrsMerged(ask(), run)).rejects.toMatchObject({ type: 'error.transient', message: `${refusal}: exit 128: fatal: repository could not be read` });
  });
});

// B-257 (S-BTN-232): an implement run that answered `delivered` places the ticket at
// `delivered`, its person leg `confirm` queued — from Baton's record, never from git.
describe('a ticket already delivered (B-257)', () => {
  const graph = CREATE_PR_COURSE as unknown as Parameters<typeof stationsPr>[0]['graph'];
  const SHA = 'a'.repeat(40);
  const leg = (reached: string, l = 'implement', t = 'A', nonce = 'n'): RecordedLeg => ({ ticket: t, leg: l, claim_nonce: nonce, evidence: SHA, reached });
  const place = (legs: RecordedLeg[], facts: PrFact[] = [], g = graph) => stationsPr({ tickets: [ticket('A')], facts, closed: new Set(), graph: g, baton: { legs } }).stations.A;
  const loop = [{ leg: 'implement', reached: 'delivered' }, { leg: 'confirm', reached: 'filed' }];

  it('the newest implement run reached delivered and no PR stands: delivered, confirm queued for the person', () => {
    expect(place([leg('delivered')])).toMatchObject({
      station: 'delivered', path: [{ leg: 'implement', reached: 'delivered' }], next_leg: 'confirm', next: [{ leg: 'confirm', state: 'ready', waiting_on: null }],
    });
    // Another ticket's record, or another leg's, places nothing.
    expect(place([leg('delivered', 'implement', 'B'), leg('delivered', 'fix')])).toMatchObject({ station: 'filed', path: [] });
  });

  it('a person sent it back: each delivered pass rides the path, so it extends the one Baton holds', () => {
    // Newest first: delivered again after one send-back.
    expect(place([leg('delivered', 'implement', 'A', 'n2'), leg('delivered')])).toMatchObject({ station: 'delivered', path: [...loop, { leg: 'implement', reached: 'delivered' }] });
    // Sent back, then an implement run that opened a PR (closed since): filed after the loop.
    expect(place([leg('pr-open', 'implement', 'A', 'n2'), leg('delivered')])).toMatchObject({ station: 'filed', path: loop, next_leg: 'implement' });
    // ...and with its PR open, the PR's own walk after the loop.
    const open = place([leg('pr-open', 'implement', 'A', 'n2'), leg('delivered')], [{ number: 1, head: 'claude/A-1', state: 'open', pushedAt: T0, checks: ['success'], reviews: [] }]);
    expect(open.path.slice(0, 3)).toEqual([...loop, { leg: 'implement', reached: 'pr-open' }]);
  });

  it('a course with no person leg confirm, or a Baton whose record carries no reached, places as before', () => {
    expect(place([leg('delivered')], [], { legs: {} })).toMatchObject({ station: 'filed', path: [] });
    expect(place([{ ticket: 'A', leg: 'implement', claim_nonce: 'n', evidence: SHA }])).toMatchObject({ station: 'filed', path: [] });
  });
});

describe('the delivered answer, read and verified (B-257)', () => {
  const FULL = '8565aa7'.padEnd(40, 'c');
  const OFF = 'deadbee'.padEnd(40, 'd');
  const run = (fetchFails = false): PrExec => (cmd, args) => {
    const line = args.join(' ');
    if (line === 'fetch -q origin +refs/heads/main:refs/remotes/origin/main') {
      if (fetchFails) throw new Error('no route');
      return '';
    }
    if (line === 'rev-parse --verify --quiet 8565aa7^{commit}') return `${FULL}\n`;
    if (line === 'rev-parse --verify --quiet deadbee^{commit}') return `${OFF}\n`;
    if (line === `merge-base --is-ancestor ${FULL} refs/remotes/origin/main`) return '';
    if (line === `merge-base --is-ancestor ${OFF} refs/remotes/origin/main` || line === 'rev-parse --verify --quiet 0000000^{commit}') {
      throw Object.assign(new Error('git answered no'), { status: 1 });
    }
    throw new Error(`${cmd} ${line}: not in the fixture`);
  };

  it('reads the last line that opens with delivered and commits; prose mentioning the word is no answer', () => {
    expect(findDelivered('working…\ndelivered 8565aa7 runner-main.test.ts 47 passed, typecheck clean\n\nsummary after it\n'))
      .toEqual({ shas: ['8565aa7'], evidence: 'runner-main.test.ts 47 passed, typecheck clean', line: 'delivered 8565aa7 runner-main.test.ts 47 passed, typecheck clean' });
    expect(findDelivered('delivered 8565aa7,deadbee,8565aa7 tests green')!.shas).toEqual(['8565aa7', 'deadbee']);
    expect(findDelivered('I delivered the feature in #12\ndelivered the feature\nhttps://github.com/o/r/pull/3')).toBeNull();
    expect(() => findDelivered('delivered 8565aa7')).toThrow('with no evidence');
  });

  it('each commit must be on the default branch as origin has it: one that is not, or unknown, refuses the answer', () => {
    expect(verifyDelivered({ checkout: '/c', shas: ['8565aa7'], branch: 'main' }, run())).toEqual([FULL]);
    expect(() => verifyDelivered({ checkout: '/c', shas: ['8565aa7', 'deadbee'], branch: 'main' }, run())).toThrow('the implement agent answered delivered at deadbee, which is not on main — refused');
    expect(() => verifyDelivered({ checkout: '/c', shas: ['0000000'], branch: 'main' }, run())).toThrow('names no commit this checkout knows');
    expect(() => verifyDelivered({ checkout: '/c', shas: ['8565aa7'], branch: 'main' }, run(true))).toThrow('fetching main from origin failed: no route');
    expect(() => verifyDelivered({ checkout: '/c', shas: ['8565aa7'], branch: '-x' }, run())).toThrow('is no branch name');
  });

  it("the end's detail is §10.4 free text of at most 200 characters", () => {
    expect(deliveredDetail([FULL], 'runner-main.test.ts <47> passed {ok}')).toBe('delivered at 8565aa7ccc: runner-main.test.ts 47 passed ok');
    const long = deliveredDetail([FULL, OFF], 'x'.repeat(400));
    expect(long.length).toBe(200);
    expect(long.endsWith('…')).toBe(true);
    expect(/[<>{}\u0000-\u001f]/.test(deliveredDetail([FULL], 'a\tb<c>'))).toBe(false);
  });
});

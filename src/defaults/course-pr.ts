import { withProtocolNeeds } from './protocol-needs';
import { parsePrUrl, type PrForge } from '../core/forges';
import type { ForgeRegistration } from './forges/types';
// course-pr.ts — the station functions of the standard courses that read PRs (BATON_SPEC §2f
// R-BTN-74, R-BTN-131): `create-pr` (and `pr`, the name it replaced), `review-pr` and
// `create-spec` — where each ticket is, from git and PR facts alone (`create-spec` reads, beside
// them, the markers its own start leg writes: course-markers.ts). Pure over injected facts
// (R-BTN-96's fact adapter gathers them from the forge in the sync command), so the same
// functions serve an ejected `.baton/courses/<id>/sync.mjs` through its default export. Course
// code in the CLI, never core (§2b): it may read what a ticket's opaque `course` fields carry.
import type { PostedDecision, PostedStation } from '../core/board';
import type { SourceTicket } from './tickets-markdown';
import type { Step } from '../core/graph';
import { DEFAULT_CI, contentHeads, defaultRedWait, gateOfBranch, unchangedPreparations, verifiedMarkers, type BranchCommit, type GateMarker, type RecordedLeg } from './pr-markers';
import { blockingCount, FIX_START, FIX_START_SCHEMA, fixQuestionDecision, recordedQuestion, reviewQuestionDecision } from './review-question';
import { DEPENDENCY_OUTPUT, HEAD_QUESTION_SCHEMA, OWNER_QUESTION_SCHEMA, REVIEW_QUESTION_SCHEMA, TICKET_DEPENDENCY_SCHEMA } from '../core/decisionTypes';
import type { ReviewQuestion } from '../core/validate';
import { HOST_FLAKY_SCHEMA } from './host-flaky';

/** One PR as the fact adapter records it (R-BTN-96): GitHub's shape, GitLab's and Gitea's
 * mapped to the same fields. */
export interface PrFact {
  mergeability?: 'conflict' | 'clean';
  number: number;
  /** The head branch's name. */
  head: string;
  /** False when the forge cannot establish identical immutable head and base repository IDs. */
  sameRepository?: boolean;
  /** The immutable head a local commit read must match, where the forge exposes no tree IDs. */
  headOid?: string;
  state: 'open' | 'merged' | 'closed';
  draft?: boolean;
  /** When the head commit was made, epoch ms (its committer date) — a head newer than the
   * verdict is a push after it: `fixed`. Never the PR's `updated_at`, which a comment moves. */
  pushedAt: number;
  /** Every commit's date on the PR, epoch ms, when the adapter has them (GitHub's does); absent,
   * `pushedAt` alone. A fix is a push between a verdict and the next one. */
  pushes?: number[];
  /** The head's checks; a null conclusion is still running. Empty means none: finished. On GitHub
   * a merged or closed PR's list is always empty, because its checks are not read. */
  checks: (string | null)[];
  /** The PR's reviews and its plain comments — a comment is `COMMENTED`, read only for a
   * verdict line (R-BTN-74: "a comment or comment-only review"). */
  reviews: { author: string; state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED'; submittedAt: number; body?: string; url?: string; headSha?: string }[];
  author?: string;
  pusher?: boolean;
  headSha?: string;
  /** Actual ref update from the forge, not a date or author on the commit object. */
  headPush?: { actor: string; at: number; changesWork: boolean };
  base?: string;
  defaultBranch?: string;
  mergeSha?: string;
  mergedAt?: number;
  title?: string;
  body?: string;
  /** The branch's commits, oldest first, when the adapter reads them (B-110, `pr-markers.ts`):
   *  each one's sha, date, first parent, whether it changes no tree, and message — what the
   *  run-tests gate's state is read from (a counted marker is no push; everything else is). The
   *  GitHub adapter reads them from the forge, a plain-git reading from the checkout's own git
   *  (`commitsOf`). Absent, the gate stays open: no marker can be counted. */
  commits?: BranchCommit[];
  /** The PR's web page, when the forge has one — where its rounds' findings are (B-110: the
   *  owner's decision links it). */
  url?: string;
  /** The repository the PR is in, `owner/name` (B-29); absent, the home repository's. */
  repository?: string;
}

/** What a station function returns (R-BTN-74): the stations, the markers it saw and its
 * course's opaque data. The default `pr` course writes no PR markers (no seats or bars), so its
 * `markers` is empty and its `course_data` an empty object. */
export interface StationsResult {
  stations: Record<string, PostedStation>;
  markers: { ticket: string; leg: string; ref: string; claim_nonce: string | null }[];
  course_data: Record<string, unknown>;
}

/** R-BTN-51's default `branch_pattern`. */
export const DEFAULT_BRANCH_PATTERN = 'claude/{ticket}-*';

const DEFAULT_CREATE_PR_REVIEW_ROUNDS = 3;

// B-325 (S-BTN-222): leave time for release before the default four-hour E2B timeout.
// The on-disk key for R-BTN-167's deadline_s is max_duration (BATON_SPEC §7).
const CREATE_PR_ASK_DEADLINE_S = 3 * 60 * 60;

/** The `create-pr` course's graph (R-BTN-131), the docs workflow's: filed → pr-open → reviewed,
 * at most three review rounds with a fix between them, then merged — or, when the third round
 * still asks for changes, adjudicated first (a fresh reader reproduces each open blocking finding)
 * and merged or handed to the owner. The course file `baton repo init` writes into git (R-BTN-69).
 *
 * B-427: the deterministic `run-tests` gate is a self-loop at `pr-open` before review and at
 * `reviewed` or `adjudicated` before merge. Red queues `fix` without spending a review round.
 * Fix goes straight to the next CI-waited review. The gate's budget stays at 30, and review
 * at 3. And the third round's blockers are the owner's: `adjudicate` waits on them — a human
 * in the loop — until they answer `merge`, `owner` or `round` through Baton (the owner,
 * 2026-11-03, "Through Baton, not git"), never by a line in git.
 *
 * B-257: an implement leg that finds the ticket already on the default branch answers
 * `delivered <sha> <evidence>`; the stub checks the commit is on the default branch and the leg
 * reaches `delivered`, where `confirm` waits on the owner. `confirmed` closes it, while
 * `filed` sends it back to `implement`. The leg's word alone never closes it, and the
 * answer is an outcome, never a failed attempt (R-BTN-122). `confirm`'s `max_runs` is the bound
 * R-BTN-69 asks of the cycle `filed → delivered → filed`; every pass of it is a person's. */
const DECIDE_INPUT = { answer: { from: 'decide.answer', required: false } };
const DECIDE_REVIEW_INPUT = { ...DECIDE_INPUT, 'review-question': { from: 'review.review-question', required: false } };
export const WAIVE_TESTS = 'waive-tests';
export const DECIDE_LEG = {
  kind: 'person', asks: 'owner', answer_source: 'person',
  max_queue: 6,
  from: ['pr-open', 'reviewed', 'fixed', 'adjudicated'], to: ['reviewed', 'fixed', 'adjudicated'],
  options: [{ id: 'fix', reached: 'reviewed', grants: ['review'] }, { id: 'retest', reached: 'fixed', grants: ['review'] }, { id: 'accept', reached: 'adjudicated' },
    { id: WAIVE_TESTS, reached: 'fixed', grants: ['review'] }],
  question_from: [{ leg: 'review', output: 'review-question', option: 'fix' }, { leg: 'merge', output: 'merge-question' },
    { leg: 'run-tests', output: 'gate-question', scoped_option: WAIVE_TESTS }, { leg: 'run-tests', output: 'gate-unavailable' }],
  label: 'The owner decides',
};
// B-429 (R-BTN-121): the type create-pr's legs need. B-551: `repo init` seeds it into the arena's
// `.baton/baton.json`; until B-551's second stage, the course file declares it too, unchanged.
export const CREATE_PR_CAPABILITY_TYPES = {
  inference: { description: "a class of model a leg's agent needs; the runner's executor resolves it to a model", values: '^[a-z][a-z0-9-]{0,31}$', from: 'executor' },
} as const;

export const CREATE_PR_COURSE = /* @__PURE__ */ withProtocolNeeds('create-pr', {
  start: 'filed',
  start_leg: 'implement',
  end: ['merged', 'confirmed'],
  // B-329 (R-BTN-121): the legs a person works — where an `OP` ticket's `human-operator` counts,
  // and where a person's session claim may take it. Its review and merge legs run on any runner.
  operator_legs: ['implement', 'fix'],
  short_waits: ['ci', DEFAULT_CI],
  // B-429 (R-BTN-121): a leg needs a class of model; the runner's executor resolves it. B-551
  // stage 1: the course still declares it, matching the arena's declaration that `repo init` seeds.
  capability_types: CREATE_PR_CAPABILITY_TYPES,
  // B-110: the deterministic gate's script — `npm run <test_script>` in the checkout.
  test_script: 'test',
  stations: {
    filed: { label: 'Filed, no PR yet' }, 'pr-open': { label: 'PR open' }, reviewed: { label: 'Reviewed' },
    fixed: { label: 'Findings addressed' }, adjudicated: { label: 'Open findings adjudicated' }, merged: { label: 'Merged' },
    delivered: { label: 'Found already delivered' }, confirmed: { label: 'Already delivered, confirmed by a person' },
  },
  legs: {
    implement: { from: ['filed'], to: ['pr-open', 'delivered'], max_duration: CREATE_PR_ASK_DEADLINE_S, sessions: 'allow', requires: { capabilities: ['inference:codegen-implement'] }, label: 'Implement it and open the PR, or find it delivered', suspend_output: { name: DEPENDENCY_OUTPUT, schema: TICKET_DEPENDENCY_SCHEMA } },
    'run-tests': { requires: { capabilities: [] }, version: 1, from: ['pr-open', 'reviewed', 'adjudicated'], to: ['pr-open', 'reviewed', 'adjudicated', 'merged'], reported_outcomes: ['merged'], drawn_as: 'check', max_runs: 30, max_queue: 15, inputs: DECIDE_INPUT, outputs: {
      'gate-question': { schema: HEAD_QUESTION_SCHEMA, required: false },
      'gate-unavailable': { schema: OWNER_QUESTION_SCHEMA, required: false },
      'host-flaky': { schema: HOST_FLAKY_SCHEMA, required: false },
    }, autonomous: true, label: 'Run the deterministic tests' },
    // B-419: review can leave `reviewed` when no fix is needed. A granted round with open
    // findings goes through fix first; the answer itself grants its one review.
    // B-30's `no_chain_from: [implement, fix]` was lifted on 2026-11-25 (the owner: it does not
    // make sense now that legs are sandboxed and isolated); a deployment with one runner could
    // review nothing. The review instructions still ask for a different model when one is offered.
    review: { from: ['pr-open', 'fixed', 'reviewed'], to: 'reviewed', max_runs: DEFAULT_CREATE_PR_REVIEW_ROUNDS, max_queue: 8, outputs: { 'review-question': { schema: REVIEW_QUESTION_SCHEMA, required: false } }, autonomous: true, requires: { capabilities: ['inference:review'] }, passes: { count: 2, on: 'first-run' }, label: 'Review round' },
    'review-resolution': { from: ['fixed'], to: 'reviewed', max_runs: 30, max_queue: 6, autonomous: true, requires: { capabilities: ['inference:review'] }, label: 'Review the merge conflict resolution' },
    fix: { from: ['reviewed', 'pr-open', 'fixed', 'adjudicated'], to: ['fixed', 'merged', 'reviewed'], reported_outcomes: ['merged'], max_runs: 30, max_queue: 8, max_duration: CREATE_PR_ASK_DEADLINE_S, sessions: 'allow', needs_person: 'decide', inputs: DECIDE_REVIEW_INPUT, requires: { capabilities: ['inference:codegen-implement'] }, label: 'Fix or answer the findings' },
    adjudicate: { from: ['reviewed', 'fixed'], to: 'adjudicated', max_queue: 8, autonomous: true, label: 'The owner answers the last round' },
    merge: { version: 1, from: ['reviewed', 'adjudicated'], to: ['reviewed', 'adjudicated', 'merged'], max_runs: 30, max_queue: 6, inputs: DECIDE_INPUT, outputs: { 'merge-question': { schema: OWNER_QUESTION_SCHEMA, required: false } }, autonomous: true, requires: { capabilities: ['inference:codegen-implement'] }, label: 'Merge and close the ticket' },
    decide: DECIDE_LEG,
    // B-257: the person's confirmation — no runner is offered it (R-BTN-116); its options are
    // its outcomes, `confirmed` and `filed`.
    confirm: { from: ['delivered'], to: ['confirmed', 'filed'], kind: 'person', asks: 'owner', answer_source: 'person', max_runs: 3, max_queue: 6, label: 'A person confirms it was already delivered' },
    'opened-by-hand': { from: ['filed'], to: 'pr-open', arrives: { fact: 'pr-opened', next: 'run-tests' } },
    'reviewed-by-hand': { from: ['pr-open', 'fixed', 'reviewed'], to: 'reviewed', max_runs: 3, arrives: { fact: 'pr-verdict', next: { approve: 'run-tests', changes: 'fix' } } },
    'fixed-by-hand': { from: ['pr-open', 'reviewed', 'fixed'], to: 'fixed', max_runs: 3, arrives: { fact: 'pr-pushed', next: 'review' } },
    'merged-by-hand': { from: ['filed', 'pr-open', 'fixed', 'reviewed', 'adjudicated'], to: 'merged', arrives: { fact: 'pr-merged' } },
    reconcile: { from: ['filed', 'pr-open', 'fixed', 'reviewed', 'adjudicated'], max_runs: 3, reconciles: { to: { 'pr-open': 'run-tests', fixed: 'review', reviewed: 'run-tests', merged: null, delivered: 'confirm' } } },
  },
});

/** The `create-spec` course's graph (R-BTN-131, B-96): a specification from the owner's design
 * conversation to a merged PR — `converse` (the interactive session that writes the spec file and
 * opens its PR), `review` (adversarial, non-interactive), `address` (the owner's second
 * conversation, on blocking findings, at most three rounds), `adjudicate` after the third, and
 * `merge`. `review`'s verdict chooses: approve queues `merge`, changes queue `address`.
 *
 * The runs mirror `create-pr`'s rule, rounds equal review runs minus one: three address rounds are
 * each followed by a review, so `review` runs four times and the fourth place — a round still
 * asking for changes after the third address — queues `adjudicate`. `review` at 3 would refuse the
 * fourth `max-runs` and leave the ticket offered a review it can never run. */
export const CREATE_SPEC_COURSE = {
  start: 'requested',
  start_leg: 'converse',
  end: ['merged'],
  // B-98: a specification is requested, not found — `baton request "<one sentence>" --course
  // create-spec` files the ticket that starts it.
  starts_from: 'request',
  short_waits: ['ci'],
  stations: {
    requested: { label: 'Requested, no PR yet' }, 'spec-open': { label: 'Spec PR open' }, reviewed: { label: 'Reviewed' },
    adjudicated: { label: 'Open findings adjudicated' }, merged: { label: 'Merged' },
  },
  legs: {
    converse: { from: ['requested'], to: 'spec-open', label: 'Design the specification with the owner' },
    review: { from: ['spec-open'], to: 'reviewed', max_runs: 4, label: 'Adversarial review round' },
    address: { from: ['reviewed'], to: 'spec-open', max_runs: 3, label: 'Address the blocking findings with the owner' },
    adjudicate: { from: ['reviewed'], to: 'adjudicated', label: 'Reproduce the findings left open' },
    merge: { from: ['reviewed', 'adjudicated'], to: 'merged', label: 'Merge and close the ticket' },
    'opened-by-hand': { from: ['requested'], to: 'spec-open', arrives: { fact: 'pr-opened', next: 'review' } },
    'pushed-by-hand': { from: ['reviewed'], to: 'spec-open', max_runs: 3, arrives: { fact: 'pr-pushed', next: 'review' } },
    'merged-by-hand': { from: ['requested', 'spec-open', 'reviewed', 'adjudicated'], to: 'merged', arrives: { fact: 'pr-merged' } },
    reconcile: { from: ['requested', 'spec-open', 'reviewed', 'adjudicated'], max_runs: 3, reconciles: { to: { 'spec-open': 'review', reviewed: 'merge', merged: null } } },
  },
};

/** The `review-pr` course's graph (R-BTN-131): review a PR someone else opened, in rounds — each
 * round's verdict approves (the end) or asks for changes, after which the next round waits on the
 * author's push — and conclude with a summary once the rounds run out or the PR closes. */
export const REVIEW_PR_COURSE = {
  start: 'requested',
  start_leg: 'review',
  end: ['approved', 'concluded'],
  short_waits: ['ci'],
  stations: {
    requested: { label: 'Review requested' }, 'changes-requested': { label: 'Changes requested' },
    approved: { label: 'Approved' }, concluded: { label: 'Review concluded' },
  },
  legs: {
    review: { from: ['requested', 'changes-requested'], to: ['approved', 'changes-requested'], max_runs: 3, label: 'Review round' },
    conclude: { from: ['requested', 'changes-requested'], to: 'concluded', label: 'Summarise and stop' },
    'approved-by-hand': { from: ['requested', 'changes-requested'], to: 'approved', arrives: { fact: 'pr-verdict', verdict: 'approve' } },
    reconcile: { from: ['requested', 'changes-requested'], max_runs: 3, reconciles: { to: { 'changes-requested': 'review', approved: null, concluded: null } } },
  },
};

/** The part of a course file a PR station function reads: its legs' bounds, and whether it has
 * an `adjudicate` leg. The `pr` course's own file (review 4, fix 3, no adjudicate) keeps its
 * behaviour: after its last fix, merge waits on the owner. */
export interface PrGraph {
  legs?: Record<string, { max_runs?: number; [key: string]: unknown } | undefined>;
}

const VERDICT = /^<!--\s*baton:verdict\s+(approve|changes)\s*-->/;
const ADJUDICATED = /^<!--\s*baton:adjudicated\s+(merge|owner)\s*-->/;
const CONCLUDED = /^<!--\s*baton:concluded\s*-->/;
/** A comment's marker line, read like a verdict line: the body's first line. */
const markerOf = (r: PrFact['reviews'][number], re: RegExp): RegExpExecArray | null => (r.state === 'COMMENTED' ? re.exec((r.body ?? '').trim()) : null);
/** A review's verdict: its state, or the marker line a comment-only review opens with (GitHub
 * refuses approve/request-changes on one's own PR, so a shared identity still advances). */
export function verdictOf(r: PrFact['reviews'][number]): 'approve' | 'changes' | null {
  if (r.state === 'APPROVED') return 'approve';
  if (r.state === 'CHANGES_REQUESTED') return 'changes';
  if (r.state === 'COMMENTED') {
    const m = VERDICT.exec((r.body ?? '').trim());
    if (m) return m[1] === 'approve' ? 'approve' : 'changes';
  }
  return null;
}

export function latestHeadVerdict(f: Pick<PrFact, 'reviews' | 'headSha'>, pushedAt: number) {
  return f.reviews.filter((v) => verdictOf(v) && (v.headSha != null ? v.headSha === f.headSha : v.submittedAt > pushedAt))
    .sort((a, b) => b.submittedAt - a.submittedAt || Number(verdictOf(b) === 'changes') - Number(verdictOf(a) === 'changes'))[0];
}

/** Whether the head's checks have finished: every conclusion non-null. No checks counts as
 * finished — the review reads what there is (red included) and asks for a fix. */
export const checksDone = (f: PrFact): boolean => f.checks.every((c) => c != null);

/** The conclusions a sibling PR's CI may finish with and still pass (B-255): the forge's own
 *  success, and the two it reports for a check that judged nothing (`neutral`, `skipped`). Every
 *  other conclusion — `failure`, `cancelled`, `timed_out`, `action_required`, `startup_failure`,
 *  `stale` — is red. */
const CI_GREEN = new Set(['success', 'neutral', 'skipped']);
export const checkPassed = (conclusion: string | null): boolean => conclusion != null && CI_GREEN.has(conclusion.toLowerCase());

/** The run-tests gate's reading of the PRs it cannot test itself (B-255): the forge's checks on
 *  each one's current head decide in its place. Any concluded red on any of them is `red`; else
 *  one still running, or one with no check reported yet, is `running` (a PR's CI registers after
 *  its push); else — every check on every PR concluded green — `green`. No PRs is `green`. */
export function siblingCiOf(facts: Pick<PrFact, 'checks'>[]): 'green' | 'red' | 'running' {
  if (facts.some((f) => f.checks.some((c) => c != null && !CI_GREEN.has(c.toLowerCase())))) return 'red';
  if (facts.some((f) => f.checks.length === 0 || f.checks.some((c) => c == null))) return 'running';
  return 'green';
}

/** A PR's verdicts, oldest first. */
const verdictsOf = (f: PrFact) => [...f.reviews].filter((r) => verdictOf(r) != null).sort((a, b) => a.submittedAt - b.submittedAt);

export const isReviewRound = (leg: string): boolean => leg === 'review' || leg === 'review-resolution';

/** A completed standard review's close posts a validated verdict before returning a comment
 *  URL (pr-close.ts). A retired verdict still spends a round, but its retirement does not
 *  make an even older verdict current again. In-scope verdicts still need forge trust. */
function recordedReviews(record: RecordedLeg[], ticket: SourceTicket, home: string | null | undefined, verdicts: Map<string, PrFact['reviews'][number]>, active: ReadonlySet<string | undefined>) {
  const seen = new Set<string>();
  const current: PrFact['reviews'] = [];
  const legs = new Map<string, string>();
  const historicalLegs: string[] = [];
  const questions = new Map<string, ReviewQuestion>();
  for (const r of record) {
    if (r.ticket !== ticket.id || !isReviewRound(r.leg) || seen.has(r.evidence)) continue;
    const question = r.reached === 'reviewed' && r.finished_at != null ? recordedQuestion(r.outputs) : null;
    if (question) questions.set(r.evidence, question);
    // The question belongs to the ticket; editing or deleting the comment does not answer it.
    const observed = verdicts.get(r.evidence);
    const verdict = question ? { url: r.evidence, author: 'baton', state: 'CHANGES_REQUESTED' as const, submittedAt: observed?.submittedAt ?? r.finished_at! } : observed;
    // The record is newest first. Only the reviews after the last retired round can
    // describe the active change; in particular, an earlier approval cannot revive.
    if (verdict && (question || active.has(r.evidence)) && historicalLegs.length === 0) current.push(verdict);
    else {
      if (!verdict) {
        const [page, fragment, extra] = r.evidence.split('#');
        const old = page.startsWith('https://') ? parsePrUrl(page) : null;
        if (!(r.reached === 'reviewed' && r.finished_at != null && extra === undefined
          && /^(?:issuecomment-|note_)\d+$/.test(fragment ?? '') && old && home
          && !sameRepo(old.path, home) && !ticket.repos?.some((repo) => sameRepo(old.path, repo)))) continue;
      }
      historicalLegs.push(r.leg);
    }
    seen.add(r.evidence);
    legs.set(r.evidence, r.leg);
  }
  // syncRecord serves finished runs newest first. Reverse before the stable timestamp sort so
  // a later recorded run wins when the forge timestamps two verdicts in the same second.
  return { historical: historicalLegs.reverse(), current: current.reverse().sort((a, b) => a.submittedAt - b.submittedAt), legs, questions };
}

/** A PR course's names for the legs its timeline walks (R-BTN-74's steps are the graph's legs,
 *  named): `create-pr`'s `implement` / `fix`, or `create-spec`'s `converse` / `address`, which
 *  open the PR and take a round's findings back to the owner. Everything else about a change's
 *  timeline — the reviews, the verdicts, the adjudication, the merge — is the same shape. */
interface TimelineLegs {
  /** The leg that opened the PR, reaching the station an open PR rests at. */
  open: string;
  /** The station an open PR rests at (`pr-open`, `spec-open`). */
  opened: string;
  /** The leg a push after a verdict counts as: the graph's only way back to `review`. */
  back: string;
  /** The station that leg reaches (`fixed`). */
  backTo: string;
}

const CREATE_PR_LEGS: TimelineLegs = { open: 'implement', opened: 'pr-open', back: 'fix', backTo: 'fixed' };
type RoundAnswer = { at: number; rounds: number; answer: 'round' | 'merge' | 'owner' };
type CommitEvent = { t: number; kind: 'push' } | { t: number; kind: 'tests'; m: GateMarker };

function markerTime(m: GateMarker, answers: RoundAnswer[]): number {
  if (m.reached !== 'adjudicated') return m.at;
  // Git truncates to seconds. Baton's recorded station breaks a same-second tie with the answer.
  return Math.max(m.at, ...answers.filter((a) => a.answer !== 'round' && a.at - m.at < 1000).map((a) => a.at));
}

function commitEvents(f: PrFact, counted: GateMarker[], answers: RoundAnswer[], preparations: ReadonlyMap<string, GateMarker>): CommitEvent[] {
  if (!f.commits?.length) return (f.pushes?.length ? f.pushes : [f.pushedAt]).map((t) => ({ t, kind: 'push' }));
  const markers = new Map(counted.map((m) => [m.sha, m]));
  const times = new Map<string, number>();
  const events: CommitEvent[] = [];
  for (const c of f.commits) {
    const m = markers.get(c.sha);
    // Once a marker moves past an owner answer, its descendants cannot sort ahead of it.
    // Stable sorting preserves the branch's commit order for ties.
    const t = Math.max(m ? markerTime(m, answers) : c.at, times.get(c.parent ?? '') ?? -Infinity);
    times.set(c.sha, t);
    if (m) events.push({ t, kind: 'tests', m });
    else if (!preparations.has(c.sha)) events.push({ t, kind: 'push' });
  }
  return events;
}

/** The path a change's timeline implies (R-BTN-74: "the change's timeline in order" — one PR,
 * or `together`'s several): the `open` leg opened it; each verdict is a `review`; a push after a verdict, before the next
 * one, was a `back` leg (the graph's only way back to `review`), whatever that verdict said, since a
 * verdict is on the head it was given on. On the ungated course, verdicts with no push between
 * them are one review; create-pr counts every recorded verdict instead.
 *
 * Under the gate (B-110), the walk reads one order of recorded verdicts, content pushes and the
 * branch's counted `Baton-Tests` markers (verified against Baton's record): each marks a gate or merge preflight step at the station
 * the path rested at when it landed; a push after a red marker is the `back` leg's work landing
 * wherever the push came from (the implement → run-tests → fix edge — making the tests green is
 * fixing), so it is a `back` step like a push after a verdict; and a run of pushes with nothing
 * between them is one leg's work, counted once. */
function timelineOf(f: PrFact, legs: TimelineLegs = CREATE_PR_LEGS, input?: PlaceInput): Step[] {
  const path: Step[] = [{ leg: legs.open, reached: legs.opened }];
  const pushes = f.pushes?.length ? f.pushes : [f.pushedAt];
  if (!input) {
    const verdicts = verdictsOf(f);
    verdicts.forEach((v, i) => {
      if (path.at(-1)!.reached !== 'reviewed') path.push({ leg: 'review', reached: 'reviewed' });
      const until = verdicts[i + 1]?.submittedAt ?? Number.POSITIVE_INFINITY;
      if (pushes.some((p) => p > v.submittedAt && p < until)) path.push({ leg: legs.back, reached: legs.backTo });
    });
    return path;
  }
  // Carry old rounds into the path before walking the active change. A replacement's push
  // is the work after those reviews, even if a review finished recording after the push.
  for (const leg of input.reviews.historical) path.push({ leg, reached: 'reviewed' });
  type Ev = CommitEvent | { t: number; kind: 'verdict' | 'owner'; leg: string } | { t: number; kind: 'fixed' | 'owner-fixed' } | { t: number; kind: 'answer'; a: RoundAnswer };
  const events: Ev[] = [
    ...input.reviews.current.map((v): Ev => ({ t: v.submittedAt, kind: v.url && input.reviews.questions.has(v.url) ? 'owner' : 'verdict', leg: input.reviews.legs.get(v.url ?? '') ?? 'review' })),
    ...input.roundAnswers.map((a): Ev => ({ t: a.at, kind: 'answer', a })),
    ...input.reviewFixes.map((t): Ev => ({ t, kind: 'fixed' })),
    ...input.questionFixes.map((t): Ev => ({ t, kind: 'owner-fixed' })),
    ...input.commits,
  ].sort((a, b) => a.t - b.t);
  let granted = false;
  let owner = false;
  let red = false; // a red marker whose fix has not landed: the push that follows is the fix's
  let run = false; // a run of pushes with nothing between: one leg's work, counted once
  for (const ev of events) {
    const rest = path.at(-1)!.reached;
    if (ev.kind === 'answer') {
      if ((rest !== 'reviewed' && rest !== 'fixed') || path.filter((s) => isReviewRound(s.leg)).length !== ev.a.rounds) continue;
      if (ev.a.answer === 'round') granted = true;
      else path.push({ leg: 'adjudicate', reached: 'adjudicated' });
    } else if (ev.kind === 'verdict' || ev.kind === 'owner') {
      if (rest === 'adjudicated') continue;
      path.push({ leg: ev.leg, reached: 'reviewed' });
      granted = false;
      owner = ev.kind === 'owner';
      red = false;
      run = false;
    } else if (ev.kind === 'fixed' || ev.kind === 'owner-fixed') {
      // A granted fix may answer findings without pushing. Only a recorded run from
      // reviewed can do that; a fix of a red gate must still move the head.
      if ((ev.kind === 'owner-fixed' ? owner : granted && !owner) && rest === 'reviewed' && !red) path.push({ leg: legs.back, reached: legs.backTo });
      if (ev.kind === 'owner-fixed') owner = false;
    } else if (ev.kind === 'push') {
      if (run || owner) continue;
      // A push after a verdict is the back leg's work landing; so is a push after a red marker,
      // at either edge of the gate's loop (the implement → run-tests → fix edge — making the
      // tests green is fixing, wherever the push came from).
      if (rest === 'reviewed' || rest === 'adjudicated' || ((rest === legs.backTo || rest === legs.opened) && red)) {
        path.push({ leg: legs.back, reached: legs.backTo });
        red = false;
        run = true;
      }
    } else if (ev.kind === 'tests') {
      if (owner) continue;
      red = ev.m.tests === 'red';
      run = false;
      if ((!ev.m.leg && rest !== 'fixed') || (ev.m.leg && rest === ev.m.reached)) path.push({ leg: ev.m.leg ?? 'run-tests', reached: rest });
    }
  }
  return path;
}

const backRunsOf = (path: Step[], legs: TimelineLegs = CREATE_PR_LEGS): number => path.filter((s) => s.leg === legs.back).length;

/** A station function's reading of where a ticket is under its course file's bounds: the legs
 *  the timeline walks, the leg a verdict asking for changes queues, how many review rounds
  *  precede an adjudication, whether the file has an `adjudicate` leg, and whether it has
  *  a `run-tests` gate. */
interface PrBounds {
  legs: TimelineLegs;
  /** The leg a `changes` verdict queues. */
  back: string;
  /** How many review rounds precede an adjudication, when the file has an `adjudicate` leg. */
  rounds: number;
  /** Whether the file has an `adjudicate` leg. */
  adjudicates: boolean;
  /** Whether the file has the `run-tests` gate (B-110): every review round waits on it, and a
   *  red one routes to the back leg from either edge of its loop. A file without the leg — the
   *  `pr` course's own — keeps today's reading exactly. */
  gate: boolean;
}

/** S-BTN-43: sync requires `create-pr`'s bound in the course file. A generic graph with
 *  no review limit is unbounded here. The red-fix loop does not spend review rounds. */
const boundsOf = (graph: PrGraph): PrBounds => ({
  legs: CREATE_PR_LEGS, back: 'fix', rounds: graph.legs?.review?.max_runs ?? Infinity, adjudicates: graph.legs?.adjudicate != null,
  gate: graph.legs?.['run-tests'] != null,
});

/** The `create-spec` course's bounds: `converse` opened the PR at `spec-open`, `address` is the
 *  back leg, and its rounds are the file's (review 4 — B-110 counts rounds as review steps, so
 *  the fourth review is the one that finds the three address rounds spent, exactly as before).
 *  No gate: `create-spec` keeps its own graph (B-110 revised `create-pr` alone). */
const SPEC_LEGS: TimelineLegs = { open: 'converse', opened: 'spec-open', back: 'address', backTo: 'spec-open' };

const at = (station: string, path: Step[], next: PostedStation['next']): PostedStation =>
  ({ station, path, next_leg: next[0]?.leg ?? null, next_source: 'course', handoff_url: null, next, bars: {} });

/** A station function's return with no PR markers: the PR courses write none (no seats or bars),
 *  so `markers` is empty and `course_data` an empty object. */
const noMarkers = (stations: Record<string, PostedStation>): StationsResult => ({ stations, markers: [], course_data: {} });

/** `create-spec`'s record that a leg has run and is now waiting outside the claim: the close
 *  its `close` commits into the ticket's own frontmatter (R-BTN-83, B-100) — `converse`'s at
 *  `requested`, `address`'s at `reviewed` — read from the ticket's git history as the sync
 *  attached it to its opaque `course` blob (`closes`). Each is a signal, never a step: the path
 *  stays where the PR facts put it. */
interface SpecMarkers {
  /** The tickets whose design conversation has begun (a `converse` close at `requested`). */
  conversed: Set<string>;
  /** How many times each ticket's `address` leg has ended in the owner's hands (an `address`
   *  close at `reviewed`): one more than the timeline's `address` steps while none of its work
   * has landed as a push. */
  addressed: Map<string, number>;
}

/** The closes a ticket's own history holds, as the sync attached them to its `course` blob —
 * read structurally (never an import: this module is type-checked in both hosts). */
const closesOfTicket = (t: { id: string; course?: Record<string, unknown> }): { leg: string; reached: string }[] => {
  const c = t.course?.closes;
  if (!Array.isArray(c)) return [];
  const out: { leg: string; reached: string }[] = [];
  for (const x of c as { leg?: unknown; reached?: unknown }[]) {
    if (x != null && typeof x.leg === 'string' && typeof x.reached === 'string') out.push({ leg: x.leg, reached: x.reached });
  }
  return out;
};

const specMarkersOf = (tickets: { id: string; course?: Record<string, unknown> }[]): SpecMarkers => {
  const out: SpecMarkers = { conversed: new Set(), addressed: new Map() };
  for (const t of tickets) {
    for (const m of closesOfTicket(t)) {
      if (m.leg === 'converse' && m.reached === 'requested') out.conversed.add(t.id);
      if (m.leg === 'address' && m.reached === 'reviewed') out.addressed.set(t.id, (out.addressed.get(t.id) ?? 0) + 1);
    }
  }
  return out;
};

/** The adjudication after the last verdict, when one was written: `merge` (no open blocking
 * finding reproduced) or `owner` (one did — the owner decides). `create-spec`'s own adjudicate,
 * a fresh reader whose close writes the line; `create-pr`'s third round is the owner's, answered
 * through Baton (B-110, `PlaceInput.answers`), never a line any pusher could write. */
function adjudicationOf(fact: PrFact): 'merge' | 'owner' | null {
  const last = verdictsOf(fact).at(-1)?.submittedAt ?? Number.NEGATIVE_INFINITY;
  const marks = fact.reviews.filter((r) => r.submittedAt > last && markerOf(r, ADJUDICATED)).sort((a, b) => a.submittedAt - b.submittedAt);
  const m = marks.length ? markerOf(marks.at(-1)!, ADJUDICATED) : null;
  return m ? (m[1] === 'merge' ? 'merge' : 'owner') : null;
}

/** What the sync read of Baton's own record with its observation number (B-110,
 *  `Claims.syncRecord`): the owner's answers to the decisions the sync posted, and the legs
 *  claims finished with an evidence pointer — what a marker in git is judged against. */
export interface BatonRecord {
  supported_features?: string[];
  home?: ForgeRegistration;
  outside?: import('./outside-work').OutsideRecord;
  /** Each answer's time is Baton's clock, so a granted fix can be joined to its answer. */
  answers?: { ticket: string; decision: string; answer: string; answered_at?: number }[];
  legs?: RecordedLeg[];
  /** Questions from the current recorded arrival, independent of the history window. */
  station_questions?: { ticket: string; evidence: string; value: ReviewQuestion }[];
  /** B-183 (§4.3): each live ticket's last accepted version, keyed by local id, as the
   *  observation handed it back — Baton's own record, for the source's code to judge its store's
   *  read against (a lagging replica refuses to post; Baton never orders two versions). */
  versions?: Record<string, string>;
  /** B-182 (R-BTN-140): the home's effective `code_repos` as the observation hands them to the
   *  sync — each entry with its own forge, host, the forge's ids and `web_base`, which the fact
   *  adapter reads it by and verifies its ids against at every read. */
  code_repos?: CodeRepoEntry[];
  /** B-182 (R-BTN-139): the owners' `pushers`, host-qualified — whose words count on each host. */
  pushers?: { host: string; id: string }[];
  /** B-127: the repository's owner signing keys, as the observation serves them — what the
   *  sync verifies signed control with (null: the repository has none, so nothing is marked). */
  signing_keys?: { public_key: string; fingerprint: string }[] | null;
  /** B-127: whether the repository requires signed control — the sync drops an EXPEDITE whose
   *  last change is unsigned only while this is on (the marks and the record post either way). */
  require_signed_control?: boolean;
}

/** One `code_repos` entry as the observation hands it to the sync (R-BTN-140, B-182). */
export interface CodeRepoEntry {
  path: string;
  forge: PrForge;
  host: string;
  repo_id: string;
  owner_id: string;
  web_base: string;
}

/** The gate's reading of one ticket's PRs (B-110): the run-tests gate's state, the commit
 *  events the walk places, the owner's answers to the sync's decisions, and where the rounds'
 *  findings are. */
interface PlaceInput {
  /** `open` (no counted marker tested the head), `green`, `red`; `ci` while the CI of a PR
   *  outside the home repository — which the gate reads in place of a marker (B-255) — is still
   *  running or has reported nothing. */
  gate: 'open' | 'green' | 'red' | 'ci';
  /** A home gate in the current approval/adjudication phase, combined with sibling CI. */
  mergeGate?: PlaceInput['gate'];
  siblingCi?: ReturnType<typeof siblingCiOf>;
  outsideVerdict?: PrFact['reviews'][number];
  commits: CommitEvent[];
  answers: Map<string, string>;
  roundAnswers: RoundAnswer[];
  reviewFixes: number[];
  reviews: ReturnType<typeof recordedReviews>;
  /** S-BTN-389: Baton's count when the review leg's allowance has been restarted. */
  reviewRuns?: number;
  /** A verified merge conflict on the active home branch, newer than any recorded review. */
  pendingConflictReview?: boolean;
  retestChanged?: boolean;
  questionFixes: number[];
  questionFix?: RecordedLeg;
  position?: { station: string; path: Step[] };
  /** The PR whose last round asked for changes, when the forge gives its page. */
  url: string | null;
}

const NO_GATE: PlaceInput = { gate: 'green', commits: [], answers: new Map(), roundAnswers: [], reviewFixes: [], questionFixes: [], reviews: { historical: [], current: [], legs: new Map(), questions: new Map() }, url: null };

const fixStart = (fix: RecordedLeg): string | undefined => {
  const value = fix.outputs?.find((o) => o.name === FIX_START && o.schema === FIX_START_SCHEMA)?.value as { sha?: string } | undefined;
  return value?.sha;
};

/** Baton's journal is newest first. A completed no-op fix after a review gets a
 * fresh question per fix, not per sync. Later reviews need not have run a gate. */
function noPushPlacement(path: Step[], pr: PrFact, markers: GateMarker[], journal: RecordedLeg[], input: PlaceInput, bounds: PrBounds): PostedStation | undefined {
  if (input.siblingCi === 'red') return;
  if (path.at(-1)?.leg !== 'fix') return;
  const fixIndex = journal.findIndex((r) => r.leg === 'fix' && r.reached === 'fixed');
  if (fixIndex < 0) return;
  const fix = journal[fixIndex];
  const reviewIndex = journal.findIndex((r) => isReviewRound(r.leg));
  const reviewRun = journal[reviewIndex];
  const review = input.reviews.current.find((r) => r.url === reviewRun?.evidence);
  const head = pr.commits?.at(-1)?.sha;
  if (reviewIndex <= fixIndex || !head || !pr.commits || ((pr.headSha ?? pr.headOid) && (pr.headSha ?? pr.headOid) !== head)
    || !review || review.url !== reviewRun.evidence || verdictOf(review) !== 'changes') return;
  const rounds = path.filter((step) => isReviewRound(step.leg)).length;
  const ownerQuestion = input.reviews.questions.get(reviewRun.evidence);
  if (ownerQuestion) {
    // The person answer is an arrival in Baton's recorded path, not a legacy decision answer.
    // Only the decide immediately after this review can answer its question.
    const reviewStep = path.findLastIndex((step) => isReviewRound(step.leg));
    const answerStep = path[reviewStep + 1];
    if (reviewStep >= 0 && answerStep?.leg === 'decide' && answerStep.reached === 'reviewed') return;
    const decision = reviewQuestionDecision(rounds, ownerQuestion, pr.url ?? null);
    if (!decision.options?.some((o) => o.id === input.answers.get(decision.id))) {
      return { ...at('fixed', path, []), decisions: [decision] };
    }
    return;
  }
  const sinceReview = new Set(journal.slice(0, reviewIndex).filter((r) => r.leg === 'run-tests' || r.leg === 'merge').map((r) => r.evidence));
  if (markers.some((m) => m.tests === 'red' && sinceReview.has(m.sha))) return;
  const prepared = new Map(journal.flatMap((r) => {
    const start = r.leg === 'fix' ? fixStart(r) : undefined;
    return start && start !== r.evidence ? [[r.evidence, start] as const] : [];
  }));
  const content = contentHeads(pr.commits, markers, prepared);
  const start = fixStart(fix);
  if (!start || !pr.commits.some((c) => c.sha === fix.evidence)
    || content(start) !== content(fix.evidence) || content(start) !== content(head)) return;
  if (review.headSha ? content(review.headSha) !== content(start)
    : pr.commits.some((c) => c.sha === content(start) && c.at > review.submittedAt)) return;
  const decision = fixQuestionDecision(path.filter((s) => s.leg === 'fix').length, blockingCount(review.body ?? ''), pr.url ?? null, (input.reviewRuns ?? rounds) >= bounds.rounds);
  switch (input.answers.get(decision.id)) {
    case 'park': return at('fixed', path, []);
    case 'fix': return at('fixed', path, [{ leg: 'fix', state: 'ready', waiting_on: null }]);
    case 'review': {
      const ready = checksDone(pr);
      return at('fixed', path, [{ leg: 'review', state: ready ? 'ready' : 'waiting', waiting_on: ready ? null : 'ci' }]);
    }
    default: return { ...at('fixed', path, []), decisions: [decision] };
  }
}

function reviewQuestionPlacement(path: Step[], decision: PostedDecision, answer: string | undefined, hasOpenPr: boolean): PostedStation {
  if (decision.options?.some((o) => o.id === answer)) {
    // Keep the answer, but don't launch a fix that would leave the test gate without a PR.
    return at('reviewed', path, [{ leg: 'fix', state: hasOpenPr ? 'ready' : 'waiting', waiting_on: hasOpenPr ? null : 'pr' }]);
  }
  return { ...at('reviewed', path, [{ leg: 'fix', state: 'waiting', waiting_on: 'owner' }]), decisions: [decision] };
}

/** `3rd`, `4th`, `21st`: the owner's question names the round it would start. */
const ordinal = (n: number): string => {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
};

/** The decision the rounds' blockers post (B-110): `review-rounds-<n>`, asked of the owner — the
 *  human in the loop — with the owner's own question (2026-10-24) and the three answers, `round`
 *  granting exactly one more review run (the owner, 2026-11-03, "The answer carries the grant").
 *  The id names the rounds spent, so an answer buys the round it was asked about and no later
 *  one: a fourth round still asking for changes asks `review-rounds-4`. */
const roundsDecision = (rounds: number, url: string | null, afterGate = false): NonNullable<PostedStation['decisions']>[number] => ({
  id: `review-rounds-${rounds}${afterGate ? '-after-gate' : ''}`, leg: 'adjudicate', asks: 'owner', ...(url ? { url } : {}),
  question: `${afterGate ? 'The pre-merge gate sent this back for a fix' : `${rounds} failed reviews`} — manual review or start a ${ordinal(rounds + 1)} round?`,
  options: [...(afterGate ? [] : [{ id: 'merge' }]), { id: 'owner' }, { id: 'round', grants: { leg: 'review', runs: 1 } }],
});

/** The decision a gate that cannot run posts (B-110 round 1, finding 2): the stub tests the home
 *  repository's one PR branch, so a ticket with several PRs at home would loop the gate to its
 *  budget with no marker any PR reads. It asks the owner instead — `skip` waives the gate for
 *  this ticket — rather than looping. A PR outside the home is no longer one: its own CI is its
 *  gate (B-255). */
/** Where one PR puts the ticket: the end of its timeline, and the queued leg leaving it. The
 *  course file's bounds decide what follows a verdict asking for changes once the rounds run out:
 *  the `adjudicate` leg when the course has one (`create-pr`, `create-spec`), else merge waiting
 *  on the owner (`pr`). `bounds.legs` names the timeline's legs, so the same walk places a
 *  `create-spec` PR as a `create-pr` one.
 *
 *  B-427: the test gate guards the first review and merge. At fixed, only the usual CI wait
 *  and the review budget govern the next round. */
function placeOf(fact: PrFact, graph: PrGraph, bounds: PrBounds = boundsOf(graph), pending = false, input: PlaceInput = NO_GATE): PostedStation {
  const { position } = input;
  const walked = timelineOf(fact, bounds.legs, bounds.gate ? input : undefined);
  const rounds = bounds.gate ? input.reviews.historical.length + input.reviews.current.length : walked.filter((s) => s.leg === 'review').length;
  const path = position ? [...position.path] : walked;
  const last = position?.station ?? path.at(-1)!.reached;
  const verdict = input.retestChanged ? undefined
    : bounds.gate ? input.outsideVerdict ?? input.reviews.current.at(-1) : verdictsOf(fact).at(-1);
  // A recorded position can still be reviewed while the replacement has no verdict.
  // Route it like fixed without rewriting Baton's recorded station or path.
  const replacementAtReviewed = bounds.gate && (input.retestChanged || isReplacementAtReviewed(last, input.reviews));
  // Under the gate (B-110) the owner's answer is read once the recorded rounds are spent,
  // from Baton's record of the decision they posted — never
  // a line in git or on the forge, which any pusher can write (the owner, 2026-11-03); its id
  // names the rounds spent, so an answer buys the round it was asked about. create-spec keeps
  // its own adjudicate, read from the line its close writes whenever the change rests at
  // `reviewed`, as before.
  const spent = (input.reviewRuns ?? rounds) >= bounds.rounds;
  const fixed = last === 'fixed' || replacementAtReviewed;
  const afterGate = fixed && path.slice(path.findLastIndex((step) => isReviewRound(step.leg)) + 1)
    .some((step) => step.leg === 'run-tests' && (step.reached === 'reviewed' || step.reached === 'adjudicated'));
  const decision = roundsDecision(rounds, input.url ?? fact.url ?? null, afterGate);
  const answer = bounds.gate ? input.answers.get(decision.id) : undefined;
  const reReview = last === 'fixed' && input.pendingConflictReview && graph.legs?.['review-resolution'] != null;
  const approved = last === 'reviewed' && verdict && verdictOf(verdict) === 'approve';
  const canAdjudicate = last === 'adjudicated' || (last === 'reviewed' && !approved) || (fixed && bounds.gate);
  const adjudication: 'merge' | 'owner' | 'round' | null = !bounds.adjudicates || !canAdjudicate || reReview ? null
    : bounds.gate ? (spent && (answer === 'merge' || answer === 'owner' || answer === 'round') ? answer : null)
      : adjudicationOf(fact);
  const question = () => ({ ...at(last, path, [{ leg: 'adjudicate', state: 'waiting', waiting_on: 'owner' }]), decisions: [decision] });
  if (fact.state === 'merged') {
    // Every PR merged is `merged` — the end station: done for Baton (R-BTN-70) whether or not
    // the file says `done` yet, which the merge leg's script also writes. A merge leaves
    // `reviewed` (or `adjudicated`), so a timeline resting elsewhere was reviewed by the merge itself.
    if ((last === 'reviewed' || last === 'fixed') && adjudication && adjudication !== 'round') path.push({ leg: 'adjudicate', reached: 'adjudicated' });
    const end = path.at(-1)!.reached;
    if (end !== 'reviewed' && end !== 'adjudicated') path.push({ leg: 'review', reached: 'reviewed' });
    return at('merged', [...path, { leg: 'merge', reached: 'merged' }], []);
  }
  const reviewQuestion = verdict?.url ? input.reviews.questions.get(verdict.url) : undefined;
  if (last === 'reviewed' && reviewQuestion && !input.questionFix) {
    const decision = reviewQuestionDecision(rounds, reviewQuestion, verdict?.url?.split('#')[0] ?? input.url);
    return reviewQuestionPlacement(path, decision, input.answers.get(decision.id), fact.state === 'open');
  }
  if (fixed && input.siblingCi === 'red') return at(last, path, [{ leg: bounds.back, state: 'ready', waiting_on: null }]);
  if (adjudication === 'round') {
    const leg = last === 'reviewed' && verdict && verdictOf(verdict) === 'changes' ? bounds.back : 'review';
    const wait = leg === 'review' && (!checksDone(fact) || input.siblingCi === 'running') ? 'ci' : null;
    return at(last, path, [{ leg, state: wait ? 'waiting' : 'ready', waiting_on: wait }]);
  }
  if (position && last !== 'adjudicated' && adjudication) {
    // On a recorded-position course the sync cannot perform an arrival. The merge answer
    // queues the deterministic adjudicate leg; the owner answer needs no runner at all.
    return at(last, path, [{ leg: 'adjudicate', state: adjudication === 'merge' ? 'ready' : 'waiting', waiting_on: adjudication === 'merge' ? null : 'owner' }]);
  }
  if ((last === 'reviewed' || last === 'fixed') && adjudication) path.push({ leg: 'adjudicate', reached: 'adjudicated' });
  const accepted = last === 'adjudicated' && path.findLast((s) => s.leg !== 'run-tests')?.leg === 'decide';
  if (bounds.gate && (accepted || adjudication === 'merge' || (adjudication === null && approved))) {
    const rest = accepted || adjudication ? 'adjudicated' : 'reviewed';
    const gate = input.mergeGate ?? input.gate;
    if (gate === 'open') return at(rest, path, [{ leg: 'run-tests', state: 'ready', waiting_on: null }]);
    if (gate === 'red') return at(rest, path, [{ leg: bounds.back, state: 'ready', waiting_on: null }]);
    if (gate === 'ci') return at(rest, path, [{ leg: 'merge', state: 'waiting', waiting_on: 'ci' }]);
    if (accepted) return at(rest, path, [{ leg: 'merge', state: 'ready', waiting_on: null }]);
  }
  // Adjudicated: merge, ready — or waiting on the owner when the answer parked it (the owner took
  // the change over by hand).
  if (adjudication) return at('adjudicated', path, [{ leg: 'merge', state: adjudication === 'merge' ? 'ready' : 'waiting', waiting_on: adjudication === 'merge' ? null : 'owner' }]);
  // `review` waits on ci while the head's checks run, and is ready once they finish.
  const wait = checksDone(fact) && input.siblingCi !== 'running' ? null : 'ci';
  if (last === bounds.legs.opened || last === bounds.legs.backTo || replacementAtReviewed) {
    if (bounds.gate) {
      // The gate before the first review (B-427): open — no counted marker tested this head — is
      // `run-tests` ready; green queues `review`, ci-waited as today; red queues the back leg. A
      // fix goes straight to the next review round, whose CI wait still applies. Several home
      // PRs leave the gate open, and the gate asks the owner (B-529). B-255: the PRs outside the
      // home are gated by their own CI — while it runs, or before it reports, the round waits on
      // `ci` (a short wait), never on the owner.
      if (last === bounds.legs.opened) {
        if (input.gate === 'open') return at(last, path, [{ leg: 'run-tests', state: 'ready', waiting_on: null }]);
        if (input.gate === 'red') return at(last, path, [{ leg: bounds.back, state: 'ready', waiting_on: null }]);
        if (input.gate === 'ci') return at(last, path, [{ leg: 'review', state: 'waiting', waiting_on: 'ci' }]);
      }
      if (reReview && spent) return at(last, path, [{ leg: 'review-resolution', state: wait ? 'waiting' : 'ready', waiting_on: wait }]);
      if (fixed && spent && bounds.adjudicates) return question();
    }
    return at(last, path, [{ leg: 'review', state: wait ? 'waiting' : 'ready', waiting_on: wait }]);
  }
  if (approved) return at('reviewed', path, [{ leg: 'merge', state: 'ready', waiting_on: null }]);
  // Changes requested: the back leg (`fix`, `address`), until the course's rounds run out; then
  // adjudicate, or merge waiting on the owner (listed under Needs you, §14) on a course with no
  // adjudicate leg. `pending`: the back leg's last claim ended and its work has not landed yet —
  // the owner's conversation (`create-spec`'s `address`) is under way — so the leg waits on the
  // `owner` rather than being offered again on every sync.
  if (spent) {
    if (!bounds.adjudicates) return at('reviewed', path, [{ leg: 'merge', state: 'waiting', waiting_on: 'owner' }]);
    // The third round's blockers are the owner's (B-110): no agent reproduces anything — the
    // third pair of eyes is the person's. `adjudicate` waits on them, and the decision posted
    // (R-BTN-78) carries their question and the PR holding the blockers to Needs you, answered
    // through Baton (`baton owner resolve <repository> <ticket> review-rounds-<n> merge|owner|round`).
    // A course without the gate keeps its own adjudicate: a fresh reader, ready as before.
    if (!bounds.gate) return at('reviewed', path, [{ leg: 'adjudicate', state: 'ready', waiting_on: null }]);
    return question();
  }
  if (pending) return at('reviewed', path, [{ leg: bounds.back, state: 'waiting', waiting_on: 'owner' }]);
  return at('reviewed', path, [{ leg: bounds.back, state: 'ready', waiting_on: null }]);
}

function isReplacementAtReviewed(station: string, reviews: PlaceInput['reviews']): boolean {
  return station === 'reviewed' && reviews.current.length === 0 && reviews.historical.length > 0;
}

/** A wildcard match, not a regex: `*` matches any run of characters (the same walk the core's
 * branch-holder uses, at most |branch| × |pattern| steps — a star never backtracks twice). */
export function branchMatches(pattern: string, branch: string): boolean {
  const p = pattern.toLowerCase();
  const b = branch.toLowerCase();
  let i = 0;
  let j = 0;
  let star = -1;
  let mark = 0;
  while (i < b.length) {
    if (j < p.length && (p[j] === b[i] || p[j] === '*')) {
      if (p[j] === '*') {
        star = j++;
        mark = i;
      } else {
        i++;
        j++;
      }
    } else if (star >= 0) {
      i = ++mark;
      j = star + 1;
    } else {
      return false;
    }
  }
  while (j < p.length && p[j] === '*') j++;
  return j === p.length;
}

/** GitHub's owner and repository names ignore case. */
export const sameRepo = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** The PRs a ticket's `prs:` names, each as its repository and number: a bare number or `#n` is
 * the home repository's (`home`, `owner/name`, null when unknown); a pull-request URL —
 * `https://<host>/<owner>/<name>/pull/<n>` — names its own (B-29). */
export function prRefs(prs: unknown[], home?: string | null): { repository: string | null; number: string }[] {
  const out: { repository: string | null; number: string }[] = [];
  for (const p of prs) {
    const text = String(p).trim();
    if (/^#?\d+$/.test(text)) out.push({ repository: home ?? null, number: text.replace(/^#/, '') });
    let url = text.replace(/[?#].*$/, '');
    // Old ticket links may name a tab on the PR. Trim only trailing segments until the shape fits.
    for (let i = 0; i < 8 && url.startsWith('http'); i++) {
      const ref = parsePrUrl(url);
      if (ref) { out.push({ repository: ref.path, number: ref.number }); break; }
      url = url.slice(0, url.lastIndexOf('/'));
    }
  }
  return out;
}

/** Whether `ref` names fact `f`: the same number in the same repository, a fact with no
 * `repository` being the home's (`home`); with the home unknown, any repository's (B-29). */
const refNames = (ref: { repository: string | null; number: string }, f: { number: number; repository?: string }, home?: string | null): boolean => {
  if (ref.number !== String(f.number)) return false;
  const repo = f.repository ?? home ?? null;
  return ref.repository == null || repo == null || sameRepo(ref.repository, repo);
};

/** The course's branch patterns ready to match (R-BTN-51): the current and previous ones, the
 * default when it names none. `{repository}` names the ticket's home repository (its Baton id),
 * whichever repository the branch is in — a sibling's PR branch carries the home's name too
 * (B-29) — so it matches anything: which repositories are read at all is `ticketOwns`'s
 * `repos:` check. */
export const matchPatterns = (branchPatterns?: string[]): string[] =>
  (branchPatterns?.length ? branchPatterns : [DEFAULT_BRANCH_PATTERN]).map((p) => p.replace(/\{repository\}/g, '*'));

/** Whether fact `f` is in a repository ticket `t` reads: its home (`home`; a fact with no
 * `repository` is the home's), or one its `repos:` names (B-29). The adapter reads a sibling's
 * reviews and checks only for a ticket naming it, so a match outside these is a list-only fact. */
const readsRepo = (t: Pick<SourceTicket, 'repos'>, f: { repository?: string }, home?: string | null): boolean => {
  const repo = f.repository ?? home ?? null;
  return repo == null || home == null || sameRepo(repo, home) || (t.repos ?? []).some((r) => sameRepo(r, repo));
};

/** Whether PR `number` on head branch `head`, in `pr.repository` (absent, the home, `repository`),
 * is one of ticket `t`'s: listed in its `prs:`, or on a branch one of `patterns` (from
 * `matchPatterns`) maps to it. A PR in another repository is the ticket's only when the ticket
 * names that repository in `repos:` (B-29). */
export function ticketOwns(t: Pick<SourceTicket, 'id' | 'repos' | 'course'>, pr: Pick<PrFact, 'number' | 'head' | 'repository' | 'sameRepository'>, patterns: string[], repository?: string | null): boolean {
  if (!readsRepo(t, pr, repository)) return false;
  return prRefs((t.course as { prs?: unknown[] } | undefined)?.prs ?? [], repository).some((r) => refNames(r, pr, repository))
    || (pr.sameRepository !== false && patterns.some((p) => branchMatches(p.replace(/\{ticket\}/g, t.id), pr.head)));
}

/** A ticket's PRs as one change (B-29): `close` writes each line on one PR, so a verdict, an
 * adjudication or a push on any of them is the change's; `review` waits on every open PR's
 * checks; and the change is merged when every PR is. One PR is itself. */
function together(facts: PrFact[]): PrFact {
  if (facts.length === 1) return facts[0];
  const open = facts.filter((f) => f.state === 'open');
  const pushes = facts.flatMap((f) => (f.pushes?.length ? f.pushes : [f.pushedAt])).sort((a, b) => a - b);
  return {
    number: Math.min(...facts.map((f) => f.number)), head: facts[0].head, repository: facts[0].repository,
    state: open.length ? 'open' : 'merged', pushedAt: Math.max(...pushes), pushes,
    checks: open.flatMap((f) => f.checks), reviews: facts.flatMap((f) => f.reviews),
  };
}

/** The `create-pr` course's stations (R-BTN-74, R-BTN-131), and the `pr` course's: the
 * ticket's PRs are its `course.prs` and every open-or-merged fact whose head branch matches the
 * pattern, in its home or a repository its `repos:` names; several are read together as one
 * change (`together`, B-29) — and every PR merged is `merged`, the end station. No PR is
 * `filed`, with `implement` waiting while a dependency or an open child is not done. `graph` is the course file. */
export function stationsPr(ctx: { tickets: SourceTicket[]; facts: PrFact[]; branchPatterns?: string[]; closed: Set<string>; done?: Set<string>; repository?: string | null; graph?: PrGraph; baton?: BatonRecord; defaultHead?: string; defaultChecks?: (string | null)[] }): StationsResult {
  const graph = ctx.graph ?? {};
  const stations: Record<string, PostedStation> = {};
  const patterns = matchPatterns(ctx.branchPatterns);
  const markers: StationsResult['markers'] = [];
  const bounds = boundsOf(graph);
  const record = ctx.baton?.legs ?? [];
  const stationQuestions = new Map((ctx.baton?.station_questions ?? []).map((q) => [q.ticket, q]));
  const verdictByUrl = new Map<string, PrFact['reviews'][number]>();
  if (bounds.gate) for (const f of ctx.facts) for (const v of f.reviews) {
    if (v.url && verdictOf(v) != null) verdictByUrl.set(v.url, v);
  }
  // A dependency counts once it is closed `done` (R-BTN-74); `done` absent, every closed id.
  const done = ctx.done ?? ctx.closed;
  // B-257: a course with the person leg `confirm` places a ticket whose implement answered
  // `delivered` from Baton's own record of that run — no PR and no line in git says it.
  const delivers = (graph.legs?.[CONFIRM_LEG] as { kind?: unknown } | undefined)?.kind === 'person';
  // The loops a ticket already made through `delivered` and back to `filed` by a person's word,
  // carried in front of its path so the posted path extends Baton's (R-BTN-10).
  const prefixes = new Map<string, Step[]>();
  for (const t of ctx.tickets) {
    if (ctx.closed.has(t.id)) continue; // closed tickets are the `closed` list, not stations
    // Closed unmerged PRs do not drive placement or gate decisions.
    const mine = ctx.facts.filter((f) => f.state !== 'closed' && ticketOwns(t, f, patterns, ctx.repository));
    const open = mine.filter((f) => f.state === 'open');
    const isHome = (f: PrFact) => f.repository == null || ctx.repository == null || sameRepo(f.repository, ctx.repository);
    const home = open.filter(isHome);
    const ci = siblingCiOf(open.filter((f) => !isHome(f)));
    const recorded = ctx.baton?.outside?.positions[t.id];
    if (bounds.gate && graph.legs?.decide && recorded?.path?.at(-1)?.leg === 'decide') {
      const next = recorded.station === 'reviewed' ? 'fix'
        : !mine.length && recorded.station === 'fixed' ? 'review'
          : !mine.length && recorded.station === 'adjudicated' ? 'run-tests' : null;
      if (next && graph.legs[next]) {
        // B-427: no decide answer queues a merge directly. At adjudicated with PRs, the
        // placement below runs the pre-merge gate, or waits on or fixes a sibling's CI
        // (S-BTN-230).
        stations[t.id] = at(recorded.station, recorded.path, [{ leg: next, state: 'ready', waiting_on: null }]);
        continue;
      }
    }
    const question = stationQuestions.get(t.id);
    let questionPlacement: PostedStation | undefined;
    if (bounds.gate && recorded?.station === 'reviewed' && recorded.path?.at(-1)?.leg === 'review' && question) {
      // The person leg owns this question. Do not also post the legacy decision for fix.
      if (recorded.next_leg === 'decide' && graph.legs?.decide && (open.length > 0 || mine.length === 0)) {
        stations[t.id] = at('reviewed', recorded.path, [{ leg: 'decide', state: 'ready', waiting_on: null }]);
        continue;
      }
      // Use the traversal's round number, not the number of reviews left in the journal.
      // Closing an unmerged PR leaves the ticket and its decision in place.
      const round = recorded.path.filter((step) => isReviewRound(step.leg)).length;
      const decision = reviewQuestionDecision(round, question.value, question.evidence.split('#')[0]);
      const answer = ctx.baton?.answers?.find((a) => a.ticket === t.id && a.decision === decision.id);
      questionPlacement = reviewQuestionPlacement(recorded.path, decision, answer?.answer, mine.some((f) => f.state === 'open'));
      if (!mine.length) {
        stations[t.id] = questionPlacement;
        continue;
      }
    }
    const ran = delivers ? deliveredRuns(record, t.id) : { count: 0, pending: false };
    if (!mine.length && ran.pending) {
      // B-257: the newest implement run answered `delivered` and no PR stands — the ticket waits
      // at `delivered` on the person leg, the evidence the run's end recorded (its commit and
      // `detail`) on the ticket's view where the person answers.
      stations[t.id] = at(DELIVERED_STATION, [...deliveredLoops(ran.count - 1), { leg: 'implement', reached: DELIVERED_STATION }], [{ leg: CONFIRM_LEG, state: 'ready', waiting_on: null }]);
      continue;
    }
    if (!mine.length) {
      // Posted depends_at is gated by core; only a legacy source uses this wait for dependencies.
      const waiting = t.depends_at ? [] : t.depends_on.filter((d) => !done.has(d));
      const ready = waiting.length === 0 && t.blocked_by.length === 0;
      const waitingOn = waiting.length ? 'dependencies' : t.blocked_by.length ? 'children' : null;
      stations[t.id] = {
        station: 'filed', path: deliveredLoops(ran.count), next_leg: 'implement', next_source: 'course', handoff_url: null,
        next: [{ leg: 'implement', state: ready ? 'ready' : 'waiting', waiting_on: waitingOn }], bars: {},
      };
      continue;
    }
    if (ran.count > 0) prefixes.set(t.id, deliveredLoops(ran.count));
    if (!bounds.gate) {
      stations[t.id] = placeOf(together(mine), graph, bounds);
      continue;
    }
    // The gate (B-110): each PR's markers count only as the evidence Baton recorded for a
    // gate or merge preflight of this ticket (the claim's nonce and its evidence sha, read with
    // the sync's observation) — a pusher can write any trailer, not Baton's record. A counted
    // marker changes no tree, so it is no push. A preparation that only materializes the
    // failed tree isn't a fix either. The gate's state is read in commit order.
    const counted = new Map(mine.map((f) => [f, f.commits ? verifiedMarkers(f.commits, t.id, record) : []] as const));
    const fixes = record.filter((r) => r.ticket === t.id && r.leg === 'fix' && r.reached === 'fixed');
    const fixed = new Set(fixes.map((r) => r.evidence));
    const preparations = new Map(mine.map((f) => [f, unchangedPreparations(f.commits ?? [], counted.get(f)!, fixed)] as const));
    const mineAnswers = (ctx.baton?.answers ?? []).filter((a) => a.ticket === t.id);
    const answers = new Map(mineAnswers.map((a) => [a.decision, a.answer] as const));
    const roundAnswers = mineAnswers.flatMap((a): RoundAnswer[] => {
      const m = /^review-rounds-(\d+)(?:-after-gate)?$/.exec(a.decision);
      if (!m || !bounds.adjudicates || Number(m[1]) < bounds.rounds || typeof a.answered_at !== 'number'
        || (a.answer !== 'round' && a.answer !== 'merge' && a.answer !== 'owner')) return [];
      return [{ at: a.answered_at, rounds: Number(m[1]), answer: a.answer }];
    });
    const fact = together(mine);
    // Recorded reviews are ticket-wide; only current PRs can drive the next merge or fix.
    const activeReviewRefs = new Set(fact.reviews.map((v) => v.url));
    const reviews = recordedReviews(record, t, ctx.repository, verdictByUrl, activeReviewRefs);
    const reviewFixes = fixes.flatMap((f) => f.from === 'reviewed' && f.finished_at != null ? [f.finished_at] : []);
    const fixesByQuestion = reviews.current.map((v, index) => {
      const question = v.url ? reviews.questions.get(v.url) : undefined;
      if (!question) return undefined;
      const round = index === reviews.current.length - 1 && recorded?.station === 'fixed' && recorded.path
        ? recorded.path.filter((step) => isReviewRound(step.leg)).length : reviews.historical.length + index + 1;
      const decision = reviewQuestionDecision(round, question, null);
      const answeredAt = mineAnswers.find((a) => a.decision === decision.id && decision.options?.some((o) => o.id === a.answer))?.answered_at;
      const reviewIndex = record.findIndex((r) => r.evidence === v.url && r.ticket === t.id && r.leg === 'review');
      return answeredAt == null ? undefined : record.slice(0, reviewIndex).findLast((f) => f.ticket === t.id && f.leg === 'fix'
        && f.reached === 'fixed' && f.from === 'reviewed' && f.finished_at != null && f.finished_at >= answeredAt);
    });
    const questionFix = fixesByQuestion.at(-1);
    const questionFixes = fixesByQuestion.flatMap((f) => f?.finished_at == null ? [] : [f.finished_at]);
    const commits = mine.flatMap((f) => commitEvents(f, counted.get(f)!, roundAnswers, preparations.get(f)!));
    const conflicts = new Set(home.flatMap((f) => counted.get(f)!.filter((m) => m.mergeConflict).map((m) => m.sha)));
    const lastReviewOrConflict = record.find((r) => r.ticket === t.id
      && (reviews.legs.has(r.evidence) || conflicts.has(r.evidence)));
    const pendingConflictReview = lastReviewOrConflict != null && conflicts.has(lastReviewOrConflict.evidence);
    // B-255: a PR outside the home — a `repos:` repository's, B-182's plain-git home whose every
    // PR is on a code repository — is gated by its own CI, the forge's checks on its head, never
    // by the owner. Both halves must pass: the home PR's marker (exactly as before) and every
    // sibling's CI. Red on either routes to the back leg; an open home gate runs the tests first;
    // a sibling's CI still running (or not reported yet) waits on `ci`.
    const pr = home[0];
    const head = pr?.commits?.at(-1)?.sha;
    const observedHead = pr?.headSha ?? pr?.headOid;
    const readableHead = head && (!observedHead || observedHead === head);
    let homeGate = !pr ? 'green' : !readableHead ? 'open'
      : gateOfBranch(pr.commits!, counted.get(pr)!, ctx.defaultHead, preparations.get(pr)!);
    // S-BTN-439: only first review can reuse green on unchanged PR content across base moves.
    // A red on another base still calls for a retest, not a fix.
    if (homeGate === 'open' && readableHead
      && gateOfBranch(pr.commits!, counted.get(pr)!, undefined, preparations.get(pr)!) === 'green') homeGate = 'green';
    const hasDraft = open.some((f) => f.draft);
    // B-529: several home PRs leave the gate open, so `run-tests` asks the owner about their heads.
    const combine = (homeGate: 'open' | 'red' | 'green'): PlaceInput['gate'] => homeGate === 'red' && home.length === 1 || ci === 'red' ? 'red'
      : home.length > 1 ? ci === 'running' ? 'ci' : 'open'
        : homeGate === 'open' ? 'open'
          : ci === 'running' ? 'ci'
            // Sync only reads. Queue the write-capable gate to clear drafts on green CI.
            : hasDraft ? 'open' : 'green';
    const gate = combine(homeGate);
    // The PR the owner reads: the newest open one with a verdict asking for changes, else the
    // first open one.
    const withChanges = open.filter((f) => f.reviews.some((r) => verdictOf(r) === 'changes'));
    const url = (withChanges.at(-1) ?? open[0] ?? mine[0]).url ?? null;
    const journal = record.filter((r) => r.ticket === t.id);
    const position = graph.legs?.reconcile && recorded?.path && ['pr-open', 'reviewed', 'fixed', 'adjudicated'].includes(recorded.station)
      ? { station: recorded.station, path: recorded.path } : undefined;
    // Only a gate run after the latest review, fix or adjudication can authorize merge.
    const phaseEnd = journal.findIndex((r) => isReviewRound(r.leg) || r.leg === 'fix' || r.leg === 'adjudicate');
    const phase = phaseEnd < 0 ? journal : journal.slice(0, phaseEnd);
    const mergeRuns = new Set(phase.filter((r) => (r.leg === 'run-tests' || r.leg === 'merge')
      && (r.reached === 'reviewed' || r.reached === 'adjudicated')).map((r) => r.evidence));
    const testedMergeGate = !pr ? 'green' : !readableHead ? 'open'
      : gateOfBranch(pr.commits!, counted.get(pr)!, ctx.defaultHead, preparations.get(pr)!,
        (m) => mergeRuns.has(m.sha) && (m.tests === 'red' || m.sha === head));
    // The green marker is a new PR head. Its checks can fail or still be registering.
    const homeCi = testedMergeGate === 'green' && pr ? siblingCiOf([pr]) : 'green';
    const checkedMergeGate = combine(homeCi === 'red' ? 'red' : testedMergeGate);
    const mergeGate = checkedMergeGate === 'green' && homeCi === 'running' ? 'ci' : checkedMergeGate;
    // S-BTN-380: keep approval across the recorded preparation and only
    // subsequent verified gate markers. A new push needs another review.
    const path = position?.path ?? [];
    const last = path.findLastIndex((s) => s.leg !== 'run-tests');
    const retest = position?.station === 'reviewed' && path[last]?.leg === 'fix'
      && path[last].reached === 'reviewed' && path[last - 1]?.reached === 'reviewed';
    const prepared = journal[phaseEnd];
    const prior = path[last]?.leg === 'reviewed-by-hand'
      ? path.slice(0, last).findLast((s) => !['run-tests', 'reviewed-by-hand'].includes(s.leg)) : undefined;
    const reapproved = position?.station === 'reviewed' && prior?.leg === 'fix' && prior.reached === 'reviewed';
    const renewed = reapproved && recorded?.hand_review_ref
      ? verdictsOf(fact).find((v) => v.url === recorded.hand_review_ref) : undefined;
    const expected = reapproved ? renewed?.headSha
      : prepared?.leg === 'fix' && prepared.from === 'reviewed' && prepared.reached === 'reviewed' ? prepared.evidence : undefined;
    const retestChanged = (retest || reapproved) && (open.length !== 1 || !readableHead || !expected
      || contentHeads(pr.commits!, counted.get(pr)!.filter((m) => mergeRuns.has(m.sha) && m.sha !== expected))(head) !== expected);
    const approval = retest ? path.slice(0, last).findLast((s) => s.leg !== 'run-tests') : path[last];
    const outsideVerdict = position?.station === 'reviewed' && !retestChanged
      && ['reviewed-by-hand', 'reconcile'].includes(approval?.leg ?? '')
      ? renewed ?? verdictsOf(fact).at(-1) : undefined;
    const input = {
      gate, mergeGate, siblingCi: ci, outsideVerdict, commits, answers, roundAnswers, url, reviewFixes, reviews, position, questionFix, questionFixes, pendingConflictReview,
      reviewRuns: recorded?.run_counts?.review, retestChanged,
    };
    const fixedPlacement = position?.station === 'fixed' && fact.state === 'open' && !pendingConflictReview
      && open.length === 1 && home.length === 1 && home[0].sameRepository !== false
      ? noPushPlacement(position.path, home[0], counted.get(home[0])!, journal, input, bounds) : undefined;
    let placed = (fact.state === 'open' ? questionPlacement : undefined) ?? fixedPlacement ?? placeOf(fact, graph, bounds, false, input);
    const waiting = home.length === 1 && home[0].commits && defaultRedWait(home[0].commits, counted.get(home[0])!, journal);
    // A reproduced home failure never excuses a red check on a sibling PR.
    // B-427: no gate runs at `fixed`; a fix goes on to its CI-waited review.
    if (waiting && !retestChanged && ci !== 'red' && fact.state === 'open' && !questionPlacement && (position ?? placed).station !== 'fixed') {
      const { station, path } = position ?? placed;
      const ready = !waiting.unchanged || (ctx.defaultHead != null && waiting.marker.base !== ctx.defaultHead
        && ctx.defaultChecks != null && siblingCiOf([{ checks: ctx.defaultChecks }]) === 'green');
      placed = at(station, path, [{ leg: 'run-tests', state: ready ? 'ready' : 'waiting', waiting_on: ready ? null : DEFAULT_CI }]);
    }
    const queued = position && recorded?.next_leg;
    // A changed gate can retire a queued leg without moving the recorded station.
    if (!questionPlacement && queued && placed.station === position.station && placed.next_leg && placed.next_leg !== queued
      && (position.station === 'fixed' || retestChanged || isReplacementAtReviewed(position.station, reviews)
        || (position.station === 'pr-open' && (hasDraft || home.length > 1) && (gate === 'open' || gate === 'red'))
        // S-BTN-230: reconciliation can queue a home gate for a sibling-only
        // change. Once no draft needs clearing, sibling CI owns that gate.
        || (position.station === 'pr-open' && ['run-tests', 'review', bounds.back].includes(queued) && !home.length && open.length > 0
          && !hasDraft && (placed.next_leg === 'review' || placed.next_leg === bounds.back))
        // S-BTN-439: a head this sync could not read says nothing about the content; keep the review.
        || (position.station === 'pr-open' && queued === 'review' && placed.next_leg === 'run-tests' && readableHead)
        || (queued === 'merge' && (placed.next_leg === 'run-tests' || placed.next_leg === bounds.back))
        || (queued === 'run-tests' && placed.next_leg === 'merge')
        // S-BTN-230: after the owner's accept, sibling CI moves the offer between the pre-merge
        // gate, a CI-waited merge and fix; a later CI retry replaces a fix that has not run.
        || (position.station === 'adjudicated' && position.path.at(-1)?.leg === 'decide'
          && ['run-tests', 'merge', 'fix'].includes(queued) && ['run-tests', 'merge', 'fix'].includes(placed.next_leg))
        || queued === 'adjudicate' || placed.next_leg === 'adjudicate')) {
      placed.next.push({ leg: queued, state: 'waiting', waiting_on: 'exhausted' });
    }
    stations[t.id] = placed;
    // The gate's counted markers: evidence in git (R-BTN-46), each ref a sha Baton recorded and
    // its nonce the claim's — the sync's placement input beside the pushes, never the counter.
    for (const m of [...counted.values()].flat()) markers.push({ ticket: t.id, leg: m.leg ?? 'run-tests', ref: m.sha, claim_nonce: m.claim });
  }
  for (const [id, loops] of prefixes) stations[id] = { ...stations[id], path: [...loops, ...stations[id].path] };
  return { stations, markers, course_data: {} };
}

/** B-257: the station `create-pr`'s `implement` reaches when it finds the ticket already on the
 *  default branch, and the person leg that waits there. */
export const DELIVERED_STATION = 'delivered';
export const CONFIRM_LEG = 'confirm';

/** B-257: a ticket's `implement` runs that reached `delivered`, by Baton's record (newest first,
 *  `Claims.syncRecord`): how many, and whether the newest implement run is one — the ticket then
 *  waits on the person, unless a PR stands. */
function deliveredRuns(record: RecordedLeg[], ticket: string): { count: number; pending: boolean } {
  const runs = record.filter((r) => r.ticket === ticket && r.leg === 'implement');
  return { count: runs.filter((r) => r.reached === DELIVERED_STATION).length, pending: runs[0]?.reached === DELIVERED_STATION };
}

/** `n` passes of `filed → delivered → filed`: each a delivered answer a person sent back. */
const deliveredLoops = (n: number): Step[] =>
  Array.from({ length: Math.max(0, n) }, () => [{ leg: 'implement', reached: DELIVERED_STATION }, { leg: CONFIRM_LEG, reached: 'filed' }]).flat();

/** The `create-spec` course's stations (R-BTN-131, B-96): a specification's PR is a branch-pattern
 *  PR like any other, so an open or merged one is placed by `create-pr`'s own walk (`placeOf` with
 *  this course's leg names: `converse` opened the PR at `spec-open`, `address` takes a round's
 *  findings to the owner and a push back to `spec-open`, a `changes` verdict queues `address`
 *  until three rounds are spent and then `adjudicate`, and an `approve` queues `merge`).
 *
 *  Both interactive legs are the owner's session, which Baton neither runs nor waits for inside a
 *  claim; each one's `close` commits a marker line (R-BTN-83, `prClose`) — `{ticket, leg:
 *  'converse', reached: 'requested'}` when the design conversation begins, `{ticket, leg:
 *  'address', reached: 'reviewed'}` when an address round ends in the owner's hands. Both are
 *  signals, never steps: no posted path ever carries them, so the board sees no path off the graph
 *  (§2e) and the ticket's path stays where the PR facts put it.
 *
 *  A ticket with no PR has not left `requested`, so:
 *  - no `converse` line, its `converse` is `ready` (a claim runs it: it prints the session's
 *    command and prompt and suspends; its close writes the line), a dependency still open or an
 *    open child holding it as `stationsPr` holds `implement` (`dependencies`, `children`); and
 *  - such a line, the ticket waits on the `owner` — the sync does not offer `converse` again
 *    while the line stands, so one conversation, not one per sync — until its PR lands and the
 *    next reading places it at `spec-open`.
 *
 *  An `address` round, once suspended, is the same: `placeOf` reads the ticket's `address` lines
 *  against its timeline's `address` steps, and one more line than steps means the last round's
 *  claim ended and its work has not landed — `address` waits on the `owner` until the push lands
 *  and the timeline's steps catch it up. */
export function stationsSpec(ctx: {
  tickets: SourceTicket[];
  facts: PrFact[];
  branchPatterns?: string[];
  closed: Set<string>;
  done?: Set<string>;
  repository?: string | null;
  graph?: PrGraph;
}): StationsResult {
  const graph = ctx.graph ?? {};
  const stations: Record<string, PostedStation> = {};
  const patterns = matchPatterns(ctx.branchPatterns);
  const done = ctx.done ?? ctx.closed;
  const bounds: PrBounds = {
    legs: SPEC_LEGS, back: SPEC_LEGS.back,
    rounds: graph.legs?.review?.max_runs ?? CREATE_SPEC_COURSE.legs.review.max_runs, adjudicates: graph.legs?.adjudicate != null,
    gate: false,
  };
  // A malformed close is the history fold's to skip, never this function's.
  const marks = specMarkersOf(ctx.tickets);
  for (const t of ctx.tickets) {
    if (ctx.closed.has(t.id)) continue;
    // A closed unmerged PR counts as none — the same reading as `stationsPr`, and the rule that
    // takes a conversation's PR closed unmerged back to `requested`: the line still says the
    // conversation ran, so such a ticket waits on the owner until its spec lands; an `address` PR
    // so closed leaves the ticket waiting on the owner at its round, exactly as before the close
    // (closing the PR is not an answer the board can read; the owner re-files or reopens).
    const mine = ctx.facts.filter((f) => f.state !== 'closed' && ticketOwns(t, f, patterns, ctx.repository));
    if (!mine.length) {
      const waiting = t.depends_at ? [] : t.depends_on.filter((d) => !done.has(d));
      const blocked = waiting.length ? 'dependencies' : t.blocked_by.length ? 'children' : null;
      // A blocked start is `waiting` whatever the conversation did; an unblocked one that has
      // begun waits on the owner in the session; one that has not is ready for its claim. The
      // path stays empty: `converse`'s only outcome is `spec-open`, which no PR has reached.
      const wait = blocked ?? (marks.conversed.has(t.id) ? 'owner' : null);
      stations[t.id] = at('requested', [], [{ leg: 'converse', state: wait ? 'waiting' : 'ready', waiting_on: wait }]);
      continue;
    }
    const fact = together(mine);
    const path = timelineOf(fact, bounds.legs);
    // A suspended address round: the leg's lines outrun the timeline's address steps — the push
    // that lands the round's work is the next `address` step, and until it appears the round's
    // claim has ended with its evidence not on the PR.
    const pending = (marks.addressed.get(t.id) ?? 0) > backRunsOf(path, bounds.legs);
    stations[t.id] = placeOf(fact, graph, bounds, pending);
  }
  return noMarkers(stations);
}

/** The `review-pr` course's stations (R-BTN-131). The ticket names the PR to review in `prs:`
 * (it is someone else's, so no branch pattern finds it). Each verdict is a `review` round,
 * reaching `approved` or `changes-requested`; a `<!-- baton:concluded -->` comment after them is
 * the `conclude` leg. Placed:
 * - no PR found: `requested`, `review` waiting on `pr`;
 * - concluded, or the last verdict approves: that end;
 * - the PR merged or closed, or the course's review rounds spent: `conclude` ready;
 * - otherwise `review` — before its first round waiting while a dependency is not closed done or
 *   an open child blocks it; waiting on ci while the head's checks run; and after a verdict asking
 *   for changes, waiting on the `author` until a push lands after it. */
export function stationsReviewPr(ctx: { tickets: SourceTicket[]; facts: PrFact[]; closed: Set<string>; done?: Set<string>; repository?: string | null; graph?: PrGraph }): StationsResult {
  const rounds = ctx.graph?.legs?.review?.max_runs ?? 3;
  const done = ctx.done ?? ctx.closed;
  const stations: Record<string, PostedStation> = {};
  for (const t of ctx.tickets) {
    if (ctx.closed.has(t.id)) continue;
    // By repository and number: two repositories may both have a PR #7; and only in a
    // repository the ticket reads, as `ticketOwns` (B-29).
    const refs = prRefs((t.course as { prs?: unknown[] } | undefined)?.prs ?? [], ctx.repository);
    const fact = ctx.facts.find((f) => readsRepo(t, f, ctx.repository) && refs.some((r) => refNames(r, f, ctx.repository)));
    if (!fact) {
      stations[t.id] = at('requested', [], [{ leg: 'review', state: 'waiting', waiting_on: 'pr' }]);
      continue;
    }
    const verdicts = verdictsOf(fact);
    const path: Step[] = verdicts.map((v) => ({ leg: 'review', reached: verdictOf(v) === 'approve' ? 'approved' : 'changes-requested' }));
    const station = path.at(-1)?.reached ?? 'requested';
    if (station === 'approved' && fact.state === 'open') {
      stations[t.id] = at('approved', path, []);
      continue;
    }
    const lastVerdict = verdicts.at(-1)?.submittedAt ?? Number.NEGATIVE_INFINITY;
    if (fact.reviews.some((r) => r.submittedAt > lastVerdict && markerOf(r, CONCLUDED))) {
      stations[t.id] = at('concluded', [...path, { leg: 'conclude', reached: 'concluded' }], []);
      continue;
    }
    if (fact.state !== 'open' || path.length >= rounds) {
      stations[t.id] = at(station, path, [{ leg: 'conclude', state: 'ready', waiting_on: null },
        ...(ctx.graph?.legs?.reconcile ? [{ leg: 'review', state: 'waiting' as const, waiting_on: 'exhausted' }] : [])]);
      continue;
    }
    const pushes = fact.pushes?.length ? fact.pushes : [fact.pushedAt];
    // The first round waits like any course's start leg: on a dependency not closed done, then on
    // an open child (R-BTN-74).
    const before = path.length ? null : !t.depends_at && t.depends_on.some((d) => !done.has(d)) ? 'dependencies' : t.blocked_by.length ? 'children' : null;
    const wait = before ?? (station === 'changes-requested' && !pushes.some((p) => p > lastVerdict) ? 'author' : checksDone(fact) ? null : 'ci');
    stations[t.id] = at(station, path, [
      { leg: 'review', state: wait ? 'waiting' : 'ready', waiting_on: wait },
      { leg: 'conclude', state: 'ready', waiting_on: null },
    ]);
  }
  return { stations, markers: [], course_data: {} };
}

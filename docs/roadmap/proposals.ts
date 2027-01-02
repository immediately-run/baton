// Read the proposal, product pages and ticket links at the same revision.
export const revision = '145d7662feed84fc53432b312c7d7e04aacb0b9a';

type Proposal = {
  id: string;
  title: string;
  why: string;
};

type Step = Proposal & {
  start: string;
  finish: string;
};

type Group<T> = { name: string; items: T[] };

// Order is the recommendation. Only the first item is the proposed focus.
export const sequence: Group<Step>[] = [
  {
    name: 'Reduce manual rescues',
    items: [
      {
        id: 'operational-evidence',
        title: 'Find out why work stopped',
        why: 'A hold can disappear while the ticket still waits for a runner. Trace the retry to the next attempt so we can tell which interventions helped and which failures to fix first.',
        start: 'Start with the fourteen held tests in the investigation plan. Inventory 20–30 incidents and reserve at least five for blind evaluation. On 5–10 others, compare the CLI and API with a local, read-only MCP experiment.',
        finish: 'Show a diagnosis with sources, a justified “unknown” and the outcome of a retry. Rank gaps by human time lost. Pursue remote MCP only for better answers or less effort at comparable accuracy. Stop on any unintended write or disclosure.',
      },
      {
        id: 'green-fix-routing',
        title: 'Retest a change that needs no fix',
        why: 'A host failure can leave a green tree waiting for an owner because the fix leg had nothing to push. This is a small, measurable way to cut repeat rescues.',
        start: 'Test an unchanged tree where the failure no longer reproduces. Only part 2 remains: B-496 lets the fix leg report evidence from the PR and the default branch. Keep the existing timeout and moved-head checks.',
        finish: 'The same red tree gets one evidence-backed return to the test gate, with no dummy commit. A repeat failure cannot loop and a real regression still blocks landing.',
      },
      {
        id: 'owner-question-routing',
        title: 'Give each owner question one home',
        why: 'Once routine retries fall away, the questions that need judgment should reach the owner exactly once. New create-pr questions already use the decide leg.',
        start: 'Inventory outstanding posted decisions for B-524. Decide whether to migrate now or fold the migration into park and reply. Keep existing answers and links intact.',
        finish: 'Every open question has one reachable answer path in Needs you. Replaying a late answer cannot advance a ticket twice. Retire the old input only after reconciling all questions.',
      },
      {
        id: 'dashboard-first-use',
        title: 'Make the next action obvious',
        why: 'A handoff can look like a failure. The evidence and question paths above give a new operator enough context to choose between waiting, investigating and acting.',
        start: 'Replay the first-use walkthrough with a routine handoff, a hold and a decision. Start with the ticket view, the historical explanation in B-728 and matching CLI terms.',
        finish: 'An operator joining mid-incident identifies the current blocker, previous attempt and authorized next actor in both views without mistaking an override for a required step.',
      },
    ],
  },
  {
    name: 'Prove a change reached users',
    items: [
      {
        id: 'conditions',
        title: 'Let a delivery wait for its PR',
        why: 'Keep create-pr useful on its own. A delivery ticket needs the result of a particular call, even when the PR child finished before the parent began waiting.',
        start: 'Take the call and cancellation sections. Check B-62’s prerequisites, then settle unclaimed calls in B-750 and preserve the cancellation rules in B-65. Leave unrelated timers and events aside.',
        finish: 'An early child result settles its own call once. A late result cannot settle a new invocation. Withdrawal and failure remain distinct from a merge. Waiting holds no runner.',
      },
      {
        id: 'baton-born-tickets',
        title: 'Create one child for each call',
        why: 'Now a single tracker request can coordinate a PR without making the requester manage a second issue. A lost reply must never create two children.',
        start: 'Use B-508 and B-751 for identity and publication rules. After B-750, exercise source-backed retries through B-752 then B-753. Add internal creation in B-754 and recovery in B-757. Keep internal work disabled.',
        finish: 'Retry the same invocation after a lost response and sync only the parent. Recover one child with its original publication policy. A failed source write never silently switches to internal work.',
      },
      {
        id: 'ticket-ownership',
        title: 'Bind approval to the work that runs',
        why: 'An internal child needs an approved, reproducible brief before a runner can act. A tracker edit must leave the history and the scope of the earlier approval clear.',
        start: 'Follow B-754 with B-755 and B-756. Verify the approved input on a second runner. Later publication via B-760 can wait for B-511; it need not delay the internal path.',
        finish: 'Changing the brief invalidates the old approval. A handoff recovers the approved version, and a newer tracker record cannot overwrite Baton’s course history.',
      },
      {
        id: 'production-delivery',
        title: 'Verify the rollout before closing',
        why: 'This is the first end-to-end proof. A merged PR answers the repository question. Delivery still needs the right artifact in the right environment, a working user journey and enough healthy traffic.',
        start: 'Check the remaining call prerequisites first: B-758 needs B-756 and B-757, then B-759 needs B-753 and B-65 too. Define delivery evidence in B-761. Check B-762 through B-765, including B-353 for the wait, before assembling one opt-in pilot in B-766.',
        finish: 'A healthy rollout closes after bounded observation with no idle claim. Missing traffic reaches a decision at the deadline. A rollback keeps dependent work blocked. Package with B-767 and test separate value evaluation (B-768) and nested delivery (B-769).',
      },
    ],
  },
  {
    name: 'Keep guarantees as capacity changes',
    items: [
      {
        id: 'checks-and-executors',
        title: 'Run the same course on a laptop and a fleet',
        why: 'A verified delivery gives us a real workload to compare. Spare capacity helps only when the runner meets both the course minimums and the arena’s stronger requirements.',
        start: 'Take execution requirements and attribution first (B-770 through B-776). Then test calls after B-759, fallback and attached sessions, respecting B-47. Record the actual reviewer and environment.',
        finish: 'B-780 demonstrates one server serving both arenas. A laptop can self-review where allowed. A required independent reviewer with no quota causes a visible wait; a preference permits a recorded fallback.',
      },
      {
        id: 'runner-upgrades',
        title: 'Recover a handoff without repeating work',
        why: 'Execution can move between sessions. A controller replaced mid-leg must leave a trustworthy result before we rely on that result to publish.',
        start: 'The supervised upgrade is already opt-in. Start at B-698: delay an old controller request across transfer, lose a reply and restart during recovery. Use the B-699 through B-703 drills.',
        finish: 'The stale request is fenced, the final outcome is recoverable and a forge effect occurs once. Unsupported installations drain. An unsettled operation stays visible and prevents unsafe admission.',
      },
      {
        id: 'security',
        title: 'Prove who may land a change',
        why: 'A policy declaration alone cannot protect a release. The strict arena needs the forge and a trusted publisher to enforce the evidence requirements it advertises.',
        start: 'Limit the first trial to a protected target. Verify forge protection, admitted writers and independent review for the actual candidate. Keep ordinary cooperative work usable.',
        finish: 'Demonstrate an authorized landing and refusal of a stale review, wrong writer and unauthorized control-path edit. A missing protection stops the protected path without claiming guarantees for a laptop.',
      },
      {
        id: 'verification-and-landing',
        title: 'Land the candidate that passed',
        why: 'First measure how often a moving base wastes testing. Only then can we tell whether coordinating publication saves time while preserving every required check.',
        start: 'Run a disposable comparison with full CI. B-685 needs B-684, B-680 and B-698. Add B-692 before B-686. Keep B-688 and B-690 blocked until their external prerequisites are restored and reviewed.',
        finish: 'Race a base change and a lost reply. Require zero stale or unauthorized publications, duplicate sends and missed failures. Compare confirmed deliveries and queue age. Keep suite reuse off pending separate proof and approval.',
      },
    ],
  },
  {
    name: 'Make recovery repeatable',
    items: [
      {
        id: 'issues',
        title: 'Group repeated failures into one issue',
        why: 'The earlier trials tell us which failures recur. Grouping by cause before paging a person can prevent a burst of identical interruptions.',
        start: 'Start with host records and grouping in B-472 after B-606. Test corrections to grouping before adding alert courses. Episodes need Baton-created tickets; channels need bounds, fallback and a canary.',
        finish: 'A recurring failure reopens the right issue. An operator can split a bad grouping and detect silent ingestion loss. No notification goes live before delivery failure is observable.',
      },
      {
        id: 'people-and-dashboard',
        title: 'Let an operator’s agent investigate safely',
        why: 'Invest in remote access only if the first replay showed a benefit. The same issue should be explainable in the dashboard, at the terminal and through a scoped read.',
        start: 'Check the action registry and authorization coverage first. Start with read-only investigation. Require identity and session support before personal OAuth. Keep the private observer in maintenance.',
        finish: 'Blind cases show better answers or less operator time at comparable accuracy. Revocation takes effect, a reference grants no access, and monitoring still works with no agent connected. Otherwise stop at the shared reads.',
      },
    ],
  },
];

// These are ordered for reconsideration only when the named demand appears.
export const deferred: Group<Proposal>[] = [
  {
    name: 'When delivery itself gets stuck',
    items: [
      { id: 'course-delivery-requirements', title: 'Course-defined delivery requirements',
        why: 'If verification-only work keeps waiting for an unnecessary code PR, replay the three SDK cases in a separate course. Keep existing create-pr obligations intact.' },
      { id: 'tickets-and-sources', title: 'Ticket sources and sync',
        why: 'If stale imports block progress, isolate the missing observation and test the writer or sync change that fixes it. A forge fact should be obtainable independently of a ticket import.' },
      { id: 'ticket-adopt', title: 'Owner adoption of outside work',
        why: 'If fact and reconcile legs leave legitimate outside work stranded, test a signed, recorded correction that respects the current lease.' },
      { id: 'protocol-skew', title: 'Protocol compatibility',
        why: 'Diagnostics already exist. Take B-553 when a version transition blocks compatible runners; keep the live canary deferred.' },
      { id: 'dibber-versions', title: 'Dibber version pinning',
        why: 'Finish the remaining arena pin in B-631 when mixed versions threaten consistent ticket reads. Confirm the coordinator and store checks on both sides.' },
      { id: 'arena-fairness', title: 'Fair runner time across arenas',
        why: 'If one arena starves on a shared key, measure occupied time with B-741 before changing dispatch. Compare eligible work and wait times across arenas.' },
      { id: 'partial-prs', title: 'Partial pull requests',
        why: 'If one unit genuinely needs successive partial landings, try an owner-marked PR. The next pass must earn fresh review and test evidence.' },
    ],
  },
  {
    name: 'When people still spend too long unblocking work',
    items: [
      { id: 'hardening', title: 'Deferred hardening',
        why: 'Review the owner’s parked risks once daily rescues cease. A concrete safety failure interrupts the sequence immediately; do not wait for this review.' },
      { id: 'operator-work', title: 'Operator work and session claims',
        why: 'Owner CLI claims exist. Add discovery or join requests if people cannot find and take eligible work. Require the relevant identity and MCP support before remote claims.' },
      { id: 'leg-sessions-acp', title: 'Shared leg sessions over ACP',
        why: 'If joining live work across harnesses is a recurring need, settle who may view or steer first. Test attribution for each participant without transferring the claim.' },
      { id: 'park-and-reply', title: 'Park and reply',
        why: 'If a decision often needs a conversation, show that parking releases resources and a reply restores context once. Reconcile the B-524 migration before replacing the current path.' },
      { id: 'membership', title: 'Group membership',
        why: 'If questions repeatedly reach the wrong team, establish fresh membership from the identity provider before routing to groups. Membership alone grants no authority.' },
      { id: 'extension-settings', title: 'Extension settings',
        why: 'If notifier preferences vary by person, try scoped settings and sealed fields for one notifier before generalizing the form.' },
      { id: 'notification-routing', title: 'Notification routing',
        why: 'If immediate alerts interrupt routine work, settle the group-routing decision first. Require people, goals, membership and a notifier before comparing urgent messages with a digest.' },
      { id: 'decision-sitting', title: 'Answer decisions in one sitting',
        why: 'If context switching still dominates, trial a single walk through parked questions after routing works. Keep each answer separately attributable and retain the dashboard path.' },
      { id: 'intervention-sessions', title: 'Intervention sessions',
        why: 'If investigation shows repeated specialist work on one issue, evaluate a session scoped to that subject. Require separate authorization for any action beyond the grant.' },
      { id: 'supervisor-and-second-brain', title: 'Observer and consultation',
        why: 'Maintain the current pilot. Reconsider new model features only after the read-only investigation trial, and only if discretionary questions still consume significant human time.' },
    ],
  },
  {
    name: 'When a deployment demonstrates the need',
    items: [
      { id: 'courses', title: 'Additional course features',
        why: 'Take only the fields required by scheduled calls and cancellation with those changes. Revisit new course sources, ranking or planning when a second real course requires them.' },
      { id: 'branch-course', title: 'Plain-git branch course',
        why: 'When a team needs a complete forge-free delivery, test verdict commits and merge trailers against its repository. Keep forge assumptions out of core.' },
      { id: 'multi-tenancy', title: 'Multi-tenant hosting',
        why: 'Many arenas can already share one team’s server. Require a second isolated tenant and measured admission needs before adding a router.' },
      { id: 'mailboxes', title: 'Private mailboxes',
        why: 'If handoffs lose advice across harness changes, test the companion log with one operator and supervisor. Formal decisions stay on the course.' },
      { id: 'blocking-receive', title: 'Wait briefly for advice',
        why: 'After mailboxes, trial one bounded advisory question only if quick replies justify keeping a claim. Use a person leg for a required decision.' },
      { id: 'e2b-hibernation', title: 'Pause a waiting guest',
        why: 'After blocking receive, measure guest cost during real waits. Test pause and resume only where the runner can keep the lease and respect cancellation.' },
      { id: 'slack-bridge', title: 'Slack bridge',
        why: 'If a team needs its existing channel, test a private bridge after the mailbox pilot. This is independent of guest hibernation and never grants approval rights.' },
    ],
  },
];

export const references: Group<Proposal>[] = [
  {
    name: 'Use with the proposal they support',
    items: [
      { id: 'data-model-and-api', title: 'Data model and API',
        why: 'Move each table, route and field with the behavior that uses it. No standalone schema phase.' },
      { id: 'scenarios', title: 'Scenarios and gates',
        why: 'Bring the corresponding scenarios and gates into the spec as each change passes its tests.' },
      { id: 'mailboxes-architecture', title: 'Mailbox architecture',
        why: 'Use this ownership and verification map for the mailbox pilot and its clients. The service contract lives in Mailboxes.' },
      { id: 'verified-pr-test-reuse', title: 'PR test reuse feasibility',
        why: 'Consult the feasibility findings during verification and landing. The unresolved publication guarantee rules out assuming that a green check permits a skip.' },
    ],
  },
  {
    name: 'Keep the finding',
    items: [
      { id: 'merge-cursor', title: 'Merge cursor',
        why: 'The feasibility study found that ancestry can establish a landing but cannot identify which claim pushed a branch. Reopen only with a trustworthy push receipt.' },
      { id: 'personal-secrets', title: 'Personal secrets',
        why: 'Superseded by BATON_SPEC §7.3 and §12.10. Consult those rules for notification and sealed secrets; leave historical alternatives here.' },
    ],
  },
];

// Read the proposal, product pages and ticket links at the same revision.
export const revision = '145d7662feed84fc53432b312c7d7e04aacb0b9a';

type Proposal = {
  id: string;
  title: string;
  why: string;
};

export type Step = Proposal & {
  start: string;
  finish: string;
  changes: number;
  days: number;
  basis: string;
  label?: string;
};

type Group<T> = { name: string; items: T[] };

// Order is the recommendation. Only the first item is the proposed focus.
export const sequence: Group<Step>[] = [
  {
    name: 'Propose a repair for approval',
    items: [
      {
        id: 'supervisor-and-second-brain',
        label: 'Second Brain · Widger',
        title: 'Let the factory remember what worked',
        why: 'HQ and Baton already have Widger knowledge bases. Make the next investigation cheaper by capturing useful lessons as soon as the evidence is available.',
        start: 'Let investigators publish sourced drafts after Widger validation without human sign-off. During implementation only the coordinating Sol agent can write to the knowledge base. Give DeepSeek subagents read-only access and let them report findings to Sol.',
        finish: 'Demonstrate a sourced update, a refused subagent write and a replay of the weekly agent review correcting stale advice. Keep private lessons in HQ. Knowledge grants no authority to act.',
        changes: 2, days: 0,
        basis: 'One change for scoped publication and one for the recurring review and correction path. Reuse Widger and an existing scheduler. Exercise review immediately. If the executor cannot separate parent and child writes, pause publication and estimate that prerequisite separately.',
      },
      {
        id: 'operational-evidence',
        title: 'Find out why work stopped',
        why: 'A hold can disappear while the ticket still waits for a runner. Establish what an operator could have known at the time before testing an agent on the same question.',
        start: 'Start with the fourteen held tests in the investigation plan. Inventory 20–30 incidents and reserve at least five blind cases. Baseline the CLI and API on 5–10 others, using only observations available at the time.',
        finish: 'Trace an earlier refusal, a current blocker and a retry outcome to their sources. Label missing observations and record operator minutes. Hand the same cases and scoring rules to the MCP experiment.',
        changes: 4, days: 1,
        basis: 'One incident inventory, one sanitized fixture set, one link from retry to outcome and one coverage check. Reserve a day for an independent replay. Missing historical facts stay unknown; rebuilding telemetry would expand the scope.',
      },
      {
        id: 'people-and-dashboard',
        label: 'Read-only MCP investigation',
        title: 'Investigate incidents from an agent harness',
        why: 'The operator’s agent needs both prior lessons and current evidence. A narrow, read-only connection can tell us whether the combination improves investigations in Baton and HQ.',
        start: 'Compare a local MCP adapter with the baseline. For live trials use only approved, scoped reads through the existing authorization path, separately in each arena. Keep detection independent of the agent.',
        finish: 'Blind cases demonstrate a cited diagnosis, a justified “unknown” and a retry assessment. Check revocation, cross-arena isolation and denial of writes. Record any time saved at comparable accuracy. A fixture-only result leaves the live trial open.',
        changes: 5, days: 1,
        basis: 'Allow one change each for the adapter, scope checks, run history, knowledge lookup and denial tests. Add a day for paired trials. Assumes an authorized local reader is available. Remote registry work and personal OAuth are outside this pilot.',
      },
      {
        id: 'issues',
        title: 'Detect a regression and group repeat signals',
        why: 'An investigation should start even when nobody is watching. Use one factory failure and one production symptom so the pilot tests both environments.',
        start: 'Check B-606 before host records in B-472. Use existing queue and service monitors for a stalled test queue and a failed customer journey. Link each occurrence to the affected work and start a bounded investigation.',
        finish: 'Replaying a signal produces one open issue. A distinct regression stays separate. Detect missing observations. Demonstrate that detection still runs with the agent offline. Leave full alert courses and notification channels for later.',
        changes: 4, days: 1,
        basis: 'Two signal readers, one grouping rule and one investigation trigger. Observe a day of shadow traffic to check duplicates and silence. Assumes both monitors expose usable events and the masking prerequisite is met.',
      },
      {
        id: 'intervention-sessions',
        label: 'Remediation proposals · pilot',
        title: 'Put a repair ticket in front of the owner',
        why: 'The four-week goal is a diagnosis and a concrete prescription waiting for approval. A later course may authorize bounded repairs automatically.',
        start: 'Adapt the prevention draft and B-646’s follow-up pattern. Prepare one proposed ticket per issue with evidence, scope, acceptance checks and an owner decision. Keep the MCP connection read-only; a separate authorized path presents the draft.',
        finish: 'In Baton and HQ, exercise approval, rejection, duplicate detection and an inconclusive case. Trace an approved repair through the existing course to verification. A diagnosis alone never starts work. Require a real incident before claiming production proof.',
        changes: 5, days: 2,
        basis: 'Budget one change each for evidence assembly, ticket drafting, deduplication, the decision and the handoff to the course. Allow one trial day per arena including approval and follow-up. Waiting for a real incident or a larger repair can exceed that allowance.',
      },
    ],
  },
  {
    name: 'Deliver reliably in Baton and HQ',
    items: [
      {
        id: 'checks-and-executors',
        title: 'Use available runners without weakening review',
        why: 'Delivery needs to survive a quota change or a lost session. Spare capacity helps only when the runner meets both the course minimums and the arena’s stronger requirements.',
        start: 'Take execution requirements and attribution first (B-770 through B-776), then fallback (B-778). Defer nested calls and the attached-session trial until their prerequisites land.',
        finish: 'A laptop can self-review where allowed. A required independent reviewer with no quota causes a visible wait; a preference permits a recorded fallback. The record identifies the actual reviewer and environment.',
        changes: 8, days: 2,
        basis: 'Count the eight named tickets once each. Reserve a day per arena for a quota-loss and recovery trial. This leaves B-777, B-779 and B-780 out of this estimate.',
      },
      {
        id: 'conditions',
        title: 'Let a delivery wait for its PR',
        why: 'Keep create-pr useful on its own. A delivery ticket needs the result of a particular call, even when the PR child finished before the parent began waiting.',
        start: 'Take the call and cancellation sections. Check B-62’s prerequisites, then settle unclaimed calls in B-750 and preserve the cancellation rules in B-65. Leave unrelated timers and events aside.',
        finish: 'An early child result settles its own call once. A late result cannot settle a new invocation. Withdrawal and failure remain distinct from a merge. Waiting holds no runner.',
        changes: 4, days: 1,
        basis: 'Three tickets for calls, settlement and cancellation plus a test for racing results. Add one day to repeat early-close and cancellation trials on both backends. Check B-62’s prerequisites before committing to this scope.',
      },
      {
        id: 'baton-born-tickets',
        title: 'Create one child for each call',
        why: 'Now a single tracker request can coordinate a PR without making the requester manage a second issue. A lost reply must never create two children.',
        start: 'Use B-508 and B-751 for identity and publication rules. After B-750, exercise source-backed retries through B-752 then B-753. Add internal creation in B-754 and recovery in B-757. Keep internal work disabled.',
        finish: 'Retry the same invocation after a lost response and sync only the parent. Recover one child with its original publication policy. A failed source write never silently switches to internal work.',
        changes: 6, days: 1,
        basis: 'Six tickets cover identity, policy, both creation paths, retries and recovery. Reserve one day to replay lost responses and restarts. Scheduling, broker triggers and payload storage are separate.',
      },
      {
        id: 'ticket-ownership',
        title: 'Bind approval to the work that runs',
        why: 'An internal child needs an approved, reproducible brief before a runner can act. A tracker edit must leave the history and the scope of the earlier approval clear.',
        start: 'Follow B-754 with B-755 and B-756. Verify the approved input on a second runner. Later publication via B-760 can wait for B-511; it need not delay the internal path.',
        finish: 'Changing the brief invalidates the old approval. A handoff recovers the approved version, and a newer tracker record cannot overwrite Baton’s course history.',
        changes: 2, days: 1,
        basis: 'One approval change and one input-materialization change. Allow a day to repeat the handoff after an edit and confirm rejection of stale approval. No new tracker adapter.',
      },
      {
        id: 'production-delivery',
        title: 'Verify the rollout before closing',
        why: 'This is the first end-to-end proof. A merged PR answers the repository question. Delivery still needs the right artifact in the right environment, a working user journey and enough healthy traffic.',
        start: 'Check the remaining call prerequisites first: B-758 needs B-756 and B-757, then B-759 needs B-753 and B-65 too. Define delivery evidence in B-761. Check B-762 through B-765, including B-353 for the wait, before assembling one opt-in pilot in B-766.',
        finish: 'A healthy rollout closes after bounded observation with no idle claim. Missing traffic reaches a decision at the deadline. A rollback keeps dependent work blocked. Package with B-767 and test separate value evaluation (B-768) and nested delivery (B-769).',
        changes: 11, days: 3,
        basis: 'Two remaining call tickets plus nine delivery tickets. Allow a day each for rollout, adverse observations and rollback. Assumes B-353 and deployment access are ready. Prove that the evaluation starts separately; its month of results is outside delivery.',
      },
      {
        id: 'course-delivery-requirements',
        title: 'Let the course specify what proves success',
        why: 'A ticket verifying an existing SDK release can require an observation without needing a new SDK commit.',
        start: 'Replay implementation, verification and investigation in a separate course. Keep existing create-pr obligations intact.',
        finish: 'A missing required PR and a stale observation both block verification. A negative finding permits a report but keeps expansion blocked.',
        changes: 4, days: 1,
        basis: 'One declaration plus one change for each of the three SDK cases. Add one day to compare hand and runner evidence against both backends. A legacy migration needs a new estimate.',
      },
    ],
  },
  {
    name: 'Reduce interruptions for the owner',
    items: [
      {
        id: 'green-fix-routing',
        title: 'Retest a change that needs no fix',
        why: 'A host failure can leave a green tree waiting for an owner because the fix leg had nothing to push.',
        start: 'Check the stabilization results first. B-496 covers reporting evidence on an unchanged tree. If still needed, finish routing the result back to the test gate.',
        finish: 'The same red tree gets one evidence-backed return to the test gate. A repeat failure cannot loop and a real regression still blocks landing.',
        changes: 1, days: 0,
        basis: 'One bounded change to the fix result and its regression tests. Timeout and moved-head checks already exist. Record a skipped step if stabilization removed the need.',
      },
      {
        id: 'owner-question-routing',
        title: 'Give each owner question one home',
        why: 'New create-pr questions already use the decide leg. Account for old questions before changing how replies work.',
        start: 'Inventory outstanding posted decisions for B-524. Preserve answers and links; settle whether to fold this migration into park and reply.',
        finish: 'Each question has one reachable answer path. Replaying a late answer cannot advance a ticket twice. Retire the old input only after reconciliation.',
        changes: 2, days: 1,
        basis: 'Split B-524 into a migration rehearsal and a cutover. Add a day to reconcile outstanding answers. If folded into the next proposal, count this work only once.',
      },
      {
        id: 'park-and-reply',
        title: 'Release the runner while a person decides',
        why: 'A short question can become a long discussion. Keep the work and context recoverable without paying for an idle claim.',
        start: 'Prove one park and reply path in create-pr. Preserve the question, branch and context through a restart.',
        finish: 'Parking releases resources. A reply resumes the right work once, even after a duplicate answer or a missing session.',
        changes: 5, days: 2,
        basis: 'Count state transition, saved work, context archive, reply routing and restart recovery. Allow two days for a delayed reply and a session-loss trial. Assume one supported harness.',
      },
      {
        id: 'decision-sitting',
        title: 'Answer waiting questions in one sitting',
        why: 'Grouping questions lets the owner spend time deciding instead of reconstructing context across tabs.',
        start: 'Start with the dashboard walk through Needs you. Leave notification routing and personal MCP credentials for a separate decision.',
        finish: 'An owner can answer, skip and return to questions in one session. Each answer is attributable and stale decisions are refused.',
        changes: 3, days: 1,
        basis: 'One queue view, one decision flow and one resume and stale-state check. Compare operator time with today’s flow during a separate trial day.',
      },
    ],
  },
  {
    name: 'Prove another team can use Baton',
    items: [
      {
        id: 'dashboard-first-use',
        title: 'Make the next action obvious',
        why: 'Once our own factory runs dependably, check that an independent team can tell a routine handoff from a failure.',
        start: 'Replay the first-use walkthrough with a handoff, hold and decision. Start with the ticket view, the historical explanation in B-728 and matching CLI terms.',
        finish: 'A new operator identifies the blocker, previous attempt and authorized next actor in both views without mistaking an override for a required step.',
        changes: 4, days: 2,
        basis: 'Count ticket summary, history, decision controls and matching CLI language. Allow two days for an outside walkthrough and retest, assuming a participant is booked. Excludes a site-wide vocabulary change.',
      },
      {
        id: 'runner-upgrades',
        title: 'Recover a handoff without repeating work',
        why: 'Execution can move between sessions. A controller replaced mid-leg must leave a trustworthy result before we rely on that result to publish.',
        start: 'The supervised upgrade is already opt-in. Start at B-698: delay an old controller request across transfer, lose a reply and restart during recovery. Use the B-699 through B-703 drills.',
        finish: 'The stale request is fenced, the final outcome is recoverable and a forge effect occurs once. Unsupported installations drain. An unsettled operation stays visible and prevents unsafe admission.',
        changes: 6, days: 2,
        basis: 'Count B-698 through B-703 once. Reserve one day for controller replacement and one for lost forge replies on a supported executor. A new host adapter would lengthen this.',
      },
      {
        id: 'security',
        title: 'Prove who may land a change',
        why: 'A policy declaration alone cannot protect a release. The strict arena needs the forge and a trusted publisher to enforce the evidence requirements it advertises.',
        start: 'Limit the first trial to a protected target. Verify forge protection, admitted writers and independent review for the actual candidate. Keep ordinary cooperative work usable.',
        finish: 'Demonstrate an authorized landing and refusal of a stale review, wrong writer and unauthorized control-path edit. A missing protection stops the protected path without claiming guarantees for a laptop.',
        changes: 6, days: 3,
        basis: 'Allow separate changes for forge protection, writer policy, review identity, publisher, protected paths and refusal reporting. Reserve three days for the deployment owner to verify both permitted and denied cases on one forge.',
      },
    ],
  },
  {
    name: 'Improve factory efficiency',
    items: [
      {
        id: 'verification-and-landing',
        title: 'Land the candidate that passed',
        why: 'First measure how often a moving base wastes testing. Only then can we tell whether coordinating publication saves time while preserving every required check.',
        start: 'Run a disposable comparison with full CI. B-685 needs B-684, B-680 and B-698. Add B-692 before B-686. Keep B-688 and B-690 blocked until their external prerequisites are restored and reviewed.',
        finish: 'Race a base change and a lost reply. Require zero stale or unauthorized publications, duplicate sends and missed failures. Compare confirmed deliveries and queue age. Keep suite reuse off pending separate proof and approval.',
        changes: 6, days: 3,
        basis: 'Five changes for B-684, B-680, B-685, B-692 and B-686, plus a replay harness. Allow three days to collect comparable trials. Excludes production activation, external dependencies and conditional CI.',
      },
    ],
  },
];

// These are ordered for reconsideration only when the named demand appears.
export const deferred: Group<Proposal>[] = [
  {
    name: 'When delivery itself gets stuck',
    items: [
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
      { id: 'membership', title: 'Group membership',
        why: 'If questions repeatedly reach the wrong team, establish fresh membership from the identity provider before routing to groups. Membership alone grants no authority.' },
      { id: 'extension-settings', title: 'Extension settings',
        why: 'If notifier preferences vary by person, try scoped settings and sealed fields for one notifier before generalizing the form.' },
      { id: 'notification-routing', title: 'Notification routing',
        why: 'If immediate alerts interrupt routine work, settle the group-routing decision first. Require people, goals, membership and a notifier before comparing urgent messages with a digest.' },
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

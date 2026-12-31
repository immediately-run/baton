// R-BTN-127: only spellings that ship today. A rename changes the term and its input
// positions together. Core references are lookup keys, never aliases in the dispatcher.
// The syntax is descriptive: cli/baton.mjs and its subcommands still parse every input.
const run = ['run', 'runner start'];
const bar = 'owner bar REPO --course COURSE --tag TAG --applies claim+advance --reason TEXT --legs LEGS --release-holders';
const requiredBar = 'owner settings REPO --required-bar LEG --course COURSE --tag-prefix PREFIX';
const grant = ['owner', 'admin'].map(role => `${role} grant REPO --key FILE --max-claims N`);
const session = 'session claim TICKET --leg LEG --lease SECONDS';
const resolve = 'ticket resolve TICKET RESTART --condition ID';
const raise = 'leg raise TYPE --subject TEXT';
const replay = ['--run N', '--run-id ID'].map(flag => `leg replay TICKET LEG ${flag}`);
const start = run.map(cmd => `${cmd} --course COURSE --legs LEGS --max-legs N`);
const floor = ['add', 'remove'].map(verb => `owner policy floor ${verb} REPO GUARANTEE --base N`);
const moves = ['done', 'suspend'].map(verb => `leg ${verb} --reached STATION --next LEG`);
const holdAndStop = 'ticket hold TICKET --stop-holder';

/** @param {string} term @param {string} plural @param {string[]} core @param {string} meaning
 * @param {string[] | string} positions Syntax patterns, or why this is display-only.
 * @param {string[]} [labels] Other displayed names, never CLI aliases. */
function concept(term, plural, core, meaning, positions, labels = []) {
  return { term, plural, core, labels, meaning, syntax: Array.isArray(positions) ? positions : [],
    displayOnly: typeof positions === 'string' ? positions : null };
}

export const vocabulary = [
  concept('Course', 'Courses', ['course', 'course_id', 'course.json'], 'A versioned process that specifies how a ticket moves from start to finish.', [
    'course show COURSE', 'course show COURSE LEG', 'course test ROOT COURSE --board FILE', 'test-course ROOT COURSE --board FILE',
    'repo init --course COURSE', 'request TEXT --course COURSE', bar, requiredBar, ...start,
    ...run.flatMap(cmd => [`${cmd} --course-commit SHA`, `${cmd} --follow-course-branch`]),
  ]),
  concept('Station', 'Stations', ['station'], 'Where a ticket stands between legs.', [
    'repo resolve REPO retry --station STATION --dry-run', 'repo init --eject stations', ...moves,
  ]),
  concept('Leg', 'Legs', ['leg', 'next_leg', 'claim.leg'], 'A transition that can return to the same station; next_leg is queued and claim.leg is running.', [
    'leg why TICKET LEG', 'leg stop TICKET', ...replay, raise, 'leg status', 'leg output NAME --value JSON',
    'leg done --reached STATION', 'leg suspend --reached STATION', ...moves, 'course show COURSE LEG',
    'repo init --override LEG', 'repo init --instructions LEG',
    'leg release --reason REASON', session, bar, requiredBar, ...start,
  ]),
  concept('Leg run', 'Leg runs', ['run_id', 'leg.runs'], 'One execution of a leg, identified by number or ID; a retry starts another run.', replay),
  concept('Claim', 'Claims', ['claim', 'claim_id'], 'A lease on a ticket that can span several legs.', [
    ...['confirm', 'release', 'reap', 'fence-clear'].map(verb => `admin claim ${verb} ID`), ...grant,
  ]),
  concept('Holder', 'Holders', ['holder'], 'The runner or person holding a claim; stop and release-holder options apply to runners.', [holdAndStop, bar]),
  concept('Session claim', 'Session claims', ['session.claim'], 'A person holds the ticket from a checkout without a runner to stop.', [session, 'session release ID']),
  concept('Hold', 'Holds', ['hold', 'held', 'hold_reason', 'ticket.hold', 'ticket.unhold'],
    'A pause that prevents new offers for this ticket. It leaves an existing assignment in place unless a separate stop is requested. Lifting the hold removes that block; other requirements still apply. '
    + 'The owner setting --exhausted-retry-s sets how long an unanswered attempts-exhausted hold must last before the ticket becomes eligible for one automatic retry. It does not expire manual holds.', [
    'ticket hold TICKET', holdAndStop, `${holdAndStop} --yes`, 'ticket unhold TICKET', 'owner settings REPO --exhausted-retry-s DURATION',
  ]),
  concept('Backoff', 'Backoffs', ['backoff', 'backing-off', 'retry_after'],
    'A delay before another attempt at a failed leg. When the delay ends, the leg can be offered if the other requirements are met, but a runner might not start it right away. '
    + 'In the owner retry policy, --retry-first-s sets the first delay in seconds, --retry-factor multiplies it at each successive failure, and --retry-cap-s caps the delay before a small random adjustment. '
    + 'At --max-failed counted failures, the policy holds the ticket instead of scheduling another backoff. --retry default restores the built-in retry policy.', [
    'owner settings REPO --retry-first-s FIRST --retry-factor FACTOR --retry-cap-s CAP --max-failed N', 'owner settings REPO --retry default',
  ]),
  concept('Expedite', 'Expedites', ['expedite', 'expedited'], 'Give a ticket earlier consideration; clearing its override may leave inherited priority.', ['ticket expedite TICKET', 'ticket expedite TICKET --clear']),
  concept('Status', 'Status requests', ['runner.status-request', 'status_request', 'status request'], 'Ask a runner to report what it is doing. Unlike this request, leg status and session status read existing state.', ['runner status ID']),
  concept('Wind down', 'Wind-down requests', ['runner.wind-down', 'wind-down'], 'Ask a runner to finish its current leg and exit without taking another claim.', ['runner wind-down ID']),
  concept('Board', 'Boards', ['repo.board'], 'The repository’s ready tickets and current holders.', ['board REPO'], ['Overview']),
  concept('Board post', 'Board posts', ['tickets and stations'], 'A sync input with tickets and stations, used for course testing.', ['course test ROOT COURSE --board FILE', 'test-course ROOT COURSE --board FILE']),
  concept('Needs you', 'Needs you', ['repo.needs-you'], 'Open conditions, queued questions and posted decisions for the repository.', 'The dashboard combines these entries; decision list has a different scope.', ['Inbox']),
  concept('Repository', 'Repositories', ['root'], 'An arena listed on the dashboard landing page. It uses a git repository for configuration and coordinates a ticket source.', 'The landing page lists arenas visible in the current session; admin repos is a separate registry read.'),
  concept('Queue health', 'Queue health', ['repo.queue-health'], 'An advisory report of aged ready legs, observed refusals and live runners.', 'The dashboard shows wait times and refusal observations for the arena.'),
  concept('Condition', 'Conditions', ['condition', 'condition_id'], 'A recorded issue or notice that can offer a choice of responses.', [resolve, raise]),
  concept('Restart', 'Restarts', ['restart', 'resolution option', 'resolution options'], 'One offered response to a condition; use the exact option ID and check its effect first.', [resolve]),
  concept('Lease', 'Leases', ['lease', 'lease_ends_at', 'assignment expiry'], 'The renewable time limit on a claim.', [session]),
  concept('Priority', 'Priorities', ['rank', 'inherited'], 'Scheduling order reflects rank and urgency inherited from waiting tickets.', 'Computed from ticket and dependency data.'),
  concept('Minimum legs to an end', 'Minimum legs to an end', ['to_end', 'minimum steps to an end'], 'The shortest possible path to an end station; branches and loops can take longer.', 'Computed from the course graph.'),
  concept('Ticket', 'Tickets', ['ticket', 'ticket_id'], 'A unit of work tracked through a course.', ['ticket show TICKET', 'ticket history TICKET']),
  concept('Runner', 'Runners', ['runner', 'runner_id'], 'A process that takes claims and runs eligible legs within its grant.', ['runner status ID', 'runner wind-down ID']),
  concept('Sync', 'Syncs', ['sync'], 'Read the ticket source and post a snapshot to Baton.', ['repo sync']),
  concept('Resync', 'Resyncs', ['repo.resync'], 'Request another sync; acceptance of the request does not confirm a new snapshot.', ['repo resync REPO']),
  concept('Snapshot', 'Snapshots', ['snapshot_sha'], 'A recorded observation of the repository at a commit.', 'Reported by sync.'),
  concept('Observation', 'Observations', ['observation'], 'A sequence number that keeps an older sync from overriding a newer one.', 'Issued by Baton for a sync.'),
  concept('Dispatch', 'Dispatches', ['last_sync_dispatch_at'], 'A request to the forge to start a sync workflow.', 'The Sync screen reports the request separately from its result.'),
  concept('Want', 'Wants', ['wanted_at', 'sync wanted'], 'An outstanding request for fresh information from the repository.', 'Reported separately from the last accepted snapshot.'),
  concept('Forge secret', 'Forge secrets', ['forge_secret_missing'], 'A credential Baton uses to contact a code hosting service.', 'Sync diagnostics report missing credentials without revealing their values.'),
  concept('Held post', 'Held posts', ['held_snapshots'], 'A board post held for an administrator to inspect before acceptance.', ['admin repo accept-post REPO SHA']),
  concept('Cutover', 'Cutovers', ['repo.cutover', 'cut-over'], 'Baton takes responsibility for assigning work in the repository.', ['admin repo cutover REPO']),
  concept('Grant', 'Grants', ['grant', 'owner.grant.list'], 'Permission for a key to act in a particular scope.', ['owner grants REPO', ...grant]),
  concept('Access', 'Access', ['grantsView'], 'The repository’s owners, runner grants and sync keys.', ['owner grants REPO']),
  concept('Fingerprint', 'Fingerprints', ['fingerprint'], 'A short identifier for a key, safe to compare without exposing the private key.', 'Identifies credentials on Access and Sessions.'),
  concept('Owner', 'Owners', ['owner'], 'A person authorized to administer a particular repository.', ['owner grants REPO']),
  concept('Runner key', 'Runner keys', ['runner_key'], 'The credential a runner uses within its grants.', grant),
  concept('Sync key', 'Sync keys', ['sync_key'], 'A credential for reporting the repository snapshot.', ['repo sync --sync-key FILE']),
  concept('Rules', 'Rules', ['dependency_consents', 'owner settings'], 'The repository’s settings, restrictions on runners and dependency permissions.', ['owner grants REPO']),
  concept('Policy', 'Policies', ['policy'], 'Rules for accepting configuration and deciding which assurances apply.', ['owner policy show REPO']),
  concept('Floor', 'Floors', ['floor'], 'A minimum requirement that a policy must satisfy.', [...floor, 'owner policy floor legacy-remove REPO NAME']),
  concept('Guarantee', 'Guarantees', ['guarantee'], 'A property a policy can provide; a floor determines whether it is required.', floor),
  concept('Bar', 'Bars', ['bar', 'owner bar', 'owner bars'], 'A restriction on which runners may perform particular work.', [bar, 'owner bar lift REPO ID']),
  concept('Required bar', 'Required bars', ['required_bars'], 'A requirement that a covered leg exclude a runner tag with a given prefix.', [requiredBar]),
  concept('Consent', 'Consents', ['dependency consent'], 'Permission for a dependency across repository boundaries.', 'The Rules page reports the recorded decision.'),
  concept('Pusher', 'Pushers', ['pusher'], 'A forge identity whose statements can count under repository rules.', ['owner settings REPO --pushers ID']),
  concept('Attestation', 'Attestations', ['attestation'], 'A typed statement by a writer about a subject, with a scope and lifetime.', 'The dashboard shows the recorded statement.'),
  concept('Arrival', 'Arrivals', ['std:arrival@1'], 'A report of where a leg reached and what comes next.', 'Recorded as an attestation.'),
  concept('Evidence', 'Evidence', ['std:evidence@1'], 'A reference to possible outside work or a refused arrival.', 'Recorded as an attestation.'),
  concept('Subject', 'Subjects', ['subject'], 'The ticket, commit or other object a statement concerns.', 'Part of an attestation.'),
  concept('Writer', 'Writers', ['writer'], 'The identity that supplied a statement.', 'Part of an attestation.'),
  concept('Domain', 'Domains', ['domain'], 'The scope in which a statement applies.', 'Part of an attestation.'),
  concept('In force', 'In force', ['in_force'], 'A statement that has neither expired nor been revoked.', 'Computed from the recorded times.'),
  concept('Lapses', 'Lapses', ['lapses_at'], 'When the statement expires.', 'Reported on attestations and readings.'),
  concept('Registry', 'Registries', ['admin.repo.list'], 'The administrator’s list of registered repositories, including retired records.', ['admin repos']),
  concept('Resource', 'Resources', ['resource'], 'An account or service that runners can depend on.', ['admin resource add NAME --scope service --schema FILE']),
  concept('Instance', 'Instances', ['instance'], 'A particular provider of a resource, such as a service account.', ['admin instance add NAME --serves RESOURCE']),
  concept('Probe', 'Probes', ['probe'], 'A source of measurements about an instance.', ['admin probe add --key FILE --label NAME']),
  concept('Instrument', 'Instruments', ['instrument'], 'The administrator, probe or runner that reports a reading.', 'Identifies the source in the instance view.'),
  concept('Reading', 'Readings', ['reading'], 'A time-limited observation about a resource instance.', ['admin resource set INSTANCE --available', 'admin resource set INSTANCE --unavailable']),
  concept('Capability', 'Capabilities', ['capability'], 'A requirement a runner must meet to take a leg.', ['run --capabilities LIST']),
  concept('Capacity', 'Capacities', ['capacity'], 'The number of simultaneous claims allowed to use a shared capability.', ['admin capacity list', 'admin capacity set CAPABILITY N']),
  concept('Seat', 'Seats', ['seat'], 'One available place within a shared capability limit.', 'Occupancy is measured from active claims.'),
  concept('Instance settings', 'Instance settings', ['admin.settings.show'], 'Installation-wide settings shared by repositories.', ['admin settings set --link-hosts HOST']),
  concept('State', 'States', ['admin.tenant'], 'Installation usage against targets and issues needing an administrator.', 'The dashboard reads tenant figures; admin state is a separate terminal report.'),
  concept('Admin state', 'Admin states', ['stateView'], 'A terminal report across repositories, including ready work and current holders.', ['admin state']),
  concept('Capacity envelope', 'Capacity envelopes', ['envelope'], 'Operating targets for this installation; exceeding a target alone refuses no work.', 'The State screen compares current usage with these targets.'),
  concept('Frozen', 'Frozen', ['freeze'], 'New claims and owner writes are paused.', ['admin freeze', 'admin unfreeze']),
  concept('Sealed', 'Sealed', ['seal'], 'Baton has stopped accepting changes for the move to another installation.', ['admin seal']),
  concept('Session', 'Sessions', ['session', 'admin.session.list'], 'A dashboard sign-in is separate from a runner connection or a leg’s working session.', 'The Sessions screen lists dashboard sign-ins.'),
  concept('Minting key', 'Minting keys', ['key_fingerprint'], 'The key used to create the dashboard sign-in.', 'Identified by its fingerprint on Sessions.'),
];

export function definitionOf(term) {
  if (typeof term !== 'string') return undefined;
  const key = term.trim().toLowerCase();
  return vocabulary.find(row => [row.term, row.plural, ...row.labels, ...row.core].some(name => name.toLowerCase() === key));
}

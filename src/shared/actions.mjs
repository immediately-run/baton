// @ts-check
// R-BTN-129: the shared registry of actions implemented by the registered dispatchers.
// Legacy routes and CLI dispatch are not yet covered by this table.
/** @import { Action, Caller, InputSchema, InputProperty } from './actions.d.mts' */

export const ACTION_ID = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;

// ── the callers the entries share ────────────────────────────────────────────────────────

/** A session of either role, on one repository: an administrator's on every live one, an
 *  owner's on those its key still owns (R-BTN-155). */
/** @type {Caller} */
const SESSION_REPO = { principal: 'session', roles: ['administrator', 'owner'], scope: 'repository' };
/** A session of either role, on the instance: what it answers is narrowed to the caller's own. */
/** @type {Caller} */
const SESSION_ANY = { principal: 'session', roles: ['administrator', 'owner'], scope: 'instance' };
/** An administrator's session alone. */
/** @type {Caller} */
const SESSION_ADMIN = { principal: 'session', roles: ['administrator'], scope: 'instance' };
/** @type {Caller} */
const RUNNER = { principal: 'runner', scope: 'repository' };
/** @type {Caller} */
const OWNER = { principal: 'owner', scope: 'repository' };
/** @type {Caller} */
const ADMIN = { principal: 'administrator', scope: 'instance' };
/** @type {Caller} */
const OWNER_INSTANCE = { principal: 'owner', scope: 'instance' };
/** @type {Caller} */
const RUNNER_INSTANCE = { principal: 'runner', scope: 'instance' };
/** The repository reads' principals (§14): a key granted on the repository, an owner of it, an
 *  administrator — and a session (B-192). Later reads of the same reach reuse this. */
/** @type {Caller[]} */
export const REPOSITORY_READERS = [RUNNER, OWNER, ADMIN, SESSION_REPO];
/** An owner's or an administrator's read (never a runner's), and a session. */
/** @type {Caller[]} */
export const OWNER_READERS = [OWNER, ADMIN, SESSION_REPO];

/** @type {InputSchema} */
const NONE = { type: 'object', properties: {} };
/** @type {InputProperty} */
const CONFIRM = { type: 'boolean', const: true, description: 'Must be true: the action names its own confirmation.' };
/** @type {InputProperty} */
const RUNNER_ID = { type: 'integer', description: 'The runner the message goes to.' };

// ── the table ────────────────────────────────────────────────────────────────────────────

/** @type {Action[]} */
export const ACTIONS = [
  // ── the shell's own reads (B-204) ──
  {
    id: 'repo.list', summary: 'The caller’s repositories, each with its head, mode and the counts the sidebar and the strip draw.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories' },
    callers: [ADMIN, OWNER_INSTANCE, SESSION_ANY], input: NONE,
  },
  {
    id: 'actions.list', summary: 'The caller’s actions, with their inputs and the screens that draw them.',
    effect: 'read', http: { method: 'GET', path: '/v1/actions' },
    callers: [ADMIN, OWNER_INSTANCE, RUNNER_INSTANCE, SESSION_ANY], input: NONE,
  },
  {
    id: 'admin.freeze', summary: 'Freeze new claims and owner writes before moving the instance.',
    effect: 'write', http: { method: 'POST', path: '/v1/admin/freeze' }, callers: [ADMIN], input: NONE,
  },
  {
    id: 'admin.key.revoke', summary: 'Revoke a key and its grants across the instance.',
    effect: 'destructive', http: { method: 'POST', path: '/v1/admin/keys/{fingerprint}/revoke' },
    callers: [ADMIN], input: { type: 'object', required: ['confirm'], properties: { confirm: CONFIRM } },
  },

  // ── the repository reads a session shares with the keys (B-192, B-217) ──
  {
    id: 'repo.board', summary: 'One repository as the dashboard lists it: its ready tickets and the live claims’ holders.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/board' },
    callers: REPOSITORY_READERS, input: NONE,
  },
  {
    id: 'repo.blocked', summary: 'The repository’s blocked tickets with their blocks, or the tickets blocked on one thing.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/blocked' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: {
      on: { type: 'string', description: 'What the tickets are blocked on: <kind>:<ref>.' },
      transitive: { type: 'string', enum: ['0', '1'], description: 'With `on`: follow the blocks transitively.' },
      cursor: { type: 'string', description: 'Without `on`: the next_cursor a page gave.' },
    } },
  },
  {
    id: 'repo.stats', summary: 'A course’s record on the repository: aggregates and ids over a time window.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/stats' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: { since: { type: 'string', description: 'An ISO time not in the future; the default window otherwise.' } } },
  },
  {
    id: 'repo.policy', summary: 'The repository’s policy, its guarantees and floors.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/policy' },
    callers: REPOSITORY_READERS, input: NONE,
  },
  {
    id: 'condition.list', summary: 'The repository’s raised conditions, open ones first.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/conditions' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: {
      open: { type: 'string', enum: ['1', 'true'], description: 'Only the open ones.' },
      type: { type: 'string', description: 'One condition type.' },
      ticket: { type: 'string', description: 'One ticket’s.' },
      cursor: { type: 'string', description: 'The next_cursor a page gave.' },
    } },
  },
  {
    id: 'repo.courses', summary: 'The repository’s courses as last accepted: id, version, file, capability types, roles, and a refused newer version.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/courses' },
    callers: REPOSITORY_READERS, input: NONE,
  },
  {
    id: 'repo.schemas', summary: 'Schemas of the repository’s registry by id — the standard library’s and the courses’ — each with its view.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/schemas' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: { ids: { type: 'string', description: 'Schema ids, comma-separated, at most 50.' } }, required: ['ids'] },
  },
  {
    id: 'ticket.show', summary: 'One ticket as Baton holds it: its filter fields, where it is, and who last pushed it.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/tickets/{ticket}' },
    callers: REPOSITORY_READERS, input: NONE,
  },
  {
    id: 'ticket.blocks', summary: 'What blocks one ticket, each block with its cause.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/tickets/{ticket}/blocks' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: { runner: { type: 'string', const: 'me', description: 'A runner session’s own answer; needs its secret.' } } },
  },
  {
    id: 'leg.why', summary: 'Why a leg cannot start.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/tickets/{ticket}/prerequisites' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: { leg: { type: 'string' }, runner: { type: 'string', const: 'me' } } },
  },
  {
    id: 'ticket.history', summary: 'One ticket’s history, newest first, with the ended claims’ branches and pull requests.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/tickets/{ticket}/history' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: {
      before: { type: 'string', description: 'The next_before a page gave.' },
      limit: { type: 'string', description: 'Rows a page, 50 unless given.' },
    } },
  },
  {
    id: 'ticket.children', summary: 'The tickets whose parent is the ticket, open and closed, each with its station and whether a block holds it.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/tickets/{ticket}/children' },
    callers: REPOSITORY_READERS, input: NONE,
  },
  {
    id: 'leg.runs', summary: 'One leg’s runs of a ticket, with the inputs a replay reads.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/tickets/{ticket}/legs/{leg}/runs' },
    callers: OWNER_READERS, input: NONE,
  },
  {
    id: 'owner.grant.list', summary: 'The repository’s owner keys, the grants on it, its settings and the bars in force.',
    effect: 'read', http: { method: 'GET', path: '/v1/owner/{repository}/grants' },
    callers: [OWNER, SESSION_REPO], input: NONE,
  },
  {
    id: 'owner.policy.log', summary: 'The versions of the repository’s policy, oldest first.',
    effect: 'read', http: { method: 'GET', path: '/v1/owner/{repository}/policy/log' },
    callers: [OWNER, SESSION_REPO],
    input: { type: 'object', properties: { after: { type: 'string', description: 'A version number: the versions after it.' } } },
  },

  // ── the session's own read under /v1/ui/* (B-203 retired V1's whole-state read, and V1's two
  //    paged lists went with it: a session reads the entity reads) ──
  {
    id: 'ui.session', summary: 'Whether the caller’s dashboard session stands.',
    effect: 'read', http: { method: 'GET', path: '/v1/ui/session' }, callers: [SESSION_ANY], input: NONE,
  },

  // ── a session's writes (the `/v1/ui/*` POSTs; R-BTN-155's table says what each takes) ──
  {
    id: 'leg.stop', summary: 'Stop: ask the runner to release the ticket it holds.',
    effect: 'destructive', http: { method: 'POST', path: '/v1/admin/messages', match: { kind: 'release' } },
    ownerHttp: { method: 'POST', path: '/v1/owner/{repository}/messages' },
    callers: [ADMIN, OWNER, SESSION_ANY],
    input: { type: 'object', required: ['to_runner_id', 'kind', 'payload', 'confirm'], properties: {
      to_runner_id: RUNNER_ID,
      kind: { type: 'string', const: 'release' },
      confirm: CONFIRM,
      payload: { type: 'object', required: ['ticket_id', 'reason'], properties: {
        ticket_id: { type: 'string', description: 'The qualified ticket the runner holds.' },
        reason: { type: 'string', enum: ['requested', 'owner-cancel', 'provider-suspended'] },
      } },
    } },
    ui: { route: { method: 'POST', path: '/v1/ui/messages' }, view: ['repository/tickets/{ticket}', 'repository/runners/{runner}'] },
  },
  {
    id: 'runner.status-request', summary: 'Status: ask the runner what it is doing; its reply is a status report.',
    effect: 'write', http: { method: 'POST', path: '/v1/admin/messages', match: { kind: 'status_request' } },
    ownerHttp: { method: 'POST', path: '/v1/owner/{repository}/messages' },
    callers: [ADMIN, OWNER, SESSION_ANY],
    input: { type: 'object', required: ['to_runner_id', 'kind'], properties: { to_runner_id: RUNNER_ID, kind: { type: 'string', const: 'status_request' } } },
    ui: { route: { method: 'POST', path: '/v1/ui/messages' }, view: ['repository/runners/{runner}'] },
  },
  {
    id: 'runner.wind-down', summary: 'Wind down: the runner completes its leg, then exits without claiming again.',
    effect: 'write', http: { method: 'POST', path: '/v1/admin/messages', match: { kind: 'wind-down' } },
    ownerHttp: { method: 'POST', path: '/v1/owner/{repository}/messages' },
    callers: [ADMIN, OWNER, SESSION_ANY],
    input: { type: 'object', required: ['to_runner_id', 'kind'], properties: { to_runner_id: RUNNER_ID, kind: { type: 'string', const: 'wind-down' } } },
    ui: { route: { method: 'POST', path: '/v1/ui/messages' }, view: ['repository/runners/{runner}'] },
  },
  {
    id: 'ticket.hold', summary: 'Hold a ticket: nothing claims it until the hold is lifted.',
    effect: 'write', http: { method: 'POST', path: '/v1/admin/overrides/{ticket}', match: { hold: true } },
    ownerHttp: { method: 'POST', path: '/v1/owner/{repository}/overrides/{ticket}' },
    callers: [ADMIN, OWNER, SESSION_ANY],
    input: { type: 'object', required: ['hold'], properties: { hold: { type: 'boolean', const: true } } },
    ui: { route: { method: 'POST', path: '/v1/ui/overrides/{ticket}' }, view: ['repository/tickets/{ticket}'] },
  },
  {
    id: 'ticket.unhold', summary: 'Lift a ticket’s hold.',
    effect: 'write', http: { method: 'POST', path: '/v1/admin/overrides/{ticket}', match: { hold: false } },
    ownerHttp: { method: 'POST', path: '/v1/owner/{repository}/overrides/{ticket}' },
    callers: [ADMIN, OWNER, SESSION_ANY],
    input: { type: 'object', required: ['hold'], properties: { hold: { type: 'boolean', const: false } } },
    ui: { route: { method: 'POST', path: '/v1/ui/overrides/{ticket}' }, view: ['repository/tickets/{ticket}'] },
  },
  {
    id: 'ticket.expedite', summary: 'Set or clear a ticket’s expedite: the expedite lane is offered first.',
    effect: 'write', http: { method: 'POST', path: '/v1/admin/overrides/{ticket}', match: { expedite: [true, false] } },
    ownerHttp: { method: 'POST', path: '/v1/owner/{repository}/overrides/{ticket}' },
    callers: [ADMIN, OWNER, SESSION_ANY],
    input: { type: 'object', required: ['expedite'], properties: { expedite: { type: 'boolean', description: 'true sets it, false clears it.' } } },
    ui: { route: { method: 'POST', path: '/v1/ui/overrides/{ticket}' }, view: ['repository/tickets/{ticket}'] },
  },
  {
    id: 'owner.resolve-all', summary: 'Answer retry decisions: retry or park the matching tickets together.',
    effect: 'write', http: { method: 'POST', path: '/v1/admin/repositories/{repository}/resolve' },
    ownerHttp: { method: 'POST', path: '/v1/owner/{repository}/resolve' },
    callers: [ADMIN, OWNER, SESSION_ADMIN],
    input: { type: 'object', required: ['decision', 'answer'], properties: {
      decision: { type: 'string', const: 'baton:retries' }, answer: { type: 'string', enum: ['retry', 'park'] },
      station: { type: 'string', description: 'Only tickets at this station.' },
      since: { type: 'string', description: 'Only decisions opened at or after this ISO 8601 UTC time.' },
      dry_run: { type: 'boolean', description: 'List matching tickets without answering.' }, confirm: CONFIRM,
    } },
    ui: { route: { method: 'POST', path: '/v1/ui/repositories/{repository}/resolve' }, view: ['repository/conditions'] },
  },
  {
    id: 'claim.force-reap', summary: 'Force-reap a live claim: its lease ends now.',
    effect: 'destructive', http: { method: 'POST', path: '/v1/admin/claims/{claim}/reap' },
    callers: [ADMIN, SESSION_ADMIN],
    input: { type: 'object', required: ['confirm'], properties: { confirm: CONFIRM } },
    ui: { route: { method: 'POST', path: '/v1/ui/claims/{claim}/reap' }, view: ['repository/tickets/{ticket}'] },
  },
  {
    // B-222 places it on the ticket's page, drawn where the read names a pending fence.
    id: 'claim.fence-clear', summary: 'Clear a fenced claim, releasing its seats.',
    effect: 'destructive', http: { method: 'POST', path: '/v1/admin/claims/{claim}/fence-clear' },
    callers: [ADMIN, SESSION_ADMIN],
    input: { type: 'object', required: ['confirm'], properties: { confirm: CONFIRM } },
    ui: { route: { method: 'POST', path: '/v1/ui/claims/{claim}/fence-clear' }, view: ['repository/tickets/{ticket}'] },
  },
  {
    // B-222: a route of its own over `claims.resolve`; V1's one route taking `{action,
    // confirm}` is retired (B-203).
    id: 'claim.confirm', summary: 'Confirm an unconfirmed completion.',
    effect: 'destructive', http: { method: 'POST', path: '/v1/admin/claims/{claim}/confirm' },
    callers: [ADMIN, SESSION_ADMIN],
    input: { type: 'object', required: ['confirm'], properties: { confirm: CONFIRM } },
    ui: { route: { method: 'POST', path: '/v1/ui/claims/{claim}/confirm' }, view: ['repository/tickets/{ticket}', 'repository/tickets'] },
  },
  {
    id: 'claim.release', summary: 'Release an unconfirmed completion: the ticket is offered again.',
    effect: 'destructive', http: { method: 'POST', path: '/v1/admin/claims/{claim}/release' },
    callers: [ADMIN, SESSION_ADMIN],
    input: { type: 'object', required: ['confirm'], properties: { confirm: CONFIRM } },
    ui: { route: { method: 'POST', path: '/v1/ui/claims/{claim}/release' }, view: ['repository/tickets/{ticket}', 'repository/tickets'] },
  },
  {
    id: 'scope.resolve', summary: 'Resolve a scope finding: the acknowledgement that it was looked at.',
    effect: 'write', http: { method: 'POST', path: '/v1/admin/scope/{finding}/resolve' },
    ownerHttp: { method: 'POST', path: '/v1/owner/{repository}/scope/{finding}/resolve' },
    callers: [ADMIN, OWNER, SESSION_ANY], input: NONE,
    ui: { route: { method: 'POST', path: '/v1/ui/scope/{finding}/resolve' }, view: ['repository/tickets/{ticket}'] },
  },
  {
    id: 'repo.cutover', summary: 'Cut a repository over: Baton allocates its work from now on.',
    effect: 'destructive', http: { method: 'POST', path: '/v1/admin/cutover' },
    callers: [ADMIN, SESSION_ADMIN],
    input: { type: 'object', required: ['repository', 'confirm'], properties: { repository: { type: 'string', description: 'The repository’s id.' }, confirm: CONFIRM } },
    ui: { route: { method: 'POST', path: '/v1/ui/cutover' }, view: ['repository/sync'] },
  },
  {
    id: 'adoption.confirm', summary: 'Confirm an adoption: a legacy claim passes to the session that asked for it.',
    effect: 'destructive', http: { method: 'POST', path: '/v1/admin/adoptions/{ticket}/confirm' },
    callers: [ADMIN, SESSION_ADMIN],
    input: { type: 'object', required: ['confirm'], properties: { confirm: CONFIRM } },
    ui: { route: { method: 'POST', path: '/v1/ui/adoptions/{ticket}/confirm' }, view: ['repository/sync'] },
  },
  {
    // B-201 (Decision 5a): the held post's Accept is the Sync screen's, one click (R-BTN-11).
    id: 'repo.accept-post', summary: 'Accept a held board post.',
    effect: 'write', http: { method: 'POST', path: '/v1/admin/board/accept' },
    callers: [ADMIN, SESSION_ADMIN],
    input: { type: 'object', required: ['repository', 'sha'], properties: { repository: { type: 'string' }, sha: { type: 'string', description: 'The held post’s commit.' } } },
    ui: { route: { method: 'POST', path: '/v1/ui/board/accept' }, view: ['repository/sync'] },
  },

  // ── entries the later tickets append, one block per domain (Edit tool, below its line) ──
  // tickets: the tickets list and the ticket page's reads
  {
    // B-194. `ticket.show` (B-218) is the entry above, its read extended in reads/tickets.ts.
    id: 'repo.tickets', summary: 'The repository’s tickets, each under its one state word with the state’s detail, in Baton’s order, with counts per state.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/tickets' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: {
      state: { type: 'string', enum: ['unconfirmed', 'running', 'waiting-person', 'held', 'blocked', 'backing-off', 'suspended', 'ready', 'closed', 'closed-today'], description: 'One state word, or a tab: blocked groups held, blocked, waiting-person, backing-off and suspended; closed-today is closed.' },
      q: { type: 'string', description: 'A case-insensitive substring of the id or the title.' },
      cursor: { type: 'string', description: 'The next_cursor a page gave.' },
    } },
  },
  // conditions: the conditions list and one condition
  {
    id: 'condition.show', summary: 'One condition: its type, restarts and outcome, the ticket’s position, and the tickets blocked on its ticket.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/conditions/{condition}' },
    callers: REPOSITORY_READERS, input: NONE,
  },
  {
    id: 'repo.needs-you', summary: 'What waits on a person in the repository: its open conditions by severity then age, its queued person legs with whether the caller may answer, and the listings that are not conditions yet.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/needs-you' },
    callers: REPOSITORY_READERS, input: NONE,
  },
  {
    id: 'condition.locate', summary: 'The repository a condition id belongs to, among the session’s own.',
    effect: 'read', http: { method: 'GET', path: '/v1/conditions/{condition}' },
    callers: [SESSION_ANY], input: NONE,
  },
  // runners: the repository's runners and one runner
  {
    id: 'repo.runners', summary: 'The runners granted on the repository: alive or not, what each declares and is granted, the claim it holds here and its current activity.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/runners' },
    callers: REPOSITORY_READERS, input: NONE,
  },
  {
    id: 'runner.show', summary: 'One runner granted on the repository: its row and profile, the earlier attempts on its live ticket’s leg, and a window of its claims here with their activities.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/runners/{runner}' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: { since: { type: 'string', description: 'The window’s start: an ISO time not in the future, or a span such as 24h or 7d; 24 hours unless given, 7 days at most.' } } },
  },
  // courses: one course and its tickets
  {
    id: 'course.show', summary: 'One course of the repository: its file, each leg’s queue and state, each station’s resting tickets, its tickets a page at a time, and the window’s runs and stats.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/courses/{course}' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: {
      since: { type: 'string', description: 'The window’s start: an ISO time not in the future, or a span such as 24h or 7d; 24 hours unless given, 7 days at most.' },
      summary: { type: 'string', const: '1', description: 'The course, its legs, stations and stats only: no tickets, no runs.' },
      cursor: { type: 'string', description: 'The next_cursor a page of tickets gave.' },
    } },
  },
  // sync: the discrepancies, repo.resync
  {
    id: 'repo.sync', summary: 'The mirror’s view of the repository: its head and source, the observation counter, the last post, dispatches, held posts, mode, pending adoptions and the discrepancies of a window.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/sync' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: { since: { type: 'string', description: 'An ISO time at most 30 days back: the discrepancies after it. The last 7 days otherwise.' } } },
  },
  {
    // B-201 (R-BTN-73): a sync dispatch, as a webhook delivery sends one — not a confirmed
    // action. An administrator's session until B-76 builds the owner's, which reaches its own
    // repositories. A forced resync onto a rewritten head (R-BTN-11) is not built and no entry.
    id: 'repo.resync', summary: 'Resync: ask the repository’s sync workflow to run now.',
    effect: 'write', http: { method: 'POST', path: '/v1/admin/resync' },
    ownerHttp: { method: 'POST', path: '/v1/owner/{repository}/resync' },
    callers: [ADMIN, OWNER, SESSION_REPO],
    input: { type: 'object', required: ['repository'], properties: { repository: { type: 'string', description: 'The repository’s id.' } } },
    ui: { route: { method: 'POST', path: '/v1/ui/resync' }, view: ['repository/sync'] },
  },
  // tenant: the tenant screens' reads
  {
    id: 'admin.repo.list', summary: 'The registry: every registered repository’s row, its sync keys and CI identity, and the retired ones on request.',
    effect: 'read', http: { method: 'GET', path: '/v1/admin/repositories' }, callers: [ADMIN, SESSION_ADMIN],
    input: { type: 'object', properties: { retired: { type: 'string', const: '1', description: 'List the retired repositories too.' } } },
  },
  {
    id: 'admin.capacity.list', summary: 'Each capability with a capacity: its seats, those held and the claims holding them.',
    effect: 'read', http: { method: 'GET', path: '/v1/admin/capacities' }, callers: [ADMIN, SESSION_ADMIN],
    input: { type: 'object', properties: { capability: { type: 'string', description: 'One capability: the courses whose legs require it, too.' } } },
  },
  {
    id: 'admin.instance.list', summary: 'The resource instances, each with its state and every reading in force, by instrument.',
    effect: 'read', http: { method: 'GET', path: '/v1/admin/instances' }, callers: [ADMIN, SESSION_ADMIN], input: NONE,
  },
  {
    id: 'admin.resource.list', summary: 'The registered resources with their detail schemas and instances, and the probe keys.',
    effect: 'read', http: { method: 'GET', path: '/v1/admin/resources' }, callers: [ADMIN, SESSION_ADMIN], input: NONE,
  },
  {
    id: 'admin.settings.show', summary: 'The instance settings: link hosts, session hosts, the check app’s id and the recommended client.',
    effect: 'read', http: { method: 'GET', path: '/v1/admin/settings' }, callers: [ADMIN, SESSION_ADMIN], input: NONE,
  },
  {
    id: 'admin.tenant', summary: 'The tenant’s live counts and request rates against the capacity envelope, the day’s usage, and what needs an administrator.',
    effect: 'read', http: { method: 'GET', path: '/v1/admin/tenant' }, callers: [ADMIN, SESSION_ADMIN], input: NONE,
  },
  {
    id: 'admin.session.list', summary: 'The live dashboard sessions, by their key’s fingerprint, with the caller’s own marked.',
    effect: 'read', http: { method: 'GET', path: '/v1/admin/sessions' }, callers: [ADMIN, SESSION_ADMIN], input: NONE,
  },
  // credentials and governance: owners, tokens, keys, bars, consents, attestations
  {
    // B-213. The write (`attestation.add`, `POST …/attestations`) is a signed key's alone and
    // has no entry here: no session calls it (R-BTN-57; the owner's session is B-76's).
    id: 'attestation.list', summary: 'The repository’s attestations — today a person leg’s answers — newest first, with their writers, and the types the caller may write.',
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/attestations' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: {
      subject: { type: 'string', description: 'One ticket’s.' },
      type: { type: 'string', description: 'One attestation type.' },
      live: { type: 'string', enum: ['1'], description: 'Only those neither lapsed nor revoked.' },
      cursor: { type: 'string', description: 'The next_cursor a page gave.' },
    } },
  },
  // session: ui.logout
  {
    // B-206. No `ui.view`: the shell's frame draws it in the sidebar's footer on every screen —
    // it is the session's own end, no screen's control.
    id: 'ui.logout', summary: 'Log out: end the calling session.',
    effect: 'write', http: { method: 'POST', path: '/v1/ui/logout' },
    callers: [SESSION_ANY], input: NONE,
    sessionOnly: 'Ends the calling browser session; a key has no session to end.',
  },
];

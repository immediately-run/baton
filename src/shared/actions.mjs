// BATON_SPEC §11.3 R-BTN-129: action metadata shared by the hosts and tooling.
// @ts-check
/** @typedef {import('../core/actions').Action} Action */
/** @typedef {import('../core/actions').Caller} Caller */
/** @typedef {import('../core/actions').InputSchema} InputSchema */
/** @typedef {import('../core/actions').InputProperty} InputProperty */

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
const SESSION_CLAIM_HOLDER = { principal: 'owner', scope: 'claim-holder' };
/** @type {Caller} */
const ADMIN = { principal: 'administrator', scope: 'instance' };
/** @type {Caller} */
const OWNER_INSTANCE = { principal: 'owner', scope: 'instance' };
/** @type {Caller} */
const RUNNER_INSTANCE = { principal: 'runner', scope: 'instance' };
/** @type {Caller} */
const SYNC = { principal: 'sync', scope: 'repository' };
/** The repository reads' principals (§14): a key granted on the repository, an owner of it, an
 *  administrator — and a session (B-192). Later reads of the same reach reuse this. */
/** @type {Caller[]} */
const REPOSITORY_READERS = [RUNNER, OWNER, ADMIN, SESSION_REPO];
/** An owner's or an administrator's read (never a runner's), and a session. */
/** @type {Caller[]} */
const OWNER_READERS = [OWNER, ADMIN, SESSION_REPO];

/** @type {InputSchema} */
const NONE = { type: 'object', properties: {} };
/** @type {InputProperty} */
const CONFIRM = { type: 'boolean', const: true, description: 'Must be true: the action names its own confirmation.' };
/** @type {InputSchema} */
const OK = { type: 'object', properties: { ok: { type: 'boolean', const: true } }, required: ['ok'] };
/** @type {InputProperty} */
const RUNNER_ID = { type: 'integer', description: 'The runner the message goes to.' };

/** @type {InputSchema} */
const OWNER_STATE = {
  type: 'object', required: ['format', 'schema_version', 'exported_at', 'origin', 'events_seq', 'sections', 'digest'],
  properties: {
    format: { type: 'string', const: 'baton.owner-state/v1' }, schema_version: { type: 'integer' },
    exported_at: { type: 'integer' }, origin: { type: 'string' }, events_seq: { type: 'integer' },
    sections: { type: 'object', additionalProperties: { type: 'array', items: { type: 'object' } } },
    digest: { type: 'string' },
  },
};

/** @type {InputProperty} */
const STR = { type: 'string' };
/** @type {InputProperty} */
const INT = { type: 'integer' };
/** @type {InputProperty} */
const BOOL = { type: 'boolean' };
/** @type {InputProperty} */
const STRINGS = { type: 'array', items: STR };
/** @type {InputProperty} */
const NULLABLE_TEXT = { type: ['string', 'null'] };
/** @type {InputProperty} */
const NULLABLE_INT = { type: ['integer', 'null'] };
/** @param {Record<string, InputProperty>} properties @param {string[]} required @returns {InputSchema} */
const object = (properties, required = []) => ({ type: 'object', properties, required });
const CONFIRMED = object({ confirm: CONFIRM }, ['confirm']);
const FINGERPRINT = object({ ...OK.properties, fingerprint: STR }, ['ok', 'fingerprint']);
/** @type {InputProperty} */
const UNCONSENTED = { type: 'array', items: object({ dependent: STR, target: STR,
  tickets: object({ count: INT, ids: STRINGS }, ['count', 'ids']),
}, ['dependent', 'target', 'tickets']) };
/** @type {InputProperty} */
const GRANT_SNAPSHOT = { type: ['object', 'null'], properties: {
  hostname: NULLABLE_TEXT, label: NULLABLE_TEXT, capabilities: STRINGS, max_claims: INT, deliver_interactions: BOOL,
}, required: ['hostname', 'label', 'capabilities', 'max_claims', 'deliver_interactions'] };
const GRANT_INPUT = {
  public_key: STR, hostname: STR, label: STR, capabilities: STRINGS, add_capabilities: STRINGS,
  remove_capabilities: STRINGS, max_claims: INT, deliver_interactions: BOOL,
};
const GRANT_RESULT = object({ ...FINGERPRINT.properties, before: GRANT_SNAPSHOT,
  after: { ...GRANT_SNAPSHOT, type: 'object' }, unconsented: UNCONSENTED }, ['ok', 'fingerprint', 'before', 'after', 'unconsented']);
const MESSAGE_RESULT = object({ id: INT }, ['id']);
const OK_WITH_CONSENTS = object({ ...OK.properties, unconsented: UNCONSENTED }, ['ok']);
/** @type {InputProperty} */
const RECORD = { type: 'object' };
/** @type {InputProperty} */
const ROWS = { type: 'array', items: RECORD };
/** @type {InputProperty} */
const JSON_VALUE = { type: ['object', 'array', 'string', 'number', 'boolean', 'null'] };
const SESSION_STATE_FIELDS = {
  claim_id: INT, ticket_id: STR, status: STR, end_reason: NULLABLE_TEXT, station: STR, leg: NULLABLE_TEXT,
  deadline_at: NULLABLE_INT, lease_timeout_s: INT, lease_ends_at: NULLABLE_INT,
  messages: { type: /** @type {const} */ ('array'), items: object({ id: INT, kind: STR, payload: JSON_VALUE }, ['id', 'kind', 'payload']) },
};
const SESSION_STATE = object(SESSION_STATE_FIELDS, Object.keys(SESSION_STATE_FIELDS));
const SESSION_BRIEF_FIELDS = {
  ticket_id: STR, title: NULLABLE_TEXT, path: NULLABLE_TEXT, course_id: NULLABLE_TEXT, leg: NULLABLE_TEXT,
  handoff_url: NULLABLE_TEXT, outputs: { type: /** @type {const} */ ('array'), items: object({ name: STR, schema: NULLABLE_TEXT }, ['name', 'schema']) },
  branch_pattern: STR, scope: STRINGS, snapshot_sha: STR,
};
const NEXT_LEGS = { type: /** @type {const} */ ('array'), items: object({ leg: STR, state: STR, waiting_on: STR }, ['leg', 'state']) };
const LOCAL_ORDER = object({ by: STR, ran_at: STR }, ['by', 'ran_at']);
const OUTPUTS = { type: /** @type {const} */ ('array'), items: object({ name: STR, schema: STR, uri: STR, digest: STR, value: JSON_VALUE }, ['name', 'schema']) };
/** @type {InputProperty} */
const SYNC_KEYS = { type: 'array', items: object({ public_key: STR, role: { type: 'string', const: 'sync' } }, ['public_key', 'role']) };
const CUTOVER_INVENTORY = object({ collect_at: INT, frozen_at: NULLABLE_INT, retired_at: NULLABLE_INT,
  credentials: { type: 'array', items: { type: 'object', properties: {
    id: STR, hostname: STR, revoked_at: NULLABLE_INT, successor_id: NULLABLE_TEXT, retired_at: NULLABLE_INT,
    live_claims: { type: 'array', items: { type: 'object', properties: { id: INT, repository_id: STR } } },
    observations: { type: 'array', items: { type: 'object', properties: { repository_id: STR, last_seen: INT, api_keys: INT } } },
    courier_arenas: STRINGS, retirement_only_arenas: STRINGS,
    arenas: { type: 'array', items: { type: 'object', properties: {
      legacy_id: STR, repository_id: STR, capabilities: STRINGS, successor_seen_at: NULLABLE_INT, reviewed_at: NULLABLE_INT, retired_at: NULLABLE_INT, status: STR,
    } } },
  } } },
}, ['collect_at', 'frozen_at', 'retired_at', 'credentials']);
const SYNC_HEAD = {
  sha: NULLABLE_TEXT,
  unconfirmed: /** @type {InputProperty} */ ({ type: 'array', items: object({
    claim_id: INT, ticket_id: STR, end_reason: NULLABLE_TEXT, ended_at_sha: NULLABLE_TEXT,
  }, ['claim_id', 'ticket_id', 'end_reason', 'ended_at_sha']) }),
};
const SYNC_DEPENDENCY = {
  ticket: STR, repository: STR, local: STR, done: BOOL, withdrawn: BOOL, closed: BOOL, station: NULLABLE_TEXT, url: NULLABLE_TEXT,
};

// ── the table ────────────────────────────────────────────────────────────────────────────

/** @type {Action[]} */
export const ACTIONS = [
  {
    id: 'sequence.next', summary: 'Allocate the next number of an arena sequence.',
    effect: 'write', http: { method: 'POST', path: '/v1/repositories/{repository}/sequences/{kind}/next' },
    callers: [RUNNER, OWNER, ADMIN, SYNC], delegated: false,
    input: object({ floor: NULLABLE_INT, for: NULLABLE_TEXT }),
    output: object({ kind: STR, number: INT, home: object({ forge: STR, path: STR, webBase: NULLABLE_TEXT }, ['forge', 'path', 'webBase']) }, ['kind', 'number', 'home']),
  },
  {
    id: 'session.login', summary: 'Exchange a one-time link or verified Access email for a dashboard session cookie.',
    effect: 'write', http: { method: 'POST', path: '/v1/login' }, callers: [{ principal: 'public', scope: 'instance' }], delegated: false,
    input: object({ token: STR, access: { type: 'boolean', const: true } }), output: OK,
  },
  {
    id: 'runner.register', summary: 'Register or re-key a runner using a registration token.',
    effect: 'write', http: { method: 'POST', path: '/v1/register' }, callers: [{ principal: 'token', scope: 'instance' }], delegated: false,
    input: object({ name: STR, public_key: STR, api_key: { type: 'boolean', const: true } }, ['name']),
    output: object({ credential_id: STR, grant: object({ repository_id: STR, capabilities: STRINGS,
      accepted_at: INT, expires_at: NULLABLE_INT }, ['repository_id', 'capabilities', 'accepted_at', 'expires_at']), api_key: STR }, ['credential_id', 'grant']),
  },
  {
    id: 'probe.readings.post', summary: 'Report resource instance readings from a probe.',
    effect: 'write', http: { method: 'POST', path: '/v1/probe/readings' }, callers: [{ principal: 'probe', scope: 'instance' }], delegated: false,
    input: object({ readings: { type: 'array', items: object({ instance: STR, kind: STR, available: BOOL,
      until: INT, valid_for_s: INT, valid_for: INT, detail: JSON_VALUE }, ['instance']) } }, ['readings']),
    output: object({ ...OK.properties, refused: { type: 'array', items: object({ instance: STR, code: STR, message: STR }, ['instance', 'code']) } }, ['ok', 'refused']),
  },
  {
    id: 'sync.head', summary: 'Read the accepted head and unconfirmed completions for the sync arena.',
    effect: 'read', http: { method: 'GET', path: '/v1/sync/head' }, callers: [SYNC], delegated: false,
    input: object({ repository: STR }), output: object(SYNC_HEAD, ['sha', 'unconfirmed']),
  },
  {
    id: 'sync.doctor', summary: 'Read the arena bound to the sync credential.',
    effect: 'read', http: { method: 'GET', path: '/v1/sync/doctor' }, callers: [SYNC], delegated: false,
    input: object({ repository: STR }), output: object({ repository: STR }, ['repository']),
  },
  {
    id: 'sync.wanted', summary: 'Read whether the arena has an outstanding sync request.',
    effect: 'read', http: { method: 'GET', path: '/v1/sync/wanted' }, callers: [SYNC], delegated: false,
    input: object({ repository: STR }), output: object({ wanted: BOOL, since: INT, head_sha: NULLABLE_TEXT }, ['wanted', 'head_sha']),
  },
  {
    id: 'sync.want', summary: 'Record a request to sync the credential\'s arena.',
    effect: 'write', http: { method: 'POST', path: '/v1/sync/want' }, callers: [SYNC], delegated: false,
    input: NONE, output: OK,
  },
  {
    id: 'sync.dependencies', summary: 'Resolve dependency ids as seen from the sync arena.',
    effect: 'read', http: { method: 'POST', path: '/v1/sync/dependencies' }, callers: [SYNC], delegated: false,
    input: object({ ids: STRINGS }, ['ids']), output: object({ dependencies: { type: 'array', items: object(SYNC_DEPENDENCY, Object.keys(SYNC_DEPENDENCY)) } }, ['dependencies']),
  },
  {
    id: 'sync.observation', summary: 'Reserve or release an observation of the sync arena.',
    effect: 'write', http: { method: 'POST', path: '/v1/sync/observation' }, callers: [SYNC], delegated: false,
    input: object({ release: INT, failure: { type: 'string', const: 'read-failed' }, outside_work: BOOL }),
    // A release returns only `released`; a reservation returns `observation` and its board context.
    output: object({ released: INT, observation: INT, sha: NULLABLE_TEXT,
      unconfirmed: { type: 'array', items: object({ ticket: STR, claim: INT, evidence: STR }, ['ticket', 'claim', 'evidence']) },
      answers: { type: 'array', items: object({ ticket: STR, decision: STR, answer: STR, answered_at: INT }, ['ticket', 'decision', 'answer', 'answered_at']) },
      legs: ROWS, station_questions: ROWS,
      home: object({ forge: STR, path: STR, webBase: NULLABLE_TEXT, forge_repo_id: NULLABLE_TEXT }, ['forge', 'path', 'webBase', 'forge_repo_id']),
      roster_source: { type: 'string', enum: ['repo-writers', 'org-members'] },
      bars: ROWS, code_repos: ROWS, pushers: ROWS, versions: { type: 'object', additionalProperties: STR },
      required_features: STRINGS, leg_releases: STRINGS, signing_keys: ROWS, require_signed_control: BOOL,
      outside_work: BOOL, observed_at: INT, head_accepted_at: NULLABLE_INT, positions: RECORD, runner_pushers: JSON_VALUE,
      verdict_refs: RECORD, claim_prs: RECORD, claim_shas: RECORD, merge_refs: RECORD,
    }),
  },
  {
    id: 'sync.board', summary: 'Post the board for a reserved observation, or stage its attestations.',
    effect: 'write', http: { method: 'POST', path: '/v1/sync/board' }, callers: [SYNC], delegated: false,
    input: object({ observation: INT, sha: STR, parent_sha: NULLABLE_TEXT, read_sha: NULLABLE_TEXT, force: BOOL,
      source: { type: ['object', 'null'] }, sync_features: STRINGS, state: RECORD, ready: STRINGS,
      tickets: ROWS, met_leg_releases: STRINGS, closed: ROWS, stations: RECORD,
      confirmations: { type: 'array', items: JSON_VALUE }, course_data: RECORD, registry: ROWS,
      capability_types: RECORD, course_sources: RECORD, transcript_repos: STRINGS, attestations: ROWS,
      roster_attestation: RECORD, control: RECORD, attestation_part: INT, attestation_parts: INT, legs_landed: RECORD,
    }, ['observation']),
    output: object({ ...OK.properties, staged: INT, unchanged: BOOL, tickets_upserted: INT, tickets_deleted: INT }, ['ok']),
  },
  {
    id: 'session.claim', summary: 'Take a session claim on a ticket in an arena the owner key holds.',
    effect: 'write', http: { method: 'POST', path: '/v1/session/claims' }, callers: [OWNER], delegated: false,
    input: object({ request_id: STR, ticket_id: STR, leg: NULLABLE_TEXT, lease_timeout_s: { type: 'number' } }, ['request_id', 'ticket_id']),
    output: object({ ...SESSION_STATE_FIELDS, brief: object(SESSION_BRIEF_FIELDS, Object.keys(SESSION_BRIEF_FIELDS)),
      course_id: NULLABLE_TEXT, course_version: NULLABLE_INT, path: NULLABLE_TEXT, next: NEXT_LEGS, legs: STRINGS,
      nonce: STR, snapshot_sha: STR, version: STR, scope: STRINGS, previous_attempts: ROWS, lapsed_head: STR,
    }, [...Object.keys(SESSION_STATE_FIELDS), 'brief', 'course_id', 'course_version', 'next', 'legs', 'nonce', 'snapshot_sha', 'version', 'scope', 'previous_attempts']),
  },
  {
    id: 'session.state', summary: 'Read the state of a session claim held by this key.',
    effect: 'read', http: { method: 'GET', path: '/v1/session/claims/{claim}' }, callers: [SESSION_CLAIM_HOLDER], delegated: false,
    input: NONE, output: SESSION_STATE,
  },
  {
    id: 'claim.renew', summary: 'Renew a session claim and deliver its pending messages.',
    effect: 'write', http: { method: 'POST', path: '/v1/session/claims/{claim}/renew' }, callers: [SESSION_CLAIM_HOLDER], delegated: false,
    input: NONE, output: SESSION_STATE,
  },
  {
    id: 'session.advance', summary: 'Advance a session claim held by this key.',
    effect: 'write', http: { method: 'POST', path: '/v1/session/claims/{claim}/advance' }, callers: [SESSION_CLAIM_HOLDER], delegated: false,
    input: object({ leg: NULLABLE_TEXT, next: NULLABLE_TEXT, reached: NULLABLE_TEXT, evidence: NULLABLE_TEXT, course: JSON_VALUE,
      bars: STRINGS, head_sha: NULLABLE_TEXT, outputs: OUTPUTS, scope_exceeded: RECORD, run_inputs: ROWS,
      session_url: NULLABLE_TEXT, local_order: LOCAL_ORDER, start_before: NULLABLE_INT }),
    output: object({ ...OK.properties, station: STR, run_id: STR, run: INT, seq: INT, inputs: ROWS, next: NEXT_LEGS,
      session_url_dropped: STR, session: SESSION_STATE }, ['ok', 'station', 'session']),
  },
  {
    id: 'session.end', summary: 'End a session claim held by this key.',
    effect: 'write', http: { method: 'POST', path: '/v1/session/claims/{claim}/end' }, callers: [SESSION_CLAIM_HOLDER], delegated: false,
    input: object({ end_reason: STR, reached: NULLABLE_TEXT, next: NULLABLE_TEXT, detail: NULLABLE_TEXT, unsupported: STR, error: RECORD,
      ended_at_sha: NULLABLE_TEXT, verdict_ref: NULLABLE_TEXT, verdict: RECORD, finished_self_loop: BOOL, prerequisite: RECORD,
      spawned: STRINGS, outputs: OUTPUTS, needs: RECORD, scope_exceeded: RECORD, session_url: NULLABLE_TEXT, local_order: LOCAL_ORDER }, ['end_reason']),
    output: object({ ...OK.properties, session_url_dropped: STR, session: SESSION_STATE }, ['ok', 'session']),
  },
  {
    id: 'session.conditions', summary: 'Report a condition on a session claim held by this key.',
    effect: 'write', http: { method: 'POST', path: '/v1/session/claims/{claim}/conditions' }, callers: [SESSION_CLAIM_HOLDER], delegated: false,
    input: object({ type: STR, disposition: NULLABLE_TEXT, handler: NULLABLE_TEXT, restarts: { type: ['object', 'null'], additionalProperties: STR },
      default: NULLABLE_TEXT, severity: NULLABLE_TEXT, url: NULLABLE_TEXT }, ['type']),
    output: object({ ...OK.properties, condition_id: INT, disposition: STR }, ['ok', 'condition_id', 'disposition']),
  },
  {
    id: 'owner.runner-credential-cutover.show', summary: 'Inspect the arena’s legacy runner credential migration.',
    delegated: true, effect: 'read', http: { method: 'GET', path: '/v1/owner/{repository}/runner-credential-cutover' },
    callers: [OWNER], input: NONE, output: CUTOVER_INVENTORY,
  },
  {
    id: 'owner.doctor', summary: 'Check the arena’s sync, webhook and policy floors.',
    delegated: true, effect: 'read', http: { method: 'GET', path: '/v1/owner/{repository}/doctor' }, callers: [OWNER], input: NONE,
    output: object({ sync_age_s: { type: ['number', 'null'] }, webhook: NULLABLE_TEXT, broken_floors: STRINGS }, ['sync_age_s', 'webhook', 'broken_floors']),
  },
  {
    id: 'owner.token.mint', summary: 'Mint a runner registration token scoped to this arena.',
    delegated: false, effect: 'write', http: { method: 'POST', path: '/v1/owner/{repository}/tokens' }, callers: [OWNER],
    input: object({ role: { type: 'string', const: 'runner' }, capabilities: STRINGS, ttl_s: INT, uses: INT, grant_ttl_s: INT }, ['role']),
    output: object({ id: STR, token: STR }, ['id', 'token']),
  },
  {
    id: 'owner.token.revoke', summary: 'Revoke an arena’s registration token and its issued grants.',
    delegated: false, effect: 'destructive', http: { method: 'POST', path: '/v1/owner/{repository}/tokens/{id}/revoke' },
    callers: [OWNER], input: CONFIRMED, output: OK,
  },
  {
    id: 'owner.sync-want', summary: 'Record a sync want for this arena.',
    delegated: false, effect: 'write', http: { method: 'POST', path: '/v1/owner/{repository}/sync-want' },
    callers: [OWNER], input: NONE, output: OK,
  },
  {
    id: 'owner.signing-key.list', summary: 'List public owner signing keys for the arena’s control files.',
    delegated: true, effect: 'read', http: { method: 'GET', path: '/v1/owner/{repository}/signing-keys' },
    callers: [OWNER], input: NONE, output: object({ keys: { type: 'array', items: object({ public_key: STR, fingerprint: STR }, ['public_key', 'fingerprint']) } }, ['keys']),
  },
  {
    id: 'owner.grant.add', summary: 'Add, update or replace an arena’s runner grant.',
    delegated: false, effect: 'write', http: { method: 'POST', path: '/v1/owner/{repository}/grants' }, callers: [OWNER],
    input: object({ ...GRANT_INPUT, replace: STR }, ['public_key']), output: GRANT_RESULT,
  },
  {
    id: 'owner.grant.revoke', summary: 'Revoke a runner grant for this arena.',
    delegated: false, effect: 'destructive', http: { method: 'POST', path: '/v1/owner/{repository}/grants/{fingerprint}/revoke' }, callers: [OWNER],
    input: CONFIRMED, output: object({ ...OK.properties, unconsented: UNCONSENTED }, ['ok', 'unconsented']),
  },
  {
    id: 'owner.grant.confirm-migration', summary: 'Close a migrated runner grant’s review.',
    delegated: false, effect: 'write', http: { method: 'POST', path: '/v1/owner/{repository}/grants/{fingerprint}/confirm-migration' },
    callers: [OWNER], input: CONFIRMED, output: OK,
  },
  {
    id: 'owner.owner.set', summary: 'Add an arena owner or remove one with confirmation.',
    delegated: false, effect: 'write', http: { method: 'POST', path: '/v1/owner/{repository}/owners' }, callers: [OWNER], breakGlass: true,
    input: object({ public_key: STR, fingerprint: STR, remove: { type: 'boolean', const: true }, confirm: CONFIRM, seed: { type: 'boolean', const: true } }),
    output: object({ ...OK.properties, unconsented: UNCONSENTED, owner_keys: STRINGS }, ['ok', 'unconsented']),
  },
  {
    id: 'owner.sync-key.add', summary: 'Add an arena’s sync key with an owner signature.',
    delegated: false, effect: 'write', http: { method: 'POST', path: '/v1/owner/{repository}/sync-keys' }, callers: [OWNER], signedOnly: true,
    input: object({ public_key: STR, role: { type: 'string', const: 'sync' } }, ['public_key', 'role']), output: FINGERPRINT,
  },
  {
    id: 'owner.sync-key.revoke', summary: 'Revoke an arena’s sync key with an owner signature.',
    delegated: false, effect: 'destructive', http: { method: 'POST', path: '/v1/owner/{repository}/sync-keys/{fingerprint}/revoke' }, callers: [OWNER], signedOnly: true,
    input: CONFIRMED, output: OK,
  },
  {
    id: 'owner.dependency-consent.set', summary: 'Give or withdraw consent for another arena’s dependencies on this one.',
    delegated: false, effect: 'write', http: { method: 'POST', path: '/v1/owner/{repository}/dependency-consents' }, callers: [OWNER],
    input: object({ repository: STR, confirm: CONFIRM, withdraw: { type: 'boolean', const: true } }, ['repository']),
    output: object({ ...OK.properties, repository: STR, consent: BOOL }, ['ok', 'repository', 'consent']),
  },
  {
    id: 'owner.settings.set', summary: 'Set the arena’s owner settings.',
    delegated: false, effect: 'write', http: { method: 'PUT', path: '/v1/owner/{repository}/settings' }, callers: [OWNER],
    input: object({ required_bars: { type: 'array', items: { type: 'object' } }, retry: { type: ['object', 'null'] },
      runner_faults: { type: ['object', 'null'] }, exhausted_retry_s: INT, transcript_repos: STRINGS, artifact_buckets: STRINGS,
      unblocked_trigger: { type: ['object', 'null'] }, remind_after_s: INT, scope_policy: { type: 'string', enum: ['report', 'hold'] },
      runner_pushers: { ...STRINGS, type: ['array', 'null'] },
      code_repos: { type: 'array', items: object({ path: STR, forge: STR, host: STR, repo_id: STR, owner_id: STR }, ['path', 'repo_id', 'owner_id']) },
      pushers: { type: ['array', 'null'], items: object({ host: STR, id: STR }, ['id']) },
      require_signed_control: BOOL, api_keys: BOOL, roster: object({ source: { type: 'string', enum: ['repo-writers', 'org-members'] } }, ['source']),
    }), output: OK,
  },
  {
    id: 'owner.courier.set', summary: 'Register or revoke an arena’s courier.',
    delegated: false, effect: 'write', http: { method: 'POST', path: '/v1/owner/{repository}/couriers' }, callers: [OWNER],
    input: object({ public_key: STR, asks: STRINGS, fingerprint: STR, revoke: { type: 'boolean', const: true } }),
    output: object({ ...FINGERPRINT.properties }, ['ok']),
  },
  {
    id: 'owner.policy.apply', summary: 'Apply or preview an arena policy revision.',
    delegated: false, effect: 'write', http: { method: 'PUT', path: '/v1/owner/{repository}/policy' }, callers: [OWNER], breakGlass: true,
    input: object({ base_version: INT, policy: { type: 'object' }, preset: STR, dry_run: BOOL }, ['base_version']),
    output: object({ version: INT, hash: STR, changed: STRINGS, guarantees: { type: 'object', additionalProperties: BOOL }, trust_cleared: STRINGS,
      stops: object({ legs: { type: 'array', items: { type: 'object' } }, tickets: STRINGS }, ['legs', 'tickets']), not_evaluated: STRINGS,
    }, ['changed', 'guarantees']),
  },
  {
    id: 'owner.policy.floor.set', summary: 'Add a policy floor or remove one with confirmation.',
    delegated: false, effect: 'write', http: { method: 'POST', path: '/v1/owner/{repository}/policy/floors' }, callers: [OWNER], breakGlass: true,
    input: object({ name: STR, guarantees: STRINGS, remove_by: { type: 'string', enum: ['human', 'owner'] }, remove: { type: 'boolean', const: true }, confirm: CONFIRM }, ['name']),
    output: OK,
  },
  // ── the shell's own reads (B-204) ──
  {
    id: 'repo.list', summary: 'The caller’s repositories, each with its head, mode and the counts the sidebar and the strip draw.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories' },
    callers: [ADMIN, OWNER_INSTANCE, SESSION_ANY], input: NONE,
  },
  {
    id: 'actions.list', summary: 'The caller’s actions, with their inputs and the screens that draw them.',
    delegated: false,
    delegatedUnavailable: 'MCP discovers its tools with tools/list, not GET /v1/actions.',
    effect: 'read', http: { method: 'GET', path: '/v1/actions' },
    callers: [ADMIN, OWNER_INSTANCE, RUNNER_INSTANCE, SESSION_ANY], input: NONE,
  },
  {
    id: 'admin.runner-credential-cutover.show', summary: 'Inspect the instance-wide legacy runner credential migration.',
    delegated: false,
    effect: 'read', http: { method: 'GET', path: '/v1/admin/runner-credential-cutover' },
    callers: [ADMIN], input: NONE, output: CUTOVER_INVENTORY,
  },
  {
    id: 'admin.runner-credential-cutover.apply', summary: 'Apply a confirmed legacy runner credential migration step.',
    delegated: false,
    effect: 'destructive', http: { method: 'POST', path: '/v1/admin/runner-credential-cutover' }, callers: [ADMIN],
    input: object({ action: { type: 'string', enum: ['freeze', 'provision', 'retire', 'finish'] },
      confirm: CONFIRM, legacy_id: STR, repository: STR, hostname: STR, public_key: STR }, ['action', 'confirm']),
    output: CUTOVER_INVENTORY,
  },
  {
    id: 'admin.state.show', summary: 'Read the complete administrator state for a terminal.',
    delegated: false,
    effect: 'read', http: { method: 'GET', path: '/v1/admin/state' }, callers: [ADMIN], input: NONE,
    output: object({ server_time: INT, repositories: ROWS, ready: ROWS, held: ROWS, runners: ROWS,
      running: ROWS, timeline: object({ from: INT, to: INT, lanes: ROWS }, ['from', 'to', 'lanes']),
      limits: RECORD, instance: RECORD, diagnostics: RECORD,
      needs_you: object({ conditions: ROWS, questions: ROWS }, ['conditions', 'questions']),
      blocked: ROWS, discrepancies: RECORD, resources: RECORD, capacity: RECORD },
    ['server_time', 'repositories', 'ready', 'held', 'runners', 'running', 'timeline', 'limits', 'instance',
      'diagnostics', 'needs_you', 'blocked', 'discrepancies', 'resources', 'capacity']),
  },
  {
    id: 'admin.doctor', summary: 'Read configuration presence and active owner fingerprints.',
    delegated: false,
    effect: 'read', http: { method: 'GET', path: '/v1/admin/doctor' }, callers: [ADMIN], input: NONE,
    output: object({ settings: { type: 'object', additionalProperties: BOOL },
      owners: { type: 'array', items: object({ repository_id: STR, fingerprint: STR }, ['repository_id', 'fingerprint']) } }, ['settings', 'owners']),
  },
  {
    id: 'admin.repo.set', summary: 'Register, update, or retire an arena. Retirement or removing sync keys requires confirmation.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/admin/repositories' }, callers: [ADMIN],
    input: object({ id: STR, github: STR, forge: STR, remote: STR, web_base: NULLABLE_TEXT,
      ci_identity: { type: ['object', 'null'] }, dispatch: { type: ['object', 'null'] },
      sync_keys: SYNC_KEYS, default_branch: STR, sync_workflow: NULLABLE_TEXT, weight: INT,
      cut_over: BOOL, owner_keys: STRINGS, forge_repo_id: { type: ['string', 'integer'] }, transcript_repos: STRINGS,
      sync_keys_add: SYNC_KEYS, sync_keys_remove: STRINGS, owner_keys_add: STRINGS, retire: BOOL, confirm: CONFIRM }, ['id']),
    output: OK_WITH_CONSENTS,
  },
  {
    id: 'admin.probe.add', summary: 'Register a probe key.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/admin/probes' }, callers: [ADMIN],
    input: object({ public_key: STR, label: STR, instances: STRINGS }, ['public_key', 'label']), output: OK,
  },
  {
    id: 'admin.resource.set', summary: 'Set an external resource and its detail schema.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/admin/resources' }, callers: [ADMIN],
    input: object({ name: STR, scope: { type: 'string', enum: ['account', 'service'] }, detail_schema: RECORD }, ['name', 'scope', 'detail_schema']), output: OK,
  },
  {
    id: 'admin.instance.set', summary: 'Set the resources and arenas served by an account instance.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/admin/instances' }, callers: [ADMIN],
    input: object({ name: STR, serves: STRINGS, repositories: STRINGS }, ['name', 'serves', 'repositories']), output: OK,
  },
  {
    id: 'admin.reading.set', summary: 'Post readings by hand or clear readings on an instance.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/admin/readings' }, callers: [ADMIN],
    input: object({ instance: STR, clear: object({ source: STR }), readings: { type: 'array', items: object({ instance: STR,
      kind: { type: 'string', enum: ['state', 'measure'] }, available: BOOL, until: INT, valid_for_s: INT,
      detail: { type: ['object', 'array', 'string', 'number', 'boolean', 'null'] } }, ['instance']) } }),
    output: object({ ...OK.properties, refused: { type: 'array', items: object({ instance: STR, code: STR }, ['instance', 'code']) } }, ['ok']),
  },
  {
    id: 'admin.capacity.set', summary: 'Set or clear a capability capacity.',
    delegated: false,
    effect: 'write', http: { method: 'PUT', path: '/v1/admin/capacities' }, callers: [ADMIN],
    input: object({ capability: STR, capacity: NULLABLE_INT }, ['capability', 'capacity']), output: OK,
  },
  {
    id: 'admin.settings.set', summary: 'Set instance link hosts and recommended client versions.',
    delegated: false,
    effect: 'write', http: { method: 'PUT', path: '/v1/admin/settings' }, callers: [ADMIN],
    input: object({ link_hosts: { ...STRINGS, type: ['array', 'null'] }, session_hosts: { ...STRINGS, type: ['array', 'null'] },
      recommended_client: NULLABLE_TEXT, recommended_dibber: NULLABLE_TEXT }), output: OK,
  },
  {
    id: 'admin.grant.add', summary: 'Grant a public key access to an arena as a runner.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/admin/grants' }, callers: [ADMIN],
    input: object({ repository: STR, ...GRANT_INPUT }, ['repository', 'public_key']), output: GRANT_RESULT,
  },
  {
    id: 'admin.freeze', summary: 'Freeze new claims and owner writes before moving the instance.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/admin/freeze' }, callers: [ADMIN], input: NONE, output: OK,
  },
  {
    id: 'admin.unfreeze', summary: 'Resume claims and owner writes after a freeze.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/admin/unfreeze' }, callers: [ADMIN], input: NONE, output: OK,
  },
  {
    id: 'admin.seal', summary: 'Seal a drained instance before moving it.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/admin/seal' }, callers: [ADMIN], input: NONE, output: OK,
  },
  {
    id: 'admin.export', summary: 'Export a sealed instance for a move.',
    delegated: false,
    effect: 'read', http: { method: 'GET', path: '/v1/admin/export' }, callers: [ADMIN],
    input: { type: 'object', properties: { with_history: { type: 'string', description: 'Set to 1 to include history.' } } }, output: OWNER_STATE,
  },
  {
    id: 'admin.import', summary: 'Import owner state into the target instance of a move.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/admin/import' }, callers: [ADMIN], input: OWNER_STATE, output: OK,
  },
  {
    id: 'admin.repo.purge', summary: 'Permanently remove a retired arena and its records.',
    delegated: false,
    effect: 'destructive', http: { method: 'POST', path: '/v1/admin/repositories/purge' }, callers: [ADMIN],
    input: { type: 'object', required: ['id', 'confirm'], properties: { id: { type: 'string' }, confirm: CONFIRM } },
    output: OK,
  },
  {
    id: 'admin.open', summary: 'Open a one-time dashboard sign-in link.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/admin/login-links' }, callers: [ADMIN], input: NONE,
    output: { type: 'object', required: ['url'], properties: { url: { type: 'string' } } },
  },
  {
    id: 'admin.key.revoke', summary: 'Revoke a key and its grants across the instance.',
    delegated: false,
    effect: 'destructive', http: { method: 'POST', path: '/v1/admin/keys/{fingerprint}/revoke' },
    callers: [ADMIN], input: { type: 'object', required: ['confirm'], properties: { confirm: CONFIRM } },
    output: object({ ...OK.properties, unconsented: UNCONSENTED }, ['ok', 'unconsented']),
  },

  // ── the repository reads a session shares with the keys (B-192, B-217) ──
  {
    id: 'repo.board', summary: 'One repository as the dashboard lists it: its ready tickets and the live claims’ holders.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/board' },
    callers: REPOSITORY_READERS, input: { type: 'object', properties: {
      offer_runner: { type: 'string', description: 'Dashboard session only: a live runner visible here, for its fleet positions (administrators) or repository positions (scoped sessions).' },
    } },
  },
  {
    id: 'repo.blocked', summary: 'The repository’s blocked tickets with their blocks, or the tickets blocked on one thing.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/blocked' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: {
      on: { type: 'string', description: 'What the tickets are blocked on: <kind>:<ref>.' },
      transitive: { type: 'string', enum: ['0', '1'], description: 'With `on`: follow the blocks transitively.' },
      cursor: { type: 'string', description: 'The next_cursor a page gave; with `on`, an empty cursor starts paging.' },
    } },
  },
  {
    id: 'repo.stats', summary: 'A course’s record on the repository: aggregates and ids over a time window.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/stats' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: { since: { type: 'string', description: 'An ISO time not in the future; the default window otherwise.' }, until: { type: 'string', description: 'RFC 3339 window end; defaults to server time.' } } },
  },
  {
    id: 'report.soak', summary: 'Measure interventions, order, course deviations and idle capacity over a UTC window.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/report/soak' },
    callers: REPOSITORY_READERS, input: { type: 'object', properties: {
      since: { type: 'string', description: 'Inclusive RFC 3339 instant; defaults to three days before until.' },
      until: { type: 'string', description: 'Exclusive RFC 3339 instant; defaults to server time.' },
      from: { type: 'string', description: 'Inclusive ISO time; defaults to three days before `to`.' },
      to: { type: 'string', description: 'Exclusive ISO time; defaults to server time.' },
      'max-idle-share': { type: 'number', description: 'Maximum idle percentage, 0 to 100; defaults to 5.' },
      'max-stale-s': { type: 'number', description: 'Maximum seconds without an arrival; defaults to 86400.' },
    } },
  },
  {
    id: 'repo.policy', summary: 'The repository’s policy, its guarantees and floors.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/policy' },
    callers: REPOSITORY_READERS, input: NONE,
  },
  {
    id: 'condition.list', summary: 'The repository’s raised conditions, open ones first.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/conditions' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: {
      open: { type: 'string', enum: ['1', 'true'], description: 'Only the open ones.' },
      person: { type: 'string', enum: ['1'], description: 'The conditions and questions waiting on a person.' },
      type: { type: 'string', description: 'One condition type.' },
      ticket: { type: 'string', description: 'One ticket’s.' },
      cursor: { type: 'string', description: 'The next_cursor a page gave.' },
    } },
  },
  {
    id: 'repo.courses', summary: 'The repository’s courses as last accepted: id, version, file, capability types, roles, and a refused newer version.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/courses' },
    callers: REPOSITORY_READERS, input: NONE,
  },
  {
    id: 'repo.schemas', summary: 'Schemas of the repository’s registry by id — the standard library’s and the courses’ — each with its view.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/schemas' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: { ids: { type: 'string', description: 'Schema ids, comma-separated, at most 50.' } }, required: ['ids'] },
  },
  {
    id: 'ticket.show', summary: 'One ticket as Baton holds it: its filter fields, where it is, and who last pushed it.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/tickets/{ticket}' },
    callers: REPOSITORY_READERS, input: NONE,
  },
  {
    id: 'ticket.blocks', summary: 'What blocks one ticket, each block with its cause.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/tickets/{ticket}/blocks' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: { runner: { type: 'string', const: 'me', description: 'A runner session’s own answer; needs its secret.' } } },
  },
  {
    id: 'leg.why', summary: 'Why a leg cannot start.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/tickets/{ticket}/prerequisites' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: { leg: { type: 'string' }, runner: { type: 'string', const: 'me' } } },
  },
  {
    id: 'ticket.history', summary: 'One ticket’s history, newest first, with the ended claims’ branches and pull requests.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/tickets/{ticket}/history' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: {
      before: { type: 'string', description: 'The next_before a page gave.' },
      limit: { type: 'string', description: 'Rows a page, 50 unless given.' },
      stream: { type: 'string', const: 'overrides', description: 'Read recorded override events instead of course history.' },
    } },
  },
  {
    id: 'ticket.children', summary: 'The tickets whose parent is the ticket, open and closed, each with its station and whether a block holds it.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/tickets/{ticket}/children' },
    callers: REPOSITORY_READERS, input: NONE,
  },
  {
    id: 'leg.runs', summary: 'One leg’s runs of a ticket, with the inputs a replay reads.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/tickets/{ticket}/legs/{leg}/runs' },
    callers: OWNER_READERS, input: NONE,
  },
  {
    id: 'owner.grant.list', summary: 'The repository’s owner keys, the grants on it, its settings and the bars in force.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/owner/{repository}/grants' },
    callers: [OWNER, SESSION_REPO], input: NONE,
    output: object({ repository: STR, owners: ROWS, grants: ROWS, settings: { type: ['object', 'null'] },
      roster: object({ state: STR, expires_at: INT }, ['state']), bars: ROWS, sync_keys: ROWS,
      dependency_consents: ROWS, not_built: { type: 'object', additionalProperties: STR }, server_time: INT },
    ['repository', 'owners', 'grants', 'settings', 'roster', 'bars', 'sync_keys', 'dependency_consents', 'not_built', 'server_time']),
  },
  {
    id: 'owner.bar.add', summary: 'Bar a runner tag from claiming or advancing work in the arena.',
    delegated: true,
    effect: 'write', http: { method: 'POST', path: '/v1/owner/{repository}/bars' }, callers: [OWNER],
    input: { type: 'object', required: ['course', 'tag', 'applies', 'reason'], properties: {
      course: { type: 'string' }, tag: { type: 'string' }, legs: { type: 'array', items: { type: 'string' } },
      applies: { type: 'string', enum: ['claim', 'claim+advance'] }, starts_at: { type: 'integer' },
      ends_at: { type: ['integer', 'null'], description: 'Omit or pass null for no expiry.' },
      release_holders: { type: 'boolean' }, reason: { type: 'string' },
    } },
    output: { type: 'object', required: ['id'], properties: { id: { type: 'integer' } } },
  },
  {
    id: 'owner.bar.lift', summary: 'Lift an arena’s bar.',
    delegated: 'own',
    effect: 'write', http: { method: 'POST', path: '/v1/owner/{repository}/bars/{bar}/lift' },
    callers: [OWNER], input: NONE, output: OK,
  },
  {
    id: 'owner.policy.log', summary: 'The versions of the repository’s policy, oldest first.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/owner/{repository}/policy/log' },
    callers: [OWNER, SESSION_REPO],
    input: { type: 'object', properties: { after: { type: 'string', description: 'A version number: the versions after it.' } } },
    output: object({ versions: { type: 'array', items: object({ version: INT, hash: STR, previous_hash: NULLABLE_TEXT,
      changed_by: STR, approver: NULLABLE_TEXT, preset: NULLABLE_TEXT, at: INT, changed: STRINGS },
    ['version', 'hash', 'previous_hash', 'changed_by', 'approver', 'preset', 'at', 'changed']) } }, ['versions']),
  },

  // ── the session's own read under /v1/ui/* (B-203 retired V1's whole-state read, and V1's two
  //    paged lists went with it: a session reads the entity reads) ──
  {
    id: 'ui.session', summary: 'Whether the caller’s dashboard session stands.',
    delegated: false,
    effect: 'read', http: { method: 'GET', path: '/v1/ui/session' }, callers: [SESSION_ANY], input: NONE,
    output: OK,
  },
  {
    id: 'human-key.add', summary: 'Enroll a human-only key.',
    effect: 'write', http: { method: 'POST', path: '/v1/human-keys', match: { revoke: { not: true } } },
    callers: [{ principal: 'human', scope: 'instance' }], delegated: false,
    input: object({ public_key: STR, signature: STR, proof: STR,
      attestation: object({ attester: STR, authenticator_data: STR, client_data_hash: STR, signature: STR },
        ['attester', 'authenticator_data', 'client_data_hash', 'signature']),
    }, ['public_key', 'signature']),
    output: OK,
  },
  {
    id: 'human-key.revoke', summary: 'Revoke a human-only key.',
    effect: 'destructive', http: { method: 'POST', path: '/v1/human-keys', match: { revoke: true } },
    callers: [{ principal: 'human', scope: 'instance' }], delegated: false,
    input: object({ fingerprint: STR, revoke: { type: 'boolean', const: true }, confirm: CONFIRM }, ['fingerprint', 'revoke', 'confirm']),
    output: OK,
  },
  {
    id: 'sync.roster', summary: 'Post the roster of a plain-git arena.',
    effect: 'write', http: { method: 'POST', path: '/v1/sync/roster' },
    callers: [{ principal: 'roster-service', scope: 'repository' }], delegated: false,
    input: object({ type: { type: 'string', const: 'std:roster@1' }, value: object({ host: STR,
      source: { type: 'string', enum: ['repo-writers', 'org-members'] }, members: STRINGS }, ['host', 'source', 'members']),
    }, ['type', 'value']),
    output: OK,
  },
  {
    id: 'github.webhook', summary: 'Accept a verified GitHub App delivery.',
    effect: 'write', http: { method: 'POST', path: '/v1/github/webhook' },
    callers: [{ principal: 'webhook', scope: 'instance' }], delegated: false,
    input: object({ repository: RECORD, workflow_run: RECORD, pull_request: RECORD, pusher: RECORD, sender: RECORD,
      head_commit: { type: ['object', 'null'] }, ref: STR, before: STR, after: STR, commits: ROWS }),
    output: { type: 'null' },
  },
  {
    id: 'forge.notify', summary: 'Accept a verified forge notification for an arena.',
    effect: 'write', http: { method: 'POST', path: '/v1/forges/{repository}/notify' },
    callers: [{ principal: 'forge', scope: 'repository' }], delegated: false,
    // The subscribed event and the forge determine the shape of the external JSON.
    input: object({ repository: RECORD, project: RECORD, object_kind: STR, action: STR, ref: STR, after: STR }),
    output: { type: 'null' },
  },
  {
    id: 'leg.join-keys', summary: 'Read the public halves of the leg join signing keys.',
    effect: 'read', http: { method: 'GET', path: '/v1/leg-join/keys' },
    callers: [{ principal: 'public', scope: 'instance' }], delegated: false,
    input: NONE, output: object({ keys: { type: 'array', items: object({ kid: STR, x: STR }, ['kid', 'x']) } }, ['keys']),
  },

  // ── a session's writes (the `/v1/ui/*` POSTs; R-BTN-155's table says what each takes) ──
  {
    id: 'leg.stop', summary: 'Stop: ask the runner to release the ticket it holds.',
    delegated: true,
    effect: 'destructive', http: { method: 'POST', path: '/v1/runners/{to_runner_id}/messages', match: { kind: 'release' } },
    legacyHttp: [
      { method: 'POST', path: '/v1/admin/messages' },
      { method: 'POST', path: '/v1/owner/{repository}/messages' },
      { method: 'POST', path: '/v1/ui/messages' },
    ],
    callers: [ADMIN, OWNER, SESSION_ANY],
    input: { type: 'object', required: ['to_runner_id', 'kind', 'payload', 'confirm'], properties: {
      to_runner_id: RUNNER_ID,
      kind: { type: 'string', const: 'release' },
      confirm: CONFIRM,
      payload: { type: 'object', required: ['ticket_id', 'reason'], properties: {
        ticket_id: { type: 'string', description: 'The qualified ticket the runner holds.' },
        reason: { type: 'string', enum: ['requested', 'provider-suspended'] },
      } },
    } },
    output: MESSAGE_RESULT,
    ui: { view: ['repository/tickets/{ticket}', 'repository/runners/{runner}'] },
  },
  {
    id: 'runner.status-request', summary: 'Status: ask the runner what it is doing; its reply is a status report.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/runners/{to_runner_id}/messages', match: { kind: 'status_request' } },
    legacyHttp: [
      { method: 'POST', path: '/v1/admin/messages' },
      { method: 'POST', path: '/v1/owner/{repository}/messages' },
      { method: 'POST', path: '/v1/ui/messages' },
    ],
    callers: [ADMIN, OWNER, SESSION_ANY],
    input: { type: 'object', required: ['to_runner_id', 'kind'], properties: { to_runner_id: RUNNER_ID, kind: { type: 'string', const: 'status_request' } } },
    output: MESSAGE_RESULT,
    ui: { view: ['repository/runners/{runner}'] },
  },
  {
    id: 'runner.wind-down', summary: 'Wind down: the runner completes its leg, then exits without claiming again.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/runners/{to_runner_id}/messages', match: { kind: 'wind-down' } },
    legacyHttp: [
      { method: 'POST', path: '/v1/admin/messages' },
      { method: 'POST', path: '/v1/owner/{repository}/messages' },
      { method: 'POST', path: '/v1/ui/messages' },
    ],
    callers: [ADMIN, OWNER, SESSION_ANY],
    input: { type: 'object', required: ['to_runner_id', 'kind'], properties: { to_runner_id: RUNNER_ID, kind: { type: 'string', const: 'wind-down' } } },
    output: MESSAGE_RESULT,
    ui: { view: ['repository/runners/{runner}'] },
  },
  {
    id: 'ticket.hold', summary: 'Hold: do not offer this ticket until the hold is lifted. Optionally stop its current holder.',
    delegated: true,
    effect: 'write', http: { method: 'POST', path: '/v1/repositories/{repository}/tickets/{ticket}/overrides', match: { hold: true } },
    legacyHttp: [
      { method: 'POST', path: '/v1/admin/overrides/{ticket}' },
      { method: 'POST', path: '/v1/owner/{repository}/overrides/{ticket}' },
      { method: 'POST', path: '/v1/ui/overrides/{ticket}' },
    ],
    callers: [ADMIN, OWNER, SESSION_ANY],
    input: { type: 'object', required: ['hold'], properties: {
      hold: { type: 'boolean', const: true },
      stop_holder: { type: 'boolean', description: 'Also ask the current holder, if any, to release the running leg.' },
      confirm: CONFIRM,
    } },
    output: OK,
    ui: { view: ['repository/tickets/{ticket}'] },
  },
  {
    id: 'ticket.unhold', summary: 'Lift a ticket’s hold.',
    delegated: 'own',
    effect: 'write', http: { method: 'POST', path: '/v1/repositories/{repository}/tickets/{ticket}/overrides', match: { hold: false } },
    legacyHttp: [
      { method: 'POST', path: '/v1/admin/overrides/{ticket}' },
      { method: 'POST', path: '/v1/owner/{repository}/overrides/{ticket}' },
      { method: 'POST', path: '/v1/ui/overrides/{ticket}' },
    ],
    callers: [ADMIN, OWNER, SESSION_ANY],
    input: { type: 'object', required: ['hold'], properties: { hold: { type: 'boolean', const: false } } },
    output: OK,
    ui: { view: ['repository/tickets/{ticket}'] },
  },
  {
    id: 'ticket.expedite', summary: 'Set or clear a ticket’s expedite: the expedite lane is offered first.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/repositories/{repository}/tickets/{ticket}/overrides', match: { expedite: [true, false] } },
    legacyHttp: [
      { method: 'POST', path: '/v1/admin/overrides/{ticket}' },
      { method: 'POST', path: '/v1/owner/{repository}/overrides/{ticket}' },
      { method: 'POST', path: '/v1/ui/overrides/{ticket}' },
    ],
    callers: [ADMIN, OWNER, SESSION_ANY],
    input: { type: 'object', required: ['expedite'], properties: { expedite: { type: 'boolean', description: 'true sets it, false clears it.' } } },
    output: OK,
    ui: { view: ['repository/tickets/{ticket}'] },
  },
  {
    id: 'owner.need-met', summary: 'Mark one declared person need met (one-based index).',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/owner/{repository}/tickets/{ticket}/needs/met' },
    // Break-glass keys need not own the repository; the route checks policy and proof.
    callers: [OWNER, { principal: 'human', scope: 'instance' }],
    breakGlass: true,
    input: { type: 'object', required: ['index', 'text'], properties: { index: { type: 'integer' }, text: { type: 'string' } } },
    output: OK,
  },
  {
    id: 'ticket.resolve', summary: 'Resolve one open condition with a restart it offers.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/owner/{repository}/tickets/{ticket}/resolve' },
    callers: [OWNER, SESSION_ADMIN],
    input: { type: 'object', required: ['restart'], properties: {
      restart: { type: 'string' },
      condition_id: { type: 'integer', contextOnly: true, description: 'Signed route only; required when several conditions can take a restart.' },
    } },
    output: OK,
    ui: { route: { method: 'POST', path: '/v1/ui/conditions/{condition}/resolve' }, view: ['repository/conditions/{condition}'] },
  },
  {
    // The signed resolve route also answers decisions. Only the dashboard needs a separate route.
    id: 'ticket.answer-decision', summary: 'Answer a posted decision with an option that grants runs or holds the ticket.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/ui/tickets/{ticket}/decisions/{decision}/answer' },
    callers: [SESSION_ADMIN],
    input: { type: 'object', required: ['answer'], properties: { answer: { type: 'string', description: 'One of the decision’s options.' } } },
    output: OK,
    ui: { view: ['repository/conditions', 'repository/tickets/{ticket}'] },
    sessionOnly: 'A key answers any option through the owner’s signed resolve route; this one is the session’s, for the options its role covers.',
  },
  {
    id: 'course.investigate', summary: 'Investigate this queue using the private observer. This uses the shared inference budget.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/ui/repositories/{repository}/courses/{course}/investigate' },
    callers: [SESSION_ADMIN],
    input: { type: 'object', required: ['leg','notice','reraised','focus'], properties: {
      leg: { type: 'string' }, notice: { type: 'integer' }, reraised: { type: 'integer' },
      focus: { type: 'string', enum: ['priority','retry','recurrence','runner'] },
    } },
    ui: { view: ['repository/courses/{course}'] },
    sessionOnly: 'The private investigation and its budget are restricted to administrator dashboard sessions.',
  },
  {
    id: 'owner.resolve-all', summary: 'Answer retry decisions: retry or park the matching tickets together.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/repositories/{repository}/resolve' },
    legacyHttp: [
      { method: 'POST', path: '/v1/admin/repositories/{repository}/resolve' },
      { method: 'POST', path: '/v1/owner/{repository}/resolve' },
      { method: 'POST', path: '/v1/ui/repositories/{repository}/resolve' },
    ],
    callers: [ADMIN, OWNER, SESSION_ADMIN],
    input: { type: 'object', required: ['decision', 'answer'], properties: {
      decision: { type: 'string', const: 'baton.retries' }, answer: { type: 'string', enum: ['retry', 'park'] },
      station: { type: 'string', description: 'Only tickets at this station.' },
      since: { type: 'string', description: 'Only decisions opened at or after this ISO 8601 UTC time.' },
      selection: { type: 'object', contextOnly: true, required: ['course', 'leg', 'notice', 'reraised', 'reason', 'tickets'], properties: {
        reraised: { type: 'integer' },
        course: { type: 'string' }, leg: { type: 'string' }, notice: { type: 'integer' }, reason: { type: 'string' },
        tickets: { type: 'array', items: { type: 'object', required: ['ticket_id', 'condition_id'], properties: {
          ticket_id: { type: 'string' }, condition_id: { type: 'integer' },
        } } },
      } },
      dry_run: { type: 'boolean', description: 'List matching tickets without answering.' }, confirm: CONFIRM,
    } },
    output: object({ ...OK.properties, dry_run: BOOL, answer: { type: 'string', enum: ['retry', 'park'] },
      tickets: { type: 'array', items: object({ ticket_id: STR, station: STR, opened_at: INT }, ['ticket_id', 'station', 'opened_at']) },
    }, ['ok', 'dry_run', 'answer', 'tickets']),
    ui: { view: ['repository/conditions', 'repository/courses/{course}'] },
  },
  {
    id: 'claim.force-reap', summary: 'Force-reap a live claim: its lease ends now.',
    delegated: false,
    effect: 'destructive', http: { method: 'POST', path: '/v1/admin/claims/{claim}/reap' },
    callers: [ADMIN, SESSION_ADMIN],
    input: { type: 'object', required: ['confirm'], properties: { confirm: CONFIRM } },
    ui: { route: { method: 'POST', path: '/v1/ui/claims/{claim}/reap' }, view: ['repository/tickets/{ticket}'] },
    output: object({ ...OK.properties, fence_pending: BOOL }, ['ok', 'fence_pending']),
  },
  {
    // B-222 places it on the ticket's page, drawn where the read names a pending fence.
    id: 'claim.fence-clear', summary: 'Clear a fenced claim, releasing its seats.',
    delegated: false,
    effect: 'destructive', http: { method: 'POST', path: '/v1/admin/claims/{claim}/fence-clear' },
    callers: [ADMIN, SESSION_ADMIN],
    input: { type: 'object', required: ['confirm'], properties: { confirm: CONFIRM } },
    ui: { route: { method: 'POST', path: '/v1/ui/claims/{claim}/fence-clear' }, view: ['repository/tickets/{ticket}'] },
    output: OK,
  },
  {
    // B-222: a route of its own over `claims.resolve`; V1's one route taking `{action,
    // confirm}` is retired (B-203).
    id: 'claim.confirm', summary: 'Confirm an unconfirmed completion.',
    delegated: false,
    effect: 'destructive', http: { method: 'POST', path: '/v1/admin/claims/{claim}/confirm' },
    callers: [ADMIN, SESSION_ADMIN],
    input: { type: 'object', required: ['confirm'], properties: { confirm: CONFIRM } },
    ui: { route: { method: 'POST', path: '/v1/ui/claims/{claim}/confirm' }, view: ['repository/tickets/{ticket}', 'repository/tickets'] },
    output: OK,
  },
  {
    id: 'claim.release', summary: 'Release an unconfirmed completion: the ticket is offered again.',
    delegated: false,
    effect: 'destructive', http: { method: 'POST', path: '/v1/admin/claims/{claim}/release' },
    callers: [ADMIN, SESSION_ADMIN],
    input: { type: 'object', required: ['confirm'], properties: { confirm: CONFIRM } },
    ui: { route: { method: 'POST', path: '/v1/ui/claims/{claim}/release' }, view: ['repository/tickets/{ticket}', 'repository/tickets'] },
    output: OK,
  },
  {
    id: 'scope.resolve', summary: 'Resolve a scope finding: the acknowledgement that it was looked at.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/scope/{finding}/resolve' },
    legacyHttp: [
      { method: 'POST', path: '/v1/admin/scope/{finding}/resolve' },
      { method: 'POST', path: '/v1/owner/{repository}/scope/{finding}/resolve' },
      { method: 'POST', path: '/v1/ui/scope/{finding}/resolve' },
    ],
    callers: [ADMIN, OWNER, SESSION_ANY], input: NONE,
    ui: { view: ['repository/tickets/{ticket}', 'repository/sync'] },
    output: OK,
  },
  {
    id: 'repo.cutover', summary: 'Cut a repository over: Baton allocates its work from now on.',
    delegated: false,
    effect: 'destructive', http: { method: 'POST', path: '/v1/admin/cutover' },
    callers: [ADMIN, SESSION_ADMIN],
    input: { type: 'object', required: ['repository', 'confirm'], properties: { repository: { type: 'string', description: 'The repository’s id.' }, confirm: CONFIRM } },
    ui: { route: { method: 'POST', path: '/v1/ui/cutover' }, view: ['repository/sync'] },
    output: object({ ...OK.properties, repository: STR, cutover_at: INT, imported: STRINGS }, ['ok', 'repository', 'cutover_at', 'imported']),
  },
  {
    id: 'adoption.confirm', summary: 'Confirm an adoption: a legacy claim passes to the session that asked for it.',
    delegated: false,
    effect: 'destructive', http: { method: 'POST', path: '/v1/admin/adoptions/{ticket}/confirm' },
    callers: [ADMIN, SESSION_ADMIN],
    input: { type: 'object', required: ['confirm'], properties: { confirm: CONFIRM } },
    ui: { route: { method: 'POST', path: '/v1/ui/adoptions/{ticket}/confirm' }, view: ['repository/board'] },
    output: OK,
  },
  {
    // B-201 (Decision 5a): the held post's Accept is the Sync screen's, one click (R-BTN-11).
    id: 'repo.accept-post', summary: 'Accept a held board post.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/admin/board/accept' },
    callers: [ADMIN, SESSION_ADMIN],
    input: { type: 'object', required: ['repository', 'sha'], properties: { repository: { type: 'string' }, sha: { type: 'string', description: 'The held post’s commit.' } } },
    ui: { route: { method: 'POST', path: '/v1/ui/board/accept' }, view: ['repository/sync'] },
    output: OK,
  },

  // ── entries the later tickets append, one block per domain (Edit tool, below its line) ──
  // tickets: the tickets list and the ticket page's reads
  {
    // B-194. `ticket.show` (B-218) is the entry above, its read extended in reads/tickets.ts.
    id: 'repo.tickets', summary: 'The repository’s tickets, each under its one state word with the state’s detail, in Baton’s order, with counts per state.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/tickets' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: {
      state: { type: 'string', enum: ['unconfirmed', 'running', 'waiting-person', 'held', 'blocked', 'backing-off', 'awaiting-sync', 'suspended', 'ready', 'closed', 'closed-today'], description: 'One state word, or a tab: blocked groups held, blocked, waiting-person, backing-off, awaiting-sync and suspended; closed-today excludes closures older than 24 hours.' },
      q: { type: 'string', description: 'A case-insensitive substring of the id or the title.' },
      offer_runner: { type: 'string', description: 'Dashboard session only: a live runner visible here, for its fleet positions (administrators) or repository positions (scoped sessions).' },
      cursor: { type: 'string', description: 'The next_cursor a page gave.' },
    } },
  },
  // conditions: the conditions list and one condition
  {
    id: 'condition.show', summary: 'One condition: its type, restarts and outcome, the ticket’s position, and the tickets blocked on its ticket.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/conditions/{condition}' },
    callers: REPOSITORY_READERS, input: NONE,
  },
  {
    id: 'repo.needs-you', summary: 'What waits on a person in the repository: its open conditions by severity then age, its queued person legs with whether the caller may answer, and the listings that are not conditions yet.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/needs-you' },
    callers: REPOSITORY_READERS, input: NONE,
  },
  {
    id: 'condition.locate', summary: 'The repository a condition id belongs to, among the session’s own.',
    delegated: false,
    effect: 'read', http: { method: 'GET', path: '/v1/conditions/{condition}' },
    callers: [SESSION_ANY], input: NONE,
  },
  // runners: the repository's runners and one runner
  {
    id: 'repo.runners', summary: 'The runners granted on the repository: alive or not, what each declares and is granted, the claim it holds here and its current activity.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/runners' },
    callers: REPOSITORY_READERS, input: NONE,
  },
  {
    id: 'repo.queue-health', summary: 'Aged queued legs, refusal counts by leg and runner, and live runners visible in the repository.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/queue-health' },
    callers: REPOSITORY_READERS, input: NONE,
  },
  {
    id: 'runner.show', summary: 'One runner granted on the repository: its row and profile, the earlier attempts on its live ticket’s leg, and a window of its claims here with their activities.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/runners/{runner}' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: { since: { type: 'string', description: 'The window’s start: an ISO time not in the future, or a span such as 24h or 7d; 24 hours unless given, 7 days at most.' }, until: { type: 'string', description: 'RFC 3339 window end; defaults to server time.' } } },
  },
  // courses: one course and its tickets
  {
    id: 'course.show', summary: 'One course of the repository: its file, each leg’s queue and state, each station’s resting tickets, its tickets a page at a time, and the window’s runs and stats.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/courses/{course}' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: {
      since: { type: 'string', description: 'The window’s start: an ISO time not in the future, or a span such as 24h or 7d; 24 hours unless given, 7 days at most.' },
      until: { type: 'string', description: 'RFC 3339 window end; defaults to server time.' },
      summary: { type: 'string', const: '1', description: 'The course, its legs, stations and stats only: no tickets, no runs.' },
      cursor: { type: 'string', description: 'The next_cursor a page of tickets gave.' },
    } },
  },
  // sync: the discrepancies, repo.resync
  {
    id: 'repo.sync', summary: 'The sync view of the repository: its head and source, the observation counter, the last post, dispatches, held posts, mode, pending adoptions and the discrepancies of a window.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/sync' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: { since: { type: 'string', description: 'An ISO time at most 30 days back: the discrepancies after it. The last 7 days otherwise.' }, until: { type: 'string', description: 'RFC 3339 window end; defaults to server time.' } } },
  },
  {
    // B-201 (R-BTN-73): a sync dispatch, as a webhook delivery sends one — not a confirmed
    // action. An administrator's session until B-76 builds the owner's, which reaches its own
    // repositories. A forced resync onto a rewritten head (R-BTN-11) is not built and no entry.
    id: 'repo.resync', summary: 'Resync: ask the repository’s sync workflow to run now.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/repositories/{repository}/resync' },
    legacyHttp: [
      { method: 'POST', path: '/v1/admin/resync' },
      { method: 'POST', path: '/v1/owner/{repository}/resync' },
      { method: 'POST', path: '/v1/ui/resync' },
    ],
    callers: [ADMIN, OWNER, SESSION_REPO],
    input: { type: 'object', required: ['repository'], properties: { repository: { type: 'string', description: 'The repository’s id.' } } },
    output: object({ ...OK.properties, dispatched: { type: 'boolean', const: false },
      reason: { type: 'string', const: 'forge-secret-missing' } }, ['ok']),
    ui: { view: ['repository/sync'] },
  },
  // tenant: the tenant screens' reads
  {
    id: 'admin.repo.list', summary: 'The registry: every registered repository’s row, its sync keys and CI identity, and the retired ones on request.',
    delegated: false,
    effect: 'read', http: { method: 'GET', path: '/v1/admin/repositories' }, callers: [ADMIN, SESSION_ADMIN],
    input: { type: 'object', properties: { retired: { type: 'string', const: '1', description: 'List the retired repositories too.' } } },
  },
  {
    id: 'admin.capacity.list', summary: 'Each capability with a capacity: its seats, those held and the claims holding them.',
    delegated: false,
    effect: 'read', http: { method: 'GET', path: '/v1/admin/capacities' }, callers: [ADMIN, SESSION_ADMIN], input: NONE,
  },
  {
    id: 'admin.instance.list', summary: 'The resource instances, each with its state and every reading in force, by instrument.',
    delegated: false,
    effect: 'read', http: { method: 'GET', path: '/v1/admin/instances' }, callers: [ADMIN, SESSION_ADMIN], input: NONE,
  },
  {
    id: 'admin.resource.list', summary: 'The registered resources with their detail schemas and instances, and the probe keys.',
    delegated: false,
    effect: 'read', http: { method: 'GET', path: '/v1/admin/resources' }, callers: [ADMIN, SESSION_ADMIN], input: NONE,
  },
  {
    id: 'admin.settings.show', summary: 'The instance settings: link hosts, session hosts, the check app’s id and the recommended client.',
    delegated: false,
    effect: 'read', http: { method: 'GET', path: '/v1/admin/settings' }, callers: [ADMIN, SESSION_ADMIN], input: NONE,
  },
  {
    id: 'admin.tenant', summary: 'The instance’s live counts and request rates against the capacity envelope, the day’s usage, and what needs an administrator.',
    delegated: false,
    effect: 'read', http: { method: 'GET', path: '/v1/admin/tenant' }, callers: [ADMIN, SESSION_ADMIN], input: NONE,
  },
  {
    id: 'admin.session.list', summary: 'The live dashboard sessions, by their key’s fingerprint, with the caller’s own marked.',
    delegated: false,
    effect: 'read', http: { method: 'GET', path: '/v1/admin/sessions' }, callers: [ADMIN, SESSION_ADMIN], input: NONE,
  },
  // credentials and governance: owners, tokens, keys, bars, consents, attestations
  {
    // B-213. The write (`attestation.add`, `POST …/attestations`) is a signed key's alone and
    // has no entry here: no session calls it (R-BTN-57; the owner's session is B-76's).
    id: 'attestation.list', summary: 'The repository’s attestations — today a person leg’s answers — newest first, with their writers, and the types the caller may write.',
    delegated: true,
    effect: 'read', http: { method: 'GET', path: '/v1/repositories/{repository}/attestations' },
    callers: REPOSITORY_READERS,
    input: { type: 'object', properties: {
      subject: { type: 'string', description: 'One ticket’s.' },
      type: { type: 'string', description: 'One attestation type.' },
      live: { type: 'string', enum: ['1'], description: 'Only those neither lapsed nor revoked.' },
      cursor: { type: 'string', description: 'The next_cursor a page gave.' },
    } },
  },
  // legs: a person's way into a running leg's session (B-459)
  {
    // R-BTN-113: open to the callers the session link is disclosed to — owner and administrator
    // dashboard sessions — and to no key. The dashboard's Open leg page calls it (R-BTN-195).
    id: 'leg.join', summary: 'Mint a join: a ten-minute token that opens the running leg’s Spotter session as the caller.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/ui/claims/{claim}/join' },
    callers: [SESSION_ANY], input: NONE,
    output: object({ ...OK.properties, url: NULLABLE_TEXT, join: STR, mode: { type: 'string', enum: ['view', 'steer'] },
      expires_at: INT }, ['ok', 'url', 'join', 'mode', 'expires_at']),
    // No `ui.view`: it is no control. Open leg page calls it on a click, where the read's
    // `session_join` says the running leg has a target (the Board, a ticket's page, a runner's card).
    sessionOnly: 'A join names the person a dashboard session signed in as, and R-BTN-113 discloses a leg’s session link to sessions alone.',
  },
  // session: ui.logout
  {
    // B-206. No `ui.view`: the shell's frame draws it in the sidebar's footer on every screen —
    // it is the session's own end, no screen's control.
    id: 'ui.logout', summary: 'Log out: end the calling session.',
    delegated: false,
    effect: 'write', http: { method: 'POST', path: '/v1/ui/logout' },
    callers: [SESSION_ANY], input: NONE, output: OK,
    sessionOnly: 'Ends the calling browser session; a key has no session to end.',
  },
];

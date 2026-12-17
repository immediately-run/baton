// std.mjs — Baton's standard output formats (BATON_SPEC §2m.2 R-BTN-110; B-3): the `std:`
// schemas Baton ships beside its CLI, which a course refines by `x-baton-base` and a sync may
// never post. To core each is a string with a digest (R-BTN-50); what a field means is the
// library's. A published version never changes — a new field is a new version.
//
// Each schema is bounded as R-BTN-108 asks of a stored inline value: closed objects, strings of
// at most 256 characters. Each carries a view (R-BTN-110, R-BTN-112; B-54), rendered by Baton's
// three renderers in src/shared/view.mjs — declaratively, so a course refines a `std:` schema and
// its view arrives with it.

const str = (extra = {}) => ({ type: 'string', minLength: 1, maxLength: 256, ...extra });
const sha = str({ pattern: '^[0-9a-f]{40}([0-9a-f]{24})?$' });
const repository = str({ description: 'the repository as the course names it' });
const closed = (properties, required) => ({ type: 'object', additionalProperties: false, properties, required });
const testVerdict = str({ enum: ['green', 'red'] });

/** id → schema. */
export const STD = Object.freeze({
  'std:wrote@1': {
    ...closed({ start: sha, head: sha, runner_key: str() }, ['start', 'head', 'runner_key']),
    'x-baton-view': { title: 'work at {/head}', fields: [{ label: 'start', pointer: '/start', as: 'text' }] },
  },
  'std:review@1': {
    ...closed({ run_id: str(), runner_key: str() }, ['run_id', 'runner_key']),
    'x-baton-view': { title: 'review {/run_id}', fields: [{ label: 'runner', pointer: '/runner_key', as: 'text' }] },
  },
  'std:approval@1': {
    ...closed({ paths: { type: 'array', maxItems: 32, items: str() }, blobs: { type: 'array', maxItems: 32, items: sha }, view: str() }, ['paths', 'blobs', 'view']),
    'x-baton-view': { title: 'approval', fields: [{ label: 'view', pointer: '/view', as: 'text' }] },
  },
  'std:arrival@1': {
    ...closed({ ref: str(), leg: str(), reached: str(), next: str() }, ['ref', 'leg', 'reached']),
    'x-baton-view': { title: 'arrival at {/reached}', fields: [{ label: 'leg', pointer: '/leg', as: 'text' }] },
  },
  'std:evidence@1': {
    ...closed({ ref: str(), kind: { type: 'string', enum: ['mention', 'merged-early'] } }, ['ref', 'kind']),
    'x-baton-view': { title: '{/kind}', fields: [{ label: 'reference', pointer: '/ref', as: 'text' }] },
  },
  'std:checks@1': {
    ...closed({ commands: { type: 'array', minItems: 1, maxItems: 32, items: str() } }, ['commands']),
    'x-baton-view': { title: 'checks passed', fields: [{ label: 'commands', pointer: '/commands', as: 'text' }] },
  },
  'std:gate-test@1': {
    ...closed({ candidate: sha, base: sha, head: sha, script: str({ pattern: '^[\\w:.+-]{1,64}$' }),
      result: testVerdict, base_result: testVerdict }, ['candidate', 'base', 'head', 'script', 'result']),
    'x-baton-view': { title: 'gate {/result} at {/candidate}', fields: [
      { label: 'PR head', pointer: '/head', as: 'text' }, { label: 'base', pointer: '/base', as: 'text' },
      { label: 'base result', pointer: '/base_result', as: 'text' }, { label: 'npm script', pointer: '/script', as: 'text' },
    ] },
  },
  'std:branch-deletion@1': {
    ...closed({ paths: { type: 'array', maxItems: 32, items: str() }, blobs: { type: 'array', maxItems: 32, items: sha }, view: str() }, ['paths', 'blobs', 'view']),
    'x-baton-view': { title: 'branch deletion', fields: [{ label: 'view', pointer: '/view', as: 'text' }] },
  },
  'std:work-head@1': {
    ...closed({ head: sha, base: { const: true }, closes: { type: 'array', maxItems: 90, items: sha } }, ['head']),
    'x-baton-view': { title: 'work head {/head}', fields: [{ label: 'head', pointer: '/head', as: 'text' }] },
  },
  'std:git.evidence@1': {
    ...closed({ claim: { type: 'integer', minimum: 1 }, evidence: str({ maxLength: 1000 }), found: { type: 'boolean' } }, ['claim', 'evidence', 'found']),
    'x-baton-view': { title: 'evidence for claim {/claim}', fields: [{ label: 'evidence', pointer: '/evidence', as: 'text' }] },
  },
  'std:git.implied@1': {
    ...closed({ station: str() }, ['station']),
    'x-baton-view': { title: 'implied station {/station}', fields: [{ label: 'station', pointer: '/station', as: 'text' }] },
  },
  'std:git.readiness@1': {
    ...closed({ at: closed({ station: str(), path_len: { type: 'integer', minimum: 0 } }, ['station', 'path_len']),
      next: { type: 'array', maxItems: 64, items: closed({ leg: str(), state: { enum: ['ready', 'waiting'] },
        waiting_on: str(), needs: { type: 'array', maxItems: 64, items: str() }, course: str() }, ['leg', 'state', 'course']) } }, ['at', 'next']),
    'x-baton-view': { title: 'readiness at {/at/station}', fields: [{ label: 'station', pointer: '/at/station', as: 'text' }] },
  },
  'std:git.output@1': {
    ...closed({ leg: str(), run_id: str(), claim_nonce: str(), outputs: { type: 'array', minItems: 1, maxItems: 32,
      items: closed({ name: str(), schema: str(), uri: str({ maxLength: 1024 }), digest: str(), value: {} }, ['name', 'schema']) } }, ['leg', 'claim_nonce', 'outputs']),
    'x-baton-view': { title: 'reported outputs of {/leg}', fields: [{ label: 'run', pointer: '/run_id', as: 'text' }] },
  },
  'std:git.commit@1': {
    ...closed({ repository, sha }, ['repository', 'sha']),
    'x-baton-view': { title: 'a commit in {/repository}', summary: '{/sha}', fields: [{ label: 'sha', pointer: '/sha', as: 'text' }] },
  },
  'std:git.file@1': {
    ...closed({ repository, commit: sha, path: str(), blob: sha }, ['repository', 'commit', 'path']),
    'x-baton-view': { title: '{/path}', summary: 'at {/commit} in {/repository}', fields: [{ label: 'path', pointer: '/path', as: 'text' }] },
  },
  'std:forge.change@1': {
    ...closed({
      repository, number: { type: 'integer', minimum: 1 }, url: str({ format: 'uri' }), head_sha: sha,
      state: { type: 'string', enum: ['open', 'closed', 'merged', 'draft'] },
    }, ['repository', 'number', 'url', 'head_sha', 'state']),
    'x-baton-view': {
      title: 'change #{/number} in {/repository}',
      fields: [
        { label: 'state', pointer: '/state', as: 'status', tones: { open: 'info', merged: 'ok', closed: 'warn', draft: 'info' } },
        { label: 'url', pointer: '/url', as: 'link' },
        { label: 'head', pointer: '/head_sha', as: 'text' },
      ],
    },
  },
  'std:forge.comment@1': {
    ...closed({ url: str({ format: 'uri' }), change: str({ format: 'uri' }), author: str() }, ['url']),
    'x-baton-view': { title: 'a comment', fields: [{ label: 'url', pointer: '/url', as: 'link' }, { label: 'author', pointer: '/author', as: 'text' }] },
  },
  'std:forge.check@1': {
    ...closed({
      repository, sha, name: str(), conclusion: { type: 'string', enum: ['success', 'failure', 'neutral', 'cancelled', 'skipped', 'timed_out', 'action_required'] },
      check_id: str(),
    }, ['repository', 'sha', 'name', 'conclusion']),
    'x-baton-view': {
      title: '{/name}',
      summary: 'a check in {/repository} at {/sha}',
      fields: [{ label: 'conclusion', pointer: '/conclusion', as: 'status', tones: {
        success: 'ok', failure: 'bad', timed_out: 'bad', action_required: 'warn', cancelled: 'warn', skipped: 'info', neutral: 'info',
      } }],
    },
  },
  'std:object@1': {
    ...closed({
      uri: str({ format: 'uri' }), digest: str({ pattern: '^sha256:[0-9a-f]{64}$' }), media_type: str(), size: { type: 'integer', minimum: 0 },
    }, ['uri', 'digest', 'media_type', 'size']),
    'x-baton-view': {
      title: '{/media_type}',
      summary: '{/digest}',
      fields: [{ label: 'size', pointer: '/size', as: 'number', unit: 'bytes' }, { label: 'uri', pointer: '/uri', as: 'link' }],
    },
  },
  'std:url@1': {
    ...closed({ url: str({ format: 'uri' }) }, ['url']),
    'x-baton-view': { title: 'a url', fields: [{ label: 'url', pointer: '/url', as: 'link' }] },
  },
  'std:effect@1': {
    ...closed({ kind: str(), ref: str(), at: str({ format: 'date-time' }) }, ['kind', 'at']),
    'x-baton-view': { title: '{/kind}', fields: [{ label: 'at', pointer: '/at', as: 'time' }, { label: 'ref', pointer: '/ref', as: 'text' }] },
  },
  // R-BTN-116: a person's answer to a person leg — `{id, leg, option, reached, ref?, answered_by?,
  // commit?}`. `ref` names the answer for R-BTN-39's idempotence and is required of a sync
  // attestation (the commit that wrote it), optional of a person's own; the fields are checked
  // against the leg's question and options when the answer is applied, not by this shape.
  'std:decision@1': {
    ...closed({
      id: str(), leg: str(), option: str(), reached: str(), ref: str(), answered_by: str(), commit: sha,
    }, ['id', 'leg', 'option', 'reached']),
    'x-baton-view': { title: '{/option}', summary: 'decision {/id}', fields: [{ label: 'answered by', pointer: '/answered_by', as: 'text' }, { label: 'reached', pointer: '/reached', as: 'text' }, { label: 'leg', pointer: '/leg', as: 'text' }] },
  },
  'std:owner-question@1': {
    ...closed({ question: str({ minLength: 1, maxLength: 300 }), finding: str({ minLength: 1, maxLength: 300 }) }, ['question']),
    'x-baton-view': { title: '{/question}', fields: [{ label: 'finding', pointer: '/finding', as: 'text' }] },
  },
  'std:head-question@1': {
    ...closed({ question: str(), heads: { type: 'array', minItems: 2, maxItems: 24,
      items: str({ maxLength: 96, pattern: '^[A-Za-z0-9._:#/-]+@[0-9a-f]{40}([0-9a-f]{24})?$' }) } }, ['question', 'heads']),
    'x-baton-view': { title: '{/question}' },
  },
  'std:review-question@1': {
    ...closed({
      finding: str({ maxLength: 300 }), question: str({ maxLength: 300 }),
      options: { type: 'array', minItems: 2, maxItems: 4, items: str({ maxLength: 100 }) },
      recommended: { type: 'integer', minimum: 0, maximum: 3 },
    }, ['finding', 'question', 'options', 'recommended']),
    'x-baton-view': { title: '{/question}', fields: [{ label: 'finding', pointer: '/finding', as: 'text' }] },
  },
  'std:ticket-dependency@1': {
    ...closed({ ticket: str({ maxLength: 64 }), evidence: str({ maxLength: 200 }) }, ['ticket', 'evidence']),
    'x-baton-view': { title: 'Missing prerequisite {/ticket}', fields: [{ label: 'evidence', pointer: '/evidence', as: 'text' }] },
  },
  'std:host-flaky@1': {
    ...closed({ host: str(), files: { type: 'array', minItems: 1, maxItems: 5,
      items: closed({ file: str(), seconds: { type: 'number', minimum: 0, maximum: 18_000 } }, ['file', 'seconds']) } }, ['host', 'files']),
    'x-baton-view': { title: 'Passed on isolated reruns', summary: 'on {/host}', fields: [{ label: 'first file', pointer: '/files/0/file', as: 'text' }] },
  },
  // B-105: the base an API-capacity resource's schema refines. Not an output schema: a DETAIL
  // schema in R-BTN-76's subset, which an external resource's readings carry — so it uses only
  // that subset's keywords (no `pattern`, no `format`) and a fraction in fixed point
  // (`remaining_permille`). The library's one OPEN schema: a provider's resource schema refines
  // it by adding fields, so `additionalProperties` is not false and a refinement must restate
  // the base's own bounds (R-BTN-108).
  'std:api-capacity@1': {
    type: 'object',
    properties: {
      window_s: { type: 'integer', minimum: 1 },
      remaining_permille: { type: 'integer', minimum: 0, maximum: 1000 },
      resets_at_min: { type: 'integer', minimum: 0 },
    },
    required: ['window_s', 'remaining_permille'],
    'x-baton-view': {
      title: 'API capacity',
      fields: [
        { label: 'remaining', pointer: '/remaining_permille', as: 'gauge', max: 1000, unit: '‰' },
        { label: 'window', pointer: '/window_s', as: 'number', unit: 's' },
        { label: 'resets at', pointer: '/resets_at_min', as: 'number', unit: 'min' },
      ],
    },
  },
});

/** A `std:` schema, or null. */
export const stdSchema = (id) => (Object.prototype.hasOwnProperty.call(STD, id) ? STD[id] : null);

/** These outputs describe the holder's own observations; git cannot confirm or recover them. */
export const holderOnlyStdOutput = (id) => id === 'std:gate-test@1';

export const TICKET_DEPENDENCY_SCHEMA = 'std:ticket-dependency@1';
export const DECISION_TYPE_NAME = 'std:decision@1';
export const OWNER_QUESTION_SCHEMA = 'std:owner-question@1';
export const HEAD_QUESTION_SCHEMA = 'std:head-question@1';
export const REVIEW_QUESTION_SCHEMA = 'std:review-question@1';
export const HOST_FLAKY_SCHEMA = 'std:host-flaky@1';
export const FIX_START_SCHEMA = 'std:git.commit@1';

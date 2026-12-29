# Private mailbox store

This is the single-mailbox persistence layer, not a server. It uses built-in
SQLite only and requires Node 22.15+ on the Node 22 line, Node 23.10+ on the Node
23 line, or Node 24+. Earlier versions do not support the SQLite file URI used
to open without creating a database. From a clean checkout, with no install or
Baton instance:

```sh
node --test test/integration/S-BTN-468.mailbox-store.test.mjs
```

The same suite runs under `npm test` and CI via `scripts/mailbox-store.test.mjs`.
Only this suite is skipped on Node versions without SQLite file URI support,
including Baton's Node 22.13 minimum. CI runs it on current Node 22.

## Provision and open

Provision offline in a private, operator-owned directory (mode `0700`) on a local
filesystem that honors SQLite locking and sync. Keep it outside agent-writable
paths. Use a new, never-before-issued mailbox ID; record the ID and its immutable
settings in protected provisioning state, with retired IDs reserved permanently.
For example, from a Node module at the repository root:

```js
import { initializeMailboxStore, openMailboxStore } from './mailboxes/store/store.mjs';

const path = '/private/mailboxes/operations.sqlite';
const config = {
  mailbox: 'operations-unique-id',
  expiresAt: 1800000000000, // example UTC Unix milliseconds; choose the pilot deadline
  limits: {
    maxTextBytes: 4096,
    maxRecords: 1000,
    maxStoredBytes: 1024 * 1024,
    maxPrincipalRecords: 500,
    maxPrincipalBytes: 512 * 1024,
    maxPageRecords: 20,
    maxPageBytes: 32 * 1024,
  },
};

// First provisioning only; never in a restart or failure handler:
initializeMailboxStore(path, config);

// On each service start, with the same config and the service's trusted clock:
const store = openMailboxStore(path, { ...config, now: () => Date.now() });
```

Initialization exclusively creates a `0600` file and refuses any existing path,
even a blank file or retired store. Opening cannot create a database. The store
checks schema version, identity, limits, and log consistency (including the
retry index against the message rows) before serving.
`close()` when stopping. Do not copy, replace, unlink, or edit the database or
its rollback journal while in use.

## Service boundary

- `append({ principal, key, text }, authorize)` returns `{ mailbox, position }`.
  `principal` comes from verified credentials, never the request. IDs, principals
  and keys use 1–128 printable non-space ASCII bytes. Decode incoming UTF-8
  strictly before calling; the store rejects unpaired surrogates, preserves
  exact UTF-8 bytes (including a BOM or NUL in text), and does not normalize.
- `read({ after, limit }, authorize)` returns `{ records, next }`. Each record
  has `position`, `author`, `acceptedAt` (Unix milliseconds), and `text`. Start
  with `after: 0`; `limit` must be positive and within `maxPageRecords`. The
  store never writes a reader bookmark.
- For both, `authorize()` must synchronously return `true` inside the SQLite
  transaction. The service must hold its own grant/revocation lock from before
  the call through final handoff, or recheck current authority under that lock
  at dispatch. Never hold a SQLite transaction open across transport I/O. The
  SQLite writer lock orders appends but does not coordinate external grant files.
- Store errors are `invalid`, `denied`, `conflict`, `full`, `expired`, or
  `unavailable`. They contain no text, keys, or paths. The service owns wire
  errors and must not expose whether an unauthorized mailbox exists. It also
  owns request-envelope limits, rate/concurrency admission and reserved capacity.

New records charge the UTF-8 text, principal and retry key once, plus 64 bytes
of logical per-record overhead. This is a logical quota, not an SQLite file size
or transient journal quota; reserve separate filesystem space. An existing key
is checked before charging either budget. A page is limited by count and the
UTF-8 length of its compact JSON representation, including its cursor; the
configured byte limit must allow six bytes per maximum text byte plus 384 bytes
for metadata. Service transport overhead is separate. Continuity checks scan
the bounded log's counters and positions in the same snapshot as the operation;
size the pilot's record cap accordingly. SQLite lock contention waits at most
250 ms per busy wait before reporting unavailable.

## Expiry and recovery

Use a trusted clock that does not go backward across restarts. At the deadline,
both operations refuse even an identical retry. On startup and on a retention
timer, call `expireMailboxStore(path, { ...config, now })` (exported by
`store.mjs`), or `store.expire()` if a handle is already open. The standalone
call opens only existing state and checks the file, format, and immutable
mailbox settings without requiring a contiguous history. Both calls return
`false` before expiry; at or after expiry they transactionally remove all
message and retry data using SQLite secure delete, leaving an identity tombstone.

Retry transient purge failures. If damage prevents a transactional purge, take
the mailbox offline, stop all processes using the database, and permanently
reserve the ID in protected provisioning state. Confirm the file belongs to the
expired mailbox against that state, then dispose of the database and any
rollback journal, WAL, or shared-memory sidecar under the pilot deletion policy.
Apply the policy to backups, local pending copies and underlying storage as
well; SQLite deletion is not a guarantee of physical media erasure.

After a crash, reopen the same database with its journal intact so SQLite can
recover it. Retry using the original principal, key and exact text. A lost
response after commit returns the original receipt; a rollback consumes neither
an identity nor a position. A missing file, identity mismatch or a history gap
reports unavailable, not an empty page or a new receipt. Do not restore an older
copy as if it were current: the store cannot distinguish a consistent stale
backup on its own. If continuity cannot be established, retire the ID and
reconcile unresolved sends before clients move to a newly provisioned mailbox.

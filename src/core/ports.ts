// ports.ts — the platform services core needs, one small interface each (BATON_SPEC §3a,
// R-BTN-55). Everything under src/core/ names only these; src/cloudflare/ and src/local/ each
// implement them. Nothing here imports a platform.

/** A value SQLite stores and returns: the Durable Object's `SqlStorageValue`. */
export type SqlValue = ArrayBuffer | string | number | null;
export type Row = Record<string, SqlValue>;

/** One statement's result: iterate rows, collect them all, or require exactly one. */
export interface Cursor<T> extends Iterable<T> {
  toArray(): T[];
  one(): T;
  /** Host write count once the cursor is drained. Durable Object SQLite counts index writes;
   *  Node SQLite counts directly changed table rows. Absent where the host cannot say, which
   *  counts as a change (B-237's state version). */
  readonly rowsWritten?: number;
}

/**
 * The database (§3, §4). Synchronous on both hosts — the Durable Object's SQLite and
 * `node:sqlite` alike — so an operation that does not await is atomic with no lock.
 */
export interface Store {
  /** One statement with bound parameters. */
  exec<T = Row>(query: string, ...params: unknown[]): Cursor<T>;
  /** Several statements with no parameters: a migration file. */
  script(sql: string): void;
  /** Run `fn` as one transaction: its writes commit together or not at all.
   * With `outermost`, refuse to run `fn` inside an existing transaction. */
  transaction<T>(fn: () => T, options?: { outermost?: boolean }): T;
}

/** The one alarm (§3): when it next fires, and setting that. */
export interface Scheduler {
  get(): Promise<number | null>;
  set(at: number): Promise<void>;
}

/** R-BTN-149: resolve only when every part of the event batch is durable. */
export type EventArchive = (parts: readonly EventArchivePart[]) => Promise<void>;
export interface EventArchivePart {
  repository: string;
  day: string;
  ndjson: string;
}

/** Baton's clock (R-BTN-32): epoch milliseconds. Core reads time only through its `now`;
 *  without one the core uses the system clock, on both hosts alike. */
export type Clock = () => number;

/** The administrators' public keys (R-BTN-57): the `BATON_ADMIN_KEYS` secret, or the file
 *  `--admin-keys` names. One OpenSSH public key per entry. */
export interface AdminKeys {
  list(): string[];
}

/** R-BTN-155: the deployment's email-to-key bindings, read afresh on each call. */
export interface AccessIdentities {
  read(): string;
}

/** R-BTN-185 (B-145): the host's human-only keys — `BATON_HUMAN_KEYS`, the same shape as the
 *  administrators'. The deployment's root of trust, set outside Baton; a test replaces it as it
 *  replaces the administrators'. */
export type HumanKeys = AdminKeys;

/** §10.3: a workflow Baton dispatches after a committed transition: one repository's sync
 *  or unblocked trigger. */
export interface Workflow {
  repository: string;
  /** `unblocked`: the repository's unblocked trigger (R-BTN-77), carrying `tickets`. */
  kind: 'sync' | 'unblocked';
  /** B-89: a sync Baton's own webhook path sends — a merge, the alarm, a delivery naming the
   *  repository's tickets — is sent whatever the repository's mode, as `unblocked` is. */
  own?: boolean;
  tickets?: unknown[];
}
export type ForgeDispatch = { kind: 'github-app' } | { kind: 'gitlab-trigger'; project_id: number; ref: string }
  | { kind: 'gitea'; workflow: string; ref: string };

export interface DispatchTarget {
  path: string;
  repository?: string;
  origin?: string;
  adapter?: ForgeDispatch;
  /** The workflow file's name, as `actions/workflows/{workflow}/dispatches` takes it. */
  workflow: string;
  ref: string;
  /** `workflow_dispatch` inputs, strings (R-BTN-77's one input, `tickets`). */
  inputs?: Record<string, string>;
}

/** Outbound dispatch (§10.3), and the host's way to finish work after a response. */
export interface Dispatch {
  send(target: DispatchTarget): Promise<unknown>;
  /** Let `work` finish after the response: `waitUntil` on Cloudflare. Never awaited. */
  defer(work: Promise<unknown>): void;
}

/** The instance's settings (§3a): wrangler.toml's vars and the Worker secrets on Cloudflare,
 *  the start-up options and `--config` file locally. */
export interface Config {
  /** R-BTN-55: a deployment-supplied cursor signing key, as 64 lowercase hex characters. */
  BATON_CURSOR_KEY?: string;
  /** B-244: seconds idle before dispatching the repository's owner trigger (default 1800). */
  BATON_IDLE_NOTIFY_AFTER_S?: string;
  BATON_ORIGIN: string;
  OIDC_ISSUER: string;
  OIDC_JWKS_URL: string;
  /** The repositories registered at start, insert-only (R-BTN-47; src/core/registry.ts): a JSON
   *  array of `POST /v1/admin/repositories` bodies less their owner keys. Each binds its own
   *  sync workflow to its board (R-BTN-15). */
  BATON_REPOSITORIES?: string;
  BATON_OWNER_SEED?: string;
  /** R-BTN-155: verify Access assertions at sign-in. OWNER_EMAILS applies only to the
   *  legacy Access-only dashboard path when there are no administrator keys. */
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  OWNER_EMAILS?: string;
  /** `{credential id: SHA-256 of its token}` and `{credential id: {hostname, allowed_capabilities}}`
   *  (R-BTN-13; R3-1208 sets them as Worker secrets). */
  TOKEN_HASHES?: string;
  CREDENTIALS?: string;
  /** R-BTN-13 as amended (R3-1239): the runner keys, a JSON array of `{key, name,
   *  allowed_capabilities}` — `key` an OpenSSH public key line, `name` the one hostname it may
   *  register. Seeded into `credentials` at start until R3-1240's owner grants replace it. */
  BATON_KEYS?: string;
  BATON_GITHUB_APP_ID?: string;
  BATON_GITHUB_APP_KEY?: string;
  /** R-BTN-94: per repository, `{forge, gitlab_issuer?, webhook?, trigger_token?}` as JSON. */
  BATON_FORGE_SECRETS?: string;
  /** R-BTN-194: deployment-only GitHub pusher labels, keyed by lowercase forge path. */
  BATON_PROVENANCE_IDENTITIES?: string;
  /** R-BTN-73: the GitHub App's webhook secret. Absent, every delivery is refused. */
  BATON_GITHUB_WEBHOOK_SECRET?: string;
  /** R-BTN-185: the host's break-glass keys, one OpenSSH public key per line, set outside Baton. */
  BATON_HUMAN_KEYS?: string;
  /** R-BTN-185: deployment minimum for human-only keys, `any` or `hardware`. */
  BATON_HUMAN_KEY?: string;
  BATON_FIDO_ATTESTERS?: string;
  TEST_FIDO_ATTESTERS?: string;
  /** R-BTN-113 (B-234): the hosts whose session links the instance accepts — `session_hosts`,
   *  a comma- or JSON-separated list. An administrator's setting, as the human keys are; the
   *  default is `claude.ai` alone. */
  BATON_SESSION_HOSTS?: string;
  /** R-BTN-2 (§2.1, R3-1258): the plan's daily limits, `{"requests": <n>, "rows_written": <n>}`,
   *  a Worker var on Cloudflare and `--plan-limits` locally — the default is Workers Free's
   *  100,000 each. The dashboard draws the day's usage against them; nothing is refused at a
   *  limit. */
  BATON_PLAN_LIMITS?: string;
  /** R-BTN-113 (B-459): the leg-join signing keys — a Worker secret the owner provisions, never
   *  in `wrangler.toml` or the repository: a JSON array of one or two Ed25519 private JWKs
   *  `{kty: "OKP", crv: "Ed25519", kid, d, x}`, the first signing (src/core/legJoin.ts). */
  BATON_LEG_JOIN_KEYS?: string;
  /** Test bindings only (vitest.config.ts, §13a): never set by a deploy or a local start. */
  BATON_TEST_BINDINGS?: string;
  TEST_OIDC_JWKS?: string;
  TEST_ACCESS_JWKS?: string;
  TEST_SIGNING_JWK?: string;
  /** The served `min` the suite's Baton plays under the test bindings (R-BTN-197, B-254, §13a):
   *  a Baton whose code has dropped what an older client sends, for S-BTN-227. The code's
   *  `MIN_CLIENT` is a constant no deploy raises — never a binding outside the tests. */
  TEST_MIN_CLIENT?: string;
  TEST_MIN_DIBBER?: string;
  /** The test SSH keys' private halves (test/lib/sshKeys.ts), for the harness to sign with. */
  TEST_SSH_KEYS?: string;
  /** The key set GitLab CI tokens verify against under the test bindings (§13a). */
  TEST_GITLAB_JWKS?: string;
}

/** §2.1: release the local queue during signature checks, archival and manual
 *  observer requests. The Durable Object's input gate opens at the await. */
export interface Gate {
  outside<T>(work: () => Promise<T>): Promise<T>;
}

export type BoardOutputFilter = {
  leg: string; name: string; schema: string; since: number;
};
export type BoardProjection = (now: number, outputs: (filter: BoardOutputFilter) => {
  rows: { ticket_id: string; run: number; recorded_at: number; value: unknown }[];
  truncated: boolean;
}) => Record<string, unknown>;

export type Incident = {
  watch?: boolean;
  findings?: import('../shared/recovery').Finding[];
  active?: number;
  closed?: boolean;
  trigger?: import('../shared/recovery').Trigger;
  course: string; leg: string; depth: number; limit: number; occurrence?: number; raised?: number; reraised?: number;
  stalled: number; stalled_hosts: number;
  signals?: {
    unavailable?: number; saturated?: number; intake?: number; retry_waiting?: number;
    no_drain?: boolean; returns?: number; finishes_before?: number; finishes_after?: number;
  };
  groups: { reason: string; count: number; oldest: number; sampled: number; decisions: number; other_leg: number; distinct_details: number }[];
};
export type Investigation = import('../shared/recovery').Analysis;
export type Observer = {
  repository: string;
  supportsSignals?: () => Promise<boolean>;
  snapshot?: (packets: Incident[], truncated: boolean) => Promise<void>;
  cached?: (packet: Incident) => Promise<Investigation | null>;
  diagnose: (packet: Incident, focus?: import('../shared/recovery').Focus) => Promise<Investigation | null>;
};

/** What a host hands core (R-BTN-55). */
export interface Ports {
  recoveryObserver?: Observer;
  store: Store;
  scheduler: Scheduler;
  /** Without a host-configured archive, event retention never deletes. */
  archiveEvents?: EventArchive;
  config: Config;
  /** Locally the managed webhook binding can change without restarting the host. */
  webhookSecret?: () => string | undefined;
  dispatch: Dispatch;
  adminKeys: AdminKeys;
  accessIdentities?: AccessIdentities;
  /** R-BTN-185 (B-145): the host's human-only keys; absent, `BATON_HUMAN_KEYS` in the config. */
  humanKeys?: HumanKeys;
  /** Absent on Cloudflare, where the input gate needs nothing. */
  gate?: Gate;
  clock?: Clock;
  /** Optional display fields derived outside core from recorded inline outputs. */
  boardProjection?: BoardProjection;
  /** The core's random source (B-185: a run id's random half); tests replace it as they
   *  replace the clock. Absent, the system's. */
  random?: (n: number) => Uint8Array;
}

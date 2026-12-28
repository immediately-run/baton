// api.ts — the runner's client of Baton's runner API (BATON_SPEC §11, §6.3 R-BTN-13 as amended):
// every call signed with the machine's SSH key (ssh-keygen -Y sign, the one verifier shape), or
// with its API key as a bearer (R-BTN-159), or — through R3-1239's transition — a bearer token, and after the first heartbeat the runner
// secret. A call Baton refuses comes back as a `BatonRefusal` (never thrown past the loop); a
// call that cannot reach Baton throws. R-BTN-197 (B-254): every call says which client it is
// (`Baton-Client`), and the served versions each answer names are warned on — once at start and
// again whenever they change.
import type { AdvanceAnswer, BeatAnswer, ClaimAnswer } from '../shared/runner-wire';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { API_KEY, requestCredential, signHeaders, signingKey } from '../client/sign.mjs';
import { checkBearerTransport } from '../client/transport.mjs';
import { clientVersion } from '../client/version.mjs';
import type { Head, Observation } from '../shared/batonSync.mjs';
import { compareVersions, parseClientVersions } from '../shared/versions.mjs';
import { isProtocolEntry } from '../core/validate';
import { isAdvanceAnswer, isBeatAnswer, isClaimAnswer, record } from './replies';
import { RUNNER_CREDENTIAL_NAMES } from './credentials.mjs';

export function withoutRunnerCredentials(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean = { ...env };
  for (const name of RUNNER_CREDENTIAL_NAMES) delete clean[name];
  return clean;
}

/** §6.3: every heartbeat request — and every call a fence depends on — has a 30-second timeout. */
export const CALL_TIMEOUT_MS = 30_000;

/** A refusal Baton answered: its `code`, `rule_code` when the §11 body carries one, and message.
 *  R-BTN-197: a `client-too-old` refusal carries the versions it names — this client's, the
 *  served `min` and `recommended` — for the runner to log before it exits. */
export class BatonRefusal extends Error {
  constructor(readonly code: string, readonly ruleCode: string | undefined, message: string, readonly status: number,
    readonly versions: { client: string; min: string; recommended: string } | undefined = undefined,
    readonly detail?: unknown, readonly unsupported?: string) {
    super(message);
  }
}

/** R-BTN-202 (B-248): a call that never reached Baton — the transport failed or timed out. A
 *  5xx answer is a `BatonRefusal` with its status; together they are what "unreachable" means. */
export class BatonUnreachable extends Error {}

/** R-BTN-202: Baton could not answer — the call did not reach it, or it answered 5xx. */
export const batonUnreachable = (e: unknown): boolean =>
  e instanceof BatonUnreachable || (e instanceof BatonRefusal && (e.status >= 500 || e.code === 'unavailable'));

export type Transport = (req: Request) => Promise<Response>;

/** The headers that authenticate one request: the SSHSIG signature, or the transition's bearer
 * token, and the runner secret once the first heartbeat returned it. */
export type Auth = (method: string, url: string, body: string, secret: string | null) => Record<string, string>;

/** An `Auth` that may first have to get a new credential, as a sync with a CI identity token does. */
export type RenewingAuth = (...call: Parameters<Auth>) => ReturnType<Auth> | Promise<ReturnType<Auth>>;

export interface ApiOptions {
  url: string;
  transport: Transport;
  auth: RenewingAuth;
  /** R-BTN-197 (B-254): the `Baton-Client` value every call carries — `clientVersion()`'s by
   *  default (`baton/<version>`, `+dev` from a working tree). A test names another version to
   *  play a runner this code never shipped as. */
  client?: string;
  /** R-BTN-197: what this client is called in its own warning line — a runner, or the sync that
   *  shares this API (the rule lists each as its own kind of client). Defaults to `runner`. */
  kind?: string;
}

// The SSHSIG signing itself is src/client/sign.mjs's (the one `baton admin` uses — the same verifier
// shape docs' batonSign.mjs implements); imported, never copied.

/** The auth a production runner uses: the machine's key (`BATON_KEY_FILE`, or `BATON_KEY`,
 * a cloud environment's secret this run's caller materialises through `keyWriter`), else the
 * transition's `BATON_TOKEN`. A runner with none cannot talk to Baton (§6.4). */
export function envAuth(env: NodeJS.ProcessEnv, keyWriter?: (material: string) => string): Auth {
  const keyFile = env.BATON_KEY_FILE;
  const key = env.BATON_KEY;
  if (keyFile && lstatSync(keyFile).isSymbolicLink()) {
    // Rotation swaps the link, not either keypair. Use one resolved path for the public and
    // private halves, and keep the session secret for Baton's revoked-key heartbeat handover.
    return (method, url, body, secret) => {
      const credential = requestCredential(realpathSync(keyFile));
      const headers = credential.key ? signHeaders({ method, url, body, key: credential.key }) : { Authorization: `Bearer ${credential.bearer}` };
      return { ...headers, ...(secret ? { 'X-Runner-Secret': secret } : {}) };
    };
  }
  // R-BTN-159: an API key, in BATON_KEY or the key file, goes as a bearer in place of a
  // signature; the runner secret joins it as it joins a signature.
  const material = keyFile ? readFileSync(keyFile, 'utf8').trim() : key?.trim();
  if (material && API_KEY.test(material)) {
    return (_method, _url, _body, secret) => ({ Authorization: `Bearer ${material}`, ...(secret ? { 'X-Runner-Secret': secret } : {}) });
  }
  const signing = keyFile ?? (key && keyWriter ? keyWriter(key) : null);
  if (signing) {
    return (method, url, body, secret) => {
      const signed = signHeaders({ method, url, body: body ?? '', key: signingKey(signing) });
      return { ...signed, ...(secret ? { 'X-Runner-Secret': secret } : {}) };
    };
  }
  const token = env.BATON_TOKEN;
  if (token) {
    return (_method, _url, _body, secret) => ({ Authorization: `Bearer ${token}`, ...(secret ? { 'X-Runner-Secret': secret } : {}) });
  }
  throw new Error('no credential: BATON_KEY_FILE, BATON_KEY or BATON_TOKEN (§6.4, R-BTN-13)');
}

/** The runner's calls; one instance per runner. `secret` joins every call once the first
 * heartbeat returned it (R-BTN-14: the hash registers, the secret authenticates). R-BTN-197
 * (B-254): every call carries the runner's `Baton-Client` (`client`, `clientVersion()`'s by
 * default), and each answer's `Baton-Client-Versions` is warned on — at start and when it
 * changes. */
export class BatonApi {
  private clientBuild?: string;
  get client(): string { return this.clientBuild ??= this.o.client ?? clientVersion(); }

  private secret: string | null = null;
  private saidVersions: string | null = null;
  constructor(private readonly o: ApiOptions, private readonly log: (line: string) => void = () => {}) {}

  /** Runner API routes are absolute, so the origin identifies the configured Baton instance. */
  get origin(): string { return new URL(this.o.url).origin; }

  setSecret(s: string | null) {
    this.secret = s;
  }

  private async call(method: string, path: string, body?: unknown): Promise<Record<string, any>>;
  private async call<T>(method: string, path: string, body: unknown, check: (v: unknown) => v is T): Promise<T>;
  private async call(method: string, path: string, body?: unknown, check?: (v: unknown) => boolean): Promise<unknown> {
    const url = new URL(path, this.o.url);
    const text = body === undefined ? '' : JSON.stringify(body);
    const headers = new Headers(await this.o.auth(method, url.href, text, this.secret));
    const bearer = checkBearerTransport(url, headers);
    headers.set('Content-Type', 'application/json');
    headers.set('Baton-Client', this.client);
    let res: Response;
    try {
      res = await this.o.transport(new Request(url, { method, headers, body: text === '' && method === 'GET' ? undefined : text,
        redirect: bearer || path.startsWith('/v1/runner/') ? 'error' : 'follow', signal: AbortSignal.timeout(CALL_TIMEOUT_MS) }));
    } catch (e) {
      this.log(`baton: ${method} ${path} did not reach Baton (${e instanceof Error ? e.message : String(e)})`);
      throw new BatonUnreachable(e instanceof Error ? e.message : String(e), { cause: e });
    }
    this.warnVersions(res.headers.get('Baton-Client-Versions'));
    let raw: unknown;
    try {
      raw = await res.json();
    } catch { /* Non-JSON refusals still report their status; typed successes fail below. */ }
    if (!res.ok) {
      const json = record(raw) ? raw : null;
      const code = typeof json?.code === 'string' ? json.code : 'unavailable';
      // R-BTN-197: the one refusal a client below min gets names the versions it compares.
      const versions = [json?.client, json?.min, json?.recommended].every((v) => typeof v === 'string')
        ? { client: json!.client as string, min: json!.min as string, recommended: json!.recommended as string }
        : undefined;
      throw new BatonRefusal(code, typeof json?.rule_code === 'string' ? json.rule_code : undefined,
        typeof json?.message === 'string' ? json.message : `${method} ${path}: ${res.status}`, res.status, versions, json?.detail,
        json?.rule_code === 'output-invalid' && isProtocolEntry(json.unsupported) && json.unsupported.startsWith('std:') ? json.unsupported : undefined);
    }
    if (check && !check(raw)) throw new Error(`baton: ${method} ${path}: malformed successful reply`);
    return raw ?? {};
  }

  /** R-BTN-197: `baton: this <kind> is <version>; Baton recommends <recommended> and refuses
   *  below <min>` — at start (the first answer that names the versions) and again whenever the
   *  values change, only while this client's version is below the recommendation (semver
   *  precedence, `+dev` no part; the version printed as the header writes it, `baton/<version>`
   *  — one form in every line, the warning's and a refusal's alike). Nothing installs or
   *  switches anything: the header carries version numbers only, and the operator updates the
   *  client at their own pace. */
  private warnVersions(headerValue: string | null): void {
    if (headerValue == null || headerValue === this.saidVersions) return;
    this.saidVersions = headerValue;
    const served = parseClientVersions(headerValue);
    const own = this.client;
    if (served && compareVersions(own.replace(/^baton\//, ''), served.recommended) < 0) {
      this.log(`baton: this ${this.o.kind ?? 'runner'} is ${own}; Baton recommends ${served.recommended} and refuses below ${served.min}`);
    }
  }

  heartbeat(body: Record<string, unknown>): Promise<BeatAnswer> {
    return this.call('POST', '/v1/runner/heartbeat', body, isBeatAnswer);
  }
  async accountInstances(): Promise<{ name: string; state: string; until: number | null }[]> {
    const answer = await this.call('GET', '/v1/runner/instances');
    return answer.instances;
  }
  async reading(instance: string, available: boolean): Promise<boolean> {
    const answer = await this.call('POST', '/v1/runner/readings', { readings: [{ instance, available }] });
    return Array.isArray(answer.refused) && answer.refused.length === 0;
  }
  /** §11: the sorted legs this runner may take — what an idle runner asks for (R-BTN-45). */
  recommendations(limit = 10): Promise<Record<string, any>> {
    return this.call('GET', `/v1/runner/recommendations?limit=${limit}`);
  }
  /** §6.9: activity rows from the spool, upserted under their own call. */
  activities(activities: unknown[]): Promise<Record<string, any>> {
    return this.call('POST', '/v1/runner/activities', { activities });
  }
  /** §7.1: the sync's three calls — the observation first (R-BTN-62), then the head, then the
   * board post carrying it. */
  observation(outsideWork = false): Promise<Observation & Record<string, unknown>> {
    return this.call('POST', '/v1/sync/observation', outsideWork ? { outside_work: true } : {}) as Promise<Observation & Record<string, unknown>>;
  }
  /** R-BTN-62: give back a number this run will not post under. */
  releaseObservation(n: number, failure?: 'read-failed'): Promise<Record<string, any>> {
    return this.call('POST', '/v1/sync/observation', { release: n, ...(failure ? { failure } : {}) });
  }
  head(): Promise<Head> {
    return this.call('GET', '/v1/sync/head') as Promise<Head>;
  }
  /** B-113 (§4.3): the sync's dependencies read — the qualified `depends_on` entries of other
   *  repositories the posting repository's tickets name, resolved against their boards (their
   *  doneness is what a station function gates a leg on, R-BTN-120). */
  dependencies(ids: string[]): Promise<Record<string, any>> {
    return this.call('POST', '/v1/sync/dependencies', { ids });
  }
  board(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call('POST', '/v1/sync/board', body);
  }
  async boardSnapshot(repository: string): Promise<string | null> {
    const board = await this.call('GET', `/v1/repositories/${encodeURIComponent(repository)}/board`);
    const sha: unknown = board.repository?.head?.sha;
    return typeof sha === 'string' && /^[a-f0-9]{40}$/.test(sha) ? sha : null;
  }
  claim(body: { request_id: string; ticket_id?: string; legs?: string[] }): Promise<ClaimAnswer> {
    return this.call('POST', '/v1/runner/claim', body, isClaimAnswer);
  }
  advance(claimId: number, body: { reached?: string; leg?: string; next?: string; bars?: string[]; evidence?: string; outputs?: unknown[]; taken?: { choice: string; alternative: string; dead: string[] }[]; run_inputs?: { ticket?: { version: string; read_digest: string }; inputs: unknown[] }; head_sha?: string | null; session_url?: string; local_order?: { by: string; ran_at: string }; start_before?: number }): Promise<AdvanceAnswer> {
    return this.call('POST', `/v1/runner/claims/${claimId}/advance`, body, isAdvanceAnswer);
  }
  receipt(claimId: number, kind: 'advance' | 'conditions', operation_id: string, request: Record<string, unknown>) {
    return this.call('POST', `/v1/runner/claims/${claimId}/receipts/${kind}`, { ...request, operation_id });
  }
  async end(claimId: number, body: Record<string, unknown>): Promise<Record<string, any>> {
    const path = `/v1/runner/claims/${claimId}/end`;
    try {
      return await this.call('POST', path, body);
    } catch (e) {
      if (body.end_reason === 'released:unsupported' && e instanceof BatonRefusal && e.code === 'invalid-params') {
        // S-BTN-378: an older Baton does not accept this reason. Keep the diagnosis and
        // provenance without resending the unsupported field. Also covers parked ends.
        const { detail, scope_exceeded, session_url, local_order } = body;
        const end_reason = 'released:cannot-finish:transient';
        return { ...await this.call('POST', path, { end_reason, detail, scope_exceeded, session_url, local_order }), end_reason };
      }
      if (body.finished_self_loop !== true || !(e instanceof BatonRefusal) || e.ruleCode !== 'off-graph') throw e;
      // R-BTN-64 (S-BTN-37): the hand-off is already written. Give up the run at its
      // departure without the refused arrival, next leg or evidence. The sidecar uses this
      // same path when retrying a parked end.
      const { detail, scope_exceeded, session_url, spawned } = body;
      const end_reason = 'released:course-changed';
      return { ...await this.call('POST', path, { end_reason, detail, scope_exceeded, session_url, spawned }), end_reason };
    }
  }
  /** §7.1 (R-BTN-160, R-BTN-195; B-234): the report for one raise — filter fields only, never
   *  the subject or body, which stay in the runner's log (R-BTN-33). */
  conditions(claimId: number, body: Record<string, unknown>): Promise<Record<string, any>> {
    return this.call('POST', `/v1/runner/claims/${claimId}/conditions`, body);
  }
  ack(messageId: number): Promise<Record<string, any>> {
    return this.call('POST', `/v1/runner/messages/${messageId}/ack`, {});
  }
}

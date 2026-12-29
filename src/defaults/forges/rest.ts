import { isPullRequestUrl } from '../../core/links';
import type { PrForge } from '../../core/forges';
import { verificationCause } from '../verification-cause';
import { ForgeRouteError } from './connection.mjs';
import type { OpenPrRef, ForgeRepo } from './types';

const MAX_PAGES = 50;
const PAGE_SIZE = 50;
export const sha = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{40}$/.test(v);
export const prNumber = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 999_999_999;
export const immutableId = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
export const sameRepository = (head: unknown, base: unknown): boolean => immutableId(head) && head === base;
export const draftPrefix = /^(?:(?:Draft|WIP):\s*|\[(?:Draft|WIP)\]\s*|\((?:Draft|WIP)\)\s*)/i;
export function isDraft(forge: PrForge, p: unknown): boolean {
  const title = field(p, 'title');
  return forge === 'gitea' ? typeof title === 'string' && draftPrefix.test(title)
    : field(p, 'draft') === true || (forge === 'gitlab' && field(p, 'work_in_progress') === true);
}
export function knownDraft(forge: PrForge, p: unknown): boolean | undefined {
  if (forge === 'gitea') return typeof field(p, 'title') === 'string' ? isDraft(forge, p) : undefined;
  if (typeof field(p, 'draft') === 'boolean' || (forge === 'gitlab' && typeof field(p, 'work_in_progress') === 'boolean')) return isDraft(forge, p);
}
/** A forge's JSON answer is untrusted input: the value at `keys` under `v`, or undefined where a
 *  step along the way is not an object. Callers narrow what it answers before using it. */
export function field(v: unknown, ...keys: (string | number)[]): unknown {
  let at = v;
  for (const key of keys) {
    if (typeof at !== 'object' || at === null) return undefined;
    at = (at as Record<string | number, unknown>)[key];
  }
  return at;
}
export const prState = (v: unknown): OpenPrRef['state'] => v === 'open' || v === 'merged' || v === 'closed' ? v : undefined;
export function openRef(number: unknown, branch: unknown, oid: unknown): OpenPrRef {
  if (!prNumber(number) || typeof branch !== 'string' || !branch || branch.length > 1024 || !sha(oid)) throw new Error('malformed PR head');
  return { number, headRefName: branch, headRefOid: oid };
}

export function opened(repo: ForgeRepo, url: unknown): string {
  if (typeof url !== 'string' || !isPullRequestUrl(repo.forge, url, repo.webBase)) throw new Error(`${repo.forge} answered no PR URL for ${repo.path}`);
  return url;
}

/** A diagnostic is optional: never let an unreadable error body hide the HTTP status. */
async function errorMessage(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  // Discard oversized bodies rather than exposing a prefix that may split a secret.
  const bytes = new Uint8Array(16 * 1024);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.length > bytes.length - length) {
        await reader.cancel();
        return '';
      }
      bytes.set(value, length);
      length += value.length;
    }
    const text = new TextDecoder().decode(bytes.subarray(0, length));
    if (res.headers.get('content-type')?.startsWith('text/plain')) return text;
    const message = field(JSON.parse(text), 'message');
    return typeof message === 'string' ? message : '';
  } catch {
    return '';
  } finally {
    reader.releaseLock();
  }
}

/** A pooled keep-alive connection the forge had closed (B-489): the transport failed before any
 *  response. A timeout, a refused connection or a DNS failure is none of these. */
const CLOSED = new Set(['UND_ERR_SOCKET', 'ECONNRESET', 'EPIPE']);
export function closedConnection(e: unknown): boolean {
  const code = (v: unknown) => (typeof v === 'object' && v !== null ? (v as { code?: unknown }).code : undefined);
  return CLOSED.has(code(e) as string) || CLOSED.has(code(e instanceof Error ? e.cause : undefined) as string);
}

/** A dispatcher with an empty pool (B-490), so the repeat opens its own connection: B-489's repeat
 *  went back to the pool and could take another socket the forge had closed (B-452, 2026-12-05).
 *  Node's fetch (undici) publishes its global dispatcher under this symbol; a new instance of that
 *  class owns no connection yet, and no dependency is added. The Workers runtime has no such
 *  dispatcher and no pool of ours: there, as with a global dispatcher this cannot make, the repeat
 *  goes as B-489 sent it. */
const GLOBAL_DISPATCHER = Symbol.for('undici.globalDispatcher.1');
interface Dispatcher { dispatch: unknown; close(): Promise<void> }
export function freshDispatcher(): Dispatcher | undefined {
  const global: unknown = (globalThis as Record<symbol, unknown>)[GLOBAL_DISPATCHER];
  if (typeof global !== 'object' || global === null) return undefined;
  try {
    const made: unknown = new (global.constructor as new () => unknown)();
    const ok = typeof made === 'object' && made !== null && typeof (made as Dispatcher).dispatch === 'function' && typeof (made as Dispatcher).close === 'function';
    return ok ? made as Dispatcher : undefined;
  } catch {
    return undefined;
  }
}

export function rest({ api, token }: { api: () => string; token: () => string }, name: string, fetchImpl: typeof fetch, auth = 'Bearer', budget = () => {}) {
  const send = async (path: string, payload?: object, method = 'POST') => {
    const base = api();
    let credential = token();
    const secrets = [credential];
    budget();
    // A request the closed connection kept from the forge is not counted twice against the budget.
    const once = (dispatcher?: Dispatcher) => fetchImpl(`${base}${path}`, {
      headers: { Authorization: `${auth} ${credential}`, Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'baton-cli' },
      ...(payload ? { method, body: JSON.stringify(payload) } : {}),
      redirect: 'error', signal: AbortSignal.timeout(30_000),
      ...(dispatcher ? { dispatcher } : {}),
    } as RequestInit);
    try {
      let res: Response;
      try {
        res = await once();
      } catch (e) {
        // A GET (no payload) is safe to repeat: once, at once, on a connection of its own (B-490),
        // never another pooled one. A write is never repeated here; a timeout or any HTTP status
        // is not retried.
        if (payload || !closedConnection(e)) throw e;
        credential = token();
        secrets.push(credential);
        const fresh = freshDispatcher();
        try {
          res = await once(fresh);
        } finally {
          // Closing waits for the answer's body; the one-off connection keeps nothing alive.
          void fresh?.close().catch(() => {});
        }
      }
      return { res, credential };
    } catch (e) {
      if (e instanceof ForgeRouteError) throw e;
      // Native fetch often puts the actual transport error under `cause`.
      const cause = e instanceof Error ? e.cause : undefined;
      const detail = verificationCause(e, secrets) + (cause == null ? '' : ` (${verificationCause(cause, secrets)})`);
      throw new Error(`${name} was not reached: ${detail}`);
    }
  };
  const response = async (path: string, payload?: object, method?: string): Promise<Response> => (await send(path, payload, method)).res;
  const checked = async (path: string, payload?: object, method?: string): Promise<Response> => {
    const { res, credential } = await send(path, payload, method);
    if (!res.ok) {
      const message = verificationCause(await errorMessage(res), [credential]);
      throw Object.assign(new Error(`${name} answered ${res.status} at ${path.split('?')[0]}${message ? `: ${message}` : ''}`),
        { status: res.status, limited: res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after') });
    }
    return res;
  };
  const request = async (path: string, payload?: object, method?: string): Promise<unknown> => (await checked(path, payload, method)).json();
  const list = async (path: string, sizeKey = 'per_page', unpack: (body: unknown) => unknown = (body) => body,
    stopAfter?: (page: unknown[]) => boolean): Promise<unknown[]> => {
    const out: unknown[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const res = await checked(`${path}${path.includes('?') ? '&' : '?'}${sizeKey}=${PAGE_SIZE}&page=${page}`);
      const got = unpack(await res.json());
      if (!Array.isArray(got) || got.length > PAGE_SIZE) throw new Error(`${name} answered a malformed page`);
      out.push(...got);
      if (stopAfter?.(got)) return out;
      // Continuation is a signal only: never send the token to a URL supplied in Link.
      const next = res.headers.get('x-next-page');
      const total = Number(res.headers.get('x-total-count') ?? NaN);
      const link = res.headers.get('link');
      if (next || (link && /;\s*rel="?next(?:"|\s|,|$)/i.test(link)) || (Number.isSafeInteger(total) && total > out.length)) continue;
      if (next !== null || link !== null || got.length < PAGE_SIZE) return out;
    }
    throw new Error(`${name} exceeded ${MAX_PAGES} pages; refusing a partial reading`);
  };
  const unpaged = async (path: string): Promise<unknown[]> => {
    const got: unknown = await request(path);
    if (!Array.isArray(got) || got.length > MAX_PAGES * PAGE_SIZE) throw new Error(`${name} answered an oversized or malformed list`);
    return got;
  };
  return { request, list, unpaged, response };
}

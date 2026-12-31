// S-BTN-379.forge-retry.test.ts — a forge request on a connection the peer closed (B-489,
// BATON_SPEC §5.8 R-BTN-131, R-BTN-122). After a long test run the run-tests gate's first GitHub
// request meets a pooled keep-alive connection GitHub had closed. A GET is retried once, at once;
// a second closed connection, a timeout, a refused connection, an HTTP status and any write keep
// today's errors. The credential never reaches the error. The forge answers an injected fetch;
// on the local host, B-490's case answers Node's own fetch from a real server: the repeat goes out
// on a connection of its own, never another pooled socket the forge had closed.
import { describe, expect, it } from 'vitest';
import { forgeClient } from '../../src/defaults/forges';
import { closedConnection, freshDispatcher, rest } from '../../src/defaults/forges/rest';
import { HOST } from '../helpers';

const TOKEN = 'ghp_secretsecretsecret0123456789';
const HEAD = 'a'.repeat(40);
const BRANCH = 'claude/B-1-patch';
const draft = { number: 7, draft: true, head: { ref: BRANCH, sha: HEAD, repo: { id: 17 } }, base: { repo: { id: 17 } } };

/** What Node's fetch throws when the pooled socket was closed by the forge. */
const closed = (code = 'UND_ERR_SOCKET', message = 'other side closed') =>
  new TypeError('fetch failed', { cause: Object.assign(new Error(`${message} ${TOKEN}`), { code }) });

/** A forge whose first `failures` connections fail with `fail()`, then answers `answer()`. */
function fakeForge(failures: number, fail: () => unknown, answer = () => Response.json([draft])) {
  const seen: { url: string; method: string }[] = [];
  const dispatchers: unknown[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    seen.push({ url: String(input), method: init?.method ?? 'GET' });
    dispatchers.push((init as { dispatcher?: unknown } | undefined)?.dispatcher);
    if (seen.length <= failures) throw fail();
    return answer();
  };
  return { seen, dispatchers, fetchImpl };
}

const client = (fetchImpl: typeof fetch, gh: string[][]) => forgeClient(
  { forge: 'github', path: 'o/r', webBase: 'https://github.com/o/r' },
  { env: { GITHUB_TOKEN: TOKEN }, fetchImpl, checkout: '/w', run: (cmd, args) => { gh.push([cmd, ...args]); return ''; } },
);
const pr = { number: 7, headRefName: BRANCH, headRefOid: HEAD, sameRepository: true, draft: true };

describe('S-BTN-379 a forge request on a connection the peer closed', () => {
  it.each([['UND_ERR_SOCKET', 'other side closed'], ['EPIPE', 'write EPIPE'], ['ECONNRESET', 'read ECONNRESET']])(
    'marks the draft ready when the first connection fails with %s', async (code, message) => {
      let reads = 0;
      const { seen, fetchImpl } = fakeForge(1, () => closed(code, message), () => {
        if (++reads === 1) return Response.json([draft]);
        if (reads === 2) return Response.json({ ...draft, state: 'open', node_id: 'pr-7' });
        return Response.json({ data: { markPullRequestReadyForReview: { pullRequest: { id: 'pr-7', isDraft: false } } } });
      });
      const gh: string[][] = [];
      await client(fetchImpl, gh).ready(pr);
      expect(seen).toHaveLength(4);
      expect(seen[1]).toEqual(seen[0]);
      expect(seen[3]).toEqual({ url: 'https://api.github.com/graphql', method: 'POST' });
      expect(gh).toEqual([]);
    });

  it('fails with today’s message, once retried, when the connection is closed twice', async () => {
    const { seen, fetchImpl } = fakeForge(2, () => closed());
    const gh: string[][] = [];
    const err = await client(fetchImpl, gh).ready(pr).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe('github was not reached: fetch failed (UND_ERR_SOCKET: other side closed ***)');
    expect((err as Error).message).not.toContain(TOKEN);
    expect(seen).toHaveLength(2);
    expect(gh).toEqual([]);
  });

  it.each([
    ['a timeout', () => new DOMException('The operation was aborted due to timeout', 'TimeoutError')],
    ['a refused connection', () => closed('ECONNREFUSED', 'connect ECONNREFUSED')],
    ['a DNS failure', () => closed('ENOTFOUND', 'getaddrinfo ENOTFOUND')],
  ])('does not retry %s', async (_, fail) => {
    const { seen, fetchImpl } = fakeForge(1, fail);
    const err = await rest({ api: () => 'https://api.github.com', token: () => TOKEN }, 'github', fetchImpl).request('/repos/o/r').catch((e: Error) => e);
    expect((err as Error).message).toMatch(/^github was not reached: /);
    expect((err as Error).message).not.toContain(TOKEN);
    expect(seen).toHaveLength(1);
  });

  it('does not retry an HTTP 5xx', async () => {
    const { seen, fetchImpl } = fakeForge(0, () => null, () => Response.json({ message: `bad gateway ${TOKEN}` }, { status: 502 }));
    const err = await rest({ api: () => 'https://api.github.com', token: () => TOKEN }, 'github', fetchImpl).request('/repos/o/r').catch((e: Error) => e);
    expect(err).toMatchObject({ status: 502 });
    expect((err as Error).message).not.toContain(TOKEN);
    expect(seen).toHaveLength(1);
  });

  it('never repeats a write on a closed connection', async () => {
    const { seen, fetchImpl } = fakeForge(1, () => closed());
    const err = await rest({ api: () => 'https://api.github.com', token: () => TOKEN }, 'github', fetchImpl).request('/repos/o/r/pulls', { title: 'T' }).catch((e: Error) => e);
    expect((err as Error).message).toMatch(/^github was not reached: fetch failed \(UND_ERR_SOCKET: other side closed/);
    expect(seen).toEqual([{ url: 'https://api.github.com/repos/o/r/pulls', method: 'POST' }]);
  });

  it('counts the retried request once against the request budget', async () => {
    const { fetchImpl } = fakeForge(1, () => closed());
    let spent = 0;
    await rest({ api: () => 'https://api.github.com', token: () => TOKEN }, 'github', fetchImpl, 'Bearer', () => { spent++; }).request('/repos/o/r');
    expect(spent).toBe(1);
  });

  it('knows a closed connection by its code or its cause’s', () => {
    expect(closedConnection(closed())).toBe(true);
    expect(closedConnection(Object.assign(new Error('x'), { code: 'EPIPE' }))).toBe(true);
    expect(closedConnection(new DOMException('t', 'TimeoutError'))).toBe(false);
    expect(closedConnection(new TypeError('fetch failed'))).toBe(false);
    expect(closedConnection(null)).toBe(false);
  });
  it('sends the repeat on a dispatcher of its own where the host has one, the first request on the pool', async () => {
    const { dispatchers, fetchImpl } = fakeForge(1, () => closed());
    await rest({ api: () => 'https://api.github.com', token: () => TOKEN }, 'github', fetchImpl).request('/repos/o/r');
    expect(dispatchers[0]).toBeUndefined();
    // Node's fetch has a global dispatcher once it has run; the Workers runtime has none.
    if (freshDispatcher() === undefined) expect(dispatchers[1]).toBeUndefined();
    else expect(dispatchers[1]).toMatchObject({ dispatch: expect.any(Function), close: expect.any(Function) });
  });

  // B-490: B-452's run-tests (2026-12-05) failed with B-489's repeat, which took a second dead
  // socket from the same pool. Here every pooled connection is closed by the forge on its next
  // request, as after a long test run; only a new connection is answered.
  it.runIf(HOST === 'local')('repeats on a new connection when every pooled connection was closed', async () => {
    const { createServer } = await import('node:http');
    const used = new WeakSet<object>();
    let closing = false;
    let connections = 0;
    const server = createServer((req, res) => {
      if (closing && used.has(req.socket)) { req.socket.destroy(); return; }
      used.add(req.socket);
      res.setHeader('content-type', 'application/json');
      setTimeout(() => res.end(JSON.stringify([draft])), 20);
    });
    server.on('connection', () => { connections++; });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const { port } = server.address() as { port: number };
      const api = rest({ api: () => `http://127.0.0.1:${port}`, token: () => TOKEN }, 'github', fetch);
      // Fill the pool: three requests at once leave three idle keep-alive connections.
      await Promise.all([api.request('/a'), api.request('/b'), api.request('/c')]);
      expect(connections).toBe(3);
      closing = true;
      // Each request meets a closed pooled connection; each repeat opens a new one, answered.
      for (const path of ['/d', '/e', '/f']) expect(await api.request(path)).toEqual([draft]);
    } finally {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    }
  });
});

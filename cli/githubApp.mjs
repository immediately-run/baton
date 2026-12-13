import { createHmac, createPrivateKey, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { SignJWT } from 'jose';
import { batonNow } from '../src/shared/baton.mjs';

const api = 'https://api.github.com';
const headers = { Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': 'baton' };
const events = ['push', 'pull_request', 'pull_request_review', 'issue_comment', 'workflow_run'];
const permissions = { actions: 'write', contents: 'read', pull_requests: 'read', issues: 'read', metadata: 'read' };

export function appManifest(origin, callback, name) {
  return { name, url: origin, hook_attributes: { url: `${origin}/v1/github/webhook`, active: true }, redirect_url: callback,
    public: false, default_events: events, default_permissions: permissions };
}

async function github(path, init, request, operation) {
  const res = await request(`${api}${path}`, { ...init, redirect: 'error', signal: AbortSignal.timeout(30_000) })
    .catch(() => { throw new Error(`${operation}: transport failed`); });
  if (!res.ok) throw new Error(`${operation}: HTTP ${res.status}`);
  return res;
}

export async function exchangeManifest(code, org, manifest, request = fetch) {
  const res = await github(`/app-manifests/${encodeURIComponent(code)}/conversions`, { method: 'POST', headers }, request, 'GitHub App conversion');
  const app = await res.json().catch(() => null);
  const slug = /^[a-z0-9][a-z0-9-]*$/.test(app?.slug ?? '') ? app.slug : null;
  const settings = slug ? `https://github.com/organizations/${org}/settings/apps/${slug}` : `https://github.com/organizations/${org}/settings/apps`;
  const same = (left, right) => Array.isArray(left) && left.length === right.length && [...left].sort().every((v, i) => v === [...right].sort()[i]);
  // GitHub grants metadata read implicitly. No other unexpected permission is accepted.
  const actual = { metadata: 'read', ...app?.permissions };
  if (!slug || app?.owner?.login?.toLowerCase() !== org.toLowerCase() || app?.public !== false ||
      !same(app?.events, manifest.default_events) || !same(Object.keys(actual), Object.keys(permissions)) ||
      !Object.entries(permissions).every(([key, value]) => actual[key] === value) ||
      !Number.isSafeInteger(app?.id) || app.id <= 0 ||
      typeof app.pem !== 'string' || !app.pem.trim() || typeof app.webhook_secret !== 'string' || !app.webhook_secret.trim()) {
    throw new Error(`created GitHub App did not match the manifest; inspect or delete it at ${settings}`);
  }
  // The conversion response does not reliably include the hook URL. Read the App's own config.
  const auth = await appHeaders(String(app.id), app.pem);
  const hook = await github('/app/hook/config', { headers: auth }, request, 'GitHub App hook lookup')
    .then((r) => r.json()).catch(() => null);
  if (hook?.url !== manifest.hook_attributes.url) throw new Error(`created GitHub App webhook did not match; inspect or delete it at ${settings}`);
  return { values: { BATON_GITHUB_APP_ID: String(app.id), BATON_GITHUB_APP_KEY: app.pem, BATON_GITHUB_WEBHOOK_SECRET: app.webhook_secret },
    install: `https://github.com/apps/${slug}/installations/new`, settings };
}

export async function createGithubApp(origin, org, name, print) {
  if (!/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/.test(org)) throw new Error('--org must be a GitHub organization login');
  const state = randomBytes(16).toString('hex');
  const path = `/${randomBytes(16).toString('hex')}`;
  let accepted = false;
  let finish;
  const received = new Promise((resolve) => { finish = resolve; });
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    res.setHeader('Cache-Control', 'no-store');
    const reply = (status, text) => { res.writeHead(status, { 'Content-Type': 'text/plain' }); res.end(text); };
    if (req.method !== 'GET' || req.headers.host !== `127.0.0.1:${server.address().port}`) return reply(404, 'Not found');
    if (url.pathname === `${path}/start`) {
      const escaped = JSON.stringify(manifest).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; form-action https://github.com; frame-ancestors 'none'" });
      return res.end(`<form method="post" action="https://github.com/organizations/${org}/settings/apps/new?state=${state}"><input type="hidden" name="manifest" value="${escaped}"><button>Create Baton GitHub App</button></form>`);
    }
    const code = url.searchParams.get('code');
    if (accepted || url.pathname !== path || url.searchParams.get('state') !== state || !/^[a-zA-Z0-9_-]{1,256}$/.test(code ?? '')) return reply(404, 'Not found');
    accepted = true;
    reply(200, 'Callback accepted. Return to the Baton terminal.');
    finish(code);
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const callback = `http://127.0.0.1:${server.address().port}${path}`;
  const manifest = appManifest(origin, callback, name);
  const timeout = setTimeout(() => finish(null), 10 * 60_000);
  try {
    print(`Open ${callback}/start to create the GitHub App.`);
    const code = await received;
    if (!code) throw new Error('GitHub App callback timed out');
    return await exchangeManifest(code, org, manifest);
  } finally {
    clearTimeout(timeout);
    await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  }
}

async function appHeaders(id, pem) {
  if (!/^[1-9]\d*$/.test(id)) throw new Error('invalid GitHub App id');
  try {
    const now = Math.floor(batonNow() / 1000);
    const jwt = await new SignJWT({}).setProtectedHeader({ alg: 'RS256' }).setIssuer(id)
      .setIssuedAt(now - 60).setExpirationTime(now + 480).sign(createPrivateKey(pem));
    return { ...headers, Authorization: `Bearer ${jwt}` };
  } catch { throw new Error('GitHub App key could not sign'); }
}

export async function rotateWebhook({ origin, id, pem, current, next }, write, request = fetch) {
  const auth = await appHeaders(id, pem);
  const hook = await github('/app/hook/config', { headers: auth }, request, 'GitHub App hook lookup').then((r) => r.json().catch(() => null));
  const url = `${origin}/v1/github/webhook`;
  if (hook?.url !== url) throw new Error('GitHub App webhook URL does not match this Baton');
  if (!current || !next || current === next || [current, next].some((s) => s.startsWith('baton-rotation-v1:'))) throw new Error('provide distinct, non-empty webhook secrets');
  const probe = async (secret) => {
    // Older servers do not provide the verifier's time in response to this probe.
    const body = `baton-rotate-v3:${randomBytes(16).toString('hex')}`;
    const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
    const response = await request(url, { method: 'POST', headers: { 'X-GitHub-Event': 'ping', 'X-Hub-Signature-256': signature },
      body, redirect: 'error', signal: AbortSignal.timeout(30_000) }).catch(() => null);
    if (response?.status !== 204) throw new Error('Baton did not verify the webhook key');
    const time = Number(response.headers.get('X-Baton-Webhook-Time'));
    if (!Number.isSafeInteger(time) || time <= 0) throw new Error('Baton did not report the verifier time; check the server version');
    return { time, state: response.headers.get('X-Baton-Webhook-Rotation'),
      pendingUntil: Number(response.headers.get('X-Baton-Webhook-Pending-Until')) };
  };
  const setting = (fields) => ({ BATON_GITHUB_WEBHOOK_SECRET: `baton-rotation-v1:${JSON.stringify(fields)}` });
  let staged = await probe(current);
  if (staged.state === 'overlap') throw new Error('webhook overlap is still active; wait for it to expire before rotating again');
  try {
    const { pendingUntil } = staged;
    if (staged.state === 'ready' && Number.isSafeInteger(pendingUntil) && pendingUntil > staged.time) {
      try { write(setting({ current, alternate: next, until: null, pendingUntil })); }
      catch { throw new Error('Baton webhook staging write not confirmed'); }
      staged = await probe(current);
      if (staged.pendingUntil !== pendingUntil) throw new Error('Baton did not confirm the staged expiry');
    }
    if (staged.state !== 'pending-current' || !Number.isSafeInteger(pendingUntil) || pendingUntil <= staged.time) {
      throw new Error('Baton did not confirm the current webhook verifier; check the inputs and server version');
    }
    // An interrupted PATCH may already have switched GitHub. Retry the same pair without
    // rewriting the staged verifiers or dropping either one before PATCH succeeds.
    const replacement = await probe(next);
    if (replacement.state !== 'pending-alternate' || replacement.pendingUntil !== pendingUntil || pendingUntil <= replacement.time) {
      throw new Error('Baton did not confirm the staged replacement; check the original input pair and expiry');
    }
  } catch (error) {
    throw new Error(`${error.message}; this attempt did not change GitHub, but staging may remain. Keep both inputs and follow the runbook.`);
  }
  try {
    const result = await github('/app/hook/config', { method: 'PATCH', headers: auth, body: JSON.stringify({ secret: next }) }, request, 'GitHub App hook update');
    await result.body?.cancel();
    const confirmed = await probe(next);
    if (confirmed.state !== 'pending-alternate' || confirmed.pendingUntil !== staged.pendingUntil) throw new Error('staged rotation changed');
    write(setting({ current: next, alternate: current, until: Math.min(confirmed.time + 5 * 60_000, staged.pendingUntil) }));
  } catch {
    throw new Error('webhook cutover not confirmed; keep both inputs and follow the runbook to retry or finalize');
  }
}

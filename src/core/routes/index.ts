import type { BatonCore } from '../baton';
import { BatonError, json, readJson } from '../http';
import { runnerErrorResponse } from '../runnerRefusal';
import { dispatchRead } from '../reads';
import { adminRoute, purgeRoute } from './admin';
import { admitsBreakGlass, attestationRoute, dashboardSessionRoute, humanKeysRoute, ownerRoute } from './owner';
import { operatorRoute } from './operator';
import { authenticated, dashboardPrincipal, personPrincipal } from './principal';
import { publicRoute, sequenceRoute } from './public';
import { courierRoute, probeRoute, runnerPrincipal, runnerRoute } from './runner';
import { RegistrationTokens } from '../registrationTokens';
import { liveRepoParam, requireGrant, requireOwnerWrite } from './kit';
import { OCCURRENCES_ROUTE } from '../occurrences';
import { requireRunnerKeyPolicy } from '../runnerKeyPolicy';
import { syncRoute } from './sync';
import { ownerBranchHolder, sessionRoute } from './session';
import { sharedOperatorRoute } from '../actions';

export async function dispatchRoute(core: BatonCore, req: Request, url: URL, polling: boolean): Promise<Response> {
  try {
    // R-BTN-88 (§4.8, R3-1258): a sealed Baton serves an administrator's reads alone — the
    // export among them — and refuses everything else `sealed` (503, retryable elsewhere).
    const sealedAt = core.ownerState.sealedAt();
    if (sealedAt != null && !((req.method === 'GET' || req.method === 'HEAD') && url.pathname.startsWith('/v1/admin/'))) {
      throw new BatonError('sealed', `this Baton was sealed at ${new Date(sealedAt).toISOString()} for its move; an administrator's reads alone are served (R-BTN-88)`);
    }
    if (sealedAt == null && !polling) core.recordRequestServing();
    // R-BTN-88: a frozen Baton refuses new claims (the claims' own gate) and owner writes —
    // lease upkeep, syncs and the administrator's own acts run on, so work drains before the seal. A person's attestation is an owner's write.
    if (core.ownerState.frozenAt() != null) {
      const ownerWrite = (req.method === 'POST' || req.method === 'PUT')
        && (url.pathname === '/v1/register' || url.pathname === '/v1/human-keys' || url.pathname.startsWith('/v1/owner/') || /^\/v1\/repositories\/[^/]+\/attestations$/.test(url.pathname));
      if (ownerWrite) throw new BatonError('frozen', 'this Baton is frozen for a move: owner writes are refused until it is unfrozen or sealed (R-BTN-88)');
    }

    const path = url.pathname;
    const occurrence = OCCURRENCES_ROUTE.exec(path);
    if (req.method === 'POST' && occurrence) {
      const { req: verified, cred } = await runnerPrincipal(core, req);
      if (!cred || !(req.headers.has('X-Baton-Signed') || req.headers.has('X-Baton-Api-Key'))) {
        throw new BatonError('unauthenticated', 'occurrences require a machine key');
      }
      const { id } = liveRepoParam(core.registry, occurrence[1]);
      requireRunnerKeyPolicy(core.store, cred, id);
      requireGrant(core.store, cred, id);
      return await core.postOccurrences(id, cred, verified);
    }
    const sync = await syncRoute(core, req, url);
    if (sync) return sync;
    if (req.method === 'POST' && path === '/v1/human-keys') return await humanKeysRoute(core, req);
    const read = await dispatchRead({ core, store: core.store, sql: (q, ...p) => core.sql(q, ...p), now: () => core.now(), config: core.config }, req, url);
    if (read) return read;
    if (req.method === 'POST' && path === '/v1/admin/repositories/purge') return await purgeRoute(core, req);
    if (sharedOperatorRoute(req.method, path)) {
      if (req.headers.has('X-Baton-Signed') || req.headers.has('X-Baton-Api-Key')) {
        const principal = await personPrincipal(core, req);
        if (!principal.administrator) requireOwnerWrite(core.ownerState);
        return (await operatorRoute(core, principal.req, url, principal.cred, principal.administrator ? 'administrator' : 'owner', true))!;
      }
      const owner = await dashboardPrincipal(core.admin, req);
      return (await operatorRoute(core, req, url, owner, 'session', true))!;
    }
    if (path.startsWith('/v1/admin/') || path.startsWith('/v1/owner/')) {
      const breakGlass = admitsBreakGlass(req.method, path) && req.headers.has('X-Baton-Signed') ? await core.humanBreakGlass() : undefined;
      const principal = await personPrincipal(core, req, breakGlass);
      const operator = await operatorRoute(core, principal.req, url, principal.cred, principal.administrator ? 'administrator' : 'owner');
      if (operator) return operator;
      const res = path.startsWith('/v1/admin/')
        ? await adminRoute(core, principal.req, url, principal)
        : await ownerRoute(core, principal.req, url, principal);
      if (res) return res;
      throw new BatonError('not-found', `no route ${req.method} ${path}`);
    }
    if (path.startsWith('/v1/session/')) {
      // R-BTN-372 (B-328): a person's session claim, signed with their own key.
      const res = await sessionRoute(core, req, url);
      if (res) return res;
      throw new BatonError('not-found', `no route ${req.method} ${path}`);
    }
    const open = await publicRoute(core, req, url, { accessEmail: req.headers.get('X-Baton-Access-Email') });
    if (open) return open;
    if (path.startsWith('/v1/ui/')) {
      const owner = await dashboardPrincipal(core.admin, req);
      const session = await dashboardSessionRoute(core, req, url, owner);
      if (session) return session;
      const operator = await operatorRoute(core, req, url, owner, 'session');
      if (operator) return operator;
      throw new BatonError('not-found', `no route ${req.method} ${path}`);
    }
    const attestation = await attestationRoute(core, req, url);
    if (attestation) return attestation;
    const sequence = await sequenceRoute(core, req, url);
    if (sequence) return sequence;
    if (path.startsWith('/v1/courier/')) return await courierRoute(core, req, url);
    if (req.method === 'POST' && url.pathname === '/v1/register') {
      const auth = req.headers.get('Authorization') ?? '';
      const renewal = req.headers.has('X-Baton-Signed') || req.headers.has('X-Baton-Api-Key');
      const token = renewal ? req.headers.get('Baton-Registration-Token') : /^Baton-Token (.+)$/.exec(auth)?.[1];
      if (!token) throw new BatonError('unauthenticated', 'a registration token is required');
      const caller = renewal ? await authenticated(core, req) : { req, cred: null };
      const body = await readJson(caller.req);
      return json(await new RegistrationTokens(core.store, () => core.now()).register(token, body, caller.cred, await core.admin.registrationKeyInUse(), () => requireOwnerWrite(core.ownerState)));
    }
    const probe = await probeRoute(core, req, url);
    if (probe) return probe;
    // R-BTN-372: an owner key asks the fence over the arenas it owns — its own claims not another's.
    const owned = await ownerBranchHolder(core, req, url);
    if (owned) return owned;
    const runner = await runnerPrincipal(core, req);
    const res = await runnerRoute(core, runner.req, url, runner);
    if (res) return res;
    throw new BatonError('not-found', `no route ${req.method} ${path}`);
  } catch (e) {
    // Drain an unread body so the forwarded stream completes before the response does.
    if (req.body && !req.bodyUsed) await req.arrayBuffer().catch(() => {});
    if (e instanceof BatonError) return runnerErrorResponse(url.pathname, e.code, e.message, e.extra, core.now());
    throw e;
  }
}

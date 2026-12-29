import type { BatonCore } from '../baton';
import { matchAction, type Action } from '../actions';
import { authorize } from '../reads/kit';
import { BatonError, json, readJson, servedDibberVersions } from '../http';
import { settleDibberNotices } from '../dibber';
import { checkRepositoryId, checkRepositoryPurge } from '../validate';
import { stateView } from '../views';
import { pathSegment } from './kit';
import { authenticated, type PersonPrincipal } from './principal';
import { purgeRetiredRepository } from '../repositoryPurge';
import { RunnerCredentialCutover } from '../runnerCredentialCutover';

type AdminCore = Parameters<typeof stateView>[0] & Pick<BatonCore, 'ownerState' | 'store' | 'admin' | 'config' | 'conditions' | 'runners'>;

export async function purgeRoute(core: BatonCore, req: Request, action: Action): Promise<Response> {
  const admins = await core.admin.adminFingerprints();
  // This action accepts only an administrator's credential, never a dashboard session.
  const { req: verified } = await authenticated(core, req, (fp) => admins.get(fp) ?? null).catch((e: unknown) => {
    if (e instanceof BatonError && e.code === 'unauthenticated') {
      throw new BatonError('forbidden', 'an administrator’s key is required (R-BTN-57)');
    }
    throw e;
  });
  authorize({ kind: 'key', role: 'admin' }, action, 'instance');
  const id = checkRepositoryPurge(await readJson(verified));
  const now = core.now();
  purgeRetiredRepository(core.store, id, now);
  core.deprecated.forgetSighting(now, `api:${id}`, 'route.repositories');
  return json({ ok: true });
}

export async function adminRoute(core: AdminCore, req: Request, url: URL, principal: PersonPrincipal): Promise<Response | null> {
  const { cred: fp, administrator } = principal;
  const p = url.pathname;
  if (!p.startsWith('/v1/admin/')) return null;
  const m = req.method;
  const body = () => readJson(req);
  const optionalBody = async () => req.body ? body() : null;
  const seg = pathSegment;
  if (!administrator) throw new BatonError('forbidden', 'an administrator’s key is required (R-BTN-57)');
  const actor = `admin:${fp}`;
  if (m === 'GET' && p === '/v1/admin/runner-credential-cutover') {
    core.runners.refreshLegacyCredentials();
    return json(new RunnerCredentialCutover(core.store, () => core.now(), core.conditions).inventory());
  }
  if (m === 'POST' && p === '/v1/admin/runner-credential-cutover') {
    const b = await body();
    const inUse = await core.admin.registrationKeyInUse();
    core.runners.refreshLegacyCredentials();
    return json(new RunnerCredentialCutover(core.store, () => core.now(), core.conditions).apply(actor, b, inUse));
  }
  // `GET /v1/admin/repositories` and `GET /v1/admin/capacities` are reads of
  // src/core/reads/tenant.ts (B-202), answered before this route is reached.
  // B-118, B-216 (R-BTN-57, R-BTN-179): the state in one request for a terminal —
  // `stateView()`, built by the functions the entity reads use, so the two cannot drift.
  if (m === 'GET' && p === '/v1/admin/state') return json(stateView(core));
  if (m === 'GET' && p === '/v1/admin/doctor') {
    const config = core.config;
    const names = ['BATON_ORIGIN', 'OIDC_ISSUER', 'OIDC_JWKS_URL'] as const;
    const settings: Record<string, boolean> = Object.fromEntries(names.map((name) => [name, !!config[name]?.trim()]));
    if (config.BATON_GITHUB_APP_ID || config.BATON_GITHUB_APP_KEY || config.BATON_GITHUB_WEBHOOK_SECRET) {
      for (const name of ['BATON_GITHUB_APP_ID', 'BATON_GITHUB_APP_KEY', 'BATON_GITHUB_WEBHOOK_SECRET'] as const) settings[name] = !!config[name]?.trim();
    }
    if (config.ACCESS_AUD || config.ACCESS_TEAM_DOMAIN) {
      for (const name of ['ACCESS_AUD', 'ACCESS_TEAM_DOMAIN'] as const) settings[name] = !!config[name]?.trim();
    }
    return json({ settings, owners: core.sql<{ repository_id: string; fingerprint: string }>('SELECT repository_id, fingerprint FROM repository_owners WHERE revoked_at IS NULL') });
  }
  if (m === 'POST' && p === '/v1/admin/repositories') return json(await core.admin.repositories(actor, await body()));
  if (m === 'POST' && p === '/v1/admin/probes') return json(await core.admin.addProbe(actor, await body()));
  // R-BTN-76: external resources, their account instances, and a reading by hand.
  if (m === 'POST' && p === '/v1/admin/resources') return json(core.resources.addResource(actor, await body()));
  if (m === 'POST' && p === '/v1/admin/instances') return json(core.resources.addInstance(actor, await body()));
  if (m === 'POST' && p === '/v1/admin/readings') {
    const b = await body();
    // R-BTN-76, R-BTN-151: a reading, or `{instance, clear}` to end the readings in force there.
    if (b && typeof b === 'object' && !Array.isArray(b) && (b as { clear?: unknown }).clear !== undefined) return json(core.resources.clear(actor, b));
    return json(core.resources.post({ kind: 'admin', fingerprint: fp }, b, null));
  }
  // R-BTN-178: a capability's capacity, set or cleared without a confirmation (B-551); the
  // capacities and their seats are read by `admin.capacity.list` (src/core/reads/tenant.ts).
  if (m === 'PUT' && p === '/v1/admin/capacities') return json(core.resources.setCapacity(actor, await body()));
  // B-4 (R-BTN-113, §13.1): the instance settings — `link_hosts`, `session_hosts` and
  // the version recommendations, each given replacing its own whole.
  if (m === 'PUT' && p === '/v1/admin/settings') return json(core.instance.set(actor, await body(),
    (dibber) => settleDibberNotices(core.store, core.conditions, servedDibberVersions(core.config, dibber))));
  // R-BTN-88 (§4.8, R3-1258): the move — freeze, unfreeze, seal, export, import. An
  // administrator's alone, and the writes a freeze refuses do not touch them: the
  // administrator drives the move through it.
  const hit = matchAction(m, p);
  const action = hit?.action;
  if (action?.id === 'admin.freeze') {
    authorize({ kind: 'key', role: 'admin' }, action, 'instance');
    return json(core.store.transaction(() => core.ownerState.freeze(actor)));
  }
  if (action?.id === 'admin.unfreeze') {
    authorize({ kind: 'key', role: 'admin' }, action, 'instance');
    return json(core.store.transaction(() => core.ownerState.unfreeze(actor)));
  }
  if (action?.id === 'admin.seal') {
    authorize({ kind: 'key', role: 'admin' }, action, 'instance');
    return json(core.store.transaction(() => core.ownerState.seal(actor)));
  }
  if (m === 'GET' && p === '/v1/admin/export') return json(core.ownerState.export(url.searchParams.get('with_history') === '1'));
  if (m === 'POST' && p === '/v1/admin/import') {
    const b = await body();
    return json(await core.ownerState.import(actor, b, new Set((await core.admin.adminFingerprints()).keys())));
  }
  if (m === 'POST' && p === '/v1/admin/grants') {
    const b = await body();
    const repo = checkRepositoryId((b as { repository?: unknown } | null)?.repository);
    return json(await core.admin.grant(actor, repo, b, 'admin'));
  }
  if (action?.id === 'admin.key.revoke') {
    authorize({ kind: 'key', role: 'admin' }, action, 'instance');
    return json(await core.admin.revokeKey(actor, seg(hit!.params.fingerprint), await optionalBody()));
  }
  if (action?.id === 'admin.open') {
    authorize({ kind: 'key', role: 'admin' }, action, 'instance');
    return json(await core.admin.loginLink(fp));
  }
  return null;
}

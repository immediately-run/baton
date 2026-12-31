import type { BatonCore } from '../baton';
import { admitsSession, bodyMatches, matchActions } from '../actions';
import { logEvent } from '../db';
import { requestExecution, stopHolder } from '../execution';
import { BatonError, json, readJson } from '../http';
import { authorize } from '../reads/kit';
import { checkAccept, checkConditionResolve, checkConfirm, checkInvestigation, checkOverride, checkResync } from '../validate';
import { liveRepoParam, pathSegment, qualifiedTicket, ticketOf } from './kit';

const RESYNC_WINDOW_MS = 30_000;

/** S-BTN-323: both surfaces use the same validators and write transactions. */
export async function operatorRoute(core: Pick<BatonCore, 'admin' | 'store' | 'runners' | 'claims' | 'cutover' | 'registry' | 'scope' | 'sql' | 'now' | 'queueSync' | 'syncDiagnostics' | 'syncWants' | 'recovery' | 'stations' | 'outside' | 'queues' | 'outsideWork' | 'conditions' | 'blocks' | 'noProgress'>, req: Request, url: URL, owner: string, role: 'administrator' | 'owner' | 'session', shared = false): Promise<Response | null> {
  if (req.method !== 'POST') return null;
  const candidates = matchActions(req.method, url.pathname).filter(({ action }) => action.ui);
  if (!candidates.length) return null;
  // The signed resolve route also supports legacy decisions; leave its request intact.
  const resolve = candidates[0].action.id === 'ticket.resolve';
  const dashboardPath = url.pathname.startsWith('/v1/ui/');
  if (resolve && !dashboardPath) {
    if (role === 'session') throw new BatonError('forbidden', 'use the dashboard resolve route');
    return null;
  }
  const body = await readJson(req);
  const matched = candidates.filter(({ action }) => bodyMatches(action.http.match, body));
  // The overrides routes also accept applying both registered writes atomically.
  const overrideIds = new Set(matched.map(({ action }) => action.id));
  const combinedOverride = matched.length === 2 && overrideIds.has('ticket.expedite')
    && (overrideIds.has('ticket.hold') || overrideIds.has('ticket.unhold'));
  if (matched.length !== 1 && !combinedOverride) throw new BatonError('invalid-params', 'the body must select exactly one action');
  const hit = matched[0];
  const { action, params } = hit;
  // Only the dashboard's route: the signed one is ownerRoute's own branch, which check:actions
  // counts apart (B-25).
  if (action.id === 'ticket.resolve' && url.pathname.startsWith('/v1/ui/')) {
    if (role !== 'session' || !admitsSession(action, 'administrator')) throw new BatonError('forbidden', 'a dashboard session is required');
    const input = checkConditionResolve(body, Number(params.condition));
    return json(core.store.transaction(() => core.claims.resolveCondition(`admin:${owner}`, null, input)));
  }
  // A posted decision, answered from the dashboard: the body names the option alone.
  if (action.id === 'ticket.answer-decision') {
    if (role !== 'session' || !admitsSession(action, 'administrator')) throw new BatonError('forbidden', 'a dashboard session is required');
    const { id: ticket, repository } = qualifiedTicket(params.ticket);
    const { answer, ...rest } = body as Record<string, unknown>;
    const unknown = Object.keys(rest)[0];
    if (unknown !== undefined) throw new BatonError('invalid-params', `body.${unknown}: unknown field`);
    return json(core.store.transaction(() => {
      liveRepoParam(core.registry, repository);
      return core.claims.resolveDecision(owner, ticket, { decision: pathSegment(params.decision), answer }, 'session');
    }));
  }
  const scoped = params.repository !== undefined;
  const retryBatch = action.id === 'owner.resolve-all';
  if (!shared && retryBatch && (url.pathname.startsWith('/v1/owner/') !== (role === 'owner'))) {
    throw new BatonError('forbidden', 'this credential cannot answer retry decisions on this route');
  }
  if (role !== 'session' && !shared && !retryBatch && scoped !== (role === 'owner')) {
    throw new BatonError('forbidden', 'this key cannot call this action on this route');
  }
  const tx = <T>(f: (repo?: string) => T): T => core.store.transaction(() => {
    const repo = scoped ? liveRepoParam(core.registry, pathSegment(params.repository), shared && action.id === 'repo.resync' && role !== 'owner'
      ? () => ['forbidden', 'this repository is not yours or does not exist'] : undefined).id : undefined;
    if (repo !== undefined && role === 'owner' && !core.admin.owns(owner, repo)) throw new BatonError('forbidden', `this key does not own ${repo}`);
    const principal = role === 'session' ? { kind: 'session', role: 'administrator' } as const
      : { kind: 'key', role: role === 'administrator' ? 'admin' : 'owner' } as const;
    // Unscoped shared routes validate targets in their handlers (runner messages and scope findings).
    const target = scoped || role === 'session' || (shared && role === 'owner') ? 'repository' : 'instance';
    for (const { action } of matched) authorize(principal, action, target);
    if (matched.some(({ action }) => action.effect === 'destructive')) checkConfirm(body);
    return f(repo);
  });
  const number = (raw: string) => {
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new BatonError('not-found', 'no such id');
    return Number(raw);
  };
  if (action.id === 'course.investigate') {
    if (role !== 'session') throw new BatonError('forbidden', 'An administrator dashboard session is required.');
    const input = checkInvestigation(pathSegment(params.course), body);
    const repo = tx(id => id!);
    return json(await core.recovery.investigate(core, repo, input, core.now()));
  }
  if (action.id === 'owner.resolve-all') {
    return json(tx((repo) => core.claims.resolveRetryDecisions(`${role === 'owner' ? 'owner' : 'admin'}:${owner}`, repo!, body, role !== 'owner')));
  }
  // Messages and overrides share a path and their existing validators read the whole body.
  if (['leg.stop', 'runner.status-request', 'runner.wind-down'].includes(action.id)) {
    const runner = shared ? number(params.to_runner_id) : undefined;
    return json(tx((repo) => core.runners.sendMessage(owner, body, role === 'owner' ? {
      repository: repo, owns: (id) => core.admin.owns(owner, id), live: (id) => !!core.registry.live(id),
    } : undefined, runner)));
  }
  if (action.id === 'claim.force-reap') {
    return json(tx(() => core.claims.forceReap(owner, number(params.claim), body)));
  }
  // R-BTN-19: an administrator's fence clear, in one transaction with its seats' release
  // (R-BTN-178) and its event.
  if (action.id === 'claim.fence-clear') {
    return json(tx(() => core.claims.fenceClear(owner, number(params.claim), body)));
  }
  // B-222 (R-BTN-10, §9.6): the completion's confirm and its release, each a route of its
  // own over `claims.resolve`. V1's one route taking `{action}` is retired (B-203).
  if (action.id === 'claim.confirm' || action.id === 'claim.release') {
    return json(tx(() => core.claims.resolve(owner, number(params.claim), { action: action.id === 'claim.confirm' ? 'confirm' : 'release', confirm: true })));
  }
  if (action.id === 'repo.cutover') {
    return json(tx(() => core.cutover.cutover(owner, body)));
  }
  if (action.id === 'adoption.confirm') {
    const { id: ticket, repository } = qualifiedTicket(params.ticket);
    return json(tx(() => {
      liveRepoParam(core.registry, repository);
      return core.cutover.confirmAdoption(owner, ticket, body);
    }));
  }
  if (['ticket.hold', 'ticket.unhold', 'ticket.expedite', 'ticket.external', 'ticket.factory'].includes(action.id)) {
    const override = checkOverride(body);
    return json(tx((repo) => {
      const { id, repository } = repo === undefined ? qualifiedTicket(params.ticket) : { id: ticketOf(repo, params.ticket), repository: repo };
      if (repo === undefined) liveRepoParam(core.registry, repository);
      if (override.execution) {
        return requestExecution(core, id, `${role === 'owner' ? 'owner' : 'admin'}:${owner}`, override.execution, override.reservation_id);
      }
      const result = core.claims.setOverride(owner, id, override);
      if (override.stop_holder) stopHolder(core.store, core.now(), `owner:${owner}`, id);
      return result;
    }));
  }
  // B-134: an owner resolves a scope finding — the acknowledgement that it was looked at.
  // In the transaction, like every neighbouring `/v1/ui` mutation, so the resolution and
  // its `scope-resolved` event land together.
  if (action.id === 'scope.resolve') {
    const id = number(params.finding);
    return json(tx((repo) => {
      if (!core.scope.resolve(id, `owner:${owner}`, (target) => (repo === undefined || repo === target)
        && (role !== 'owner' || (!!core.registry.live(target) && core.admin.owns(owner, target))))) {
        throw new BatonError('not-found', `no open scope finding ${id}`);
      }
      return { ok: true };
    }));
  }
  if (action.id === 'repo.accept-post') {
    const input = checkAccept(body);
    return json(tx(() => {
      liveRepoParam(core.registry, input.repository);
      return core.claims.acceptHeld(owner, input);
    }));
  }
  // B-201 (`repo.resync`; R-BTN-73): a session asks the repository's sync to run now — the
  // dispatch a webhook delivery sends, logged with who asked, at most one per repository per
  // dispatch window. Nothing of the board moves here: the sync posts, and R-BTN-11 judges
  // its post. A forced resync is not built and is refused by name (`checkResync`).
  if (action.id === 'repo.resync') {
    const { repository } = checkResync(body);
    let missingSecret = false;
    tx((repo) => {
      if (repo !== undefined && repo !== repository) throw new BatonError('forbidden', 'resync must target the repository in the route');
      const target = liveRepoParam(core.registry, repository, () => ['forbidden', 'this repository is not yours or does not exist']);
      if (!target.sync_workflow) throw new BatonError('conflict', `no sync workflow registered for ${repository}`);
      const now = core.now();
      // The request is an `admin` event (`act: resync`), as an administrator's other acts are:
      // the window reads the last one, so no new event kind and no table is needed.
      const last = core.sql<{ at: number }>(
        `SELECT at FROM events WHERE kind = 'admin' AND at > ? AND repository_id = ? AND json_extract(detail_json, '$.act') = 'resync' ORDER BY at DESC, seq DESC LIMIT 1`,
        now - RESYNC_WINDOW_MS, repository)[0];
      if (last) throw new BatonError('conflict', `a resync of ${repository} was asked for under ${RESYNC_WINDOW_MS / 1000} seconds ago`);
      missingSecret = core.syncDiagnostics(now, repository).forge_secret_missing.some((issue) => issue.use === 'dispatch');
      if (missingSecret) core.syncWants.request(repository);
      else core.queueSync({ repository, kind: 'sync', own: true });
      logEvent(core.store, now, 'admin', `owner:${owner}`, { act: 'resync' }, null, null, repository);
    });
    return json(missingSecret ? { ok: true, dispatched: false, reason: 'forge-secret-missing' } : { ok: true });
  }

  return null;
}

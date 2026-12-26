import type { BatonCore } from '../baton';
import { codeReposOf } from '../codeRepos';
import { MERGE_HISTORY_REWRITTEN, notifyCore } from '../conditions';
import { BatonError, json, readJson } from '../http';
import { ARRIVAL_TYPE } from '../attestations';
import { forgeCoordinates } from '../registry';
import { outsideWorkRecord } from '../sync';
import { checkMergeCursorReport } from '../validate';
import { liveRepoParam, pathSegment, requireOwnerWrite } from './kit';
import { verifySigned } from './principal';

export async function mergeFactsRoute(core: BatonCore, req: Request, url: URL) {
  const match = /^\/v1\/repositories\/([^/]+)\/merge-facts$/.exec(url.pathname);
  if (req.method === 'GET' && match) return readContext(core, req, match[1]);
  if (req.method === 'POST' && match) return reportRewrite(core, req, match[1]);
  return null;
}

async function reader(core: BatonCore, req: Request, repository: string) {
  const home = liveRepoParam(core.registry, pathSegment(repository));
  const { cred, req: signed } = await verifySigned(core, req);
  const admit = () => {
    if (core.policies.serviceWriterConflict(cred) || !core.policies.current(home.id)?.policy.attestations[ARRIVAL_TYPE]?.includes(`service:${cred}`)) {
      throw new BatonError('forbidden', 'merge reading requires the arena’s policy-named arrival service key');
    }
  };
  admit();
  return { home, signed, admit };
}

async function readContext(core: BatonCore, req: Request, repository: string) {
  const { home } = await reader(core, req, repository);
  const { claim_prs, claim_shas, merge_refs, positions } = outsideWorkRecord(core, home.id, null);
  const closed = core.sql<{ local_id: string }>(`SELECT substr(ticket_id, length(?) + 2) AS local_id
    FROM closed_tickets WHERE ticket_id >= ? || ':' AND ticket_id < ? || ';'`, home.id, home.id, home.id);
  return json({ home: { ...forgeCoordinates(home), defaultBranch: home.default_branch }, codeRepos: codeReposOf(core.store, home.id),
    live: Object.keys(positions), closed: closed.map((t) => t.local_id), claim_prs, claim_shas, merge_refs });
}

async function reportRewrite(core: BatonCore, req: Request, repository: string) {
  const { home, signed, admit } = await reader(core, req, repository);
  const report = checkMergeCursorReport(await readJson(signed));
  core.store.transaction(() => {
    admit();
    requireOwnerWrite(core.ownerState);
    if (report.path !== home.github && !codeReposOf(core.store, home.id).some((repo) => repo.path === report.path)) {
      throw new BatonError('invalid-params', 'not a registered repository');
    }
    const now = core.now();
    if (report.cursor !== null) notifyCore(core.store, now, { repo: home.id, type: MERGE_HISTORY_REWRITTEN, ref: report.path,
      detail: { reason: `${report.path}: ${report.cursor} is not an ancestor of ${report.head}; reset the reader cursor` } });
    else core.store.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'cause-ended'
      WHERE repository_id = ? AND type = ? AND ref = ? AND outcome = 'open'`, now, home.id, MERGE_HISTORY_REWRITTEN, report.path);
  });
  return json({ ok: true });
}

// R-BTN-95 (S-BTN-56): authenticate the raw delivery, then project just the trigger fields.
import { equalBytes, readCapped } from './auth';
import { CODE_REPOS_MAX } from './codeRepos';
import { BatonError } from './http';
import { isForgePath } from './links';
import type { ForgeSecretEntry } from './forgeSecrets';
import { FORGE_HOST, MAX_WEBHOOK_PUSHER } from './validate';
import { at, DELIVERY_ID, MAX_DELIVERY, MAX_EMAIL, numericForgeId, pickDelivery, str, verifyDeliveryHmac, type Delivery } from './webhook';

export const FORGE_NOTIFY_ROUTE = /^\/v1\/forges\/([^/]+)\/notify$/;
type NotificationForge = 'github' | 'gitlab' | 'gitea';
export interface ForgeNotification { forge: NotificationForge; host: string | null; delivery: Delivery }

const enc = new TextEncoder();

type Source = { forge: NotificationForge; host: string | null; webhook: string };

function source(forge: unknown, host: string | null, webhook: unknown): Source | null {
  return (forge === 'github' || forge === 'gitlab' || forge === 'gitea') && typeof webhook === 'string' && webhook.trim()
    ? { forge, host, webhook } : null;
}

function sources(entry: ForgeSecretEntry | undefined): Source[] {
  const out: Source[] = [];
  const home = source(entry?.forge, null, entry?.webhook);
  if (home) out.push(home);
  const extra = entry?.webhook_sources;
  if (extra === undefined) return out;
  const invalid = () => new BatonError('forbidden', 'the forge webhook sources are misconfigured');
  if (!Array.isArray(extra) || extra.length > CODE_REPOS_MAX) throw invalid();
  for (const raw of extra) {
    const host = at(raw, 'host');
    if (typeof host !== 'string' || !FORGE_HOST.test(host)) throw invalid();
    const next = source(at(raw, 'forge'), host, at(raw, 'webhook'));
    if (!next || out.some((s) => s.webhook === next.webhook)) throw invalid();
    out.push(next);
  }
  return out;
}

async function verify(req: Request, body: Uint8Array, { forge, webhook }: Source): Promise<void> {
  if (forge === 'gitlab') {
    const token = req.headers.get('X-Gitlab-Token') ?? '';
    const digests = await Promise.all([token, webhook].map((s) => crypto.subtle.digest('SHA-256', enc.encode(s))));
    if (!equalBytes(new Uint8Array(digests[0]), new Uint8Array(digests[1]))) {
      throw new BatonError('unauthenticated', 'the delivery token does not verify');
    }
  } else {
    await verifyDeliveryHmac(req.headers, body, webhook, forge === 'github' ? 'X-Hub-Signature-256' : 'X-Gitea-Signature');
  }
}

export async function verifyForgeNotification(req: Request, entry: ForgeSecretEntry | undefined) {
  const body = await readCapped(req, MAX_DELIVERY, 'too-large');
  const configured = sources(entry);
  if (!configured.length) throw new BatonError('forbidden', 'the forge webhook secret is not configured');
  let matched: Source | undefined;
  for (const candidate of configured) {
    try {
      await verify(req, body, candidate);
    } catch (e) {
      if (e instanceof BatonError && e.code === 'unauthenticated') continue;
      throw e;
    }
    if (matched) throw new BatonError('unauthenticated', 'the delivery matches more than one webhook source');
    matched = candidate;
  }
  if (!matched) throw new BatonError('unauthenticated', 'the delivery credential does not verify');
  return { forge: matched.forge, host: matched.host, body };
}

function identity(forge: NotificationForge, id: string, event: Delivery['event'], path: unknown, repoId: unknown): Delivery | null {
  const repository_id = numericForgeId(repoId);
  if (!repository_id || typeof path !== 'string' || !isForgePath(forge, path)) return null;
  return { event, id, repository: path, repository_id };
}

function pushFields(d: Delivery, rawPusher: unknown, head: unknown): Delivery {
  const pusher = str(rawPusher);
  const email = str(at(at(head, 'author'), 'email'));
  if (pusher && pusher.length <= MAX_WEBHOOK_PUSHER) d.pusher = pusher;
  if (email !== undefined && email.length <= MAX_EMAIL) d.author_email = email;
  return d;
}

/** GitLab sends no `head_commit`: the commit with id `after` is the head, if it is in the list. */
function gitlabHead(payload: unknown): unknown {
  const after = str(at(payload, 'after'));
  const commits = at(payload, 'commits');
  if (!after || !Array.isArray(commits)) return undefined;
  for (let i = commits.length - 1; i >= 0; i--) {
    const commit: unknown = commits[i];
    if (at(commit, 'id') === after) return commit;
  }
  return undefined;
}

function pickGitLab(headers: Headers, payload: unknown): Delivery | null {
  const hook = headers.get('X-Gitlab-Event');
  const event = hook === 'Push Hook' ? 'push' : hook === 'Merge Request Hook' ? 'pull_request' : hook === 'Note Hook' ? 'issue_comment' : null;
  const id = headers.get('X-Gitlab-Event-UUID');
  if (!event || !id || !DELIVERY_ID.test(id)) return null;
  const project = at(payload, 'project');
  const d = identity('gitlab', id, event, at(project, 'path_with_namespace'), at(project, 'id'));
  return d && event === 'push' ? pushFields(d, at(payload, 'user_username'), gitlabHead(payload)) : d;
}

function pickGitea(headers: Headers, payload: unknown): Delivery | null {
  const hook = headers.get('X-Gitea-Event');
  const event = hook === 'push' || hook === 'pull_request' || hook === 'issue_comment' ? hook
    : hook === 'pull_request_approved' || hook === 'pull_request_rejected' || hook === 'pull_request_comment' ? 'pull_request_review' : null;
  const id = headers.get('X-Gitea-Delivery');
  if (!event || !id || !DELIVERY_ID.test(id)) return null;
  const repo = at(payload, 'repository');
  const d = identity('gitea', id, event, at(repo, 'full_name'), at(repo, 'id'));
  return d && event === 'push' ? pushFields(d, at(at(payload, 'pusher'), 'login'), at(payload, 'head_commit')) : d;
}

export function pickForgeNotification(forge: NotificationForge, headers: Headers, payload: unknown, host: string | null = null): ForgeNotification | null {
  const delivery = forge === 'gitlab' ? pickGitLab(headers, payload) : forge === 'gitea' ? pickGitea(headers, payload)
    : pickDelivery(headers.get('X-GitHub-Event'), headers.get('X-GitHub-Delivery'), payload, 'repository');
  return delivery ? { forge, host, delivery } : null;
}

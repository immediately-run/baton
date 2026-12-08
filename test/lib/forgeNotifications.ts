import { MIRROR_EMAIL } from '../../src/core/webhook';
import type { Store } from '../../src/core/ports';

export function setMirrorPusherIn(store: Pick<Store, 'exec'>, repository: string, pusher: string | null): void {
  store.exec('UPDATE repositories SET mirror_pusher = ? WHERE id = ?', pusher, repository);
}

export function seedPreNotificationHome(sql: SqlStorage): void {
  sql.exec(`INSERT INTO repositories (id, github, forge, default_branch, sync_workflow, web_base)
    VALUES ('legacy', 'org/legacy', 'github', 'main', '', 'https://github.com/org/legacy')`);
}

export function seedGitHubCodeRepoIn(store: Pick<Store, 'exec'>, repository: string, path: string, host: string, repoId: string): void {
  store.exec(`INSERT INTO code_repos (repository_id, path, forge, host, repo_id, owner_id, web_base, added_by, added_at)
    VALUES (?, ?, 'github', ?, ?, '1', ?, 'fixture', 0)`, repository, path, host, repoId, `https://${host}/${path}`);
}

const names = {
  gitlab: ['X-Gitlab-Event', 'X-Gitlab-Event-UUID', 'X-Gitlab-Token'],
  gitea: ['X-Gitea-Event', 'X-Gitea-Delivery', 'X-Gitea-Signature'],
  github: ['X-GitHub-Event', 'X-GitHub-Delivery', 'X-Hub-Signature-256'],
} as const;

export function createFixture(forge: keyof typeof names, path: string, id: number, pusher: string, uuid = 'delivery-1') {
  const [eventHeader, delivery, credential] = names[forge];
  const head = { author: { email: MIRROR_EMAIL }, message: 'not read' };
  const payload = forge === 'gitlab' ? {
    project: { path_with_namespace: path, id, url: 'not read' }, user_username: pusher,
    after: 'head', commits: [{ id: 'head', ...head }, { id: 'not-head', author: { email: 'not-the-head@example.test' } }],
  } : {
    repository: { full_name: path, id, private: true },
    pusher: forge === 'gitea' ? { login: pusher } : { name: pusher }, head_commit: head,
    commits: [{ id: 'not read' }], sender: { id: 1 },
  };
  return { forge, eventHeader, credential, payload,
    headers: new Headers({ [eventHeader]: forge === 'gitlab' ? 'Push Hook' : 'push', [delivery]: uuid }) };
}

export async function signedNotification(f: ReturnType<typeof createFixture>, secret?: string): Promise<RequestInit> {
  const body = JSON.stringify(f.payload);
  const headers = new Headers(f.headers);
  if (secret !== undefined) {
    let signature = secret;
    if (f.forge !== 'gitlab') {
      const enc = new TextEncoder();
      const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body)));
      signature = Array.from(sig, (v) => v.toString(16).padStart(2, '0')).join('');
      if (f.forge === 'github') signature = `sha256=${signature}`;
    }
    headers.set(f.credential, signature);
  }
  return { method: 'POST', headers, body };
}

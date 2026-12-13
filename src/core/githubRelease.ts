import { installationToken } from './dispatch';
import { FORGE_SHAPES } from './forges';
import type { Config } from './ports';

export interface GitHubReleaseTarget { path: string; id: string }

/** GitHub.com only. Scope the App token to the immutable repository id and read
 * the release on that repository's node, not on a potentially reassigned path. */
export async function readGitHubRelease(config: Config, target: GitHubReleaseTarget, tag: string, now: number,
  signal: AbortSignal, read = fetch): Promise<boolean> {
  const root = FORGE_SHAPES.github.dispatchOrigin;
  const repoId = Number(target.id);
  if (!Number.isSafeInteger(repoId) || repoId <= 0 || signal.aborted) return false;
  try {
    const path = target.path.split('/').map(encodeURIComponent).join('/');
    const token = await installationToken(config, path, Math.floor(now / 1000), { repoId, signal, read });
    if (!token) return false;
    const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'baton' };
    const get = async (url: string, init?: RequestInit) => {
      const response = await read(url, { headers, ...init, redirect: 'manual', signal });
      if (response.ok) return response.json();
      void response.body?.cancel().catch(() => {});
      return null;
    };
    const repository = await get(`${root}/repositories/${repoId}`) as { id?: number; node_id?: string } | null;
    if (repository?.id !== repoId || typeof repository.node_id !== 'string' || !repository.node_id) return false;
    const result = await get(`${root}/graphql`, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'query($id: ID!, $tag: String!) { node(id: $id) { ... on Repository { nameWithOwner release(tagName: $tag) { tagName isDraft } } } }',
        variables: { id: repository.node_id, tag },
      }),
    }) as { errors?: unknown; data?: { node?: { nameWithOwner?: string; release?: { tagName?: string; isDraft?: boolean } } } } | null;
    const node = result?.data?.node;
    return !result?.errors && typeof node?.nameWithOwner === 'string'
      && node.nameWithOwner.toLowerCase() === target.path.toLowerCase()
      && node.release?.tagName === tag && node.release.isDraft === false;
  } catch {
    return false;
  }
}

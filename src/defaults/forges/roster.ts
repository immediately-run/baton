import { isAccountId, ROSTER_TYPE, type RosterAttestation, type RosterSource } from '../../shared/roster';
import { forgeTransport } from './index';
import { field, immutableId } from './rest';
import type { ForgeOptions, ForgeRepo } from './types';

// Only fixed diagnostics may reach CI. Forge response bodies and thrown messages
// can contain member data, repository URLs and credentials.
class RosterIdentityError extends Error {
  constructor(readonly reason: 'missing' | 'mismatch', message: string) { super(message); }
}

export function rosterReadFailure(error: unknown): string {
  if (error instanceof RosterIdentityError) {
    return error.reason === 'missing'
      ? 'missing registered forge repository ID (ask an administrator to verify the registration)'
      : 'forge repository ID mismatch (verify the repository before proceeding)';
  }
  if (error && typeof error === 'object' && 'status' in error) {
    if (('limited' in error && error.limited === true) || error.status === 429) return 'forge rate limit';
    if (error.status === 401 || error.status === 403) return 'forge denied access (check the sync credential)';
    if (error.status === 404) return 'forge resource missing or inaccessible';
  }
  return 'forge read or membership verification failed';
}

/** Use registration coordinates and the owner setting, not the checkout's remote or config. */
export async function readForgeRoster(repo: ForgeRepo, source: RosterSource, opts: ForgeOptions = {}): Promise<RosterAttestation> {
  if (!isAccountId(repo.forge_repo_id)) throw new RosterIdentityError('missing', 'arena has no registered immutable forge repository ID');
  const { api, host } = forgeTransport(repo, opts);
  const gitlab = repo.forge === 'gitlab';
  const namespace = repo.path.slice(0, repo.path.lastIndexOf('/'));
  const project = `/projects/${repo.forge_repo_id}`;
  const base = gitlab ? `/projects/${encodeURIComponent(repo.path)}` : `/repos/${repo.path}`;
  const org = source === 'org-members';
  const readOwner = async () => {
    const raw = await api.request(base);
    if (forgeId(field(raw, 'id')) !== repo.forge_repo_id) throw new RosterIdentityError('mismatch', 'forge repository ID differs from registration (R-BTN-138)');
    const owner = field(raw, gitlab ? 'namespace' : 'owner');
    const path = field(owner, gitlab ? 'full_path' : 'login');
    const id = forgeId(field(owner, 'id'));
    if (!id || typeof path !== 'string' || path.toLowerCase() !== namespace.toLowerCase()) {
      throw new Error('forge returned no matching repository namespace');
    }
    if (org && gitlab && field(owner, 'kind') !== 'group') throw new Error('GitLab project is not owned by a group');
    return id;
  };
  const ownerId = await readOwner();
  const orgPath = `/orgs/${namespace}`;
  const checkOrg = async () => {
    if (forgeId(field(await api.request(orgPath), 'id')) !== ownerId) throw new Error('forge organisation ID differs from repository owner');
  };
  let members: unknown[];
  if (gitlab && org) {
    // GitLab's /members/all includes invited groups. Walk the owning group's ancestry
    // by ID and union only the direct members of each group.
    members = [];
    let groupId = ownerId;
    let path = namespace.toLowerCase();
    while (true) {
      const group = `/groups/${groupId}`;
      const metadata = await api.request(group);
      const fullPath = field(metadata, 'full_path');
      const parent = field(metadata, 'parent_id');
      const separator = path.lastIndexOf('/');
      const parentId = forgeId(parent);
      if (forgeId(field(metadata, 'id')) !== groupId || typeof fullPath !== 'string' || fullPath.toLowerCase() !== path
        || (separator === -1 ? parent !== null : !parentId)) {
        throw new Error('forge returned no matching GitLab group ancestry');
      }
      members.push(...await api.list(`${group}/members`));
      if (!parentId) break;
      groupId = parentId;
      path = path.slice(0, separator);
    }
  } else if (gitlab) {
    members = (await api.list(`${project}/members/all`)).filter((user) => {
      const level = field(user, 'access_level');
      if (typeof level !== 'number' || !Number.isSafeInteger(level)) throw new Error('forge returned no project access level');
      return level >= 30;
    });
  } else {
    if (org) await checkOrg();
    members = await api.list(org ? `${orgPath}/members` : `${base}/collaborators`, repo.forge === 'gitea' ? 'limit' : 'per_page');
    if (!org) {
      const writers = [];
      for (const user of members) {
        let push = field(user, 'permissions', 'push');
        if (push === undefined && repo.forge === 'gitea') {
          const login = field(user, 'login');
          if (typeof login !== 'string' || !login) throw new Error('forge returned no collaborator login');
          const answer = await api.request(`${base}/collaborators/${encodeURIComponent(login)}/permission`);
          const permission = field(answer, 'permission');
          if (typeof permission !== 'string' || field(answer, 'user', 'id') !== field(user, 'id')) throw new Error('forge returned no bound collaborator permission');
          push = ['write', 'admin', 'owner'].includes(permission);
        }
        if (typeof push !== 'boolean') throw new Error('forge returned no collaborator push permission');
        if (push) writers.push(user);
      }
      members = writers;
    }
    if (org) await checkOrg();
  }
  // GitHub and Gitea membership endpoints use names; discard the entire read if the
  // path or owner no longer resolves to the same identity after paging and permission reads.
  if (await readOwner() !== ownerId) throw new Error('forge repository owner changed during the roster read');
  const ids = members.map((user) => {
    const id = forgeId(field(user, 'id'));
    if (!id) throw new Error('forge returned no immutable account ID');
    return id;
  });
  return { type: ROSTER_TYPE, value: { host, source, members: [...new Set(ids)].sort() } };
}

const forgeId = (v: unknown) => immutableId(v) ? String(v) : isAccountId(v) ? v : null;

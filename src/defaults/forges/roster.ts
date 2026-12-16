import { isAccountId, ROSTER_TYPE, type RosterAttestation, type RosterSource } from '../../shared/roster';
import { forgeTransport } from './index';
import { field, immutableId } from './rest';
import type { ForgeOptions, ForgeRepo } from './types';

/** Use registration coordinates and the owner setting, not the checkout's remote or config. */
export async function readForgeRoster(repo: ForgeRepo, source: RosterSource, opts: ForgeOptions = {}): Promise<RosterAttestation> {
  const { api, host } = forgeTransport(repo, opts);
  const owner = repo.path.split('/')[0];
  const project = encodeURIComponent(repo.path);
  const base = `/repos/${repo.path}`;
  const org = source === 'org-members';
  let members: unknown[];
  if (repo.forge === 'gitlab') {
    members = await api.list(org ? `/groups/${encodeURIComponent(owner)}/members` : `/projects/${project}/members/all`);
    if (!org) members = members.filter((user) => {
      const level = field(user, 'access_level');
      if (typeof level !== 'number' || !Number.isSafeInteger(level)) throw new Error('forge returned no project access level');
      return level >= 30;
    });
  } else {
    members = await api.list(org ? `/orgs/${owner}/members` : `${base}/collaborators`, repo.forge === 'gitea' ? 'limit' : 'per_page');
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
  }
  const ids = members.map((user) => {
    const raw = field(user, 'id');
    const id = immutableId(raw) ? String(raw) : raw;
    if (!isAccountId(id)) throw new Error('forge returned no immutable account ID');
    return id;
  });
  return { type: ROSTER_TYPE, value: { host, source, members: [...new Set(ids)].sort() } };
}

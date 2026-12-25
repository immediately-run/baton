import { expect, it, vi } from 'vitest';
import { readForgeRoster, rosterReadFailure } from '../../src/defaults/forges/roster';
import type { ForgeRepo } from '../../src/defaults/forges/types';

const github = { forge: 'github', path: 'example/project', webBase: 'https://github.com/example/project', forge_repo_id: '13' } as const;
const githubMetadata = { id: 13, owner: { id: 7, login: 'example' } };
const env = { GITHUB_TOKEN: 'fixture', GITLAB_TOKEN: 'fixture', GITEA_TOKEN: 'fixture' };

it('S-BTN-181: reads paged effective write access with stable IDs, not account names', async () => {
  const fetchImpl = vi.fn(async (url: unknown) => {
    const page = new URL(String(url)).searchParams.get('page');
    if (!page) return Response.json(githubMetadata);
    return page === '1' ? Response.json([{ id: 8, login: 'renamed', permissions: { push: true } }, { id: 10, login: 'reader', permissions: { push: false } }],
      { headers: { Link: '<https://other.invalid/>; rel="next"' } }) : Response.json([{ id: 21, permissions: { push: true } }]);
  });
  await expect(readForgeRoster(github, 'repo-writers', { fetchImpl, env })).resolves.toEqual({
    type: 'std:roster@1', value: { host: 'github.com', source: 'repo-writers', members: ['21', '8'] },
  });
  expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
    'https://api.github.com/repos/example/project',
    'https://api.github.com/repos/example/project/collaborators?per_page=50&page=1',
    'https://api.github.com/repos/example/project/collaborators?per_page=50&page=2',
    'https://api.github.com/repos/example/project',
  ]);
});

it.each<{ repo: ForgeRepo; prefix: string }>([
  { repo: github, prefix: 'https://api.github.com/orgs/example/members?' },
  { repo: { ...github, forge: 'gitea', webBase: 'https://gitea.example/example/project' }, prefix: 'https://gitea.example/api/v1/orgs/example/members?' },
])('S-BTN-181: org-members uses the registered organisation on $repo.forge', async ({ repo, prefix }) => {
  const fetchImpl = vi.fn(async (url: unknown) => Response.json(String(url).startsWith(prefix) ? [{ id: 42, login: 'no-write' }]
    : String(url).endsWith('/orgs/example') ? { id: 7 } : githubMetadata));
  const r = await readForgeRoster(repo, 'org-members', { fetchImpl, env });
  expect(r.value).toEqual({ host: new URL(repo.webBase).host, source: 'org-members', members: ['42'] });
  expect(String(fetchImpl.mock.calls[2][0]).startsWith(prefix)).toBe(true);
});

const gitlab = { forge: 'gitlab', path: 'example/sub/project', webBase: 'https://gitlab.example/example/sub/project', forge_repo_id: '13' } as const;

function gitlabFixture(parent = { id: 5, full_path: 'example', parent_id: null }) {
  return vi.fn(async (url: unknown) => {
    switch (new URL(String(url)).pathname) {
      case '/api/v4/projects/example%2Fsub%2Fproject':
        return Response.json({ id: 13, namespace: { id: 7, kind: 'group', full_path: 'example/sub' } });
      case '/api/v4/groups/7':
        return Response.json({ id: 7, full_path: 'example/sub', parent_id: 5 });
      case '/api/v4/groups/5':
        return Response.json(parent);
      case '/api/v4/groups/7/members':
        return Response.json([{ id: 42 }]);
      case '/api/v4/groups/5/members':
        return Response.json([{ id: 33 }, { id: 42 }]);
      case '/api/v4/groups/7/members/all':
        return Response.json([{ id: 42 }, { id: 33 }, { id: 91 }]); // Includes an invited-only member.
      case '/api/v4/projects/13/members/all':
        return Response.json([{ id: 42, access_level: 20 }, { id: 33, access_level: 30 }, { id: 91, access_level: 20 }]);
      default: return new Response(null, { status: 404 });
    }
  });
}

it('S-BTN-181: reads GitLab subgroup and ancestor members, not invited-only accounts', async () => {
  const fetchImpl = gitlabFixture();
  expect((await readForgeRoster(gitlab, 'org-members', { env, fetchImpl })).value.members).toEqual(['33', '42']);
  expect((await readForgeRoster(gitlab, 'repo-writers', { env, fetchImpl })).value.members).toEqual(['33']);
});

it('S-BTN-181: refuses a GitLab roster when the parent group does not match the namespace', async () => {
  const fetchImpl = gitlabFixture({ id: 5, full_path: 'other', parent_id: null });
  await expect(readForgeRoster(gitlab, 'org-members', { env, fetchImpl })).rejects.toThrow(/group ancestry/);
});

it('S-BTN-181: refuses a substituted organisation or a path that changes during the read', async () => {
  await expect(readForgeRoster(github, 'org-members', { env, fetchImpl: async (url) =>
    Response.json(String(url).endsWith('/orgs/example') ? { id: 91 } : githubMetadata),
  })).rejects.toThrow(/organisation ID/);
  const fetchImpl = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(githubMetadata))
    .mockResolvedValueOnce(Response.json([{ id: 42, permissions: { push: true } }]))
    .mockResolvedValueOnce(Response.json({ ...githubMetadata, id: 99 }));
  await expect(readForgeRoster(github, 'repo-writers', { env, fetchImpl })).rejects.toThrow(/repository ID differs/);
  await expect(readForgeRoster({ ...github, forge_repo_id: null }, 'repo-writers', { env, fetchImpl })).rejects.toThrow(/no registered/);
  expect(fetchImpl).toHaveBeenCalledTimes(3);
});

it('S-BTN-181: refuses an incomplete permission reading or an unsafe numeric ID', async () => {
  const read = (user: object) => readForgeRoster(github, 'repo-writers', { env, fetchImpl: async (url) =>
    Response.json(String(url).includes('/collaborators?') ? [user] : githubMetadata),
  });
  await expect(read({ id: 8 })).rejects.toThrow(/permission/);
  await expect(read({ id: Number.MAX_SAFE_INTEGER + 2, permissions: { push: true } })).rejects.toThrow(/immutable/);
});

it('S-BTN-181: reports fixed categories without forge error details', () => {
  const err = new Error('sensitive raw data');
  expect(rosterReadFailure(err)).toBe('forge read or membership verification failed');
  expect(rosterReadFailure(Object.assign(err, { status: 403 }))).toBe('forge denied access (check the sync credential)');
  expect(rosterReadFailure(Object.assign(err, { status: 404 }))).toBe('forge resource missing or inaccessible');
  expect(rosterReadFailure(Object.assign(err, { status: 403, limited: true }))).toBe('forge rate limit');
});

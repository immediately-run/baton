import { expect, it, vi } from 'vitest';
import { readForgeRoster } from '../../src/defaults/forges/roster';
import type { ForgeRepo } from '../../src/defaults/forges/types';

const github = { forge: 'github', path: 'example/project', webBase: 'https://github.com/example/project' } as const;
const env = { GITHUB_TOKEN: 'fixture', GITLAB_TOKEN: 'fixture', GITEA_TOKEN: 'fixture' };

it('S-BTN-181: reads paged effective write access with stable IDs, not account names', async () => {
  const fetchImpl = vi.fn(async (url: unknown) => {
    const page = new URL(String(url)).searchParams.get('page');
    return page === '1' ? Response.json([{ id: 8, login: 'renamed', permissions: { push: true } }, { id: 10, login: 'reader', permissions: { push: false } }],
      { headers: { Link: '<https://other.invalid/>; rel="next"' } }) : Response.json([{ id: 21, permissions: { push: true } }]);
  });
  await expect(readForgeRoster(github, 'repo-writers', { fetchImpl, env })).resolves.toEqual({
    type: 'std:roster@1', value: { host: 'github.com', source: 'repo-writers', members: ['21', '8'] },
  });
  expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
    'https://api.github.com/repos/example/project/collaborators?per_page=50&page=1',
    'https://api.github.com/repos/example/project/collaborators?per_page=50&page=2',
  ]);
});

it.each<{ repo: ForgeRepo; prefix: string }>([
  { repo: github, prefix: 'https://api.github.com/orgs/example/members?' },
  { repo: { forge: 'gitlab', path: 'example/sub/project', webBase: 'https://gitlab.example/example/sub/project' }, prefix: 'https://gitlab.example/api/v4/groups/example/members?' },
  { repo: { forge: 'gitea', path: 'example/project', webBase: 'https://gitea.example/example/project' }, prefix: 'https://gitea.example/api/v1/orgs/example/members?' },
])('S-BTN-181: org-members uses the registered organisation on $repo.forge', async ({ repo, prefix }) => {
  const fetchImpl = vi.fn(async (_url: unknown) => Response.json([{ id: 42, login: 'no-write' }]));
  const r = await readForgeRoster(repo, 'org-members', { fetchImpl, env });
  expect(r.value).toEqual({ host: new URL(repo.webBase).host, source: 'org-members', members: ['42'] });
  expect(String(fetchImpl.mock.calls[0][0]).startsWith(prefix)).toBe(true);
});

it('S-BTN-181: refuses an incomplete permission reading or an unsafe numeric ID', async () => {
  await expect(readForgeRoster(github, 'repo-writers', { env, fetchImpl: async () => Response.json([{ id: 8 }]) })).rejects.toThrow(/permission/);
  await expect(readForgeRoster(github, 'org-members', { env, fetchImpl: async () => Response.json([{ id: Number.MAX_SAFE_INTEGER + 2 }]) })).rejects.toThrow(/immutable/);
});

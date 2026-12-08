import { expect, it } from 'vitest';
import { claimItem, Git, register, rows, syncToken, withCore } from '../helpers';

it('S-BTN-397: a seeded repository accepts a claim without a cut-over step', async () => {
  const github = 'immediately-run/seeded';
  const sync_workflow = '.github/workflows/baton-sync.yml';
  await withCore((core) => {
    expect(core.registry.seed({ BATON_REPOSITORIES: JSON.stringify([
      { id: 'seeded', github, default_branch: 'main', sync_workflow },
    ]) })).toEqual(['seeded']);
  });
  const git = new Git(await syncToken({ repository: github, job_workflow_ref: `${github}/${sync_workflow}@refs/heads/main` }));
  git.add('B-1');
  expect((await git.post()).status).toBe(200);
  const { secret } = await register('vm-a', { courses: [{ repository: 'seeded', course: 'roadmap-pr', version: 3 }] });
  const result = await claimItem('vm-a', secret, { ticket_id: 'seeded:B-1' });
  expect(result).toMatchObject({ status: 200 });
  expect(await rows('SELECT ticket_id FROM claims WHERE status = ?', 'active')).toEqual([{ ticket_id: 'seeded:B-1' }]);
});

import { describe, expect, it } from 'vitest';
import { call, clearSyncWant, HOST, keyCall, rows, setAdminKeys } from '../helpers';
import { createFixture, signedNotification } from '../lib/forgeNotifications';
import { makeKey } from '../lib/sshKeys';

const adminPath = '/v1/admin/repositories';

describe(`S-BTN-56 repository notifications (${HOST})`, () => {
  it.each([
    ['gitlab', 'hook-lab', 'gitlab.test'], ['gitea', 'hook-tea', 'gitea.test'], ['github', 'hook-gh', 'github.com'],
  ] as const)('verifies %s, drops repeats and mirror pushes, and wants only the route home', async (forge, repository, host) => {
    const admin = await makeKey('ssh-ed25519', 'admin');
    const owner = await makeKey('ssh-ed25519', 'owner');
    const sync = await makeKey('ssh-ed25519', 'sync');
    await setAdminKeys(admin);
    const path = `test/${repository}`;
    const web_base = `https://${host}/${path}`;
    const registration = { id: repository, forge, github: path, web_base, remote: `${web_base}.git`,
      default_branch: 'main', owner_keys: [owner.publicKey], sync_keys: [{ public_key: sync.publicKey, role: 'sync' }] };
    expect(await keyCall(admin, adminPath, registration)).toMatchObject({ status: 400, json: { message: expect.stringContaining('forge_repo_id') } });
    expect(await keyCall(admin, adminPath, { ...registration, forge_repo_id: '42' })).toMatchObject({ status: 200 });
    const change = (fields: object) => keyCall(admin, adminPath, { id: repository, ...fields });
    expect(await change({ forge_repo_id: '42', mirror_pusher: 'mirror-bot' })).toMatchObject({ status: 200 });
    expect(await change({ mirror_pusher: 'not a login' })).toMatchObject({ status: 400 });
    expect((await keyCall(admin, adminPath)).json.repositories).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: repository, mirror_pusher: 'mirror-bot', forge_repo_id: '42' }),
    ]));

    const notify = async (id: string, pusher: string, secret = `${repository}-test-secret`, projectId = 42, project = 'new/renamed') =>
      call(`/v1/forges/${repository}/notify`, await signedNotification(createFixture(forge, project, projectId, pusher, id), secret));
    const wants = () => rows('SELECT id FROM repositories WHERE sync_wanted_at IS NOT NULL ORDER BY id');
    expect((await notify('bad-signature', 'dev', 'wrong-secret')).status).toBe(401);
    expect((await notify('wrong-project', 'dev', undefined, 99, path)).status).toBe(204);
    expect((await notify('own-push', 'mirror-bot')).status).toBe(204);
    expect(await wants()).toEqual([]);
    expect((await notify('spoofed-email', 'dev')).status).toBe(204);
    expect(await wants()).toEqual([{ id: repository }]);
    await clearSyncWant(repository);
    expect((await notify('spoofed-email', 'dev')).status).toBe(204);
    expect(await wants()).toEqual([]);
    expect(await change({ mirror_pusher: null })).toMatchObject({ status: 200 });
    expect((await notify('unset-mirror', 'mirror-bot')).status).toBe(204);
    expect(await wants()).toEqual([{ id: repository }]);

    if (forge === 'gitea') {
      for (const review of ['approved', 'rejected', 'comment']) {
        await clearSyncWant(repository);
        const f = createFixture('gitea', path, 42, 'dev', `review-${review}`);
        f.headers.set('X-Gitea-Event', `pull_request_${review}`);
        f.headers.set('X-Gitea-Event-Type', `pull_request_review_${review}`);
        expect((await call(`/v1/forges/${repository}/notify`, await signedNotification(f, `${repository}-test-secret`))).status).toBe(204);
        expect(await wants()).toEqual([{ id: repository }]);
      }
    }

    if (forge === 'github') {
      await clearSyncWant(repository);
      expect(await keyCall(owner, `/v1/owner/${repository}/settings`, { code_repos: [
        { path: 'test/code', forge: 'github', host: 'code.test', repo_id: '43', owner_id: '1' },
        { path: 'test/tea-code', forge: 'gitea', host: 'tea.test', repo_id: '44', owner_id: '1' },
        { path: 'test/default-port', host: 'github.com:443', repo_id: '45', owner_id: '1' },
        { path: 'test/other-port', host: 'github.com:8443', repo_id: '46', owner_id: '1' },
      ] }, 'PUT')).toMatchObject({ status: 200 });
      expect((await notify('non-default-port', 'dev', undefined, 46)).status).toBe(204);
      expect(await wants()).toEqual([]);
      expect((await notify('default-port', 'dev', undefined, 45)).status).toBe(204);
      expect(await wants()).toEqual([{ id: repository }]);
      await clearSyncWant(repository);
      const code = createFixture('github', 'test/renamed-code', 43, 'dev', 'same-delivery-id');
      code.headers.set('X-Forwarded-Host', 'code.test');
      expect((await call(`/v1/forges/${repository}/notify`, await signedNotification(code, `${repository}-test-secret`))).status).toBe(204);
      expect(await wants()).toEqual([]);
      expect((await call(`/v1/forges/${repository}/notify`, await signedNotification(code, 'code-test-secret'))).status).toBe(204);
      expect(await wants()).toEqual([{ id: repository }]);
      await clearSyncWant(repository);
      expect((await notify('same-delivery-id', 'dev')).status).toBe(204);
      expect(await wants()).toEqual([{ id: repository }]);
      await clearSyncWant(repository);
      const tea = createFixture('gitea', 'test/tea-code', 44, 'dev');
      expect((await call(`/v1/forges/${repository}/notify`, await signedNotification(tea, 'other-forge-test-secret'))).status).toBe(204);
      expect(await wants()).toEqual([{ id: repository }]);
    }
  });
});

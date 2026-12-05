import { describe, expect, it } from 'vitest';
import { call, clearSyncWant, HOST, keyCall, rows, setAdminKeys, SYNC_REPO_PATH } from '../helpers';
import { createFixture, signedNotification } from '../lib/forgeNotifications';
import { makeKey } from '../lib/sshKeys';

const adminPath = '/v1/admin/repositories';

describe(`S-BTN-56 repository notifications (${HOST})`, () => {
  it.each([
    ['gitlab', 'lab', 'gitlab.test'], ['gitea', 'tea', 'gitea.test'], ['github', 'docs', 'github.com'],
  ] as const)('verifies %s, drops repeats and mirror pushes, and wants only the route home', async (forge, repository, host) => {
    const admin = await makeKey('ssh-ed25519', 'admin');
    const owner = await makeKey('ssh-ed25519', 'owner');
    const sync = await makeKey('ssh-ed25519', 'sync');
    await setAdminKeys(admin);
    const path = forge === 'github' ? SYNC_REPO_PATH : `test/${repository}`;
    if (forge !== 'github') {
      const web_base = `https://${host}/${path}`;
      expect(await keyCall(admin, adminPath, { id: repository, forge, github: path, web_base, remote: `${web_base}.git`,
        default_branch: 'main', owner_keys: [owner.publicKey], sync_keys: [{ public_key: sync.publicKey, role: 'sync' }],
        forge_repo_id: '42', mirror_pusher: 'mirror-bot' })).toMatchObject({ status: 200 });
    }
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
  });
});

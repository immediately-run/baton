// S-BTN-59 (R-BTN-93, R-BTN-102): posting on a plain git server, on both hosts.
import { beforeEach, expect, it } from 'vitest';
import { keyCall, payload, putRunnerGrant, revokeRunnerGrants, rows, setClock, SSH_KEYS, withCore } from '../helpers';

const T0 = Date.parse('2026-10-16T12:00:00Z');
const repo = 'plain';
const key = () => SSH_KEYS['vm-ed'];
const sync = (route: string, body?: unknown, poster = key()) => keyCall(poster, `/v1/sync/${route}?repository=${repo}`, body);
const a = 'a'.repeat(40);
const b = 'b'.repeat(40);

beforeEach(async () => {
  await setClock(T0);
  await withCore((c) => c.registry.registerWithKeys({ id: repo, github: 'server/plain', forge: 'git',
    remote: 'ssh://git@git.example/plain.git', default_branch: 'main' }, 'admin:test', []));
  await putRunnerGrant({ credential_id: key().fingerprint, repository_id: repo, capabilities: [], granted_by: 'admin:test', granted_at: T0 });
});

async function post(sha: string, parent: string | null, force = false, poster = key()) {
  const observation = await sync('observation', {}, poster);
  expect(observation.status).toBe(200);
  return sync('board', payload(sha, parent, { items: [], ready: [] }, { observation: observation.json.observation, force }), poster);
}

it('posts and refreshes the board without a sync key or runner session, and satisfies a sync want', async () => {
  const second = SSH_KEYS['vm-p256'];
  await putRunnerGrant({ credential_id: second.fingerprint, repository_id: repo, capabilities: [], granted_by: 'admin:test', granted_at: T0 });
  expect((await sync('want', {})).status).toBe(200);
  expect(await sync('wanted')).toMatchObject({ status: 200, json: { wanted: true } });
  expect(await post(a, null)).toMatchObject({ status: 200 });
  expect(await post(a, a, false, second)).toMatchObject({ status: 200, json: { unchanged: true } });
  expect(await sync('wanted')).toMatchObject({ status: 200, json: { wanted: false, head_sha: a } });
  expect(await rows('SELECT repository_id, sha, posted_by FROM board_snapshots')).toEqual([{ repository_id: repo, sha: a, posted_by: second.fingerprint }]);
  expect(await rows(`SELECT json_extract(detail_json, '$.posted_by') AS posted_by FROM events WHERE repository_id = ? AND kind = 'snapshot-accepted' ORDER BY seq`, repo))
    .toEqual([{ posted_by: key().fingerprint }, { posted_by: second.fingerprint }]);
});

it('attributes a held post and its later acceptance, and refuses a revoked grant', async () => {
  expect(await post(a, null)).toMatchObject({ status: 200 });
  expect(await post(b, a, true)).toMatchObject({ status: 409, json: { code: 'snapshot-rejected' } });
  expect(await rows('SELECT sha, posted_by FROM held_snapshots WHERE repository_id = ?', repo)).toEqual([{ sha: b, posted_by: key().fingerprint }]);
  await withCore((c) => c.claims.acceptHeld('fixture-owner', { repository: repo, sha: b }));
  expect(await rows(`SELECT actor, json_extract(detail_json, '$.posted_by') AS posted_by FROM events WHERE repository_id = ? AND kind = 'snapshot-accepted' ORDER BY seq DESC LIMIT 1`, repo))
    .toEqual([{ actor: 'owner:fixture-owner', posted_by: key().fingerprint }]);
  await revokeRunnerGrants(key().fingerprint, T0);
  expect(await sync('wanted')).toMatchObject({ status: 403, json: { code: 'forbidden' } });
});

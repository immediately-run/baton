// R3-1264, S-BTN-56: only an authenticated, projected delivery crosses the front.
import { describe, expect, it } from 'vitest';
import { createFixture, seedGitHubCodeRepoIn, signedNotification } from '../lib/forgeNotifications';
import { pickForgeNotification, verifyForgeNotification } from '../../src/core/forgeNotify';
import { MIRROR_EMAIL } from '../../src/core/webhook';
import { seedTicketRow, withCore } from '../helpers';

const forges = ['gitlab', 'gitea', 'github'] as const;
function recording(value: unknown, reads: Set<string>, path = ''): unknown {
  if (value === null || typeof value !== 'object') return value;
  return new Proxy(value, { get(t, k) {
    if (typeof k !== 'string') return Reflect.get(t, k);
    const field = path ? `${path}.${k}` : k;
    reads.add(field);
    return recording(Reflect.get(t, k), reads, field);
  } });
}

const common = ['repository', 'repository.full_name', 'repository.id', 'pusher', 'head_commit', 'head_commit.author', 'head_commit.author.email'];
const fields = {
  gitlab: ['project', 'project.path_with_namespace', 'project.id', 'user_username', 'after', 'commits',
    'commits.length', 'commits.1', 'commits.1.id', 'commits.0', 'commits.0.id', 'commits.0.author', 'commits.0.author.email'],
  gitea: [...common, 'pusher.login'],
  github: [...common, 'pusher.name'],
};

describe.each(forges)('%s notification (S-BTN-56)', (forge) => {
  it('verifies its own credential over the raw request, and refuses missing or wrong credentials', async () => {
    const f = createFixture(forge, 'org/home', 1, 'mirror-bot');
    const entry = { forge, webhook: 'fixture-secret' };
    const request = async (secret?: string) => new Request('https://baton.test/v1/forges/home/notify', await signedNotification(f, secret));
    const { body } = await verifyForgeNotification(await request(entry.webhook), entry);
    expect(new TextDecoder().decode(body)).toBe(JSON.stringify(f.payload));
    for (const secret of [undefined, 'wrong-secret']) {
      await expect(verifyForgeNotification(await request(secret), entry)).rejects.toMatchObject({ code: 'unauthenticated' });
    }
    await expect(verifyForgeNotification(await request(entry.webhook), undefined)).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('reads only trigger fields and does not touch an unaccepted event payload', () => {
    const f = createFixture(forge, 'org/home', 1, 'mirror-bot');
    const reads = new Set<string>();
    const payload = recording(f.payload, reads);
    expect(pickForgeNotification(forge, f.headers, payload)).toEqual({ forge, host: null, delivery: {
      event: 'push', id: 'delivery-1', repository: 'org/home', repository_id: '1', pusher: 'mirror-bot', author_email: MIRROR_EMAIL,
    } });
    expect(reads).toEqual(new Set(fields[forge]));
    reads.clear();
    f.headers.set(f.eventHeader, forge === 'gitlab' ? 'Pipeline Hook' : 'workflow_job');
    expect(pickForgeNotification(forge, f.headers, payload)).toBeNull();
    expect(reads.size).toBe(0);
  });
});

it('does not path-match a home seeded after migration without webhook IDs', async () => {
  await withCore((c) => {
    const f = createFixture('github', c.registry.get('docs')!.github, 1, 'dev');
    c.store.transaction(() => c.webhooks.receiveNotification('docs', pickForgeNotification('github', f.headers, f.payload)!));
    expect(c.syncWants.wanted('docs', 'sync').wanted).toBe(false);
  });
});

it('refuses reused source secrets and deliveries that verify against more than one source', async () => {
  const f = createFixture('gitea', 'org/code', 42, 'dev');
  const entry = { forge: 'gitea', webhook: 'home', webhook_sources: [{ forge: 'gitlab', host: 'code.test', webhook: 'code' }] };
  const init = await signedNotification(f, entry.webhook);
  const headers = new Headers(init.headers);
  headers.set('X-Gitlab-Token', 'code');
  const request = () => new Request('https://baton.test/v1/forges/home/notify', { ...init, headers });
  await expect(verifyForgeNotification(request(), entry)).rejects.toMatchObject({ code: 'unauthenticated' });
  entry.webhook_sources[0].webhook = entry.webhook;
  await expect(verifyForgeNotification(request(), entry)).rejects.toMatchObject({ code: 'forbidden' });
});

it('matches code repositories by forge and id after rename; a same-path mismatch or ticket-only name wants nothing', async () => {
  await seedTicketRow({
    id: 'docs:X-1', repository_id: 'docs', local_id: 'X-1', path: 'p', title: 't', status: 'available',
    node: 'ready', queue: 'ready-autonomous', tags: '[]', requires_clause: 'listed', depends_on: '[]',
    blocked_by: '[]', repos: '["org/ticket-only"]', snapshot_sha: 'a', row_hash: 'h',
  });
  await withCore((c) => {
    seedGitHubCodeRepoIn(c.store, 'docs', 'org/code', 'github.com', '42');
    seedGitHubCodeRepoIn(c.store, 'docs', 'org/other-host', 'other.test', '43');
    const receive = (path: string, id: number, uuid: string) => {
      const f = createFixture('github', path, id, 'dev', uuid);
      c.store.transaction(() => c.webhooks.receiveNotification('docs', pickForgeNotification('github', f.headers, f.payload)!));
    };
    receive('org/code', 99, 'wrong-id');
    receive('org/other-host', 43, 'wrong-host');
    receive('org/ticket-only', 44, 'ticket-only');
    receive('immediately-run/baton', 2, 'other-home');
    expect(c.syncWants.wanted('docs', 'sync').wanted).toBe(false);
    receive('org/renamed-code', 42, 'same-id');
    expect(c.syncWants.wanted('docs', 'sync').wanted).toBe(true);
    expect(c.syncWants.wanted('baton', 'sync').wanted).toBe(false);
  });
});

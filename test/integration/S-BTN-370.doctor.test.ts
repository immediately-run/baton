import { describe, expect, it } from 'vitest';
import { apiKeyCall, makeApiKey, rows, setAdminKeys, syncCall } from '../helpers';

const runnerPath = '/v1/runner/doctor?repository=';

describe('S-BTN-370 preflight reads', () => {
  it('uses the arena grant without a heartbeat and keeps roles distinct', async () => {
    const admin = await makeApiKey('admin');
    const owner = await makeApiKey('owner');
    const runner = await makeApiKey('runner');
    await setAdminKeys(admin.line);
    expect(await apiKeyCall(admin.key, '/v1/admin/repositories', { id: 'ops', github: 'immediately-run/ops', default_branch: 'main',
      sync_workflow: '.github/workflows/baton-sync.yml', owner_keys: [owner.line] })).toMatchObject({ status: 200 });
    expect((await apiKeyCall(owner.key, '/v1/owner/ops/grants', { public_key: runner.line, hostname: 'vm-ops', capabilities: ['agent-venue'] })).status).toBe(200);
    expect(await apiKeyCall(runner.key, runnerPath + 'ops')).toEqual({ status: 200, json: { hostname: 'vm-ops', capabilities: ['authentication', 'create-pr', 'drivable-browser', 'llm-call'] } });
    expect((await apiKeyCall(runner.key, runnerPath + 'docs')).status).toBe(403);
    expect((await apiKeyCall(owner.key, runnerPath + 'ops')).status).toBeGreaterThanOrEqual(400);
    expect(await rows('SELECT id FROM runners')).toEqual([]);
    expect(await apiKeyCall(owner.key, '/v1/owner/ops/doctor')).toEqual({ status: 200, json: { sync_age_s: null, broken_floors: [], webhook: 'github-app' } });
    expect((await apiKeyCall(admin.key, '/v1/owner/ops/doctor')).status).toBe(403);
    const diagnostics = await apiKeyCall(admin.key, '/v1/admin/doctor');
    expect(diagnostics.status).toBe(200);
    expect(diagnostics.json).toMatchObject({ settings: { BATON_ORIGIN: true }, owners: expect.arrayContaining([{ repository_id: 'ops', fingerprint: owner.fingerprint }]) });
    expect((await apiKeyCall(owner.key, '/v1/admin/doctor')).status).toBe(403);
    expect((await syncCall('/v1/sync/doctor')).status).toBe(200);
  });
});

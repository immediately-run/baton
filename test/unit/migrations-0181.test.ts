// S-BTN-56: only homes carried across the notification migration can match by path.
import { env, runInDurableObject } from 'cloudflare:test';
import { expect, it } from 'vitest';
import type { Baton } from '../../src/cloudflare/baton';
import { pickForgeNotification } from '../../src/core/forgeNotify';
import { createFixture, seedPreNotificationHome } from '../lib/forgeNotifications';
import { rewindResourceRetirement } from '../lib/migrationRewind';

it('retains path matching for a previously registered home', async () => {
  const stub = env.BATON.get(env.BATON.idFromName('migrations-0181'));
  await runInDurableObject(stub, (o: Baton, state: DurableObjectState) => {
    const sql = state.storage.sql;
    rewindResourceRetirement(sql);
    seedPreNotificationHome(sql);
    o.core.migrate();

    const notify = (path: string, id: string) => {
      const f = createFixture('github', path, 42, 'dev', id);
      o.core.store.transaction(() => o.core.webhooks.receiveNotification('legacy', pickForgeNotification('github', f.headers, f.payload)!));
    };
    notify('org/other', 'wrong-path');
    expect(o.core.syncWants.wanted('legacy', 'sync').wanted).toBe(false);
    notify('ORG/legacy', 'legacy-path');
    expect(o.core.syncWants.wanted('legacy', 'sync').wanted).toBe(true);
  });
});

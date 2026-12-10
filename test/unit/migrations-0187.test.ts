// S-BTN-33: upgrading preserves the strings that the posted and owner gates match.
import { env, runInDurableObject } from 'cloudflare:test';
import { expect, it } from 'vitest';
import type { Baton } from '../../src/cloudflare/baton';
import { seedPreRunnerLabels } from '../lib/migrationRewind';

it('backfills runner labels after hardware enrollment without reclassifying legacy leases', async () => {
  const stub = env.BATON.get(env.BATON.idFromName('migrations-0187'));
  await runInDurableObject(stub, (o: Baton, state: DurableObjectState) => {
    const sql = state.storage.sql;
    seedPreRunnerLabels(sql);
    o.core.migrate();
    expect(sql.exec('SELECT tag FROM runner_labels WHERE runner_id = 7 ORDER BY tag').toArray())
      .toEqual(['family:a', 'kind:vm', 'model:provider/example:free'].map((tag) => ({ tag })));
    expect(sql.exec('SELECT tag FROM runner_labels WHERE runner_id = 8').toArray()).toEqual([]);
    expect(sql.exec('SELECT kind FROM runners WHERE id = 8').one()).toEqual({ kind: 'legacy' });
    expect(sql.exec("SELECT name FROM pragma_table_info('claim_legs') WHERE name IN ('bars', 'bars_judged', 'started_observation')").toArray()).toEqual([]);
    expect(sql.exec("SELECT name FROM pragma_table_info('repositories') WHERE name = 'required_bars'").toArray()).toEqual([]);
  });
});

// S-BTN-5: upgrade the arena retry setting without rewriting decisions in history.
import { expect, it } from 'vitest';
import { Git, withCore } from '../helpers';
import { seedLegacyArenaRetry } from '../lib/migrationRewind';

it('migrates a legacy retry list to the first, second/first ratio and largest wait', async () => {
  expect((await new Git().add('A').post()).status).toBe(200);
  await withCore((c) => {
    seedLegacyArenaRetry(c.store, 'docs', {
      backoff_ms: [60_000, 180_000, 240_000, 300_000], max_failed: 5,
    });
    c.migrate();
    expect(c.admin.retry('docs')).toEqual({ backoff: { first_s: 60, factor: 3, cap_s: 300 }, max_failed: 5 });
    c.migrate();
    expect(c.admin.retry('docs')?.backoff).toEqual({ first_s: 60, factor: 3, cap_s: 300 });
  });
});

import { expect, it } from 'vitest';
import { standardBoardProjection } from '../../src/defaults/board-projection';

it('S-BTN-382 counts each recovered run once per file, including runs outside the recent list', () => {
  const now = 10 * 86_400_000;
  const files = [{ file: 'a.test.js', seconds: 1 }, { file: 'a.test.js', seconds: 2 }];
  const rows = Array.from({ length: 22 }, (_, i) => ({
    ticket_id: 'home:B-497', run: 22 - i, recorded_at: now - i, value: { host: 'runner-a', files },
  }));
  const projection = standardBoardProjection(now, (filter) => {
    expect(filter).toEqual({ leg: 'run-tests', name: 'host-flaky', schema: 'std:host-flaky@1', since: now - 7 * 86_400_000 });
    return { rows: [{ ...rows[0], value: null }, ...rows], truncated: true };
  });
  expect(projection.host_flaky).toMatchObject({
    counts: [{ file: 'a.test.js', runs: 22 }], recent: rows.slice(0, 20), truncated: true,
  });
});

// S-BTN-398 an autonomous leg's join is view (B-459; BATON_SPEC §7.1 R-BTN-195, §8.3 R-BTN-113):
// a join minted for a running leg its course declares `autonomous` carries `mode: view`, which
// Spotter enforces whatever the person's role; the same leg undeclared is `steer`. Runs on both
// hosts.
import { describe, expect, it } from 'vitest';
import { mint, readJoin, report, runningLeg, servedKeys } from '../lib/legJoin';
import { rows } from '../helpers';

const AT = Date.parse('2026-12-07T12:00:00Z');

describe('S-BTN-398 an autonomous leg’s join is view', () => {
  it('mints view on an autonomous leg', async () => {
    const { f, runner, claim } = await runningLeg(AT, { autonomous: true });
    await report(runner);
    const res = await mint(f.cookie, claim);
    expect([res.status, res.json.mode]).toEqual([200, 'view']);
    expect((await readJoin(res.json.join, await servedKeys())).mode).toBe('view');
    expect(await rows('SELECT mode FROM leg_joins WHERE claim_id = ?', claim)).toEqual([{ mode: 'view' }]);
  });

  it('mints steer on the same leg undeclared', async () => {
    const { f, runner, claim } = await runningLeg(AT);
    await report(runner);
    const res = await mint(f.cookie, claim);
    expect([res.status, res.json.mode]).toEqual([200, 'steer']);
    expect((await readJoin(res.json.join, await servedKeys())).mode).toBe('steer');
  });
});

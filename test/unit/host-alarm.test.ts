// host-alarm.test.ts — the Cloudflare test host never fires a real alarm: tests set fixed clocks, and
// an alarm armed at a date that has passed would run between, or inside, a test's own calls.
import { expect, it } from 'vitest';
import { armedAt, setClock, tick, withCore } from '../helpers';

it('a clock set in the past arms an alarm that does not run by itself', async () => {
  const T0 = Date.parse('2026-01-01T00:00:00Z');
  await setClock(T0);
  await tick();
  let fired = 0;
  await withCore((c) => {
    const real = c.alarm.bind(c);
    c.alarm = () => { fired += 1; return real(); };
  });
  await withCore((c) => c.armBy(T0 + 1));
  await new Promise((done) => setTimeout(done, 1_000));
  expect(fired).toBe(0);
  // The core still reads back what it armed.
  expect(await armedAt()).toBe(T0 + 1);
});

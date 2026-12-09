// B-241 — a board post whose tickets did not move reads their rows once and writes none
// (BATON_SPEC §4.3 R-BTN-11's refresh, §2e R-BTN-70's stations, R-BTN-75–78's blocks, R-BTN-63's
// bars judgement). The sync re-posts every live ticket on every push and every refresh; Baton
// read each ticket's station, next legs, bars, course, decisions and answers one query
// at a time — about 14 statements per ticket even when nothing changed (2,563 statements for 4
// writes on a 180-ticket board; production passed Cloudflare's 5,000,000 rows_read/day on
// 2026-11-14). The repository's rows are now read once per post, so the statements a refresh
// runs no longer grow with its tickets, a refresh that moves nothing writes no ticket's row,
// and the leg runs it judges are read through `claim_legs_unjudged` (0055). The sync scenarios
// (S-BTN-40, -44, -45, -46, -47, -67, -188 and the rest) keep what a post does.
import { describe, it, expect, beforeEach } from 'vitest';
import { Git, HOST, cutover, placed, rows, setClock, withCore, seedClaimLeg } from '../helpers';

const T0 = Date.parse('2026-11-15T12:00:00Z');

type Captured = { sql: string; params: unknown[]; cursor: { rowsRead?: number; rowsWritten?: number } };

/** Run `fn` and return every statement the core ran meanwhile, with its cursor. */
async function captured(fn: () => Promise<{ status: number }>): Promise<Captured[]> {
  const log: Captured[] = [];
  await withCore((c) => {
    const s = c.store as unknown as { exec: (q: string, ...p: unknown[]) => unknown; __b241?: (q: string, ...p: unknown[]) => unknown };
    s.__b241 ??= s.exec;
    const orig = s.__b241;
    s.exec = (q: string, ...p: unknown[]) => {
      const cursor = orig.call(s, q, ...p) as Captured['cursor'];
      log.push({ sql: q, params: p, cursor });
      return cursor;
    };
  });
  try {
    expect((await fn()).status).toBe(200);
    return log;
  } finally {
    await withCore((c) => {
      const s = c.store as unknown as { exec: unknown; __b241?: unknown };
      if (s.__b241) s.exec = s.__b241;
    });
  }
}

/** The fewest statements of three unchanged refreshes: an alarm workerd runs meanwhile (the test
 *  clock is behind the real one) adds its own statements to the capture, never takes any away. */
async function quiet(git: Git): Promise<Captured[]> {
  let best: Captured[] | null = null;
  for (let i = 0; i < 3; i++) {
    const log = await captured(() => git.refresh());
    if (!best || log.length < best.length) best = log;
  }
  return best!;
}

/** A board of `n` tickets at stations of every shape: queued and waiting legs, bars, a
 *  decision, a ticket further along its path. */
function board(n: number) {
  const git = new Git();
  for (let i = 1; i <= n; i++) {
    const id = `T-${i}`;
    if (i % 4 === 0) git.add(id, {}, placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']], { bars: { review: ['model:a'] } }));
    else if (i % 4 === 1) git.add(id, {}, placed('filed', [], [['implement', 'waiting', 'findings']]));
    else if (i % 4 === 2) git.add(id, {}, placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
    else git.add(id, {}, placed('filed', [], [['implement', 'ready']], { decisions: [{ id: `D-${i}`, asks: 'owner', url: 'https://github.com/immediately-run/docs/pull/7' }] }));
  }
  return git;
}

/** The tables a post writes per ticket. */
const PER_TICKET = /\b(INSERT INTO|UPDATE|DELETE FROM) (tickets|ticket_stations|ticket_next_legs|ticket_bars|ticket_decisions|ticket_requires|ticket_blocks)\b/;

async function refreshOf(n: number) {
  const git = board(n);
  expect((await git.post()).status).toBe(200);
  await cutover();
  expect((await git.refresh()).status).toBe(200); // the first refresh after the head settles what the post queued
  return quiet(git);
}

beforeEach(async () => {
  await setClock(T0);
});

describe('B-241 a board post reads its tickets once and skips the unchanged', { timeout: 120_000 }, () => {
  it("an unchanged refresh writes no ticket's rows", async () => {
    const log = await refreshOf(24);
    const writes = log.filter((l) => PER_TICKET.test(l.sql) && (l.cursor.rowsWritten ?? 1) > 0);
    expect(writes.map((w) => w.sql.replace(/\s+/g, ' ').slice(0, 120))).toEqual([]);
  });

  it('runs the same statements for 12 tickets as for 48 — none per unchanged ticket', async () => {
    const git = board(12);
    expect((await git.post()).status).toBe(200);
    await cutover();
    expect((await git.refresh()).status).toBe(200);
    const small = await quiet(git);
    const more = board(48);
    for (const [id, t] of more.tickets) if (!git.tickets.has(id)) git.add(id, {}, more.stations[id]).tickets.set(id, t);
    expect((await git.post()).status).toBe(200);
    expect((await git.refresh()).status).toBe(200);
    const large = await quiet(git);
    expect(large.length).toBe(small.length);
    expect(large.length).toBeLessThanOrEqual(80);
  });

  it.runIf(HOST === 'cloudflare')("an unchanged refresh's rows_read is a few rows per ticket", async () => {
    const log = await refreshOf(48);
    const read = log.reduce((s, l) => s + (l.cursor.rowsRead ?? 0), 0);
    // Measured: about 17 rows a ticket, under 1,000 for these 48 — each repository-wide read
    // costs one or two rows a ticket; before B-241 a refresh also ran some fourteen statements a
    // ticket (on the 180-ticket board of the measurement, 4,293 rows over 3,165 statements).
    expect(read).toBeLessThanOrEqual(1000);
  });
});

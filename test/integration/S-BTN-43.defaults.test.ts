// S-BTN-43 a repository with no course code (BATON_SPEC §15 S-BTN-43, §4.2 R-BTN-74; R3-1249):
// a fresh repository with a `tickets/` wiki of five items (one `depends_on` another, one
// `done`, one with an unknown frontmatter field, one file without `id`) runs `baton repo init` and
// its sync with no `.baton/tickets.mjs` or `sync.mjs`; a PR opens for one ticket, the run-tests
// gate stands green before each review round (B-110), checks pass, a review requests changes, a
// fix is pushed, a review approves, the PR merges and the item is marked `done`; then
// `baton repo init --eject tickets` and an edit to the copy. Must hold: four
// tickets on the `create-pr` course (the file without `id` is none, the `done` one closed); the
// dependent ticket is not ready until its dependency is done; the ticket moves
// filed → pr-open (run-tests ready, then review waiting on ci, then ready) → reviewed (fix
// ready) → fixed (review waits for CI) → reviewed (run-tests, then merge) → merged; after
// the eject the edited source's tickets are posted; Baton's
// src/core/ gains no line (the boundary test asserts the defaults' exemption and core's
// non-import); a second run where the PR is authored and reviewed by one identity, with
// `<!-- baton:verdict … -->` comment-only reviews, moves the same way; a red check makes
// `review` ready once the gate stands green. B-110 round 1: a gate marker counts only as the
// evidence Baton recorded for a claim's run-tests leg (one it has no record of leaves the gate
// open), and three failed rounds post `review-rounds-3`, which the owner answers through Baton —
// `round` granting one review run, the fourth round asking `review-rounds-4`, `owner` parking
// it. Node only: it writes a real repository and runs git.
import { boardCapture } from '../lib/boardCapture';
import { keepLegacyPrPlacement, keepLegacyTicketClosure } from '../lib/legacy-pr-course';
import { GitRepo } from '../lib/gitRepo';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { call as hostCall } from '#host';

const proposed = boardCapture(hostCall);
import { initMain, parseSyncArgs, syncMain } from '../../src/defaults/cli';
// No --pin: the CLI pins its own commit, the one its courses' sources name (B-33).
const init = async (root: string, ...argv: string[]) => {
  const result = await initMain(argv, { root, log: () => {} });
  // This fixture exercises legacy source closure, including a non-archived `done` file.
  if (result === 0) keepLegacyTicketClosure(root);
  return result;
};
import type { PrFact } from '../../src/defaults/course-pr';
import { postedTicketWaits, type IndexedDependencyInput } from '../../src/core/ticketWaits';
import type { BranchCommit } from '../../src/defaults/pr-markers';
import { ORIGIN, cutover, keyCall, register, restorePreUnrankedIn, rows, setAdminKeys, setClock, syncToken, seedClaim, seedClaimLeg, seedPosition, placed, withCore } from '../helpers';
import { makeKey } from '../lib/sshKeys';
import { dibberWords } from '../../src/defaults/dibber';

const T0 = Date.parse('2026-10-16T12:00:00Z');

/** The fixture repository: a git tree with a tickets/ wiki, no course code of its own. */
class DefaultsBoard extends GitRepo {
  facts: PrFact[] = [];
  constructor() {
    super('baton-43-');
    mkdirSync(join(this.dir, 'tickets'), { recursive: true });
    this.write('tickets/first.md', '---\nid: T-1\ntitle: First\ntier: routine\nmystery: unknown-field\n---\n');
    this.write('tickets/second.md', '---\nid: T-2\ntitle: Second\ndepends_on: [T-1]\n---\n');
    // T-3 depends on an archived done item, which the source reads from tickets/archive/.
    this.write('tickets/third.md', '---\nid: T-3\ntitle: Third\ndepends_on: [T-0]\n---\n');
    mkdirSync(join(this.dir, 'tickets', 'archive'), { recursive: true });
    this.write('tickets/archive/zero.md', '---\nid: T-0\nstatus: done\n---\n');
    this.write('tickets/done.md', '---\nid: T-9\nstatus: done\n---\n');
    this.write('tickets/noid.md', '---\ntitle: no id here\n---\n');
    this.write('tickets/notes.txt', 'not markdown\n');
  }

  commit(message = 'wiki'): string { return super.commit(message); }
  /** One sync: recorded facts, the harness's sync credential, the local host's transport. */
  logs: string[] = [];
  async sync(...extra: string[]): Promise<void> {
    const facts = join(this.dir, '.baton', 'facts.json');
    writeFileSync(facts, JSON.stringify(this.facts));
    const token = await syncToken();
    const args = parseSyncArgs(['--root', this.dir, '--url', ORIGIN, '--facts', facts, ...extra], {});
    await syncMain({ ...args, auth: () => ({ Authorization: `Bearer ${token}` }), transport: proposed.transport, log: (line) => this.logs.push(line) });
  }
}

let repo: DefaultsBoard;
beforeEach(async () => {
  await setClock(T0);
  repo = new DefaultsBoard();
  gateRunner = null;
});
afterEach(() => repo.dispose());

type StationRow = { station: string; next_leg: string | null };
type NextRow = { leg: string; state: string; waiting_on: string | null };
const stationOf = (id: string): Promise<StationRow[]> => rows('SELECT station, next_leg FROM ticket_stations WHERE ticket_id = ?', `docs:${id}`);
const nextOf = (id: string): Promise<NextRow[]> => rows('SELECT leg, state, waiting_on FROM ticket_next_legs WHERE ticket_id = ? ORDER BY leg', `docs:${id}`);
const recommendable = (id: string) => rows('SELECT 1 FROM ready_ticket_source WHERE ticket_id = ?', `docs:${id}`);

/** One run-tests gate run (B-110): its marker on the branch, and the claim whose run-tests leg
 *  Baton recorded with that marker as its evidence — the only way a marker counts (round 1,
 *  finding 3: a marker in git is a record, never the authority). */
interface Gate { at: number; tests: 'green' | 'red'; nonce: string; sha: string; base: string }
function gate(ago: number, tests: 'green' | 'red' = 'green'): Gate {
  return { at: T0 - ago, tests, nonce: `g${ago}`, sha: `9${(T0 - ago).toString(16).padStart(39, '0')}`, base: repo.sha() };
}
const contentSha = (at: number) => `c${at.toString(16).padStart(39, '0')}`;
/** The PR branch's commits as the adapter records them: a content commit at each push, and each
 *  gate's marker — an empty-tree commit — on the newest content commit before it. */
function branch(pushes: number[], gates: Gate[]): BranchCommit[] {
  const events = [...pushes.map((at) => ({ at, gate: null as Gate | null })), ...gates.map((g) => ({ at: g.at, gate: g }))].sort((x, y) => x.at - y.at);
  const out: BranchCommit[] = [];
  let content: string | null = null;
  for (const e of events) {
    const parent = out.at(-1)?.sha ?? null;
    if (!e.gate) {
      content = contentSha(e.at);
      out.push({ sha: content, at: e.at, parent, empty: false, message: 'work' });
    } else {
      out.push({ sha: e.gate.sha, at: e.at, parent, empty: true, message: `baton: tests ${e.gate.tests} for T-1\n\nBaton-Tests: ${e.gate.tests}\nBaton-Tested: ${parent}\nBaton-Tested-Base: ${e.gate.base}\nBaton-Claim: ${e.gate.nonce}` });
    }
  }
  return out;
}
/** One fact in the shape R-BTN-96's adapter records. */
function fact(number: number, state: PrFact['state'], checks: (string | null)[], reviews: PrFact['reviews'], pushedAt?: number, gates: Gate[] = [], pushes?: number[]): PrFact {
  const at = pushedAt ?? reviews.at(-1)?.submittedAt ?? T0;
  const content = pushes ?? [at];
  const commits = branch(content, gates);
  return { number, head: `claude/T-1-${number}`, state, pushedAt: at, pushes: commits.map((c) => c.at), checks, reviews, commits };
}
function rev(author: string, state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED', ago: number, body = ''): PrFact['reviews'][number] {
  return { author, state, submittedAt: T0 - ago, body, url: `https://github.com/org/docs/pull/7#issuecomment-${T0 - ago}` };
}
let gateRunner: number | null = null;
/** Baton's record of each gate's run: a finished claim on T-1 whose run-tests leg passed the
 *  marker's sha as its evidence (what a runner's advance records, R-BTN-63). */
const recorded = (...gates: Gate[]) => recordedAt('pr-open', ...gates);
async function recordedAt(station: string, ...gates: Gate[]): Promise<void> {
  gateRunner ??= (await register('vm-a')).id;
  for (const g of gates) {
    if ((await rows('SELECT 1 FROM claims WHERE request_id = ?', `gate:${g.nonce}`)).length) continue;
    await seedClaim({
      ticket_id: 'docs:T-1', runner_id: gateRunner, request_id: `gate:${g.nonce}`, nonce: g.nonce, snapshot_sha: '',
      claimed_at: 0, status: 'released', ended_at: 1, end_reason: 'released:requested',
    });
    const [{ id }] = await rows<{ id: number }>('SELECT id FROM claims WHERE request_id = ?', `gate:${g.nonce}`);
    await seedClaimLeg({
      claim_id: id, seq: 1, leg: 'run-tests', from_station: station, to_station: station, started_at: 0,
      started_observation: 0, finished_at: g.at, evidence: g.sha,
    });
  }
}

async function recordedReviews(...reviews: PrFact['reviews']): Promise<void> {
  gateRunner ??= (await register('vm-a')).id;
  for (const review of reviews) {
    const request_id = `review:${review.url}`;
    await seedClaim({ ticket_id: 'docs:T-1', runner_id: gateRunner, request_id, nonce: request_id, snapshot_sha: '',
      claimed_at: 0, status: 'released', ended_at: review.submittedAt, end_reason: 'released:requested' });
    const [{ id }] = await rows<{ id: number }>('SELECT id FROM claims WHERE request_id = ?', request_id);
    await seedClaimLeg({ claim_id: id, seq: 1, leg: 'review', from_station: 'fixed', to_station: 'reviewed', started_at: 0,
      started_observation: 0, finished_at: review.submittedAt, evidence: review.url });
  }
}

describe('S-BTN-43 a repository with no course code', () => {
  it('S-BTN-72 / S-BTN-241: translates both Markdown wait origins without collapsing their scopes', async () => {
    await init(repo.dir, '--own');
    execFileSync('git', ['-C', repo.dir, 'remote', 'add', 'origin', 'https://github.com/immediately-run/docs.git']);
    const config = JSON.parse(readFileSync(join(repo.dir, '.baton/baton.json'), 'utf8'));
    repo.write('.baton/baton.json', JSON.stringify({ ...config, repos: { docs: 'immediately-run/docs' } }));
    repo.write('tickets/A-1.mdx', '---\nid: A-1\ndepends_on: [A-2]\nwaits_for: [docs:A-2]\n---\n');
    repo.write('tickets/A-2.mdx', '---\nid: A-2\n---\n');
    repo.commit();
    await repo.sync();
    const [row] = await rows<{ depends_at: string }>('SELECT depends_at FROM tickets WHERE id = ?', 'docs:A-1');
    const causes = postedTicketWaits('docs', 'A-1', JSON.parse(row.depends_at) as IndexedDependencyInput[]);
    expect(causes.map(({ waiting, target, predicate, originHint }) => ({ waiting, target, predicate, originHint }))).toEqual([
      { waiting: { ticket: 'docs:A-1', phases: ['claim', 'advance'], scope: { kind: 'leg', leg: 'implement' } }, target: { kind: 'ticket', id: 'docs:A-2', declaredId: 'A-2' }, predicate: { done: true }, originHint: 'depends_on' },
      { waiting: { ticket: 'docs:A-1', phases: ['claim', 'advance'], scope: { kind: 'all' } }, target: { kind: 'ticket', id: 'docs:A-2', declaredId: 'docs:A-2' }, predicate: { done: true }, originHint: 'waits_for' },
    ]);
    expect(await rows("SELECT leg, ref FROM ticket_blocks WHERE ticket_id = ? AND kind = 'ticket' ORDER BY leg", 'docs:A-1')).toEqual([
      { leg: '', ref: 'docs:A-2@done' }, { leg: 'implement', ref: 'docs:A-2@done' },
    ]);
  });

  it('S-BTN-426: only committed removal of the Baton status coordinator disables closure', async () => {
    expect(await initMain(['--own'], { root: repo.dir, log: () => {} })).toBe(0);
    repo.commit();
    await repo.sync();
    await cutover();
    const mode = () => rows('SELECT baton_closure FROM board_head WHERE repository_id = ?', 'docs');
    expect(await mode()).toEqual([{ baton_closure: 1 }]);

    const config = '.dibber/config.json';
    const original = readFileSync(join(repo.dir, config), 'utf8');
    rmSync(join(repo.dir, config));
    await repo.sync();
    expect(await mode()).toEqual([{ baton_closure: 1 }]);

    repo.write(config, original);
    keepLegacyTicketClosure(repo.dir);
    repo.commit();
    repo.write(config, original);
    await repo.sync();
    expect(await mode()).toEqual([{ baton_closure: 0 }]);
    repo.facts = [{ ...fact(7, 'merged', ['success'], []), mergeSha: repo.sha() }];
    await repo.sync();
    expect(await rows('SELECT leg, reached FROM ticket_history WHERE ticket_id = ? AND kind = ?', 'docs:T-1', 'fact-arrival'))
      .toContainEqual({ leg: 'merged-by-hand', reached: 'merged' });
    expect(await stationOf('T-1')).toEqual([{ station: 'merged', next_leg: null }]);
    expect(await rows('SELECT closed_as FROM closed_tickets WHERE ticket_id = ?', 'docs:T-1')).toEqual([]);
  });

  it('S-BTN-426: coordinated sync preserves an ejected source prerequisite on a later leg', async () => {
    const setup = { root: repo.dir, log: () => {} };
    expect(await initMain(['--own'], setup)).toBe(0);
    expect(await initMain(['--eject', 'tickets'], setup)).toBe(0);
    const ejected = readFileSync(join(repo.dir, '.baton', 'tickets.mjs'), 'utf8');
    repo.write('.baton/tickets.mjs', ejected.replace(
      'return observeMarkdownNeeds(stampMarkdownVersions(ctx.root, ticketsMarkdown(files, ctx.settings), ctx.settings.items));',
      `const out = await observeMarkdownNeeds(stampMarkdownVersions(ctx.root, ticketsMarkdown(files, ctx.settings), ctx.settings.items));
      return { ...out, tickets: out.tickets.map(t => t.id === 'T-2'
        ? { ...t, depends_at: [{ ticket: 'T-1', at: ['merged'], leg: 'review' }] } : t) };`,
    ));
    repo.commit();
    await repo.sync();
    expect(await rows('SELECT baton_closure FROM board_head WHERE repository_id = ?', 'docs'), repo.logs.join('\n')).toEqual([{ baton_closure: 1 }]);
    expect(await rows('SELECT leg, on_ticket, why FROM ticket_dependents WHERE ticket_id = ?', 'docs:T-2'))
      .toEqual(expect.arrayContaining([{ leg: 'review', on_ticket: 'docs:T-1', why: 'not-at' }]));
    const [row] = await rows<{ depends_at: string }>('SELECT depends_at FROM tickets WHERE id = ?', 'docs:T-2');
    expect(postedTicketWaits('docs', 'T-2', JSON.parse(row.depends_at) as IndexedDependencyInput[])).toContainEqual(
      expect.objectContaining({ originHint: undefined, predicate: { at: ['merged'] } }),
    );
  });
  it('Baton’s Markdown override posts whole-ticket waits without rewriting depends_on', async () => {
    await init(repo.dir, '--own');
    repo.write('.baton/tickets.mjs', readFileSync('.baton/tickets.mjs', 'utf8'));
    repo.write('tickets/A-1.mdx', '---\nid: A-1\nwaits_for: [A-2]\n---\n');
    repo.write('tickets/A-2.mdx', '---\nid: A-2\n---\n');
    repo.write('tickets/A-3.mdx', '---\nid: A-3\ndepends_on: [A-2]\n---\n');
    repo.commit();
    await repo.sync();
    const blocks = () => rows("SELECT leg, ref FROM ticket_blocks WHERE ticket_id = ? AND kind = 'ticket'", 'docs:A-1');
    expect(await blocks()).toEqual([{ leg: '', ref: 'docs:A-2@done' }]);
    expect(await recommendable('A-1')).toHaveLength(0);
    expect(await rows("SELECT depends_on, depends_at FROM tickets WHERE id = 'docs:A-3'"))
      .toEqual([{ depends_on: '["A-2"]', depends_at: '[]' }]);

    repo.write('tickets/A-2.mdx', '---\nid: A-2\nstatus: done\n---\n');
    repo.commit();
    await repo.sync();
    expect(await blocks()).toEqual([]);
    expect(await recommendable('A-1')).toHaveLength(1);
  });

  it('names unranked open tickets, updates one advisory condition and closes it when ranked', async () => {
    await init(repo.dir, '--own');
    for (let i = 10; i < 61; i++) repo.write(`tickets/extra-${i}.md`, `---\nid: T-${i}\n---\n`);
    repo.commit();
    await repo.sync();
    const list = async () => (await rows<{ id: number; outcome: string; unranked_json: string }>(
      "SELECT id, outcome, unranked_json FROM conditions WHERE repository_id = 'docs' AND type = 'baton.unranked'",
    )).map(({ unranked_json, ...r }) => ({ ...r, detail: JSON.parse(unranked_json) }));
    const first = await list();
    expect(first).toEqual([{ id: expect.any(Number), outcome: 'open', detail: { count: 54, ids: expect.arrayContaining(['T-1']) } }]);
    expect(first[0].detail.ids).toHaveLength(50);
    const warnings = repo.logs.filter((line) => line.includes('baton.unranked:'));
    expect(warnings).toHaveLength(54);
    expect(warnings).toContain('baton.unranked: T-1 (tickets/first.md) has no order');
    expect(await recommendable('T-1')).not.toEqual([]);

    repo.write('tickets/first.md', '---\nid: T-1\norder: 0\n---\n');
    repo.commit();
    await repo.sync();
    expect(await list()).toEqual([{ id: first[0].id, outcome: 'open', detail: { count: 53, ids: expect.not.arrayContaining(['T-1']) } }]);
    repo.write('tickets/second.md', '---\nid: T-2\norder: 2\n---\n');
    repo.write('tickets/third.md', '---\nid: T-3\norder: 3\n---\n');
    for (let i = 10; i < 61; i++) repo.write(`tickets/extra-${i}.md`, `---\nid: T-${i}\norder: ${i}\n---\n`);
    repo.commit();
    await repo.sync();
    expect(await list()).toEqual([expect.objectContaining({ id: first[0].id, outcome: 'closed' })]);
  });

  it('reconciles an identical Markdown reading after upgrading a stored fingerprint', async () => {
    await init(repo.dir, '--own');
    repo.commit();
    await repo.sync();
    expect(await rows('SELECT digest FROM sync_fingerprints WHERE repository_id = ?', 'docs')).toHaveLength(1);
    await withCore((c) => {
      restorePreUnrankedIn(c.store);
      c.migrate();
    });
    expect(await rows('SELECT digest FROM sync_fingerprints WHERE repository_id = ?', 'docs')).toEqual([]);
    await repo.sync();
    expect(await rows("SELECT unranked_json FROM conditions WHERE type = 'baton.unranked' AND outcome = 'open'"))
      .toEqual([{ unranked_json: JSON.stringify({ count: 3, ids: ['T-1', 'T-2', 'T-3'] }) }]);
  });

  it('round-trips Dibber orders through both readers and reports missing orders with the repository reader', async () => {
    await init(repo.dir, '--own');
    // Dibber 0.5 and later read a file with an id and no status as no ticket (R-DIB-1), so the
    // parent the filings name carries one (B-512 moved the pin to 0.6.0).
    repo.write('tickets/first.md', '---\nid: T-1\nstatus: available\norder: 0.00000001\n---\n');
    repo.write('tickets/third.md', '---\nid: T-3\nstatus: available\norder: 3\n---\n');
    const cli = join(process.cwd(), 'cli', 'baton.mjs');
    const inherited = execFileSync(process.execPath, [cli, 'tickets', 'filing-order', 'T-1'], { cwd: repo.dir, encoding: 'utf8' }).trim();
    expect(inherited).toBe('1e-8');
    const [command, ...args] = dibberWords({}, {});
    const file = (id: string, order: string) => execFileSync(command, [...args, 'new', '--root', repo.dir, '--id', id,
      '--parent', 'T-1', '--title', id, '--order', order, '--mdx'], {
      env: { ...process.env, npm_config_ignore_scripts: 'true' }, timeout: 60_000,
    });
    // Filing a checked pair uses the drafts' distinct orders, not the request's order.
    const instructions = readFileSync('.baton/courses/standard-spec-to-tickets/legs/file.md', 'utf8');
    expect(instructions).toContain('the draft\'s order');
    expect(instructions).not.toContain('filing-order');
    file('B-10', inherited);
    file('B-11', '17');
    expect(readFileSync(join(repo.dir, 'tickets/B-10.mdx'), 'utf8')).toContain('order: 1e-8');
    repo.commit();
    await repo.sync();
    const ranks = () => rows("SELECT local_id, rank FROM tickets WHERE local_id IN ('B-10', 'B-11') ORDER BY local_id");
    const expected = [{ local_id: 'B-10', rank: 0 }, { local_id: 'B-11', rank: 17 }];
    expect(await ranks()).toEqual(expected);

    repo.write('.baton/tickets.mjs', readFileSync('.baton/tickets.mjs', 'utf8'));
    // The repository reader's layout intentionally reads only MDX in these directories.
    repo.write('tickets/unranked.mdx', '---\nid: B-12\n---\n');
    repo.commit();
    await repo.sync();
    expect(await ranks()).toEqual(expected);
    expect(await rows('SELECT source_kind, source_versions FROM board_head WHERE repository_id = ?', 'docs'))
      .toEqual([{ source_kind: 'custom', source_versions: 'pinned' }]);
    expect(repo.logs).toContain('baton.unranked: B-12 (tickets/unranked.mdx) has no order');
    expect(await rows("SELECT unranked_json FROM conditions WHERE type = 'baton.unranked' AND outcome = 'open'"))
      .toEqual([{ unranked_json: JSON.stringify({ count: 1, ids: ['B-12'] }) }]);
    repo.write('tickets/unranked.mdx', '---\nid: B-12\norder: 22\n---\n');
    repo.commit();
    await repo.sync();
    expect(await rows("SELECT outcome FROM conditions WHERE type = 'baton.unranked'")).toEqual([{ outcome: 'closed' }]);
  }, 90_000);

  it('init then sync: four tickets on the pr course, the dependent not ready, the timeline to merged', async () => {
    expect(await init(repo.dir, '--own')).toBe(0);
    keepLegacyPrPlacement(repo.dir);
    repo.commit();
    await repo.sync();
    // Four tickets from five items — the no-id file (and the .txt) are none; the done one is
    // closed as done; the one with an unknown field (T-1) is a ticket like the rest.
    expect(await rows('SELECT id, course_id FROM tickets ORDER BY id')).toEqual([
      { id: 'docs:T-1', course_id: 'create-pr' },
      { id: 'docs:T-2', course_id: 'create-pr' },
      { id: 'docs:T-3', course_id: 'create-pr' },
    ]);
    expect(await rows('SELECT ticket_id, closed_as FROM closed_tickets ORDER BY ticket_id')).toEqual([{ ticket_id: 'docs:T-0', closed_as: 'done' }, { ticket_id: 'docs:T-9', closed_as: 'done' }]);
    // The archived done dependency counts: T-3's implement is ready.
    expect((await nextOf('T-3'))[0]).toMatchObject({ leg: 'implement', state: 'ready' });
    // The dependent ticket is not ready until its dependency is done.
    expect((await stationOf('T-2'))[0]).toMatchObject({ station: 'filed', next_leg: 'implement' });
    expect(await recommendable('T-2')).toHaveLength(0);
    expect(await rows("SELECT leg, ref FROM ticket_blocks WHERE ticket_id = ? AND kind = 'ticket'", 'docs:T-2'))
      .toEqual([{ leg: 'implement', ref: 'docs:T-1@done' }]);

    // A PR opens for T-1: the run-tests gate comes before every review round (B-110), so with
    // no marker on the head the gate is ready — not review, whatever the checks say.
    repo.facts = [fact(7, 'open', [null], [], T0 - 200)];
    await repo.sync();
    expect(proposed.station('T-1')).toMatchObject({ station: 'pr-open', next_leg: 'run-tests' });
    expect(proposed.next('T-1')[0]).toMatchObject({ leg: 'run-tests', state: 'ready', waiting_on: null });
    // A marker on the branch that Baton has no record of is no gate (round 1, finding 3): a
    // pusher wrote it, not a claim's run-tests leg — the gate stays open.
    const first = gate(190);
    repo.facts = [fact(7, 'open', [null], [], T0 - 200, [first])];
    await repo.sync();
    expect(proposed.station('T-1')).toMatchObject({ station: 'pr-open', next_leg: 'run-tests' });
    // The gate stands green on the head — the marker a claim's advance recorded as its evidence:
    // review queues, ci-waited while the head's checks run, then ready.
    await recorded(first);
    await repo.sync();
    expect(proposed.station('T-1')).toMatchObject({ station: 'pr-open', next_leg: 'review' });
    expect(proposed.next('T-1')[0]).toMatchObject({ state: 'waiting', waiting_on: 'ci' });
    repo.facts = [fact(7, 'open', ['success'], [], T0 - 200, [first])];
    await repo.sync();
    expect(proposed.station('T-1')).toMatchObject({ station: 'pr-open', next_leg: 'review' });
    expect(proposed.next('T-1')[0]).toMatchObject({ state: 'ready', waiting_on: null });

    // A fix goes straight to review; approval then queues the pre-merge gate.
    const changes = [rev('r1', 'CHANGES_REQUESTED', 100)];
    await recordedReviews(...changes);
    repo.facts = [fact(7, 'open', ['success'], changes, T0 - 200, [first])];
    await repo.sync();
    expect(proposed.station('T-1')).toMatchObject({ station: 'reviewed', next_leg: 'fix' });
    repo.facts = [fact(7, 'open', [null], changes, T0 - 50, [first], [T0 - 200, T0 - 50])];
    await repo.sync();
    expect(proposed.station('T-1')).toMatchObject({ station: 'fixed', next_leg: 'review' });
    expect(proposed.next('T-1')[0]).toMatchObject({ leg: 'review', state: 'waiting', waiting_on: 'ci' });
    repo.facts = [fact(7, 'open', ['success'], changes, T0 - 50, [first], [T0 - 200, T0 - 50])];
    // Independently model the completed implement, review and fix before testing the live wait.
    await seedPosition('docs:T-1', placed('fixed', [['implement', 'pr-open'], ['run-tests', 'pr-open'], ['review', 'reviewed'], ['fix', 'fixed']], [['review', 'ready']]));
    // S-BTN-72: a new wait gates a later leg without changing its station.
    expect(await recommendable('T-1')).toHaveLength(1);
    repo.write('tickets/first.md', '---\nid: T-1\ntitle: First\nwaits_for: [T-3]\n---\n');
    repo.commit();
    await repo.sync();
    expect((await stationOf('T-1'))[0]).toMatchObject({ station: 'fixed', next_leg: 'review' });
    expect(await rows("SELECT leg, ref FROM ticket_blocks WHERE ticket_id = ? AND kind = 'ticket'", 'docs:T-1'))
      .toEqual([{ leg: '', ref: 'docs:T-3@done' }]);
    expect(await recommendable('T-1')).toHaveLength(0);
    repo.write('tickets/third.md', '---\nid: T-3\nstatus: done\n---\n');
    repo.commit();
    await repo.sync();
    expect(await recommendable('T-1')).toHaveLength(1);
    expect(proposed.next('T-1')[0]).toMatchObject({ leg: 'review', state: 'ready' });
    const approved = [...changes, rev('r1', 'APPROVED', 10)];
    await recordedReviews(approved[1]);
    repo.facts = [fact(7, 'open', ['success'], approved, T0 - 50, [first], [T0 - 200, T0 - 50])];
    await repo.sync();
    expect(proposed.station('T-1')).toMatchObject({ station: 'reviewed', next_leg: 'run-tests' });
    const second = gate(5);
    await recordedAt('reviewed', second);
    repo.facts = [fact(7, 'open', ['success'], approved, T0 - 50, [first, second], [T0 - 200, T0 - 50])];
    await repo.sync();
    expect(proposed.station('T-1')).toMatchObject({ station: 'reviewed', next_leg: 'merge' });
    expect(proposed.next('T-1')[0]).toMatchObject({ leg: 'merge', state: 'ready' });
    repo.facts = [fact(7, 'merged', ['success'], approved, T0 - 50, [first, second], [T0 - 200, T0 - 50])];
    await repo.sync();
    expect(proposed.station('T-1')).toMatchObject({ station: 'merged' });

    // The item is marked done; the dependent ticket's implement turns ready.
    repo.write('tickets/first.md', '---\nid: T-1\ntitle: First\nstatus: done\n---\n');
    repo.commit();
    await repo.sync();
    expect((await stationOf('T-2'))[0]).toMatchObject({ station: 'filed', next_leg: 'implement' });
    expect((await nextOf('T-2'))[0]).toMatchObject({ state: 'ready', waiting_on: null });
    expect(await recommendable('T-2')).toHaveLength(1);
  }, 60_000);

  it('--eject tickets, then an edit to the copy: the edited source’s tickets are posted', async () => {
    await init(repo.dir, '--own');
    keepLegacyPrPlacement(repo.dir);
    repo.commit();
    await repo.sync();
    expect(await rows('SELECT count(*) AS n FROM tickets')).toEqual([{ n: 3 }]);
    await init(repo.dir, '--eject', 'tickets');
    const ejected = readFileSync(join(repo.dir, '.baton', 'tickets.mjs'), 'utf8');
    repo.write('.baton/tickets.mjs', ejected.replace(
      'return observeMarkdownNeeds(stampMarkdownVersions(ctx.root, ticketsMarkdown(files, ctx.settings), ctx.settings.items));',
      "const out = await observeMarkdownNeeds(stampMarkdownVersions(ctx.root, ticketsMarkdown(files, ctx.settings), ctx.settings.items));\n    return { tickets: out.tickets.map((t) => (t.id === 'T-2' ? { ...t, title: 'EDITED BY HAND' } : t)), closed: out.closed };",
    ));
    repo.commit();
    await repo.sync();
    expect(await rows('SELECT id, title FROM tickets WHERE id = ?', 'docs:T-2')).toEqual([{ id: 'docs:T-2', title: 'EDITED BY HAND' }]);
  }, 60_000);

  it('one identity, comment-only verdict reviews, moves the same way; a red check makes review ready once the gate stands green', async () => {
    await init(repo.dir, '--own');
    keepLegacyPrPlacement(repo.dir);
    repo.commit();
    // The same identity authors and reviews; GitHub refuses self-approval, so the verdict is
    // the marker line a comment-only review opens with. A finished red CI check does not hold review.
    repo.commit();
    await repo.sync();
    await recorded(gate(190));
    await recordedReviews(rev('me', 'COMMENTED', 100));
    repo.facts = [fact(7, 'open', ['failure'], [rev('me', 'COMMENTED', 100, '<!-- baton:verdict changes --> one thing')], T0 - 200, [gate(190)])];
    await repo.sync();
    expect(proposed.station('T-1')).toMatchObject({ station: 'reviewed', next_leg: 'fix' });
    await recordedReviews(rev('me', 'COMMENTED', 10));
    repo.facts = [fact(7, 'open', ['failure'], [rev('me', 'COMMENTED', 100, '<!-- baton:verdict changes --> one thing'), rev('me', 'COMMENTED', 10, '<!-- baton:verdict approve -->')], T0 - 50, [gate(190)], [T0 - 200, T0 - 50])];
    await repo.sync();
    expect(proposed.station('T-1')).toMatchObject({ station: 'reviewed', next_leg: 'run-tests' });
    // The red check made review ready all along — the review reads it and asks for a fix.
    expect(proposed.next('T-1')[0]).toMatchObject({ leg: 'run-tests', state: 'ready' });
  }, 60_000);

  it.each(['reviewed with push', 'reviewed without push', 'fixed'] as const)('spent rounds at %s ask once, and the owner grants one review (B-419)', async (route) => {
    await init(repo.dir, '--own');
    keepLegacyPrPlacement(repo.dir);
    repo.commit();
    await repo.sync();
    // The owner of docs, who answers through Baton's owner route — never a line in git (the
    // owner, 2026-11-03, "Through Baton, not git").
    const admin = await makeKey('ssh-ed25519', 'admin');
    const owner = await makeKey('ssh-ed25519', 'docs-owner');
    await setAdminKeys(admin);
    expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
    const resolve = (decision: string, answer: string) => keyCall(owner, '/v1/owner/docs/tickets/T-1/resolve', { decision, answer });
    const station = route === 'fixed' ? 'fixed' : 'reviewed';
    // Three reviews on the same head spend three rounds. In the fixed case a push lands
    // after the third verdict; the gate must run on it once before we ask.
    const rounds = (n: number): PrFact['reviews'] => Array.from({ length: n }, (_, i) => rev(`r${i + 1}`, 'CHANGES_REQUESTED', 200 - i * 60));
    const pushes = [T0 - 250];
    const gates = [gate(240)];
    await recorded(...gates);
    await recordedReviews(...rounds(3));
    const at = (reviews: PrFact['reviews'], state: PrFact['state'] = 'open') => { repo.facts = [fact(7, state, ['success'], reviews, pushes.at(-1), gates, pushes)]; };
    const reviewedPath: [string, string][] = [['implement', 'pr-open'], ['run-tests', 'pr-open'], ['review', 'reviewed'], ['review', 'reviewed'], ['review', 'reviewed']];
    const fixedPath: [string, string][] = [...reviewedPath, ['fix', 'fixed']];
    const position = (at: string, path: [string, string][], next: string | null) =>
      seedPosition('docs:T-1', placed(at, path, next ? [[next, 'ready']] : []));
    if (station === 'fixed') pushes.push(T0 - 70);
    at(rounds(3));
    await position(station, station === 'fixed' ? fixedPath : reviewedPath, 'adjudicate');
    await repo.sync();
    // The third round's blockers are the owner's: adjudicate waits on them, and the decision
    // the sync posts carries the question and its answers to Needs you (§14). No agent
    // reproduces anything. A trailer or a comment line on the branch would answer nothing.
    expect((await stationOf('T-1'))[0]).toMatchObject({ station, next_leg: 'adjudicate' });
    expect(await nextOf('T-1')).toEqual([{ leg: 'adjudicate', state: 'waiting', waiting_on: 'owner' }]);
    await repo.sync();
    expect(await recommendable('T-1')).toHaveLength(0);
    expect(await rows('SELECT decision_id, leg, asks, question, options_json, source FROM ticket_decisions WHERE ticket_id = ?', 'docs:T-1')).toEqual([{
      decision_id: 'review-rounds-3', leg: 'adjudicate', asks: 'owner', question: '3 failed reviews — manual review or start a 4th round?',
      options_json: JSON.stringify([{ id: 'merge' }, { id: 'owner' }, { id: 'round', grants: { leg: 'review', runs: 1 } }]), source: 'sync',
    }]);
    // The owner answers `round` through Baton: the answer itself grants exactly one more review
    // run, and the next sync — reading the answer with its observation — offers that round.
    await setClock(T0 + 1);
    expect((await resolve('review-rounds-3', 'round')).status).toBe(200);
    expect(await rows(`SELECT runs_json FROM ticket_overrides WHERE ticket_id = 'docs:T-1'`)).toEqual([{ runs_json: '{"review":1}' }]);
    await repo.sync();
    if (station === 'reviewed') {
      expect(proposed.next('T-1')).toEqual([{ leg: 'fix', state: 'ready', waiting_on: null }]);
      if (route === 'reviewed with push') pushes.push(T0 + 2);
      else {
        await seedClaim({ ticket_id: 'docs:T-1', runner_id: gateRunner!, request_id: 'no-push-fix', nonce: 'no-push-fix', snapshot_sha: '',
          claimed_at: T0 + 1, status: 'released', ended_at: T0 + 2, end_reason: 'released:requested' });
        const [{ id }] = await rows<{ id: number }>('SELECT id FROM claims WHERE request_id = ?', 'no-push-fix');
        await seedClaimLeg({ claim_id: id, seq: 1, leg: 'fix', from_station: 'reviewed', to_station: 'fixed', started_at: T0 + 1,
          started_observation: 0, finished_at: T0 + 2, evidence: gates[0].sha });
      }
      at(rounds(3));
      await position('fixed', fixedPath, 'review');
      await repo.sync();
      expect((await stationOf('T-1'))[0]).toMatchObject({ station: 'fixed' });
    }
    expect(proposed.next('T-1')).toEqual([{ leg: 'review', state: 'ready', waiting_on: null }]);
    expect(await rows('SELECT count(*) AS n FROM ticket_decisions WHERE ticket_id = ?', 'docs:T-1')).toEqual([{ n: 0 }]);
    // The fourth round asks for changes again: back to the owner, asked
    // anew, who this time takes it over by hand — `owner` parks it, merge waiting on them.
    const four = [...rounds(3), rev('r1', 'CHANGES_REQUESTED', -4)];
    await setClock(T0 + 5);
    await recordedReviews(four[3]);
    at(four);
    const fourthPath: [string, string][] = [...fixedPath, ['review', 'reviewed']];
    await position('reviewed', fourthPath, 'adjudicate');
    await repo.sync();
    expect(await nextOf('T-1')).toEqual([{ leg: 'adjudicate', state: 'waiting', waiting_on: 'owner' }]);
    expect((await rows<{ decision_id: string }>('SELECT decision_id FROM ticket_decisions WHERE ticket_id = ?', 'docs:T-1')).map((d) => d.decision_id)).toEqual(['review-rounds-4']);
    expect((await resolve('review-rounds-4', 'owner')).status).toBe(200);
    await position('adjudicated', [...fourthPath, ['adjudicate', 'adjudicated']], 'merge');
    await repo.sync();
    expect((await stationOf('T-1'))[0]).toMatchObject({ station: 'adjudicated', next_leg: 'merge' });
    expect(await nextOf('T-1')).toEqual([{ leg: 'merge', state: 'waiting', waiting_on: 'owner' }]);
    at(four, 'merged');
    await repo.sync();
    expect(proposed.station('T-1')).toMatchObject({ station: 'merged' });
    expect((await stationOf('T-1'))[0]).toMatchObject({ station: 'adjudicated' });
  }, 60_000);
});

// G-BTN-69's refusals: each fails the sync before anything is posted, naming what to fix.
describe('S-BTN-43 the sync refuses, posting nothing', () => {
  const posted = async () => (await rows('SELECT count(*) AS n FROM tickets'))[0];
  // A refused run already holds its observation number; the next run is `sync-busy` until the
  // number is 10 minutes old (R-BTN-62), so each retry here moves the clock past that.
  let minutes = 0;
  const later = () => setClock(T0 + (minutes += 11) * 60_000);

  it('a course with no sync.mjs that is not a standard course, a ticket on an unlisted course, a bad stations return, no baton.json', async () => {
    mkdirSync(join(repo.dir, '.baton')); // the harness keeps its recorded facts there
    await expect(repo.sync()).rejects.toThrow('has no .baton/baton.json — run `baton repo init` first');
    await init(repo.dir, '--own');
    keepLegacyPrPlacement(repo.dir);
    const settingsFile = join(repo.dir, '.baton', 'baton.json');
    const settings = JSON.parse(readFileSync(settingsFile, 'utf8'));

    // A ticket on a course baton.json does not list.
    repo.write('tickets/stray.md', '---\nid: S-1\ncourse: epic\n---\n');
    repo.commit();
    await later();
    await expect(repo.sync()).rejects.toThrow('ticket S-1 is on course epic, which .baton/baton.json\'s courses do not list');
    expect(await posted()).toEqual({ n: 0 });

    // A listed course that is not a standard one, with a course file but no sync.mjs.
    mkdirSync(join(repo.dir, '.baton', 'courses', 'epic'), { recursive: true });
    writeFileSync(join(repo.dir, '.baton', 'courses', 'epic', 'course.json'), readFileSync(join(repo.dir, '.baton', 'courses', 'create-pr', 'course.json')));
    writeFileSync(settingsFile, JSON.stringify({ ...settings, courses: [...settings.courses, { id: 'epic', version: 1 }] }));
    repo.commit();
    await later();
    await expect(repo.sync()).rejects.toThrow('course epic has no sync.mjs and is not a standard course');
    expect(await posted()).toEqual({ n: 0 });

    // A station function returning a bare map instead of {stations, markers, course_data}.
    writeFileSync(join(repo.dir, '.baton', 'courses', 'epic', 'sync.mjs'), "export default { stations: () => ({ 'S-1': { station: 'filed' } }) };\n");
    repo.commit();
    await later();
    await expect(repo.sync()).rejects.toThrow('.baton/courses/epic/sync.mjs: stations(ctx) must return {stations, markers, course_data}');
    expect(await posted()).toEqual({ n: 0 });
  }, 60_000);

  it('a checkout behind the head posts nothing: a slow run for an older push never moves the board back', async () => {
    await init(repo.dir, '--own');
    keepLegacyPrPlacement(repo.dir);
    const older = repo.commit();
    repo.write('tickets/fourth.md', '---\nid: T-4\ntitle: Fourth\n---\n');
    repo.commit();
    await repo.sync();
    expect(await posted()).toEqual({ n: 4 });
    execFileSync('git', ['-C', repo.dir, 'checkout', '-q', '--detach', older], { stdio: 'ignore' });
    await repo.sync();
    // The older reading (no T-4) was not posted: the head and its four tickets stand.
    expect(await posted()).toEqual({ n: 4 });
  }, 60_000);
});

describe('S-BTN-43 --latest, as the workflow runs it', () => {
  it('after its number the run fetches the newest main and posts that board, not the older checkout it started on', async () => {
    await init(repo.dir, '--own');
    keepLegacyPrPlacement(repo.dir);
    repo.commit();
    // A bare origin, and a second clone that pushes one commit the local checkout lacks.
    const bare = mkdtempSync(join(tmpdir(), 'baton-s43-origin-'));
    const other = mkdtempSync(join(tmpdir(), 'baton-s43-other-'));
    try {
      execFileSync('git', ['clone', '-q', '--bare', repo.dir, bare], { stdio: 'ignore' });
      execFileSync('git', ['-C', repo.dir, 'remote', 'add', 'origin', bare], { stdio: 'ignore' });
      execFileSync('git', ['clone', '-q', bare, other], { stdio: 'ignore' });
      writeFileSync(join(other, 'tickets', 'fifth.md'), '---\nid: T-5\ntitle: Fifth\nwaits_for: [T-1]\n---\n');
      for (const a of [['add', '-A'], ['-c', 'user.email=o@t', '-c', 'user.name=o', 'commit', '-qm', 'T-5'], ['push', '-q', 'origin', 'HEAD:main']]) execFileSync('git', ['-C', other, ...a], { stdio: 'ignore' });
      const newest = execFileSync('git', ['-C', other, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
      await repo.sync('--latest', 'main');
      expect(await rows('SELECT id, depends_at FROM tickets WHERE id = ?', 'docs:T-5')).toEqual([
        { id: 'docs:T-5', depends_at: JSON.stringify([{ ticket: 'T-1', done: true, originHint: 'waits_for' }]) },
      ]);
      // The checkout now sits at the newest main, detached: the commit it posted.
      expect(execFileSync('git', ['-C', repo.dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()).toBe(newest);
    } finally {
      rmSync(bare, { recursive: true, force: true });
      rmSync(other, { recursive: true, force: true });
    }
  }, 60_000);
});

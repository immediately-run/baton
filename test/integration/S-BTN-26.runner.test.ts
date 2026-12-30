// S-BTN-26's runner half (BATON_SPEC §15, §6.13 R-BTN-72, §6.2; B-103): one runner, one checkout
// declaring two courses, serves either. Must hold: with no `--workflow` the runner declares both
// courses in its heartbeat (`courses: [{repository, course, version}, …]`, rule 9 per course);
// it is offered and CLAIMS a leg of either course — two consecutive claims, one per course, the
// second after the first's ticket has moved on; each claim's course is the answer's `course_id`,
// loaded from that claim's snapshot (so each course's own leg script runs); and `--workflow <id>`
// narrows the declaration to that one course alone. Node only: it runs git and spawns the legs'
// child processes (the S-BTN-41 pattern), so it sits in `NODE_ONLY` beside S-BTN-41; the
// registry half of the scenario stays on both hosts in S-BTN-26.two-repositories.test.ts.
import { runnerApi, testRunner } from '../lib/runnerRig';
import { GitRepo } from '../lib/gitRepo';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Runner } from '../../src/runner/runner';
import type { BatonApi } from '../../src/runner/api';
import { declareCourses, servedCourses } from '../../src/runner/main';
import { builtIn } from '../../src/defaults/courses';
import { stubBytes } from '../../src/defaults/stubs';
import { capabilitiesOf } from '../../src/shared/vocabulary.mjs';
import { namesASecret } from '../../src/runner/mask';
import { course, cutover, placed, rows, setClock, syncCall, ticket } from '../helpers';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';
import chore from '../fixtures/courses/chore/course.json';

const T0 = Date.parse('2026-10-20T12:00:00Z');

/** One leg script: the body given; `close` commits its closing record and returns the commit (the
 *  position is in git before it is reported, R-BTN-83). Each line it writes lands in the home's
 *  `.baton/evidence.jsonl` — which course's script ran, and for which claim. */
const legFile = (run: string): string => `import { appendFileSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const f = (ctx) => [ctx.checkout, '.baton', 'evidence.jsonl'].join('/');
const out = (ctx, o) => { const was = existsSync(f(ctx)) ? readFileSync(f(ctx), 'utf8') : ''; writeFileSync(f(ctx), was + JSON.stringify(o) + '\\n'); };
const git = (ctx, ...a) => execFileSync('git', ['-C', ctx.checkout, ...a], { encoding: 'utf8' }).trim();
export async function run(ctx) {
${run}
}
export async function close(ctx, result) {
  appendFileSync([ctx.checkout, '.baton', 'closes.jsonl'].join('/'), JSON.stringify({ leg: ctx.leg, ...(result && result.reached ? { reached: result.reached } : {}), claim: ctx.claim.nonce }) + '\\n');
  git(ctx, 'add', '.baton/closes.jsonl');
  git(ctx, 'commit', '--allow-empty', '--no-gpg-sign', '-m', 'baton:close ' + ctx.leg);
  return git(ctx, 'rev-parse', 'HEAD');
}
`;

/** The home checkout: a real git repository carrying two courses — the board's `roadmap-pr` and
 *  `chore` — each with its own leg scripts, and a `.baton/baton.json` declaring both (B-103). */
class TwoCourseHome extends GitRepo {
  head: string | null = null;
  constructor() {
    super('baton-26-');
    this.git('remote', 'add', 'origin', this.dir);
    this.write('.baton/courses/roadmap-pr/course.json', `${JSON.stringify(roadmapPr, null, 2)}\n`);
    this.write('.baton/courses/chore/course.json', `${JSON.stringify(chore, null, 2)}\n`);
    this.write('.baton/baton.json', `${JSON.stringify({ courses: [{ id: 'roadmap-pr', version: 3 }, { id: 'chore', version: 3 }] }, null, 2)}\n`);
  }

  /** A leg of one course: `run` is the body, and the leg is written under ITS course directory —
   *  each course has its own legs/ file, so a claim served by the wrong course fails to run it
   *  at all, which is a sharper signal than a name in the evidence. */
  leg(course: string, name: string, run: string): void {
    this.write(`.baton/courses/${course}/legs/${name}.mjs`, legFile(`out(ctx, { course: '${course}', leg: '${name}', ticket: ctx.ticket.id, run: ctx.run });
${run}`));
  }

  commit(): string {
    return super.commit('courses', ['.baton']);
  }
  /** Post the board: the home's head, its two-course registry, and the tickets given. */
  async post(tickets: unknown[], stations: Record<string, unknown>): Promise<void> {
    const sha = this.sha();
    const res = await syncCall('/v1/sync/board', {
      registry: [course(3, 3, { id: 'roadmap-pr', course: roadmapPr as unknown as Record<string, unknown> }),
        course(3, 3, { id: 'chore', course: chore as unknown as Record<string, unknown> })],
      sha, parent_sha: this.head, tickets, closed: [], stations,
    });
    if (res.status !== 200) throw new Error(`board post: ${res.status} ${await res.text()}`);
    this.head = sha;
  }
  evidence(): { course: string; leg: string; ticket: string; run: number }[] {
    const file = join(this.dir, '.baton', 'evidence.jsonl');
    return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { course: string; leg: string; ticket: string; run: number }) : [];
  }
}

let home: TwoCourseHome;
let n = 0;
const runners: Runner[] = [];

/** A runner against this test's Baton, heartbeating as credential vm-a, serving `courses`. */
function makeRunner(courses: { course: string; version: number }[], over: Record<string, unknown> = {}): Runner {
  const api = runnerApi();
  const runner = testRunner({
    api, home: home.dir,     // B-86: vm-a's grant expands `agent-venue` to the capabilities whose roles it carries, so the
    // declaration is what the grant allows (the legs here require nothing; the grant is realistic).
    capabilities: [...capabilitiesOf(['agent-venue'])],
    session: `s26-${++n}`, courses, stateFile: join(tmpdir(), `baton-s26-${process.pid}-${n}.json`),
    beatEvery: 60_000,     ...over,
  });
  runners.push(runner);
  return runner;
}

beforeEach(async () => {
  await setClock(T0);
  home = new TwoCourseHome();
  await cutover();
});

afterEach(() => {
  for (const r of runners.splice(0)) r.stop();
  if (home) home.dispose();
});

describe('S-BTN-26 the runner half (B-103): one runner, one checkout, two courses', () => {
  /** Two tickets of one repository, one per course: `roadmap-pr` and `chore` both at `filed`/`open`. */
  const TWO = [ticket('R3-9001', { course_id: 'roadmap-pr' }), ticket('C-1', { course_id: 'chore', path: 'content/chore/C-1.mdx' })];
  const STATIONS = { 'R3-9001': placed('filed', [], [['implement', 'ready']]), 'C-1': placed('open', [], [['do', 'ready']]) };

  it('declares both courses and claims a leg of either, loading each claim’s course from its snapshot', async () => {
    home.leg('roadmap-pr', 'implement', `return { suspend: true, reached: 'pr-open' };`);
    home.leg('chore', 'do', `return { suspend: true, reached: 'done-once' };`);
    home.commit();
    await home.post(TWO, STATIONS);
    // The declaration the home makes, and what the runner serves without `--workflow`: both, in
    // the home's order, at their named versions.
    expect(declareCourses(home.dir)).toEqual([{ course: 'roadmap-pr', version: 3 }, { course: 'chore', version: 3 }]);
    const served = servedCourses(home.dir);
    expect(served).toEqual([{ course: 'roadmap-pr', version: 3 }, { course: 'chore', version: 3 }]);

    // What the heartbeat declares: the runner's own calls, recorded as S-BTN-41's `recording` does.
    const runner = makeRunner(served);
    const sent: { repository: string; course: string; version: number }[][] = [];
    const api = (runner as unknown as { o: { api: BatonApi } }).o.api;
    const beat = api.heartbeat;
    api.heartbeat = async (body: Record<string, unknown>) => {
      sent.push((body.courses ?? []) as { repository: string; course: string; version: number }[]);
      return await beat.call(api, body);
    };
    // The first claim: either course, the server's choice. Both tickets are ready and docs is
    // cut over, so the recommendation's first pick is what the runner takes.
    const first = await runner.runOnce();
    expect(first).not.toBeNull();
    // The first beat of the attempt carried both courses (rule 9, per course).
    expect(sent[0]).toEqual([
      { repository: 'docs', course: 'roadmap-pr', version: 3 },
      { repository: 'docs', course: 'chore', version: 3 }]);
    // The claim named its ticket's course; the server stored exactly that on the claim.
    const [firstClaim] = await rows<{ ticket_id: string; course_id: string }>('SELECT ticket_id, course_id FROM claims ORDER BY id');
    expect(firstClaim.course_id).toBe(first!.ticket === 'docs:R3-9001' ? 'roadmap-pr' : 'chore');
    // ...and the leg that ran was that course's own script: `implement` for roadmap-pr's ticket,
    // `do` for chore's — the load followed `course_id`, never a guess from the snapshot.
    const ran = home.evidence();
    expect(ran).toEqual([{ course: firstClaim.course_id, leg: firstClaim.course_id === 'roadmap-pr' ? 'implement' : 'do',
      ticket: firstClaim.course_id === 'roadmap-pr' ? 'docs:R3-9001' : 'docs:C-1', run: 1 }]);

    // The second claim: the other course. The first ticket suspended at its station; the second
    // is still ready, so this one claim is the other's leg — one runner, two consecutive claims.
    const second = await runner.runOnce();
    expect(second).not.toBeNull();
    const claims = await rows<{ ticket_id: string; course_id: string }>('SELECT ticket_id, course_id FROM claims ORDER BY id');
    expect(claims.map((c) => c.ticket_id).sort()).toEqual(['docs:C-1', 'docs:R3-9001']);
    expect(claims.map((c) => c.course_id).sort()).toEqual(['chore', 'roadmap-pr']);
    expect(second!.ticket).not.toBe(first!.ticket);
    // The second leg's script is the second course's, from its own claim's snapshot.
    const other = claims.find((c) => c.ticket_id === second!.ticket)!;
    expect(home.evidence().at(-1)).toMatchObject({ course: other.course_id, ticket: other.ticket_id,
      leg: other.course_id === 'roadmap-pr' ? 'implement' : 'do' });
    // Both claims ran under one runner process (one session), one leg each: one claim per runner.
    expect(await rows(`SELECT COUNT(DISTINCT runner_id) AS n FROM claims`)).toEqual([{ n: 1 }]);
    expect(await rows(`SELECT COUNT(*) AS n FROM claim_legs WHERE finished_at IS NOT NULL`)).toEqual([{ n: 2 }]);
  }, 60_000);

  it('a claim answer naming no course is refused loudly with several declared, never guessed (B-103)', async () => {
    home.leg('roadmap-pr', 'implement', `return { suspend: true, reached: 'pr-open' };`);
    home.leg('chore', 'do', `return { suspend: true, reached: 'done-once' };`);
    home.commit();
    await home.post(TWO, STATIONS);
    const runner = makeRunner(servedCourses(home.dir));
    // The answer loses its `course_id`, as a pre-B-103 server's did: with two courses declared
    // the runner must not choose one from the snapshot's list.
    const api = (runner as unknown as { o: { api: BatonApi } }).o.api;
    const claim = api.claim;
    api.claim = async (body: { request_id: string; ticket_id?: string }) => ({ ...await claim.call(api, body), course_id: null });
    const lines: string[] = [];
    (runner as unknown as { log: (l: string) => void }).log = (l: string) => lines.push(l);
    const out = await runner.runOnce();
    expect(out).toMatchObject({ end_reason: 'released:stale-board' });
    expect(lines.join('\n')).toContain('the claim names no course and this runner declares 2 (roadmap-pr, chore) — the runner never guesses');
    // No leg ran: the release came before any course was loaded.
    expect(home.evidence()).toEqual([]);
    expect(await rows(`SELECT COUNT(*) AS n FROM claim_legs`)).toEqual([{ n: 0 }]);
  }, 60_000);

  it('--workflow narrows the declaration and the claims to that one course', async () => {
    home.leg('roadmap-pr', 'implement', `return { suspend: true, reached: 'pr-open' };`);
    home.leg('chore', 'do', `return { suspend: true, reached: 'done-once' };`);
    home.commit();
    await home.post(TWO, STATIONS);
    const narrowed = servedCourses(home.dir, 'chore');
    expect(narrowed).toEqual([{ course: 'chore', version: 3 }]);
    const runner = makeRunner(narrowed);
    const sent: unknown[] = [];
    const api = (runner as unknown as { o: { api: BatonApi } }).o.api;
    const beat = api.heartbeat;
    api.heartbeat = async (body: Record<string, unknown>) => {
      sent.push(body.courses);
      return await beat.call(api, body);
    };
    const out = await runner.runOnce();
    expect(out).toMatchObject({ ticket: 'docs:C-1' });
    expect(sent[0]).toEqual([{ repository: 'docs', course: 'chore', version: 3 }]);
    // A roadmap-pr ticket is not its to take (rule 9): it stays unclaimed, and a second attempt
    // has nothing left — the runner declares one course, and only that course's ticket was served.
    expect(await rows(`SELECT ticket_id FROM claims`)).toEqual([{ ticket_id: 'docs:C-1' }]);
    expect(await runner.runOnce()).toBeNull();
    expect(home.evidence().map((e) => e.course)).toEqual(['chore']);
  }, 60_000);

  it('a narrowed runner refuses a claim answered for a course it does not serve (round 1, 1-A-1)', async () => {
    home.leg('chore', 'do', `return { suspend: true, reached: 'done-once' };`);
    home.commit();
    await home.post(TWO, STATIONS);
    // A --workflow chore runner; the server answers a roadmap-pr claim (a server bug, or an
    // instance that predates the narrowing). Rule 9 should never offer it — this pins that the
    // runner refuses it on its own too, so the two agree rather than one being the only guard.
    const runner = makeRunner(servedCourses(home.dir, 'chore'));
    const api = (runner as unknown as { o: { api: BatonApi } }).o.api;
    const claim = api.claim;
    api.claim = async (body: { request_id: string; ticket_id?: string }) => ({
      ...await claim.call(api, body),
      course_id: 'roadmap-pr',
    });
    const lines: string[] = [];
    (runner as unknown as { log: (l: string) => void }).log = (l: string) => lines.push(l);
    const out = await runner.runOnce();
    expect(out).toMatchObject({ end_reason: 'released:stale-board' });
    expect(lines.join('\n')).toContain('the claim is for course roadmap-pr, but this runner serves chore');
    expect(home.evidence()).toEqual([]);
  }, 60_000);

  it('masks a credential a leg writes before a losing line reaches the log (B-169, R-BTN-144 class 5)', async () => {
    // A leg that fails, its outcome carrying a credential the leg itself wrote: the runner's
    // crash line quotes the outcome's `error`, and R-BTN-144 requires every byte leaving the
    // runner — the log included — to carry no class-5 token. The unmasked flush is the path that
    // a failing leg's whole stderr reaches (`ExecResult.error`, never the verbose `onStderr`
    // drain), so this pins the masking at the one sink every line passes through: the `log`
    // option the runner wraps, not the verbose drain alone.
    const refresh = 'bmr_' + 'a'.repeat(32);
    home.leg('chore', 'do', `process.stderr.write('the provider refused: ${refresh}\\n'); throw new Error('the leg failed with ${refresh}');`);
    home.commit();
    await home.post([ticket('C-1', { course_id: 'chore', path: 'content/chore/C-1.mdx' })], { 'C-1': placed('open', [], [['do', 'ready']]) });
    const lines: string[] = [];
    const runner = makeRunner(servedCourses(home.dir), { log: (l: string) => lines.push(l) });
    const out = await runner.runOnce();
    expect(out).toMatchObject({ end_reason: 'released:cannot-finish:transient' });
    // The leg did fail and the runner said so — the line survives, its credential does not.
    expect(lines.join('\n')).toContain('failed');
    expect(lines.join('\n')).toContain('***');
    expect(lines.join('\n')).not.toContain(refresh);
    // B-256 (S-BTN-231): Baton's end record carries the failure's last line as its detail, masked the same way.
    const [end] = await rows<{ end_detail: string | null }>('SELECT end_detail FROM claims ORDER BY id DESC LIMIT 1');
    expect(end.end_detail).toContain('the leg failed with ***');
    expect(end.end_detail).not.toContain(refresh);
  }, 60_000);

  describe('S-BTN-231: masks a configured literal in the log and end detail', () => {
    // The runner masks every secret-named variable of its own environment (R-BTN-144 class 7),
    // and these cases assert the log byte for byte: a host's own token whose value begins like
    // the log's last bytes (`30`, of `harness-line-30`) is masked there too, as a stream's held
    // tail is (S-BTN-119). The cases run without the host's secret-named variables.
    const hidden = new Map<string, string>();
    beforeEach(() => {
      for (const [name, value] of Object.entries(process.env)) {
        if (value !== undefined && namesASecret(name)) {
          hidden.set(name, value);
          delete process.env[name];
        }
      }
    });
    afterEach(() => {
      for (const [name, value] of hidden) process.env[name] = value;
      hidden.clear();
    });
    it.each(['intact', 'truncated detail', 'wrapped', 'final prefix'])('%s', async (mode) => {
      const first = 'fixture-vendor-credential';
      const second = '-crossing-the-line-limit';
      const secret = first + second;
      const finding = 'the agent exited with code 1 | ';
      const wrapped = mode === 'wrapped';
      // The intact answer fits exactly once masked, but an unmasked cut would split the secret.
      const padding = mode === 'intact' ? 200 - finding.length - ' answer *** refused'.length : 177;
      const name = 'BATON_TEST_VENDOR';
      const prev = process.env[name];
      process.env[name] = secret;
      try {
        const settings = join(home.dir, '.baton/baton.json');
        home.write('.baton/baton.json', JSON.stringify({ ...JSON.parse(readFileSync(settings, 'utf8')), agent_command: 'node .baton/failing-agent.cjs' }));
        // Built from source: the committed bundle is regenerated only by a refresh PR (B-598).
        const stub = (await stubBytes(builtIn('create-pr')!, 'implement')).toString('utf8');
        home.write('.baton/courses/chore/legs/do.mjs', stub);
        home.write('.baton/failing-agent.cjs', `const secret = process.env.${name};
const render = (frame) => ${wrapped || mode === 'final prefix'} ? secret.slice(0, ${first.length}) + frame + secret.slice(${first.length}) : secret;
if (${mode === 'final prefix'}) process.stdout.write('merge refused: ' + secret.slice(0, ${first.length}) + '\\r\\n\\r\\n');
else console.log('x'.repeat(${padding}) + ' answer ' + render('\\r\\n') + ' refused');
for (let i = 1; i <= 30; i++) console.error('harness-line-' + i);
console.error(render('\\n') + ' on stderr');
process.exitCode = 1;
`);
        const path = 'tickets/C-1.mdx';
        home.write(path, 'Fixture ticket.\n');
        home.git('add', path);
        home.commit();
        await home.post([ticket('C-1', { course_id: 'chore', path })], { 'C-1': placed('open', [], [['do', 'ready']]) });
        const lines: string[] = [];
        const runner = makeRunner(servedCourses(home.dir), { log: (l: string) => lines.push(l), maskEnv: [name] });
        expect(await runner.runOnce(), lines.join('\n')).toMatchObject({ end_reason: 'released:cannot-finish:transient' });
        const stdout = mode === 'final prefix' ? 'merge refused: ***' :
          mode === 'wrapped' ? '*** refused' : `${'x'.repeat(padding)} answer *** refused`;
        const detail = mode === 'truncated detail' ? `${finding}${'x'.repeat(199 - finding.length)}\u2026` : finding + stdout;
        const [end] = await rows<{ end_detail: string | null }>('SELECT end_detail FROM claims ORDER BY id DESC LIMIT 1');
        expect(end.end_detail).toBe(detail);
        const log = lines.join('\n');
        const stdoutTail = wrapped ? `${'x'.repeat(padding)} answer\n  ${stdout}` : stdout;
        expect(log).toContain(`last stdout:\n  ${stdoutTail}\n${detail}`);
        expect(log).toContain('harness-line-30');
        expect(log).toContain('*** on stderr');
        expect(log).not.toContain('fixture-vendor');
        expect(log).not.toContain(second);
      } finally {
        if (prev === undefined) delete process.env[name]; else process.env[name] = prev;
      }
    }, 60_000);
  });

  it('masks a private key a leg prints over several lines whole (B-169, R-BTN-144 class 6)', async () => {
    // The verbose drain hands the sink one stderr line at a time, so a block held per line would
    // pass its body on unmasked. R-BTN-144 class 6 holds from the `BEGIN` line until the `END`
    // line and masks the run whole — the body never leaves the runner.
    const body = 'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAAB';
    home.leg('chore', 'do', `process.stderr.write('-----BEGIN OPENSSH PRIVATE KEY-----\\n${body}\\n${body}\\n-----END OPENSSH PRIVATE KEY-----\\n');`);
    home.commit();
    await home.post([ticket('C-1', { course_id: 'chore', path: 'content/chore/C-1.mdx' })], { 'C-1': placed('open', [], [['do', 'ready']]) });
    const lines: string[] = [];
    const runner = makeRunner(servedCourses(home.dir), { log: (l: string) => lines.push(l), verbose: true });
    await runner.runOnce();
    expect(lines.join('\n')).not.toContain(body);
    expect(lines.join('\n')).toContain('***');
  }, 60_000);
});

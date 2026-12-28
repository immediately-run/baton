// S-BTN-189 (R-BTN-74, R-BTN-193; B-178): a competing session cannot take a Baton lease;
// the holder moves it without pushing. Only an unconfigured store takes the legacy git lock.
import { call as hostCall } from '#host';
import { Git, ORIGIN, course, cutover, makeApiKey, rows, seedRepositoryOwner, setClock, syncCall, withCore } from '../helpers';
import { startHolder } from '../../src/session/main';
import { ticketsMain } from '../../src/defaults/tickets';
import { GitRepo } from '../lib/gitRepo';
import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { initMain } from '../../src/defaults/cli';
import { coordinatorNext } from '../../src/defaults/dibber';
import { LegChannel } from '../../src/runner/channel';

const ROOT = resolve(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'cli', 'baton.mjs');
const dirs: string[] = [];
const repos: GitRepo[] = [];
afterEach(() => {
  while (repos.length) repos.pop()!.dispose();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const tmp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};
const git = (dir: string, ...a: string[]): string => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

class TicketCommands extends GitRepo {

  constructor() {
    super('baton-189-', { origin: true });
    repos.push(this);
  }
  /** `.baton/baton.json` and a project page, committed and pushed to the origin's main. */
  publish(settings: Record<string, unknown> = {}): void {
    mkdirSync(join(this.dir, '.baton'), { recursive: true });
    mkdirSync(join(this.dir, 'tickets', 'projects'), { recursive: true });
    writeFileSync(join(this.dir, '.baton', 'baton.json'), `${JSON.stringify({ baton_url: 'https://baton.immediately.run', items: 'tickets', default_course: 'create-pr', repos: {}, agent_command: 'echo', ticket_prefix: 'B', legacy_ids: ['R3-\\d+'], project: 'baton', ...settings }, null, 2)}\n`);
    writeFileSync(join(this.dir, 'tickets', 'projects', 'baton.mdx'), '---\ntitle: baton\nid: baton\nstatus: active\nkind: project\ntags:\n  - project\ndescription: the project\n---\n\nProse.\n');
    git(this.dir, 'add', '-A');
    git(this.dir, 'commit', '-qm', 'scaffold');
    git(this.dir, 'push', '-q', 'origin', 'HEAD:main');
  }
  /** `baton tickets …` as an operator runs it: the CLI's entry, the checkout as its home. The
   *  harness's own Baton variables are scrubbed — a test's command reads the stand-in Baton its
   *  test names, or none, never the instance this suite happens to run under. */
  tickets(...argv: string[]): { status: number | null; stdout: string; stderr: string } {
    return this.ticketsWithEnv({}, ...argv);
  }
  ticketsWithEnv(overrides: NodeJS.ProcessEnv, ...argv: string[]): { status: number | null; stdout: string; stderr: string } {
    const { BATON_KEY_FILE: _k, BATON_URL: _u, BATON_HOME: _h, BATON_DIBBER: _d, ...env } = process.env;
    const out = spawnSync(process.execPath, [CLI, 'tickets', ...argv], { cwd: this.dir, encoding: 'utf8', env: { ...env, BATON_HOME: this.dir, ...overrides } });
    return out;
  }
  at(file: string): string | null {
    try {
      return execFileSync('git', ['-C', this.bare, 'show', `main:${file}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return null;
    }
  }

  useRegisteredRemote(root: string, remote: string): void {
    git(root, 'remote', 'set-url', 'origin', remote);
    git(root, 'config', `url.${this.bare}.insteadOf`, remote);
  }
}

describe('S-BTN-189 the ticket commands', () => {
  it('a standalone store claims, sets and closes by git, warning on every invocation', () => {
    const repo = new TicketCommands();
    mkdirSync(join(repo.dir, 'tickets'));
    repo.write('tickets/B-1.mdx', '---\nid: B-1\ntitle: First\nstatus: available\n---\n\nProse.\n');
    repo.publish({ baton_url: undefined });
    let before = git(repo.bare, 'rev-parse', 'main');
    for (const [argv, status] of [[['claim', 'B-1'], 'in-progress'], [['set', 'B-1', 'in-review'], 'in-review'], [['done', 'B-1'], 'done']] as const) {
      const r = repo.tickets(...argv);
      expect(r.stderr).toContain('legacy git lock (R-BTN-193)');
      expect(r.status, r.stderr).toBe(0);
      expect(git(repo.bare, 'rev-parse', 'main^')).toBe(before);
      expect(repo.at('tickets/B-1.mdx')).toContain(`status: ${status}`);
      before = git(repo.bare, 'rev-parse', 'main');
    }
  }, 60_000);

  it('explicit --url selects the served-store diagnostic even with --offline', () => {
    const repo = new TicketCommands();
    repo.write('tickets/B-1.mdx', '---\nid: B-1\ntitle: First\nstatus: available\n---\n\nProse.\n');
    repo.publish({ baton_url: undefined });
    const diagnostic = repo.tickets('check', 'B-1', '--claimable', '--url', 'http://127.0.0.1:1', '--offline');
    expect(diagnostic.status).toBe(1);
    expect(diagnostic.stdout).toContain("B-1 is not ready in Baton's record");
    expect(diagnostic.stdout).not.toContain('dibber claim');
  }, 60_000);

  it.each(['BATON_URL', 'coordinator.next'])('%s configures Baton even without a key or status coordinator', (source) => {
    const repo = new TicketCommands();
    repo.write('tickets/B-1.mdx', '---\nid: B-1\ntitle: First\nstatus: available\n---\n\nProse.\n');
    if (source === 'coordinator.next') repo.write('.dibber/config.json', JSON.stringify({ store: 'tickets', prefix: 'B', coordinator: { next: coordinatorNext('0.1.8') } }));
    repo.publish({ baton_url: undefined, repos: { docs: repo.bare } });
    const before = git(repo.bare, 'rev-parse', 'main');
    const env = source === 'BATON_URL' ? { BATON_URL: 'http://127.0.0.1:1' } : {};
    const claim = repo.ticketsWithEnv(env, 'claim', 'B-1');
    expect(claim.status).toBe(2);
    expect(claim.stderr).toContain('-i KEY: your own key');
    expect(claim.stderr).not.toContain('legacy git lock');
    for (const [verb, ...args] of [['set', 'in-review'], ['done', '--reached', 'merged']]) {
      const move = repo.ticketsWithEnv(env, verb, 'B-1', ...args);
      expect(move.status).toBe(2);
      expect(move.stderr).toContain("cannot resolve this checkout's arena; use <arena>:<id>");
      expect(move.stderr).not.toContain('legacy git lock');
    }
    expect(git(repo.bare, 'rev-parse', 'main')).toBe(before);
  }, 60_000);

  it.each(['one fetch URL', 'multiple fetch URLs'])('resolves bare moves to the checkout arena with %s, not the only same-number holder', async (mode) => {
    const repo = new TicketCommands();
    const url = 'https://test.example';
    const remote = 'https://forge.example/acme/project.git';
    const siblingRemote = 'https://forge.example/acme/other.git';
    repo.publish({ baton_url: url });
    repo.useRegisteredRemote(repo.dir, remote);
    if (mode === 'multiple fetch URLs') git(repo.dir, 'remote', 'set-url', '--add', 'origin', siblingRemote);
    const key = join(tmp('baton-189-key-'), 'key');
    writeFileSync(key, (await makeApiKey('owner')).key);
    const dir = join(repo.dir, '.git/baton-session');
    mkdirSync(dir);
    const socket = join(tmp('baton-189-socket-'), 'holder.sock');
    writeFileSync(join(dir, 'claim-1.json'), JSON.stringify({ ticket_id: 'sibling:B-1', status: 'active', socket, url, key }));
    const moves: unknown[] = [];
    const channel = await LegChannel.serve(socket);
    channel.listen(async (request) => { moves.push(request); return { ok: true }; });
    try {
      const session = {
        env: {}, out: () => {},
        fetch: (async (input) => {
          expect(String(input)).toBe(`${url}/v1/repositories`);
          return Response.json({ repositories: [
            { id: 'operations', default_branch: 'main', remote },
            { id: 'sibling', default_branch: 'main', remote: siblingRemote },
          ] });
        }) as typeof fetch,
      };
      const action = (...args: string[]) => ticketsMain(args, { root: repo.dir }, session);
      await expect(action('set', 'B-1', 'in-review')).rejects.toThrow('operations:B-1: this checkout does not have exactly one active session holder');
      await expect(action('done', 'B-1', '--reached', 'merged')).rejects.toThrow('operations:B-1: this checkout does not have exactly one active session holder');
      expect(moves).toEqual([]);
      await expect(action('set', 'sibling:B-1', 'in-review')).resolves.toBe(0);
      expect(moves).toEqual([{ op: 'done', result: { reached: 'in-review', suspend: true } }]);
    } finally {
      channel.close();
    }
  }, 60_000);

  it('Baton grants one session, refuses the other, and records the holder’s moves without a git push', async () => {
    const time = Date.parse('2026-12-08T12:00:00Z');
    await setClock(time);
    const keys = await Promise.all(['first', 'second'].map(async (name) => {
      const owner = await makeApiKey(name);
      await seedRepositoryOwner({ repository_id: 'docs', public_key: owner.line, fingerprint: owner.fingerprint, added_by: 'admin:test', added_at: time });
      const key = join(tmp('baton-189-key-'), 'key');
      writeFileSync(key, `${owner.key}\n`, { mode: 0o600 });
      return key;
    }));
    await cutover();
    const graph = {
      start: 'filed', start_leg: 'implement', end: ['merged'],
      stations: { filed: { label: 'Filed' }, 'in-review': { label: 'In review' }, merged: { label: 'Merged' } },
      legs: {
        implement: { from: ['filed'], to: 'in-review', sessions: 'allow' },
        review: { from: ['in-review'], to: 'merged', sessions: 'allow' },
      },
    };
    const repo = new TicketCommands();
    // Deliberately stale workflow status: the file cannot decide who holds the ticket.
    repo.write('tickets/B-1.mdx', '---\nid: B-1\ntitle: First\nstatus: in-review\n---\n\nProse.\n');
    repo.write('.baton/courses/roadmap-pr/course.json', JSON.stringify(graph));
    repo.publish({ baton_url: ORIGIN, courses: [{ id: 'roadmap-pr', version: 3 }] });
    const before = git(repo.bare, 'rev-parse', 'main');
    const board = new Git();
    board.registry = [course(3, 3, { course: graph })];
    board.add('B-1');
    expect((await syncCall('/v1/sync/board', board.body(before, null))).status).toBe(200);
    const registration = await withCore((core) => core.registry.get('docs')!);
    const other = tmp('baton-189-other-');
    git(other, 'clone', '-q', repo.bare, '.');
    repo.useRegisteredRemote(repo.dir, registration.remote);
    repo.useRegisteredRemote(other, `git@github.com:${registration.github}.git`);
    const errors: string[] = [];
    const session = {
      env: {}, now: () => time, cli: 'baton', out: () => {}, err: (l: string) => errors.push(l),
      fetch: ((url: string | URL | Request, init?: RequestInit) => hostCall(new Request(url, init))) as typeof fetch,
    };
    const claim = (root: string, id: string, key: string) => ticketsMain(['claim', id, '-i', key, '--no-hold'], { root }, session);
    const results = await Promise.all([claim(repo.dir, 'docs:B-1', keys[0]), claim(other, 'B-1', keys[1])]);
    expect([...results].sort()).toEqual([0, 1]);
    expect(errors.join(' ')).toContain('claimed');
    const winner = results[0] === 0 ? repo.dir : other;
    const stateDir = join(winner, '.git/baton-session');
    const state = join(stateDir, readdirSync(stateDir).find((n) => /^claim-\d+\.json$/.test(n))!);
    const holder = await startHolder({ ...session, cwd: winner, dev: false }, state);
    try {
      const pr = 'https://github.com/acme/docs/pull/42';
      await expect(ticketsMain(['set', 'B-1', 'in-review', '--next', 'review', '--pr', pr], { root: winner }, session)).resolves.toBe(0);
      expect((await rows('SELECT station, status FROM claims'))).toEqual([{ station: 'in-review', status: 'active' }]);
      await expect(ticketsMain(['done', 'docs:B-1', '--reached', 'merged', '--pr', pr], { root: winner }, session)).resolves.toBe(0);
      expect((await rows('SELECT status, end_reason, ended_at_sha FROM claims'))).toEqual([{ status: 'completed', end_reason: 'done', ended_at_sha: pr }]);
      expect(git(repo.bare, 'rev-parse', 'main')).toBe(before);
    } finally {
      holder.stop('test complete');
      await holder.finished;
    }
  }, 60_000);

  it('repo init writes the page, check reports an edited copy, and init --force writes it again', async () => {
    const repo = new TicketCommands();
    const said: string[] = [];
    await initMain(['--course', 'create-pr'], { root: repo.dir, log: (l) => said.push(l) });
    expect(said).toContain('baton: tickets/HOW-TICKETS-WORK.md — how tickets work in this repository, generated');
    expect(said).toContain('baton: .dibber/config.json — written: Dibber writes the ticket files, Baton gives their ids (coordinator)');
    expect(JSON.parse(readFileSync(join(repo.dir, '.dibber', 'config.json'), 'utf8'))).toMatchObject({ store: 'tickets', prefix: 'B', coordinator: { next: expect.arrayContaining(['tickets', 'next', 'ticket-<prefix>', '--coordinator']) } });
    const page = join(repo.dir, 'tickets', 'HOW-TICKETS-WORK.md');
    const want = readFileSync(page, 'utf8');
    expect(want).toContain('# How tickets work');
    expect(want).toContain('baton ticket claim <id> -i KEY');
    expect(want).toContain('baton ticket done <id> --reached STATION');
    expect(want).not.toContain('dibber claim <id>');
    // The check passes on the repository as init left it, and on this repository's own tickets.
    expect(repo.tickets('check', '--repo', repo.dir).status).toBe(0);
    // An edited copy is one finding, exit 1.
    writeFileSync(page, want.replace('baton ticket claim <id>', 'claim by hand'));
    const edited = repo.tickets('check', '--repo', repo.dir);
    expect(edited.status).toBe(1);
    expect(edited.stdout).toContain('tickets/HOW-TICKETS-WORK.md: differs from the "How tickets work" page this release generates');
    // `init --force` writes it again, and the check passes.
    await initMain(['--course', 'create-pr', '--force'], { root: repo.dir, log: () => {} });
    expect(readFileSync(page, 'utf8')).toBe(want);
    expect(repo.tickets('check', '--repo', repo.dir).status).toBe(0);
  }, 120_000);

  it('this repository’s tickets pass the check, its page among them', () => {
    const out = spawnSync(process.execPath, [CLI, 'tickets', 'check', '--repo', ROOT], { encoding: 'utf8', cwd: ROOT });
    expect(out.stderr).toBe('');
    expect(out.status).toBe(0);
    // The stale-rule report may precede the count; it is never a finding (S-BTN-172).
    expect(out.stdout).toMatch(/(^|\n)baton tickets check: \d+ ticket\(s\), ✓ no findings\n$/);
  }, 60_000);

  it('the rules guard reads the matching arena only and refuses an amended rule until re-read', async () => {
    const repo = new TicketCommands();
    // The scaffold and a ticket citing R-BTN-50, dated 2026-10-29; then a history entry of
    // 2026-11-01 naming R-BTN-50.
    mkdirSync(join(repo.dir, 'tickets'), { recursive: true });
    mkdirSync(join(repo.dir, 'spec'), { recursive: true });
    writeFileSync(join(repo.dir, 'tickets', 'B-1.mdx'), '---\ntitle: "B-1 — x"\nid: B-1\nproject: baton\nstatus: available\nupdated: 2026-10-29\ntags:\n  - roadmap-item\nprs: []\ndepends_on: []\n---\n\nThe core reads `prs` (R-BTN-50).\n');
    const dated = { GIT_COMMITTER_DATE: '2026-10-29T12:00:00Z', GIT_AUTHOR_DATE: '2026-10-29T12:00:00Z' };
    Object.assign(process.env, dated);
    try {
      repo.publish({ repos: { docs: repo.bare } });
    } finally {
      for (const k of Object.keys(dated)) delete process.env[k];
    }
    writeFileSync(join(repo.dir, 'spec', 'BATON_SPEC_HISTORY.md'), '## Changelog\n\n- **2026-11-01 — R-BTN-50: the ruling on prs.** Core reads no `prs`.\n');
    git(repo.dir, 'add', '-A');
    git(repo.dir, 'commit', '-qm', 'the ruling');
    git(repo.dir, 'push', '-q', 'origin', 'HEAD:main');

    const before = git(repo.bare, 'rev-parse', 'main');
    const refused = repo.tickets('check', 'B-1', '--claimable', '--offline');
    expect(refused.status).toBe(1);
    expect(refused.stdout).toContain('B-1: not claimable — B-1 cites rules that spec/BATON_SPEC_HISTORY.md amended after the ticket answered for them (filed 2026-10-29, or a later rules re-read note naming the rule):\n  R-BTN-50 — 2026-11-01 — R-BTN-50: the ruling on prs\n');
    expect(refused.stdout).toContain('dibber set B-1 --note "rules re-read: R-BTN-50"');
    const remote = 'https://forge.example/git/acme/project.git';
    repo.useRegisteredRemote(repo.dir, remote);
    const key = join(tmp('baton-189-key-'), 'key');
    writeFileSync(key, (await makeApiKey('owner')).key);
    const requests: string[] = [];
    const claimed: string[] = [];
    const claim = (id: string) => ticketsMain(['claim', id, '-i', key, '--url', 'https://test.example', '--no-hold'], { root: repo.dir }, {
      env: {}, err: () => {},
      fetch: async (url, init) => {
        const request = new Request(url, init);
        requests.push(`${request.method} ${request.url}`);
        if (request.method === 'POST') {
          claimed.push((await request.json() as { ticket_id: string }).ticket_id);
          return Response.json({ code: 'not-eligible' }, { status: 409 });
        }
        return Response.json({ repositories: [
          { id: 'docs', remote: 'git@forge.example:git/acme/project.git', forge: 'gitlab', github: 'git/acme/project', web_base: 'https://forge.example/git/acme/project', default_branch: 'main' },
          { id: 'sibling', forge: 'gitea', github: 'acme/project', web_base: 'https://other.example/acme/project', default_branch: 'main' },
          { id: 'different-path', forge: 'gitlab', github: 'acme/project', web_base: 'https://forge.example/acme/project', default_branch: 'main' },
        ] });
      },
    });
    await expect(claim('sibling:B-1')).rejects.toThrow('this checkout does not match the registered config repository');
    await expect(claim('different-path:B-1')).rejects.toThrow('this checkout does not match the registered config repository');
    await expect(claim('docs:B-1')).rejects.toThrow('rules re-read: R-BTN-50');
    expect(requests).toEqual(Array(3).fill('GET https://test.example/v1/repositories'));
    const offline = repo.tickets('claim', 'docs:B-1', '--offline');
    expect(offline.status).toBe(2);
    expect(offline.stderr).toContain('--offline cannot take or move a Baton lease (R-BTN-193)');
    expect(offline.stderr).not.toContain('legacy git lock');
    expect(git(repo.bare, 'rev-parse', 'main')).toBe(before);
    // The line `dibber set B-1 --note "rules re-read: R-BTN-50"` writes under ## Status, pushed.
    writeFileSync(join(repo.dir, 'tickets', 'B-1.mdx'), `${readFileSync(join(repo.dir, 'tickets', 'B-1.mdx'), 'utf8')}\n## Status\n\n_2026-11-02: rules re-read: R-BTN-50._\n`);
    git(repo.dir, 'commit', '-qam', 'B-1: rules re-read');
    git(repo.dir, 'push', '-q', 'origin', 'HEAD:main');
    const claimable = repo.tickets('check', 'B-1', '--claimable', '--offline');
    expect(claimable.status).toBe(1);
    expect(claimable.stdout).toContain("B-1 is not ready in Baton's record");
    await expect(claim('docs:B-1')).resolves.toBe(1);
    await expect(claim('B-1')).resolves.toBe(1);
    expect(requests.slice(3)).toEqual(Array(2).fill(['GET https://test.example/v1/repositories', 'POST https://test.example/v1/session/claims']).flat());
    expect(claimed).toEqual(['docs:B-1', 'docs:B-1']);
  }, 120_000);
});

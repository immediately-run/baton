import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { BUILT_INS } from '../../src/defaults/courses';
import { gitText } from '../../src/defaults/git.mjs';
import { LANDING_LINE } from '../../src/defaults/landing-observation';
import { writeStub } from '../../src/defaults/stubs';
import { CODE_REPO, createPrForge } from './createPrForge';

const branch = (id: string) => `claude/${id}-fixture`;
const ticketFile = (id: string) => `tickets/${id}.md`;
const commit = (root: string, ...args: string[]) => gitText(root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test',
  '-c', 'commit.gpgsign=false', ...args);

/** Node side of S-BTN-459. The Workers test does admission against workerd; only the
 * disposable forge and standard git/npm gate need to run in Node. */
async function landingGateFixture() {
  const root = mkdtempSync(join(tmpdir(), 'baton-landing-slot-'));
  const remote = join(root, 'origin.git');
  const home = join(root, 'home');
  const stub = join(root, 'gate.mjs');
  let forge: Awaited<ReturnType<typeof createPrForge>> | undefined;
  const runs = new Map<string, { release: string; done: Promise<{ observations: string[]; marker: string }> }>();
  const clean = async () => {
    for (const { release } of runs.values()) if (!existsSync(release)) writeFileSync(release, '0');
    await Promise.allSettled([...runs.values()].map(({ done }) => done));
    await forge?.close();
    rmSync(root, { force: true, recursive: true });
  };
  try {
    await writeStub(BUILT_INS.find(c => c.id === 'create-pr')!, 'run-tests', stub);
    gitText(root, 'init', '-qb', 'main', '--bare', remote);
    gitText(root, 'clone', '-q', remote, home);
    const suite = join(root, 'suite.mjs');
    writeFileSync(suite, `import { existsSync, writeFileSync } from 'node:fs';
      import { setTimeout } from 'node:timers/promises';
      writeFileSync(process.env.FIXTURE_READY, '');
      const deadline = performance.now() + 20_000;
      while (!existsSync(process.env.FIXTURE_RELEASE)) {
        if (performance.now() > deadline) throw new Error('fixture never released the gate');
        await setTimeout(10);
      }`);
    mkdirSync(join(home, '.baton'));
    writeFileSync(join(home, '.baton/baton.json'), JSON.stringify({ test_command: [process.execPath, suite] }));
    mkdirSync(join(home, 'tickets'));
    for (const id of ['A', 'B']) writeFileSync(join(home, ticketFile(id)), `---\nid: ${id}\ntitle: Fixture ${id}\n---\n`);
    gitText(home, 'add', '.');
    commit(home, 'commit', '-qm', 'Fixture base');
    gitText(home, 'push', '-q', 'origin', 'main');
    const base = gitText(home, 'rev-parse', 'HEAD');
    const heads = ['A', 'B'].map(id => {
      gitText(home, 'switch', '-qc', branch(id), base);
      writeFileSync(join(home, `${id}.txt`), id);
      gitText(home, 'add', `${id}.txt`);
      commit(home, 'commit', '-qm', `Fixture ${id}`);
      gitText(home, 'push', '-q', 'origin', branch(id));
      return gitText(home, 'rev-parse', 'HEAD');
    });
    gitText(home, 'switch', '-q', 'main');
    const fake = forge = await createPrForge(heads[0], () => 0);
    fake.pr.head.ref = branch('A');
    fake.prs.push({ ...fake.pr, number: 8, html_url: `https://github.com/${CODE_REPO}/pull/8`, head: { ...fake.pr.head, sha: heads[1], ref: branch('B') } });
    fake.routes[`/repos/${CODE_REPO}/pulls/8`] = fake.prs[1];
    const gh = join(root, 'gh');
    copyFileSync(join(import.meta.dirname, '../fixtures/create-pr-forge/gh.mjs'), gh);
    chmodSync(gh, 0o755);
    writeFileSync(join(root, 'package.json'), '{"type":"module"}');
    const repository = `https://github.com/${CODE_REPO}`;
    return {
      base, repository, clean,
      move() {
        writeFileSync(join(home, 'hand.txt'), 'Hand update\n');
        gitText(home, 'add', 'hand.txt');
        commit(home, 'commit', '-qm', 'Hand update');
        gitText(home, 'push', '-q', 'origin', 'main');
        return gitText(home, 'rev-parse', 'HEAD');
      },
      async start(id: 'A' | 'B', run: string, at: number) {
        if (runs.has(id)) throw new Error('test already started');
        const checkout = join(root, id);
        gitText(root, 'clone', '-q', remote, checkout);
        const ready = join(root, `${id}.ready`), release = join(root, `${id}.release`);
        const ctx = { checkout, leg: 'run-tests', run_id: run, ticket: { id: `docs:${id}`, path: ticketFile(id) },
          claim: { station: 'reviewed', nonce: 'fixture' }, snapshot: { sha: base }, default_branch: 'main',
          forge_home: { forge: 'github', path: CODE_REPO, webBase: repository } };
        const done = promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
          import { existsSync, readFileSync } from 'node:fs';
          import { run, close } from ${JSON.stringify(stub)};
          const Clock = Date;
          Date = class extends Clock {
            constructor(...args) { super(...(args.length ? args : [existsSync(process.env.FIXTURE_RELEASE)
              ? Number(readFileSync(process.env.FIXTURE_RELEASE, 'utf8')) : ${at}])); }
          };
          const ctx = ${JSON.stringify(ctx)};
          const result = await run(ctx);
          if (result.tests !== 'green') throw new Error(JSON.stringify(result));
          console.log(await close(ctx, result));`,
        ], { cwd: checkout, timeout: 25_000, env: { PATH: `${root}:${process.env.PATH}`, HOME: root, GIT_CONFIG_NOSYSTEM: '1',
          GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.test', GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.test',
          TEST_FORGE_URL: fake.url, TEST_FORGE_REPO: CODE_REPO, FIXTURE_READY: ready, FIXTURE_RELEASE: release },
        }).then(({ stdout, stderr }) => ({ marker: stdout.trim(), observations: stderr.split('\n').filter(l => l.startsWith(LANDING_LINE)) }));
        // The rejected child is also observed if it fails after replying to start but before finish.
        void done.catch(() => {});
        runs.set(id, { done, release });
        let watching = true;
        try {
          await Promise.race([done.then(() => { throw new Error('gate finished before release'); }), (async () => {
            while (watching && !existsSync(ready)) await delay(10);
          })()]);
        } finally { watching = false; }
      },
      finish(id: string, at: number) {
        const run = runs.get(id);
        if (!run) throw new Error('no running test');
        writeFileSync(run.release, String(at));
        return run.done;
      },
    };
  } catch (error) {
    await clean();
    throw error;
  }
}

export async function serveLandingGateFixture() {
  const fixtures = new Map<string, Awaited<ReturnType<typeof landingGateFixture>>>();
  const prefix = `/${randomUUID()}/`;
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || !req.url?.startsWith(prefix)) { res.writeHead(404).end(); return; }
      const [action, key] = req.url.slice(prefix.length).split('/');
      if (action === 'create') {
        const fixture = await landingGateFixture();
        const key = randomUUID();
        fixtures.set(key, fixture);
        res.end(JSON.stringify({ key, base: fixture.base, repository: fixture.repository }));
        return;
      }
      const fixture = fixtures.get(key);
      if (!fixture) { res.writeHead(404).end(); return; }
      if (action === 'clean') {
        await fixture.clean();
        fixtures.delete(key);
        res.end('null');
        return;
      }
      if (action === 'move') { res.end(JSON.stringify(fixture.move())); return; }
      let body = '';
      for await (const chunk of req) body += chunk;
      const { id, run, at } = JSON.parse(body);
      if ((id !== 'A' && id !== 'B') || !Number.isSafeInteger(at)) throw new Error('invalid fixture input');
      if (action === 'start' && typeof run === 'string') {
        await fixture.start(id, run, at);
        res.end('null');
      } else if (action === 'finish') res.end(JSON.stringify(await fixture.finish(id, at)));
      else res.writeHead(404).end();
    } catch (error) {
      res.writeHead(500).end(String(error));
    }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('expected a TCP address');
  return {
    url: `http://127.0.0.1:${address.port}${prefix}`,
    async close() {
      await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
      await Promise.all([...fixtures.values()].map(f => f.clean()));
    },
  };
}

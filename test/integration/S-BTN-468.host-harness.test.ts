import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { stubBytes } from '../../src/defaults/stubs';
import { builtinExecutor } from '../../src/runner/executor';
import { selectHarness } from '../../src/runner/harness';
import { course, cutover, HOST, placed, seedPosition, syncCall, ticket } from '../helpers';
import { GitRepo } from '../lib/gitRepo';
import { testRunner } from '../lib/runnerRig';

const graph = {
  start: 'filed', start_leg: 'build', end: ['done'],
  stations: { filed: {}, built: {}, done: {} },
  legs: { build: { from: ['filed'], to: 'built' }, finish: { from: ['built'], to: 'done' } },
};
const codex = selectHarness('codex')!.agentCommand;
const base = '.baton/courses/relay';
const ticketPath = 'tickets/T-1.mdx';

it.skipIf(HOST !== 'local').each([
  { mode: 'default', command: undefined, legacyFirst: false, outcome: 'done', spawns: ['opencode', 'finish'] },
  { mode: 'host override', command: codex, legacyFirst: false, outcome: 'suspended:built', spawns: ['codex'] },
  { mode: 'legacy snapshot launcher', command: codex, legacyFirst: true, outcome: 'released:host-check', spawns: [] },
])('S-BTN-468: a real claim uses $mode and rechecks before launching or chaining', async (row) => {
  const dir = mkdtempSync(join(tmpdir(), 'baton-468-'));
  try {
    await cutover();
    const home = new GitRepo('unused', { dir: join(dir, 'home'), origin: true });
    home.write('.baton/baton.json', JSON.stringify({ course: 'relay', skills_version: 3, agent_command: 'opencode run snapshot-prompt', host_harness: true }));
    home.write(`${base}/course.json`, JSON.stringify(graph));
    home.write(ticketPath, '---\nid: T-1\n---\n\n## build\n');
    const log = join(dir, 'spawns');
    const record = (name: string) => `appendFileSync(${JSON.stringify(log)}, ${JSON.stringify(name + '\n')});`;
    home.write(`${base}/legs/build.mjs`, row.legacyFirst
      ? 'export const run = () => ({ reached: "built", next: "finish" });\n'
      : (await stubBytes({ id: 'relay', summary: '', course: graph, reads: 'markers', stations: () => ({ stations: {}, markers: [], course_data: {} }),
        legs: { build: { position: { reached: 'built', next: 'finish' } } } }, 'build')).toString());
    home.write(`${base}/legs/finish.mjs`, `import { appendFileSync } from 'node:fs';
      export function run() { ${record('finish')} return { reached: 'done', next: null }; }
      export const close = () => null;\n`);
    const sha = home.commit('claim snapshot');
    // The branch can move independently of the snapshot that grants the claim.
    home.write('.baton/baton.json', JSON.stringify({ course: 'relay', skills_version: 3, agent_command: 'codex exec -- newer-prompt' }));
    home.commit('new branch settings');
    home.git('push', '-q', 'origin', 'main');
    const atBuild = placed('filed', [], [['build', 'ready']]);
    const posted = await syncCall('/v1/sync/board', {
      registry: [course(3, 3, { id: 'relay', course: graph })], sha, parent_sha: null,
      tickets: [ticket('T-1', { course_id: 'relay', path: ticketPath })], closed: [], stations: { 'T-1': atBuild },
    });
    expect(posted.status, await posted.text()).toBe(200);
    await seedPosition('docs:T-1', atBuild);
    for (const name of ['codex', 'opencode']) {
      writeFileSync(join(dir, name), `#!${process.execPath}\nconst { appendFileSync } = require('node:fs');\n${record(name)}\n`, { mode: 0o700 });
    }
    vi.stubEnv('PATH', `${dir}:${process.env.PATH}`);
    vi.stubEnv('BATON_HOST_AGENT_COMMAND', 'false'); // The parent environment cannot turn it on.
    const builtin = builtinExecutor();
    const start = vi.fn(builtin.start);
    const lines: string[] = [];
    const runner = testRunner({ home: home.dir, session: 'host-harness', courses: [{ course: 'relay', version: 3 }],
      stateFile: join(dir, 'state.json'), clonesDir: join(dir, 'clones'), hostAgentCommand: row.command,
      executor: { ...builtin, start }, log: (line) => lines.push(line) });
    try {
      expect(await runner.runOnce(), lines.join('\n')).toMatchObject({ end_reason: row.outcome,
        ...(row.outcome === 'suspended:built' ? { reached: 'built' } : {}) });
      expect(existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []).toEqual(row.spawns);
      if (row.legacyFirst) expect(start).not.toHaveBeenCalled();
    } finally { runner.stop(); }
  } finally {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

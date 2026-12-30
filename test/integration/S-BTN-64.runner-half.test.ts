// S-BTN-64's runner half (BATON_SPEC §15; §8.3 R-BTN-107; B-429), Node only: what the runner's
// executor provides goes out on the heartbeat, and a leg's brief names the leg's inference needs.
import { describe, it, expect, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';
import { ORIGIN, course as courseEntry, cutover, Git, keyCall, placed, setAdminKeys, setClock, syncCall, ticket, withCore } from '../helpers';
import { makeKey, type TestKey } from '../lib/sshKeys';
import { Runner } from '../../src/runner/runner';
import { BatonApi } from '../../src/runner/api';
import { builtinExecutor, type Brief, type Executor, type Handle } from '../../src/runner/executor';
import { inferenceNeeds } from '../../src/runner/home';
import { executorTypes } from '../../src/core/executorCaps';
import { signedRequest } from '../lib/sshKeys';
import { call as hostCall } from '#host';

const T0 = Date.parse('2026-11-14T11:00:00Z');
/** `implement` (by a role) and `review` each need a class of model the executor provides. */
const TYPES = { inference: { description: 'A class of model', values: '^[a-z][a-z0-9-]{0,31}$', from: 'executor' } } as const;
const COURSE = {
  ...roadmapPr,
  capability_roles: { coder: ['inference:codegen-implement'] },
  legs: { ...roadmapPr.legs,
    implement: { ...roadmapPr.legs.implement, requires: { capabilities: ['coder'] } },
    review: { ...roadmapPr.legs.review, requires: { capabilities: ['inference:review'] } } },
};

/** `builtin`, recording each leg session's brief; `pinned` claims that source and what it provides. */
function recording(briefs: Brief[], pinned?: string[]): Executor {
  const base = builtinExecutor();
  return {
    api: base.api, source: pinned ? 'pinned' : base.source, digest: base.digest, provides: pinned ?? base.provides,
    async start(o) { if (o.brief.kind === 'leg') briefs.push(o.brief); return base.start(o); },
    exec: (h: Handle, a: string[], o: Parameters<Executor['exec']>[2]) => base.exec(h, a, o),
    stop: base.stop.bind(base), end: base.end.bind(base), salvage: base.salvage.bind(base),
  };
}

/** The leg scripts: plain results, no channel use — the link is the executor's, never the
 *  script's. Each exports all three calls, as the kit requires. */
const CLOSE = `export async function close() { return null; }\nexport async function handoff() { return null; }\n`;
const SCRIPTS: Record<string, string> = {
  implement: `export async function run(ctx) { return { reached: 'pr-open', next: 'review' }; }\n${CLOSE}`,
  review: `export async function run(ctx) { return { end: 'done', reached: 'reviewed' }; }\n${CLOSE}`,
};

/** A scratch home checkout: the course, its leg scripts, the settings naming them. */
function writeHome(course: unknown = COURSE, arena: object = { capability_types: TYPES }, otherCourses: Record<string, unknown> = {}): { home: string; sha: string } {
  const home = mkdtempSync(join(tmpdir(), 'baton-64-'));
  const g = (...a: string[]) => execFileSync('git', ['-C', home, ...a], { encoding: 'utf8' });
  g('init', '-q', '-b', 'main');
  g('remote', 'add', 'origin', home);
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(home, path)), { recursive: true });
    writeFileSync(join(home, path), text);
  };
  write('.baton/courses/roadmap-pr/course.json', `${JSON.stringify(course, null, 2)}\n`);
  for (const [id, file] of Object.entries(otherCourses)) write(`.baton/courses/${id}/course.json`, `${JSON.stringify(file)}\n`);
  write('.baton/baton.json', `${JSON.stringify({ courses: [{ id: 'roadmap-pr', version: 3 }], ...arena }, null, 2)}\n`);
  for (const [name, text] of Object.entries(SCRIPTS)) write(`.baton/courses/roadmap-pr/legs/${name}.mjs`, text);
  g('add', '-A');
  g('-c', 'user.email=b4@test', '-c', 'user.name=b4 test', 'commit', '--no-gpg-sign', '-qm', 'courses');
  return { home, sha: g('rev-parse', 'HEAD').trim() };
}

let git: Git;
let admin: TestKey;
let stateFile: string;
let boardSha: string | null = null;
let boardHead: string | null = null;
async function postBoard() {
  const res = await syncCall('/v1/sync/board', {
    registry: git.registry, capability_types: TYPES, sha: boardSha!, parent_sha: boardHead,
    tickets: [ticket('A')], closed: [], stations: { A: placed('filed', [], [['implement', 'ready']]) },
  });
  if (res.status !== 200) throw new Error(`the board post failed: ${res.status} ${await res.text()}`);
  boardHead = boardSha;
}

beforeEach(async () => {
  await setClock(T0);
  admin = await makeKey('ssh-ed25519', 'admin');
  const owner = await makeKey('ssh-ed25519', 'docs-owner');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  git = new Git();
  git.capabilityTypes = TYPES;
  git.registry = [courseEntry(3, 3, { course: COURSE })];
  boardSha = null;
  boardHead = null;
  await cutover(T0);
  stateFile = join(tmpdir(), `baton-64-${process.pid}-${Math.random().toString(16).slice(2)}.json`);
});

async function run(executor: Executor, home: string) {
  const key = await makeKey('ssh-ed25519', 'runner-key');
  expect((await keyCall(admin, '/v1/admin/grants', { repository: 'docs', public_key: key.publicKey, hostname: 'h', capabilities: ['agent-venue', 'inference:*'] })).status).toBe(200);
  const beats: Record<string, unknown>[] = [];
  const r = new Runner({
    api: new BatonApi({
      url: ORIGIN,
      transport: async (req) => {
        const text = req.body ? await req.text() : undefined;
        if (new URL(req.url).pathname.endsWith('/heartbeat')) beats.push(JSON.parse(text!));
        const headers: Record<string, string> = {};
        req.headers.forEach((v, n) => { headers[n] = v; });
        return hostCall(await signedRequest(key, req.url, { method: req.method, body: text, created: Math.floor(T0 / 1000), headers }));
      },
      auth: (_m, _u, _b, secret): Record<string, string> => secret ? { 'X-Runner-Secret': secret } : {},
    }),
    home, repository: 'docs', hostname: 'h', harness: 'opencode', capabilities: ['agent-venue'], session: 'needs', now: () => T0,
    courses: [{ course: 'roadmap-pr', version: 3 }], inferenceNeeds: (served) => served.flatMap((c) => inferenceNeeds(home, '', c.course)),
    stateFile, beatEvery: 150, log: () => {}, executor, signalGraceMs: 500,
  });
  r.start();
  try {
    return { outcome: await r.runOnce(), beats };
  } finally {
    r.stop();
    rmSync(stateFile, { force: true });
    rmSync(`${stateFile}.spool.jsonl`, { force: true });
  }
}

describe('S-BTN-64 (the runner half): the executor\'s needs (R-BTN-107)', () => {
  it.each([
    ['arena declaration', COURSE, { capability_types: TYPES }, ['inference:codegen-implement', 'inference:review']],
    ['legacy course declaration', { ...COURSE, capability_types: TYPES }, {}, ['inference:codegen-implement', 'inference:review']],
    ['explicit empty arena map', { ...COURSE, capability_types: TYPES }, { capability_types: {} }, []],
    ['explicit runner-provided inference', { ...COURSE, capability_types: TYPES },
      { capability_types: { inference: { description: TYPES.inference.description, values: TYPES.inference.values } } }, []],
  ] as const)('discovers committed inference needs: %s', (_label, course, arena, expected) => {
    const { home, sha } = writeHome(course, arena);
    try {
      expect(inferenceNeeds(home, sha, 'roadmap-pr')).toEqual(expected);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it.each([undefined, 'executor'] as const)('agrees with the server after a clear (course inference from: %s)', async (from) => {
    expect(await git.post()).toMatchObject({ status: 200 });
    const gate = () => withCore((core) => [...executorTypes(core.store, 'docs')]);
    expect(await gate()).toEqual(['inference']);
    const { description, values } = TYPES.inference;
    const course = { ...COURSE, capability_types: { inference: { description, values, ...(from ? { from } : {}) } } };
    const { home, sha } = writeHome(course, {});
    try {
      git.registry = [courseEntry(4, 3, { course })];
      expect(await git.post({ capability_types: null })).toMatchObject({ status: 200 });
      expect(await gate()).toEqual(from ? ['inference'] : []);
      expect(inferenceNeeds(home, sha, 'roadmap-pr')).toEqual(from ? ['inference:codegen-implement', 'inference:review'] : []);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it.each([true, false])('after a clear, another course gates inference only if registered (registered: %s)', async (registered) => {
    expect(await git.post()).toMatchObject({ status: 200 });
    const { description, values } = TYPES.inference;
    const served = { ...COURSE, capability_types: { inference: { description, values } } };
    const other = { ...COURSE, capability_types: TYPES, capability_roles: { coder: ['inference:other'] } };
    const registry = [courseEntry(4, 3, { course: served })];
    if (registered) registry.push(courseEntry(3, 3, { id: 'other', course: other }));
    const { home, sha } = writeHome(served, { courses: registry.map(({ id, version }) => ({ id, version })) }, { other });
    try {
      git.registry = registry;
      expect(await git.post({ capability_types: null })).toMatchObject({ status: 200 });
      expect(await withCore((core) => [...executorTypes(core.store, 'docs')])).toEqual(registered ? ['inference'] : []);
      // The runner serves roadmap-pr only: discover its needs, not those of any other course.
      expect(inferenceNeeds(home, sha, 'roadmap-pr')).toEqual(registered ? ['inference:codegen-implement', 'inference:review'] : []);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('builtin provides each inference need its courses require, and the brief of a leg names the leg\'s own', async () => {
    const { home, sha } = writeHome();
    boardSha = sha;
    await postBoard();
    const briefs: Brief[] = [];
    try {
      const { outcome, beats } = await run(recording(briefs), home);
      expect(outcome).toMatchObject({ ticket: 'docs:A', end_reason: 'done', reached: 'reviewed' });
      expect(beats[0].executor).toEqual({ provides: ['inference:codegen-implement', 'inference:review'] });
      expect(briefs.map((b) => [b.leg, b.needs])).toEqual([['implement', ['inference:codegen-implement']], ['review', ['inference:review']]]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 240_000);

  it('S-BTN-370 the brief of a run making several blind passes names how many; one making one names none (B-433)', async () => {
    const course = { ...COURSE, legs: { ...COURSE.legs, review: { ...COURSE.legs.review, passes: { count: 2, on: 'first-run' } } } };
    git.registry = [courseEntry(3, 3, { course })];
    const { home, sha } = writeHome(course);
    boardSha = sha;
    await postBoard();
    const briefs: Brief[] = [];
    try {
      const { outcome } = await run(recording(briefs), home);
      expect(outcome).toMatchObject({ ticket: 'docs:A', end_reason: 'done', reached: 'reviewed' });
      expect(briefs.map((b) => [b.leg, b.passes])).toEqual([['implement', undefined], ['review', 2]]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 240_000);

  it('a pinned executor states its own, and one that provides no need is offered no leg requiring it', async () => {
    const { home, sha } = writeHome();
    boardSha = sha;
    await postBoard();
    const briefs: Brief[] = [];
    try {
      const { outcome, beats } = await run(recording(briefs, ['checks:withheld-credentials']), home);
      expect(outcome).toBeNull();
      expect(beats[0].executor).toEqual({ provides: ['checks:withheld-credentials'] });
      expect(briefs).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 240_000);
});

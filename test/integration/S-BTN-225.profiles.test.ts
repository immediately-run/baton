// S-BTN-225 the entry in force (BATON_SPEC §15, §11.3 R-BTN-127, §2.2 R-BTN-56/R-BTN-137):
// profiles.json switches the CLI's arena, and the arena in force — `--arena`, `--profile`,
// `--checkout`, BATON_ARENA, BATON_CHECKOUT, then the file's `default` — supplies the arena a
// command's missing <arena> and bare ticket ids read in, and the origin a missing
// --url/BATON_URL calls. Must hold: `baton profile use fieldhouse`, then `baton board` reads
// Fieldhouse's board with no other argument; a bare ticket id resolves in the arena in force; a
// positional arena and a qualified id win over every source; `--arena` and `--profile` naming
// different arenas exit 2; a profile whose origin differs from --url/BATON_URL exits 2 naming
// both, never guessing across origins (R-BTN-56); with several profiles and none in force a
// command that needs an arena exits 2 listing them, never picking one; `--checkout <path>` and
// `--profile <name>` start a runner on that checkout.
// The unit halves — the malformed-file refusals, the `profile add` rules — live in
// test/unit/profiles.test.ts; the old names' refusals in S-BTN-426.
// Node only: it runs the CLI's entry in this process, ssh-keygen and git.
import { describe, it, expect, beforeEach, afterEach, inject } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../../cli/baton.mjs';
import { parseRunArgs } from '../../src/runner/main';
import { keyCall, ORIGIN, payload, setAdminKeys, setClock, syncCall, syncToken } from '../helpers';
import { makeKey, type TestKey } from '../lib/sshKeys';
import { call as hostCall } from '#host';

const board = inject('board') as { shas: Record<string, string>; states: Record<string, { items?: unknown[]; state?: { items: unknown[] }; ready: string[] }> };

let admin: TestKey;
/** One key file owning both repositories the reads cross — Fieldhouse's, added to docs'. */
let keyFile: string;

/** The CLI in this process against the local host: each request's target captured, the answer
 *  printed as the command prints it, the exit code returned; a thrown refusal rejects. */
async function cli(argv: string[], env: Record<string, string | undefined> = {}): Promise<{ code: number; out: string; err: string; urls: string[] }> {
  const urls: string[] = [];
  const outs: string[] = [];
  const errs: string[] = [];
  const was = globalThis.fetch;
  const out = process.stdout.write;
  const error = process.stderr.write;
  const saved: Record<string, string | undefined> = {};
  for (const [n, v] of Object.entries(env)) {
    saved[n] = process.env[n];
    if (v === undefined) delete process.env[n];
    else process.env[n] = v;
  }
  process.stdout.write = ((x: unknown) => { outs.push(String(x)); return true; }) as typeof process.stdout.write;
  process.stderr.write = ((x: unknown) => { errs.push(String(x)); return true; }) as typeof process.stderr.write;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url instanceof Request ? url.url : url);
    urls.push(target);
    return hostCall(new Request(target, init));
  }) as typeof fetch;
  try {
    const code = await main(argv);
    return { code, out: outs.join(''), err: errs.join(''), urls };
  } finally {
    globalThis.fetch = was;
    process.stdout.write = out;
    process.stderr.write = error;
    for (const [n, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[n];
      else process.env[n] = v;
    }
  }
}

let dir: string;
let cfg: string;
let wasCwd: string;
const savedEnv: Record<string, string | undefined> = {};

beforeEach(async () => {
  // The CLI signs at the wall clock (ssh-keygen), so Baton's clock follows it (cli.test.ts's rule).
  await setClock(Date.now());
  admin = await makeKey('ssh-ed25519', 'admin');
  await setAdminKeys(admin);
  // Fieldhouse: registered, owned by a key file the CLI signs with, its board synced — so
  // `baton board` has a real board to read. The same key owns docs, whose seeded board the
  // bare-id case reads; docs and baton are the instance's own seeds.
  dir = mkdtempSync(join(tmpdir(), 'baton-s225-'));
  keyFile = join(dir, 'the.key');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', keyFile], { stdio: 'ignore' });
  const pub = execFileSync('cat', [`${keyFile}.pub`], { encoding: 'utf8' }).trim().split(' ').slice(0, 2).join(' ');
  expect((await keyCall(admin, '/v1/admin/arenas', {
    id: 'fieldhouse', github: 'immediately-run/fieldhouse', default_branch: 'main',
    sync_workflow: '.github/workflows/baton-sync.yml', owner_keys: [pub],
  })).status).toBe(200);
  expect((await keyCall(admin, '/v1/admin/arenas', { id: 'docs', owner_keys_add: [pub] })).status).toBe(200);
  await syncCall('/v1/sync/board', payload(board.shas.A, null, board.states.A));
  await syncCall('/v1/sync/board', payload('e'.repeat(40), null, board.states.A),
    await syncToken({ repository: 'immediately-run/fieldhouse', job_workflow_ref: 'immediately-run/fieldhouse/.github/workflows/baton-sync.yml@refs/heads/main' }));
  // The configuration the CLI reads: its own XDG_CONFIG_HOME, no leg variables (this suite may
  // run inside one), and a cwd that is no checkout.
  cfg = mkdtempSync(join(tmpdir(), 'baton-s225-cfg-'));
  for (const n of ['BATON_ARENA', 'BATON_CHECKOUT', 'BATON_URL', 'BATON_KEY_FILE', 'BATON_TOKEN', 'BATON_KEY', 'BATON_PARENT', 'XDG_CONFIG_HOME']) {
    savedEnv[n] = process.env[n];
    delete process.env[n];
  }
  process.env.XDG_CONFIG_HOME = cfg;
  wasCwd = process.cwd();
  process.chdir(dir);
});

afterEach(() => {
  process.chdir(wasCwd);
  for (const [n, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[n];
    else process.env[n] = v;
  }
  rmSync(dir, { recursive: true, force: true });
  rmSync(cfg, { recursive: true, force: true });
});

/** profiles.json as the operator's would be: the instance's three arenas, all at its origin. */
function profilesJson(default_?: string, extra: Record<string, unknown> = {}): string {
  const file = {
    ...(default_ != null ? { default: default_ } : {}),
    profiles: {
      docs: { origin: ORIGIN, arena: 'docs' },
      fieldhouse: { origin: ORIGIN, arena: 'fieldhouse' },
      baton: { origin: ORIGIN, arena: 'baton' },
      ...extra,
    },
  };
  mkdirSync(join(cfg, 'baton'), { recursive: true });
  const path = join(cfg, 'baton', 'profiles.json');
  writeFileSync(path, JSON.stringify(file));
  return path;
}

/** A checkout of Fieldhouse: its remote names the arena, its .baton/baton.json the origin. */
function fieldhouseCheckout(): string {
  const checkout = mkdtempSync(join(tmpdir(), 'baton-s225-checkout-'));
  execFileSync('git', ['init', '-q', checkout]);
  execFileSync('git', ['-C', checkout, 'remote', 'add', 'origin', 'https://github.com/immediately-run/fieldhouse.git']);
  mkdirSync(join(checkout, '.baton'));
  writeFileSync(join(checkout, '.baton', 'baton.json'), JSON.stringify({ baton_url: ORIGIN }));
  return checkout;
}

describe('S-BTN-225 the entry in force (R-BTN-127)', () => {
  it('`baton profile use fieldhouse`, then `baton board` reads Fieldhouse\'s board with no other argument', async () => {
    profilesJson();
    expect((await cli(['profile', 'use', 'fieldhouse'])).code).toBe(0);
    const read = await cli(['board', '-i', keyFile]);
    expect(read.code).toBe(0);
    const answer = JSON.parse(read.out) as { arena: { id: string }; ready: { arena_id: string }[] };
    expect(answer.arena.id).toBe('fieldhouse');
    expect(answer.ready.length).toBeGreaterThan(0);
    expect(answer.ready.every((r) => r.arena_id === 'fieldhouse')).toBe(true);
  });

  it('a bare ticket id resolves in the arena in force; a qualified id wins over every source', async () => {
    profilesJson('fieldhouse');
    expect((await cli(['ticket', 'history', 'R3-9001', '-i', keyFile])).urls[0]).toBe(`${ORIGIN}/v1/arenas/fieldhouse/tickets/R3-9001/history`);
    // An arena that holds the ticket answers it: docs' seeded board has R3-9001.
    const show = await cli(['ticket', 'show', 'R3-9001', '-i', keyFile], { BATON_ARENA: 'docs' });
    expect(show.code).toBe(0);
    expect(show.urls[0]).toBe(`${ORIGIN}/v1/arenas/docs/tickets/R3-9001`);
    // The qualified id wins over the default, BATON_ARENA and --profile alike.
    expect((await cli(['ticket', 'show', 'docs:R3-9001', '-i', keyFile, '--profile', 'baton'], { BATON_ARENA: 'fieldhouse' })).urls[0])
      .toBe(`${ORIGIN}/v1/arenas/docs/tickets/R3-9001`);
  });

  it('--arena, --profile, --checkout, BATON_ARENA and BATON_CHECKOUT override the default in that order; a positional arena overrides them all', async () => {
    profilesJson('fieldhouse');
    const checkout = fieldhouseCheckout();
    try {
      expect((await cli(['board', '--arena', 'docs', '-i', keyFile])).urls[0]).toBe(`${ORIGIN}/v1/arenas/docs/board`);
      expect((await cli(['board', '--profile', 'baton', '-i', keyFile])).urls[0]).toBe(`${ORIGIN}/v1/arenas/baton/board`);
      expect((await cli(['board', '-i', keyFile], { BATON_ARENA: 'baton' })).urls[0]).toBe(`${ORIGIN}/v1/arenas/baton/board`);
      expect((await cli(['board', '-i', keyFile], { BATON_ARENA: 'docs' })).urls[0]).toBe(`${ORIGIN}/v1/arenas/docs/board`);
      expect((await cli(['board', '--profile', 'docs', '-i', keyFile], { BATON_ARENA: 'baton' })).urls[0]).toBe(`${ORIGIN}/v1/arenas/docs/board`);
      expect((await cli(['board', '--checkout', checkout, '-i', keyFile], { BATON_ARENA: 'baton' })).urls[0]).toBe(`${ORIGIN}/v1/arenas/fieldhouse/board`);
      expect((await cli(['board', '-i', keyFile], { BATON_ARENA: 'docs', BATON_CHECKOUT: checkout })).urls[0]).toBe(`${ORIGIN}/v1/arenas/docs/board`);
      profilesJson('docs');
      expect((await cli(['board', '-i', keyFile], { BATON_CHECKOUT: checkout })).urls[0]).toBe(`${ORIGIN}/v1/arenas/fieldhouse/board`);
      expect((await cli(['board', 'docs', '-i', keyFile, '--profile', 'baton'], { BATON_ARENA: 'fieldhouse' })).urls[0]).toBe(`${ORIGIN}/v1/arenas/docs/board`);
    } finally {
      rmSync(checkout, { recursive: true, force: true });
    }
  });

  it('--arena and --profile naming different arenas exit 2, both named', async () => {
    profilesJson('fieldhouse');
    await expect(cli(['board', '--arena', 'docs', '--profile', 'baton', '-i', keyFile])).rejects.toThrow('--arena docs and --profile baton (arena baton) name different arenas');
  });

  it('a profile whose origin differs from --url/BATON_URL exits 2 naming both, never guessing across origins (R-BTN-56)', async () => {
    profilesJson('fieldhouse');
    await expect(cli(['board', '-i', keyFile, '--url', 'https://another-baton.example'])).rejects.toThrow(
      `the arena in force (fieldhouse, from default) is on origin ${ORIGIN}, but --url/BATON_URL names https://another-baton.example — never guess across origins`,
    );
    await expect(cli(['board', '-i', keyFile], { BATON_URL: 'https://another-baton.example' })).rejects.toThrow('never guess across origins (R-BTN-56)');
  });

  it('several profiles and none in force: a command that needs an arena exits 2 listing them, never picking one', async () => {
    profilesJson();
    await expect(cli(['board', '-i', keyFile])).rejects.toThrow('no arena in force and none named — name one, or baton profile use one of: docs, fieldhouse, baton');
  });

  it('--checkout <path> and --profile <name> start a runner on that checkout', async () => {
    const checkout = mkdtempSync(join(tmpdir(), 'baton-s225-run-'));
    try {
      profilesJson(undefined, { relay: { origin: ORIGIN, arena: 'docs', checkout } });
      // The runner works the checkout in force (R-BTN-131); runMain's proof is runner-main.test.ts's.
      expect(parseRunArgs(['--checkout', checkout], {}).home).toBe(checkout);
      expect(parseRunArgs(['--profile', 'relay'], { XDG_CONFIG_HOME: cfg })).toMatchObject({ home: checkout, arena: 'docs' });
      expect(parseRunArgs([], { BATON_CHECKOUT: checkout }).home).toBe(checkout);
      expect(() => parseRunArgs(['--profile', 'docs'], { XDG_CONFIG_HOME: cfg })).toThrow('the profile docs names no checkout');
    } finally {
      rmSync(checkout, { recursive: true, force: true });
    }
  });
});

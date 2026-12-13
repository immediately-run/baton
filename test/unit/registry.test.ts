// R3-1231 part 2a — the repository registry (BATON_SPEC §2a R-BTN-47, §10.3 R-BTN-15): a
// registration is checked before it is written and is insert-only; the BATON_REPOSITORIES seed
// never changes a repository Baton knows; a sync token binds to exactly one repository's
// workflow on its default branch; a dispatch names that repository's workflow. S-BTN-26.
import { describe, it, expect, vi } from 'vitest';
import { dispatchWorkflow } from '../../src/core/dispatch';
import { checkRegistration } from '../../src/core/registry';
import { branchMatches } from '../../src/core/claims';
import { checkRegistry } from '../../src/core/courses';
import type { DispatchTarget } from '../../src/core/ports';
import { rows, withCore, retireRepositoryIn, setUnblockedTriggerIn, SYNC_REPO_PATH } from '../helpers';
import { makeKey } from '../lib/sshKeys';

const OPS = { id: 'ops', github: 'immediately-run/ops', default_branch: 'trunk', sync_workflow: '.github/workflows/sync.yml' };
const claimsOf = (repository: string, workflow: string, branch = 'trunk') =>
  ({ repository, ref: `refs/heads/${branch}`, job_workflow_ref: `${repository}/.github/workflows/${workflow}@refs/heads/${branch}` });

describe('checkRegistration', () => {
  it('fills the defaults and keeps what it was given', () => {
    expect(checkRegistration(OPS)).toEqual({
      ...OPS, forge_repo_id: null, weight: 100, transcript_repos: [], cut_over: false,
      // R-BTN-92/93 (R3-1262): a GitHub repository's forge fields and CI identity default from its path.
      forge: 'github', remote: 'https://github.com/immediately-run/ops.git', web_base: 'https://github.com/immediately-run/ops',
      ci_identity: { kind: 'github-actions' }, sync_keys: [], dispatch: { kind: 'github-app' },
    });
  });

  it.each([
    ['an id with a colon (it would split a qualified id)', { id: 'o:ps' }],
    ['an upper-case id', { id: 'Ops' }],
    ['a GitHub name without an owner', { github: 'ops' }],
    ['a branch with ..', { default_branch: 'a..b' }],
    ['a workflow outside .github/workflows', { sync_workflow: 'sync.yml' }],
    ['a negative weight', { weight: -1 }],
    ['a fractional weight', { weight: 1.5 }],
    ['a transcript repository that is not owner/name', { transcript_repos: ['x'] }],
    ['a cut_over that is not boolean', { cut_over: 'yes' }],
  ])('refuses %s', (_what, over) => {
    expect(() => checkRegistration({ ...OPS, ...over })).toThrow(expect.objectContaining({ code: 'invalid-params' }));
  });
});

describe('the registry', () => {
  it('the deployment seed registered docs and baton, with their board heads waiting for a first snapshot', async () => {
    expect(await rows(`SELECT id, github, weight, cutover_at FROM repositories`)).toEqual([
      { id: 'docs', github: 'immediately-run/docs', weight: 100, cutover_at: null },
      // R3-1266: this repository itself, cut over from its first ticket (R-BTN-28).
      { id: 'baton', github: 'immediately-run/baton', weight: 100, cutover_at: expect.any(Number) },
    ]);
    expect(await rows(`SELECT repository_id, sha FROM board_head`)).toEqual([{ repository_id: 'docs', sha: null }, { repository_id: 'baton', sha: null }]);
  });

  it('is insert-only: a known id or GitHub repository (in any case) is refused', async () => {
    await withCore((c) => {
      c.registry.register(OPS);
      expect(() => c.registry.register({ ...OPS, github: 'immediately-run/other' })).toThrow(/already registered/);
      expect(() => c.registry.register({ ...OPS, id: 'ops2', github: 'Immediately-Run/OPS' })).toThrow(/already registered/);
    });
    expect(await rows(`SELECT id FROM repositories ORDER BY id`)).toEqual([{ id: 'baton' }, { id: 'docs' }, { id: 'ops' }]);
  });

  it('the seed adds what is new and leaves a known repository as it is; a malformed one throws', async () => {
    await withCore((c) => {
      const seed = (v: unknown) => c.registry.seed({ BATON_REPOSITORIES: JSON.stringify(v) } as never);
      expect(seed([{ ...OPS, weight: 7 }, { id: 'docs', github: 'immediately-run/docs', default_branch: 'other', sync_workflow: '.github/workflows/x.yml' }])).toEqual(['ops']);
      expect(c.registry.get('docs')!.default_branch).toBe('main');
      expect(seed([{ ...OPS, weight: 9 }])).toEqual([]);
      expect(c.registry.get('ops')!.weight).toBe(7);
      expect(() => c.registry.seed({ BATON_REPOSITORIES: '{' } as never)).toThrow(/not JSON/);
      expect(() => seed({ id: 'x' })).toThrow(/array/);
      expect(() => seed([{ id: 'bad id' }])).toThrow(expect.objectContaining({ code: 'invalid-params' }));
    });
  });

  it('S-BTN-26: a legacy seed starts twice without registering any mirror authority', async () => {
    const sync = await makeKey('ssh-ed25519', 'seed-sync');
    const mirror = await makeKey('ssh-ed25519', 'retired-seed-mirror');
    const gitlab = {
      id: 'lab', github: 'group/project', forge: 'gitlab', default_branch: 'main',
      web_base: 'https://gitlab.example.test/group/project', remote: 'https://gitlab.example.test/group/project.git',
      ci_identity: { kind: 'gitlab-ci', issuer: 'https://gitlab.example.test', mirror: false },
    };
    const configured = { ...OPS, mirror_workflow: null };
    const keyed = { ...OPS, sync_keys: [{ public_key: sync.publicKey, role: 'sync' }, { public_key: mirror.publicKey, role: 'mirror' }] };
    for (const entry of [configured, gitlab, keyed]) {
      expect(() => checkRegistration(entry)).toThrow(expect.objectContaining({ code: 'invalid-params' }));
    }
    const config = {
      BATON_ORIGIN: 'https://baton.example.test', OIDC_ISSUER: 'https://issuer.example.test', OIDC_JWKS_URL: 'https://issuer.example.test/keys',
      BATON_REPOSITORIES: JSON.stringify([{ ...configured, sync_keys: keyed.sync_keys }, gitlab]),
    };
    await withCore(async (c) => {
      expect(c.registry.seed(config)).toEqual(['ops', 'lab']);
      await c.registry.seedSyncKeys(config, []);
      expect(c.registry.seed(config)).toEqual([]);
      await c.registry.seedSyncKeys(config, []);
      expect(c.registry.get('lab')?.ci_identity).toEqual({ kind: 'gitlab-ci', issuer: gitlab.ci_identity.issuer });
      expect(c.registry.syncKey(sync.fingerprint)).toMatchObject({ repository: 'ops', role: 'sync' });
      expect(c.registry.syncKey(mirror.fingerprint)).toBeNull();
    });
    expect(await rows('SELECT role FROM sync_keys WHERE fingerprint = ?', mirror.fingerprint)).toEqual([]);
  });

  it('R-BTN-15: a token binds to its repository’s workflow for the role, on its default branch', async () => {
    await withCore((c) => {
      c.registry.register(OPS);
      const forbidden = expect.objectContaining({ code: 'forbidden' });
      expect(c.registry.forSync(claimsOf('immediately-run/ops', 'sync.yml')).id).toBe('ops');
      // GitHub's spelling of the name may differ in case; the binding still holds.
      expect(c.registry.forSync(claimsOf('Immediately-Run/Ops', 'sync.yml')).id).toBe('ops');
      expect(() => c.registry.forSync(claimsOf('immediately-run/ops', 'sync.yml', 'main'))).toThrow(forbidden);
      expect(() => c.registry.forSync(claimsOf('immediately-run/ops', 'other.yml'))).toThrow(forbidden);
      // A workflow ref naming another repository's file does not pass for this one's.
      expect(() => c.registry.forSync({ ...claimsOf('immediately-run/ops', 'sync.yml'), job_workflow_ref: 'immediately-run/other/.github/workflows/sync.yml@refs/heads/trunk' })).toThrow(forbidden);
      retireRepositoryIn(c.store, 'ops', 1);
      expect(() => c.registry.forSync(claimsOf('immediately-run/ops', 'sync.yml'))).toThrow(forbidden);
      expect(c.registry.all().map((r) => r.id)).toEqual(['baton', 'docs']);
    });
  });

  it('a dispatch names the repository’s own workflow file and default branch', async () => {
    const sent = await withCore(async (c) => {
      c.registry.register(OPS);
      const got: DispatchTarget[] = [];
      (c as unknown as { ports: { dispatch: { send: (t: DispatchTarget) => Promise<boolean> } } }).ports.dispatch = { send: async (t) => (got.push(t), true) };
      c.syncWants.request('ops');
      expect(await c.dispatcher({ repository: 'ops', kind: 'sync' })).toBe(true);
      expect(await c.dispatcher({ repository: 'nope', kind: 'sync' })).toBe(false);
      return got;
    });
    expect(sent).toEqual([
      expect.objectContaining({ path: 'immediately-run/ops', workflow: 'sync.yml', ref: 'trunk' })]);
  });

  it('an unblocked dispatch sends the owners’ workflow with one `tickets` input; a trigger it cannot send is false (R-BTN-77)', async () => {
    const tickets = [{ ticket: 'docs:A', cleared: [{ kind: 'ticket', ref: 'docs:B' }] }];
    const sent = await withCore(async (c) => {
      c.registry.register(OPS);
      const got: DispatchTarget[] = [];
      (c as unknown as { ports: { dispatch: { send: (t: DispatchTarget) => Promise<boolean> } } }).ports.dispatch = { send: async (t) => (got.push(t), true) };
      // No trigger set: nothing to send.
      expect(await c.dispatcher({ repository: 'docs', kind: 'unblocked', tickets })).toBe(false);
      setUnblockedTriggerIn(c.store, 'docs', JSON.stringify({ kind: 'github-app', workflow: '.github/workflows/baton-unblocked.yml' }));
      expect(await c.dispatcher({ repository: 'docs', kind: 'unblocked', tickets })).toBe(true);
      // GitLab's and Gitea's adapters are R3-1263's: not sent.
      setUnblockedTriggerIn(c.store, 'ops', JSON.stringify({ kind: 'gitlab-trigger', project_id: 7, ref: 'trunk' }));
      expect(await c.dispatcher({ repository: 'ops', kind: 'unblocked', tickets })).toBe(false);
      return got;
    });
    expect(sent).toEqual([expect.objectContaining({ path: SYNC_REPO_PATH, workflow: 'baton-unblocked.yml', ref: 'main', inputs: { tickets: JSON.stringify(tickets) } })]);
  });

  it('dispatchWorkflow posts `inputs` only when the target has them', async () => {
    const bodies: unknown[] = [];
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      urls.push(url);
      bodies.push(JSON.parse(init.body as string));
      return new Response(null, { status: 204 });
    });
    try {
      expect(await dispatchWorkflow('tok', { path: SYNC_REPO_PATH, workflow: 'baton-unblocked.yml', ref: 'main', inputs: { tickets: '[]' } })).toBe(true);
      expect(await dispatchWorkflow('tok', { path: SYNC_REPO_PATH, workflow: 'baton-sync.yml', ref: 'main' })).toBe(true);
      expect(await dispatchWorkflow(undefined, { path: SYNC_REPO_PATH, workflow: 'baton-sync.yml', ref: 'main' })).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(urls).toEqual([`https://api.github.com/repos/${SYNC_REPO_PATH}/actions/workflows/baton-unblocked.yml/dispatches`, `https://api.github.com/repos/${SYNC_REPO_PATH}/actions/workflows/baton-sync.yml/dispatches`]);
    expect(bodies).toEqual([{ ref: 'main', inputs: { tickets: '[]' } }, { ref: 'main' }]);
  });

  it.each([
    ['plain text', () => new Response('<p>Workflow\r\n not found</p>', { status: 404 }), 'HTTP 404: Workflow not found'],
    ['bracket-prefixed plain text', () => new Response('[deploy] Invalid ref', { status: 422 }), 'HTTP 422: [deploy] Invalid ref'],
    ['plain text with a quoted parameter', () => new Response('Invalid ref', { status: 422, headers: { 'Content-Type': 'Text/Plain; note="a,b"; charset=UTF-8' } }), 'HTTP 422: Invalid ref'],
    ['declared vendor JSON with parameters', () => new Response('{"message":"Invalid ref","metadata":"forge details"}', { status: 422, headers: { 'Content-Type': 'application/vnd.github+json; charset=UTF-8' } }), 'HTTP 422: Invalid ref'],
    ['JSON without a declared type', () => new Response(new TextEncoder().encode('{"message":"Invalid ref"}'), { status: 422 }), 'HTTP 422: Invalid ref'],
    ['non-JSON without a declared type', () => new Response(new TextEncoder().encode('Invalid ref'), { status: 422 }), 'HTTP 422'],
    ['oversized body', () => new Response('x'.repeat(8193), { status: 404 }), 'HTTP 404'],
    ['malformed JSON', () => new Response('{', { status: 404, headers: { 'Content-Type': 'application/json' } }), 'HTTP 404'],
    ['no body', () => new Response(null, { status: 404 }), 'HTTP 404'],
  ])('dispatchWorkflow reports %s safely', async (_case, reply, reason) => {
    vi.stubGlobal('fetch', async () => reply());
    try {
      await expect(dispatchWorkflow('test-dispatch-credential', { path: SYNC_REPO_PATH, workflow: 'baton-sync.yml', ref: 'main' })).rejects.toMatchObject({ message: reason });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('bounds a stalled refusal body and cancels it without waiting for cancellation', async () => {
    vi.useFakeTimers();
    let finishCancel: (() => void) | undefined;
    const cancel = vi.fn(() => new Promise<void>((resolve) => { finishCancel = resolve; }));
    const body = new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode('partial reason')); },
      cancel,
    });
    vi.stubGlobal('fetch', async () => new Response(body, { status: 422 }));
    try {
      await Promise.all([
        expect(dispatchWorkflow('test-dispatch-credential', { path: SYNC_REPO_PATH, workflow: 'baton-sync.yml', ref: 'main' })).rejects.toMatchObject({ status: 422, message: 'HTTP 422' }),
        vi.advanceTimersByTimeAsync(1000),
      ]);
      expect(cancel).toHaveBeenCalledOnce();
    } finally {
      finishCancel?.();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

describe('branch patterns (R-BTN-51, §6.3)', () => {
  it.each([
    ['claude/{ticket}-*', 'claude/R3-1231-x', 'R3-1231', true],
    ['claude/{ticket}-*', 'claude/R3-12310-x', 'R3-1231', false],
    ['claude/{ticket}-*', 'claude/R3-1231', 'R3-1231', false],
    ['claude/{repository}/{ticket}', 'claude/ops/T-1', 'T-1', true],
    ['claude/{repository}/{ticket}', 'claude/docs/T-1', 'T-1', false],
    ['feat.{ticket}', 'featX{ticket}'.replace('{ticket}', 'T-1'), 'T-1', false], // `.` is literal
    ['{ticket}*x*y', 'T-1-a-x-b-y', 'T-1', true],
    ['{ticket}*x*y', 'T-1-a-x-b-z', 'T-1', false],
    ['*/{ticket}', 'claude/x/T-1', 'T-1', true],
  ])('%s against %s (ticket %s): %s', (pattern, branch, local, want) => {
    expect(branchMatches(pattern as string, branch as string, local as string, 'ops')).toBe(want);
  });
});

describe('a branch pattern cannot stall the object (round 1, 1-B-0)', () => {
  it('four stars against a long branch that never matches return at once', () => {
    const t0 = performance.now();
    expect(branchMatches('*{ticket}*-*-*', 'a'.repeat(250) + 'b', 'T-1', 'ops')).toBe(false);
    expect(performance.now() - t0).toBeLessThan(50);
  });

  it('the registry refuses a pattern with more than four stars', () => {
    expect(() => checkRegistry([{ id: 'c', version: 1, min_runner_version: 1, course: {}, branch_pattern: 'claude/{ticket}*-*-*-*-*' }]))
      .toThrow(/at most 4 \*/);
  });
});

describe('the reserved branch namespaces (R-BTN-190, B-174)', () => {
  const entry = (branch_pattern: string) => ({ id: 'c', version: 1, min_runner_version: 1, course: {}, branch_pattern });

  it.each([
    ['baton-request/{ticket}', 'the namespace itself'],
    ['baton-request/{ticket}-*', 'with the usual trailing star'],
    ['BATON-REQUEST/{ticket}', 'case-insensitively, as branch names are compared'],
    ['baton-request/{repository}-{ticket}', 'with the repository beside the ticket'],
    ['baton-request/x{ticket}', 'a literal before the placeholder, once the prefix matches'],
    // Round 1, blocking: the PR courses' mapping reader substitutes `*` for {repository} — a
    // star that spans `/` — so the pattern it keeps must not claim the namespace under THAT
    // reading, whatever the literal-substituting reader (claims.ts) would do with it.
    ['baton-request{repository}{ticket}', 'the reader’s * spans the namespace’s slash'],
    ['{repository}/{ticket}', 'a repository placeholder standing for the whole namespace'],
  ])('the registry refuses %s (%s)', (branch_pattern) => {
    expect(() => checkRegistry([entry(branch_pattern as string)])).toThrow(/must not match baton-request\/\*/);
    // The previous pattern is refused the same way.
    expect(() => checkRegistry([{ ...entry('claude/{ticket}'), previous_branch_pattern: branch_pattern as string }])).toThrow(/must not match baton-request\/\*/);
  });

  it.each([
    ['claude/{ticket}-*', 'the default'],
    ['baton-{ticket}', 'an id never crosses the namespace’s slash'],
    ['baton-reques{ticket}', 'stopping one letter short of it'],
    ['{ticket}-request', 'a prefix-less pattern that cannot spell the slash either'],
  ])('the registry keeps %s (%s)', (branch_pattern) => {
    expect(checkRegistry([entry(branch_pattern as string)])[0].branch_pattern).toBe(branch_pattern);
  });
});


it('S-BTN-426 accepts a legacy registry post without trusting its retired metadata', () => {
  const current = { id: 'course', version: 1, min_runner_version: 1, branch_pattern: 'claude/{ticket}-*', course: { legs: { implement: {} } } };
  const legacy = { ...current, skill: 'baton-course', step_kinds: ['not-the-graph'] };
  expect(checkRegistry([legacy])).toStrictEqual(checkRegistry([current]));
  expect(checkRegistry([legacy])[0]).not.toHaveProperty('skill');
  expect(checkRegistry([legacy])[0]).not.toHaveProperty('step_kinds');
});

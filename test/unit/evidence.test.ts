// The sync's `std:git.evidence@1` attestations (BATON_SPEC §9.6 R-BTN-10, S-BTN-18): which
// evidence the sync looks at, where it asks, and what it never says.
import { describe, it, expect } from 'vitest';
import { attestEvidence, EVIDENCE_REQUESTS_MAX, type EvidencePorts } from '../../src/defaults/evidence';
import { evidenceApiPath, evidenceReader, prRepo } from '../../src/defaults/forges';
import type { ForgeRepo } from '../../src/defaults/forges/types';

const SHA = 'a'.repeat(40);
const HOME = prRepo({ forge: 'github', path: 'o/r', webBase: 'https://github.com/o/r' });

/** The ports the sync builds (cli.ts `evidencePorts`): git's answer, and the forge adapters'
 *  reads over a fake fetch, each request named `host/path` as the forge's API is asked. */
function ports(over: { hasCommit?: (sha: string) => boolean; statuses?: Record<string, number | null>; home?: ForgeRepo | null; known?: ForgeRepo[]; token?: boolean; repos?: Record<string, string[]>; start?: number } = {}) {
  const asked: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const u = new URL(String(input instanceof Request ? input.url : input));
    const key = `${u.host}${u.pathname}`;
    asked.push(key);
    const status = over.statuses && key in over.statuses ? over.statuses[key] : 404;
    if (status == null) throw new Error('unreachable');
    return new Response(null, { status });
  };
  const env = over.token === false ? {} : { GITHUB_TOKEN: 'tok' };
  const p: EvidencePorts = {
    hasCommit: over.hasCommit ?? (() => false),
    forgeRead: evidenceReader(over.home === undefined ? HOME : over.home, over.known ?? [], { env, fetchImpl }),
    reposOf: (ticket) => over.repos?.[ticket] ?? [],
    startAt: () => over.start ?? 0,
    log: () => {},
  };
  return { p, asked };
}

describe('the GitHub adapter\'s evidence forms', () => {
  it('reads the GitHub URL forms a leg names, and nothing else', () => {
    const at = (u: string) => evidenceApiPath('github', new URL(u))?.api ?? null;
    expect(at('https://github.com/o/r/pull/7#issuecomment-123')).toBe('/repos/o/r/issues/comments/123');
    expect(at('https://github.com/o/r/pull/7#pullrequestreview-9')).toBe('/repos/o/r/pulls/7/reviews/9');
    expect(at('https://github.com/o/r/pull/7#discussion_r55')).toBe('/repos/o/r/pulls/comments/55');
    expect(at('https://github.com/o/r/pull/7')).toBe('/repos/o/r/pulls/7');
    expect(at('https://github.com/o/r/issues/3#issuecomment-4')).toBe('/repos/o/r/issues/comments/4');
    expect(at(`https://github.com/o/r/commit/${SHA}`)).toBe(`/repos/o/r/commits/${SHA}`);
    expect(at('https://github.com/o/r/pull/7#something-else')).toBeNull();
    expect(at('https://github.com/o/r/pull/7/files')).toBeNull();
    expect(at('https://github.com/o/r/blob/main/x.md')).toBeNull();
    // Forges whose adapter reads no evidence answer none.
    expect(evidenceApiPath('gitea', new URL('https://gitea.com/o/r/pulls/7'))).toBeNull();
    expect(evidenceApiPath('gitlab', new URL('https://gitlab.com/o/r/-/merge_requests/7'))).toBeNull();
  });
});

describe('attestEvidence', () => {
  it('attests a commit git has without asking the forge, and asks the home forge for one it lacks', async () => {
    const { p, asked } = ports({ hasCommit: (s) => s === SHA, statuses: { [`api.github.com/repos/o/r/commits/${'b'.repeat(40)}`]: 200 } });
    const out = await attestEvidence([{ ticket: 'T-1', claim: 1, evidence: SHA }, { ticket: 'T-2', claim: 2, evidence: 'b'.repeat(40) }, { ticket: 'T-3', claim: 3, evidence: 'c'.repeat(40) }], p);
    expect(out.map((a) => [a.value.claim, a.value.found])).toEqual([[1, true], [2, true], [3, false]]);
    expect(asked).toEqual([`api.github.com/repos/o/r/commits/${'b'.repeat(40)}`, `api.github.com/repos/o/r/commits/${'c'.repeat(40)}`]);
    expect(out[0]).toEqual({ type: 'std:git.evidence@1', ticket: 'T-1', ref: '1', value: { claim: 1, evidence: SHA, found: true } });
  });

  const code = (path: string) => prRepo({ forge: 'github', path, webBase: `https://github.com/${path}` })!;
  const at = (path: string, sha = SHA) => `api.github.com/repos/${path}/commits/${sha}`;
  const one = [{ ticket: 'T-1', claim: 1, evidence: SHA }];

  it('finds a commit in a repository the ticket names, and never asks one it does not', async () => {
    const known = [code('o/code'), code('o/other')];
    const named = ports({ known, repos: { 'T-1': ['o/code'] }, statuses: { [at('o/code')]: 200 } });
    expect((await attestEvidence(one, named.p)).map((a) => a.value.found)).toEqual([true]);
    expect(named.asked).toEqual([at('o/r'), at('o/code')]);
    const unnamed = ports({ known, repos: { 'T-1': ['o/code'], 'T-2': ['o/other'] }, statuses: { [at('o/other')]: 200 } });
    expect((await attestEvidence(one, unnamed.p)).map((a) => a.value.found)).toEqual([false]);
    expect(unnamed.asked).toEqual([at('o/r'), at('o/code')]);
  });

  it('asks no code repository for a commit the home has', async () => {
    const over = { known: [code('o/code')], repos: { 'T-1': ['o/code'] } };
    const inGit = ports({ ...over, hasCommit: () => true });
    expect((await attestEvidence(one, inGit.p)).map((a) => a.value.found)).toEqual([true]);
    expect(inGit.asked).toEqual([]);
    const onForge = ports({ ...over, statuses: { [at('o/r')]: 200 } });
    expect((await attestEvidence(one, onForge.p)).map((a) => a.value.found)).toEqual([true]);
    expect(onForge.asked).toEqual([at('o/r')]);
  });

  it('says a commit is not found only when the home and every named repository answered so', async () => {
    const known = [code('o/a'), code('o/b')];
    const repos = { 'T-1': ['o/a', 'o/b'] };
    const found = async (statuses: Record<string, number | null>, over: object = {}) =>
      (await attestEvidence(one, ports({ known, repos, statuses, ...over }).p)).map((a) => a.value.found);
    expect(await found({})).toEqual([false]);
    for (const silent of ['o/r', 'o/a', 'o/b']) {
      expect(await found({ [at(silent)]: 500 }), silent).toEqual([]);
      expect(await found({ [at(silent)]: null }), silent).toEqual([]);
    }
    expect(await found({ [at('o/a')]: 500, [at('o/b')]: 200 })).toEqual([true]);
    expect(await found({ [at('o/r')]: 500, [at('o/a')]: 200 })).toEqual([true]);
    // A named repository that is not registered, or that no credential reads, was not asked.
    expect(await found({}, { known: [code('o/a')] })).toEqual([]);
    expect(await found({}, { token: false })).toEqual([]);
  });

  it('stops at the first repository that has the commit', async () => {
    const { p, asked } = ports({ known: [code('o/a'), code('o/b')], repos: { 'T-1': ['o/a', 'o/b'] }, statuses: { [at('o/a')]: 200, [at('o/b')]: 500 } });
    expect((await attestEvidence(one, p)).map((a) => a.value.found)).toEqual([true]);
    expect(asked).toEqual([at('o/r'), at('o/a')]);
  });

  it('starts where the run says and wraps round, so ends never found cannot hold up the rest', async () => {
    const url = (n: number) => `https://github.com/o/r/pull/${n}`;
    const list = Array.from({ length: EVIDENCE_REQUESTS_MAX + 5 }, (_, i) => ({ ticket: 'T-1', claim: i + 1, evidence: url(i + 1) }));
    const { p } = ports({ start: EVIDENCE_REQUESTS_MAX });
    const claims = (await attestEvidence(list, p)).map((a) => a.value.claim);
    expect(claims.slice(0, 6)).toEqual([61, 62, 63, 64, 65, 1]);
    expect(claims).toHaveLength(EVIDENCE_REQUESTS_MAX);
  });

  it('reads a named repository on the home\'s forge, under the home\'s owner, when the arena registers none', async () => {
    const { p, asked } = ports({ repos: { 'T-1': ['o/code'] }, statuses: { [at('o/code')]: 200 } });
    expect((await attestEvidence(one, p)).map((a) => a.value.found)).toEqual([true]);
    expect(asked).toEqual([at('o/r'), at('o/code')]);
    // Another owner's repository is out of reach by name (R-BTN-140): not asked, so no answer.
    const far = ports({ repos: { 'T-1': ['i/code'] }, statuses: { [at('i/code')]: 200 } });
    expect(await attestEvidence(one, far.p)).toEqual([]);
    expect(far.asked).toEqual([at('o/r')]);
  });

  it('counts each repository asked against the budget, and leaves an end it cut short unanswered', async () => {
    const { p, asked } = ports({ known: [code('o/code')], repos: { 'T-1': ['o/code'] } });
    const sha = (n: number) => n.toString(16).padStart(40, '0');
    const out = await attestEvidence(Array.from({ length: EVIDENCE_REQUESTS_MAX }, (_, i) => ({ ticket: 'T-1', claim: i + 1, evidence: sha(i + 1) })), p);
    expect(asked).toHaveLength(EVIDENCE_REQUESTS_MAX);
    expect(out).toHaveLength(Math.floor(EVIDENCE_REQUESTS_MAX / 2));
  });

  it('says found only on 200 and not found only on 404, 410 or 422; any other answer is no answer', async () => {
    const u = (n: number) => `https://github.com/o/r/pull/7#issuecomment-${n}`;
    const { p } = ports({ statuses: { 'api.github.com/repos/o/r/issues/comments/1': 200, 'api.github.com/repos/o/r/issues/comments/2': 404, 'api.github.com/repos/o/r/issues/comments/3': 500, 'api.github.com/repos/o/r/issues/comments/4': null, 'api.github.com/repos/o/r/issues/comments/5': 403 } });
    const out = await attestEvidence([1, 2, 3, 4, 5].map((n) => ({ ticket: 'T-1', claim: n, evidence: u(n) })), p);
    expect(out.map((a) => [a.value.claim, a.value.found])).toEqual([[1, true], [2, false]]);
  });

  it('never sends the token to a host it does not know, nor reads a URL form it cannot check', async () => {
    const { p, asked } = ports();
    const out = await attestEvidence([
      { ticket: 'T-1', claim: 1, evidence: 'https://evil.example/o/r/pull/7#issuecomment-1' },
      { ticket: 'T-1', claim: 2, evidence: 'http://github.com/o/r/pull/7#issuecomment-1' },
      { ticket: 'T-1', claim: 3, evidence: 'https://github.com/o/r/blob/main/README.md' },
      { ticket: 'T-1', claim: 4, evidence: 'not a url' },
    ], p);
    expect(out).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('without a token, looks only at git: a missing commit is not found, a URL is not looked at', async () => {
    const { p, asked } = ports({ token: false });
    const out = await attestEvidence([{ ticket: 'T-1', claim: 1, evidence: SHA }, { ticket: 'T-1', claim: 2, evidence: 'https://github.com/o/r/pull/7' }], p);
    expect(out.map((a) => [a.value.claim, a.value.found])).toEqual([[1, false]]);
    expect(asked).toEqual([]);
  });

  it('spends at most its budget a run, in the list\'s order, leaving the rest unanswered', async () => {
    const { p, asked } = ports({ statuses: {} });
    const list = Array.from({ length: EVIDENCE_REQUESTS_MAX + 5 }, (_, i) => ({ ticket: 'T-1', claim: i + 1, evidence: `https://github.com/o/r/pull/${i + 1}` }));
    const out = await attestEvidence(list, p);
    expect(asked).toHaveLength(EVIDENCE_REQUESTS_MAX);
    expect(out.map((a) => a.value.claim)).toEqual(list.slice(0, EVIDENCE_REQUESTS_MAX).map((u) => u.claim));
  });

  it('asks the forge each evidence is on, as its adapter reads it: a registered host at its own API, a forge with no evidence reader never', async () => {
    const ghe = prRepo({ forge: 'github', path: 'c/x', webBase: 'https://ghe.example/c/x' })!;
    const gitea = prRepo({ forge: 'gitea', path: 'o/r', webBase: 'https://gitea.example/o/r' })!;
    const { p, asked } = ports({ known: [ghe, gitea], statuses: { 'ghe.example/api/v3/repos/c/x/pulls/3': 200 } });
    const out = await attestEvidence([
      { ticket: 'T-1', claim: 1, evidence: 'https://ghe.example/c/x/pull/3' },
      { ticket: 'T-1', claim: 2, evidence: 'https://gitea.example/o/r/pulls/3' },
    ], p);
    expect(out.map((a) => [a.value.claim, a.value.found])).toEqual([[1, true]]);
    expect(asked).toEqual(['ghe.example/api/v3/repos/c/x/pulls/3']);
    // A home on a forge whose adapter reads no evidence: a commit git lacks is not found, unasked.
    const plain = ports({ home: gitea });
    expect((await attestEvidence([{ ticket: 'T-1', claim: 3, evidence: SHA }], plain.p)).map((a) => a.value.found)).toEqual([false]);
    expect(plain.asked).toEqual([]);
  });
});

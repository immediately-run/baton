import { exportPKCS8, generateKeyPair } from 'jose';
import { expect, it, vi } from 'vitest';
import { readGitHubRelease } from '../../src/core/githubRelease';
import { releaseSpec } from '../../src/core/validate';
import { observeReleaseNeeds } from '../../src/defaults/release-needs';

it('parses each release source and preserves bare scoped npm', () => {
  expect(releaseSpec('@scope/pkg@1.2.3')).toEqual({ source: 'npm', name: '@scope/pkg', version: '1.2.3' });
  expect(releaseSpec('npm:@scope/pkg@1.2.3')).toEqual(releaseSpec('@scope/pkg@1.2.3'));
  expect(releaseSpec('go:example.com/Module@v2.0.0+incompatible')).toEqual({ source: 'go', name: 'example.com/Module', version: 'v2.0.0+incompatible' });
  expect(releaseSpec('repo:release-target@release/1.2.3')).toEqual({ source: 'repo', name: 'release-target', version: 'release/1.2.3' });
});

it.each(['unknown:pkg@1.2.3', 'npm:pkg@latest', 'npm:pkg@^1.2.3', 'go:example.org/mod@v1.2',
  'go:example.org/../mod@v1.2.3', 'go:https://example.org/mod@v1.2.3', 'repo:other/target@v1',
  'repo:target@../v1', `npm:${'p'.repeat(120)}@1.2.3`])('refuses invalid release text %s', (text) => {
  expect(releaseSpec(text)).toBeNull();
});

it('leaves a Go release unmet for absence, a wrong version, a redirect or a timeout', async () => {
  const need = { kind: 'release' as const, text: 'go:example.com/Mod@v1.0.0', met: false };
  const read = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ Version: 'v1.0.0' }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ Version: 'v2.0.0' }))
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'https://other.invalid' } }))
    .mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'));
  for (const met of [true, false, false, false, false]) {
    await observeReleaseNeeds([need], read);
    expect(need.met).toBe(met);
  }
  expect(read).toHaveBeenCalledTimes(5);
  expect(read).toHaveBeenCalledWith('https://proxy.golang.org/example.com/!mod/@v/v1.0.0.info',
    expect.objectContaining({ credentials: 'omit', redirect: 'error', signal: expect.anything() }));
});

it('reads an exact published release with an immutable-id, contents-read GitHub token', async () => {
  const key = await exportPKCS8((await generateKeyPair('RS256', { extractable: true })).privateKey);
  const config = { BATON_ORIGIN: '', OIDC_ISSUER: '', OIDC_JWKS_URL: '', BATON_GITHUB_APP_ID: '123', BATON_GITHUB_APP_KEY: key };
  const target = { path: 'example/private', id: '412' };
  const signal = new AbortController().signal;
  const read = vi.fn<typeof fetch>();
  const lookup = (reply: Response, id = 412) => {
    read.mockReset()
      .mockResolvedValueOnce(Response.json({ id: 21 }))
      .mockResolvedValueOnce(Response.json({ token: 'fake-installation' }))
      .mockResolvedValueOnce(Response.json({ id, node_id: 'sample-node' }))
      .mockResolvedValueOnce(reply);
    return readGitHubRelease(config, target, 'v1.2.3', 1_000_000, signal, read);
  };
  const graph = (tagName: string, isDraft = false) => Response.json({ data: { node: { nameWithOwner: target.path, release: { tagName, isDraft } } } });
  expect(await lookup(graph('v1.2.3'))).toBe(true);
  expect(read.mock.calls.map(([url]) => url)).toEqual([
    'https://api.github.com/repos/example/private/installation', 'https://api.github.com/app/installations/21/access_tokens',
    'https://api.github.com/repositories/412', 'https://api.github.com/graphql',
  ]);
  expect(JSON.parse(read.mock.calls[1][1]!.body as string)).toEqual({ repository_ids: [412], permissions: { contents: 'read' } });
  expect(JSON.parse(read.mock.calls[3][1]!.body as string).variables).toEqual({ id: 'sample-node', tag: 'v1.2.3' });
  expect(new Headers(read.mock.calls[3][1]!.headers).get('Authorization')).toBe('Bearer fake-installation');
  expect(read.mock.calls.every(([, opts]) => opts?.redirect === 'manual' && opts.signal === signal)).toBe(true);
  expect(await lookup(graph('v1.2.4'))).toBe(false);
  expect(await lookup(graph('v1.2.3', true))).toBe(false);
  expect(await lookup(new Response(null, { status: 302, headers: { Location: 'https://other.invalid' } }))).toBe(false);
  expect(await lookup(graph('v1.2.3'), 413)).toBe(false);
  expect(read).toHaveBeenCalledTimes(3);
});

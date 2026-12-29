// Access: grants, owners and sync keys from one read, with signed-key guidance preserved.
// S-BTN-477 (B-732): who may act and within what scope leads; fingerprints and commands follow.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { COMMANDS } from '../../src/dashboard/screens/credentials/commands';
import { AccessScreen } from '../../src/dashboard/screens/credentials/AccessScreen';
import { mockFetch, refuse, renderApp, renderWithShell, repoList, repoRow, resetShell } from './helpers';
import { cliLines, expectNoControl, FP, FP2, HOSTILE, propsFor, tableText } from './readonlyFixture';

const GRANTS = '/v1/owner/docs/grants';
const T = Date.parse('2026-11-20T12:00:00Z');

const answer = {
  repository: 'docs',
  owners: [
    { repository_id: 'docs', fingerprint: FP, added_by: 'admin:seed', added_at: T, kind: 'ssh', human_only: true },
    { repository_id: 'docs', fingerprint: 'bak_0123456789abcdef', added_by: `owner:${FP}`, added_at: T, kind: 'api', human_only: false },
  ],
  grants: [
    { credential_id: FP2, hostname: 'lab-box', label: HOSTILE, repository_id: 'docs', capabilities: '["agent-venue","key:x"]', max_claims: 2,
      granted_by: `owner:${FP}`, granted_at: T, other_repositories: ['ops'] },
    { credential_id: 'SHA256:short', hostname: 'vm-2', label: null, repository_id: 'docs', capabilities: '[]', max_claims: 1,
      granted_by: `admin:${FP}`, granted_at: T, other_repositories: [] },
  ],
  settings: { repository_id: 'docs' },
  bars: [],
  sync_keys: [{ fingerprint: FP2, role: 'sync', added_by: `admin:${FP}`, added_at: T }],
  dependency_consents: [],
  not_built: { tokens: 'R-BTN-117', mcp_keys: 'B-124', grant_acceptance: 'R-BTN-146', code_repo_consents: 'R-BTN-140' },
  server_time: T,
};

const repos = repoList([repoRow('docs'), repoRow('ops')]);
const at = (list = repos) => propsFor('repository/access', list, { repository: 'docs' });

afterEach(() => {
  cleanup();
  resetShell();
});

describe('Access (B-199, S-BTN-437)', () => {
  it('/grants lists each grant from the read, a hostile label as text, and names its commands', async () => {
    mockFetch({ [GRANTS]: answer });
    const { container } = renderWithShell(<AccessScreen {...at()} />, { repos });
    await screen.findByRole('table', { name: 'Grants in force' });
    const rows = tableText(container, 'Grants in force');
    expect(rows).toHaveLength(2);
    // The runner and what it may take lead the row; the key's fingerprint closes it.
    expect(rows[0].slice(0, 3)).toEqual([`lab-boxlabel ${HOSTILE}`, 'agent-venuekey:x', '2']);
    expect(rows[1].slice(0, 3)).toEqual(['vm-2label —', 'no capability', '1']);
    expect(rows[1][3]).toMatch(/by admin: SHA256:/);
    // The fingerprint: short, the whole of it one focus away, and never a link.
    const fp = container.querySelector('table[aria-label="Grants in force"] tbody td:last-child .fp') as HTMLElement;
    expect([fp.getAttribute('title'), fp.getAttribute('tabindex'), fp.querySelector('.fp-short')?.textContent]).toEqual([FP2, '0', `${FP2.slice(0, 18)}…`]);
    expect(fp.closest('a')).toBeNull();
    // The other repositories a key is granted on link their own Grants screen.
    expect(within(container).getByRole('link', { name: 'ops' }).getAttribute('href')).toBe('/repositories/ops/access');
    expect(cliLines(container)).toEqual([
      COMMANDS.grantAdd.line, COMMANDS.grantRevoke.line, COMMANDS.ownerAdd.line, COMMANDS.ownerRemove.line,
      COMMANDS.syncKeyAdd.line, COMMANDS.syncKeyRemove.line,
    ]);
    // No grant is drawn pending: acceptance is not built, and the screen says so.
    expect(screen.getByText(/none is pending/)).toBeDefined();
    expect(screen.getByText(/acceptance by its holder.*not built yet/)).toBeDefined();
    expect(container.textContent).toContain('R-BTN-146');
    expectNoControl(container);
  });

  it('/owners lists kind and human-only, and the seed notice where repo.list flags the repository', async () => {
    mockFetch({ [GRANTS]: answer });
    const plain = renderWithShell(<AccessScreen {...at()} />, { repos });
    await screen.findByRole('table', { name: 'Owner keys' });
    const rows = tableText(plain.container, 'Owner keys');
    expect(rows.map((r) => [r[0], r[1], r[2]])).toEqual([['● a person (human-only)', 'ssh', 'admin: seed'], ['○ an owner, not marked human-only', 'api', `owner: ${FP.slice(0, 18)}…${FP}`]]);
    expect(rows[1][4]).toBe('bak_0123456789abcdef');
    expect(plain.queryByText(/owned only by the keys the deployment seeded/)).toBeNull();
    expectNoControl(plain.container);
    plain.unmount();

    const seeded = repoList([repoRow('docs')], 'administrator', { seed_owners: ['docs'] });
    const flagged = renderWithShell(<AccessScreen {...at(seeded)} />, { repos: seeded });
    const note = (await flagged.findByText(/owned only by the keys the deployment seeded/)).closest('.band') as HTMLElement;
    expect(within(note).getByText(COMMANDS.seedOwnerAdd.line)).toBeDefined();
  });

  it('/sync-keys lists each key with its role', async () => {
    mockFetch({ [GRANTS]: answer });
    const { container } = renderWithShell(<AccessScreen {...at()} />, { repos });
    await screen.findByRole('table', { name: 'Sync keys' });
    expect(tableText(container, 'Sync keys').map((r) => [r[0], r[3]])).toEqual([['sync', `${FP2.slice(0, 18)}…${FP2}`]]);
    expectNoControl(container);
  });

  it('an empty list says so in one sentence', async () => {
    mockFetch({ [GRANTS]: { ...answer, grants: [], owners: [], sync_keys: [] } });
    const access = renderWithShell(<AccessScreen {...at()} />, { repos });
    expect(await access.findByText('No runner key is granted on this repository.')).toBeDefined();
    expect(await access.findByText(/This repository has no sync key/)).toBeDefined();
  });

  it('all Access sections use one read, and a refused read is the repository’s refusal', async () => {
    const { calls } = mockFetch({ '/v1/repositories': repos, '/v1/actions': { actions: [] }, [GRANTS]: answer });
    const app = renderApp('/repositories/docs/access');
    await screen.findByRole('table', { name: 'Grants in force' });
    expect(screen.getByRole('table', { name: 'Owner keys' })).toBeDefined();
    expect(screen.getByRole('table', { name: 'Sync keys' })).toBeDefined();
    expect(screen.queryByText(/Registration tokens|MCP keys/)).toBeNull();
    expect(calls.filter((c) => c.path === GRANTS)).toHaveLength(1);
    expect(document.title).toBe('Access — Baton');
    expect(screen.queryByRole('link', { name: 'Check-runners' })).toBeNull();
    expect([...new Set(calls.map((c) => c.path))].sort()).toEqual(['/v1/actions', '/v1/owner/docs/grants', '/v1/repositories']);
    app.unmount();
    resetShell();

    mockFetch({ [GRANTS]: () => refuse('forbidden') });
    renderWithShell(<AccessScreen {...at()} />, { repos });
    expect(await screen.findByRole('heading', { name: 'This repository is not yours or does not exist' })).toBeDefined();
  });

  it('S-BTN-477: who may act, its scope and its limits lead; fingerprints and commands are on demand', async () => {
    mockFetch({ [GRANTS]: answer });
    const { container } = renderWithShell(<AccessScreen {...at()} />, { repos });
    const who = (await screen.findByRole('heading', { name: 'Who may act' })).closest('section') as HTMLElement;
    // Three kinds of credential, each with its count from the read and what it may do.
    const kinds = [...who.querySelectorAll('.who > div')].map((d) => [d.querySelector('dt')!.textContent, d.querySelector('dd')!.textContent]);
    expect(kinds.map((k) => k[0])).toEqual(['Owners — 2 keys', 'Runners — 2 keys granted', 'Sync — 1 key']);
    expect(kinds[0][1]).toContain('Marked human-only: 1 of 2.');
    expect(kinds[0][1]).toContain('this repository only');
    expect(kinds[0][1]).toMatch(/grant or revoke runner keys only if it meets.*approvers\.members/);
    expect(kinds[0][1]).toMatch(/Loosening rules or changing policy requires.*approvers\.policy/);
    expect(kinds[1][1]).toMatch(/only within its grant.*cannot change access, rules or policy/);
    expect(kinds[2][1]).toContain('takes no work and changes no access');
    // No fingerprint is needed to read it, and it stands before the first one.
    expect(who.textContent).not.toContain('SHA256:');
    const first = container.querySelector('.fp') as HTMLElement;
    expect(who.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The other governance pages are named by what they hold, and linked.
    expect(within(who).getByRole('link', { name: 'Policy' }).getAttribute('href')).toBe('/repositories/docs/policy');
    expect(within(who).getByRole('link', { name: 'Rules' }).getAttribute('href')).toBe('/repositories/docs/rules');
    // Every command is kept, behind a native disclosure that says whose key signs it.
    const how = [...container.querySelectorAll('details.how')] as HTMLDetailsElement[];
    expect(how.map((d) => [d.open, d.querySelector('summary')!.textContent])).toEqual([
      [false, 'Commands that grant or revoke a runner key'], [false, 'Commands that add or remove an owner key'], [false, 'Commands that add or remove a sync key'],
    ]);
    expect(how[0].textContent).toContain('signed with an owner’s key (-i <key>)');
    expect(how[2].textContent).toContain('signed with an administrator’s key (-i <key>)');
    expectNoControl(container);
  });

  it('S-BTN-477: a missing limit or list is unset or empty, never a default; one key or none is counted as it is', async () => {
    mockFetch({ [GRANTS]: { ...answer, owners: [answer.owners[1]], sync_keys: undefined,
      grants: [{ credential_id: FP2, hostname: 'lab-box', label: null, capabilities: null, max_claims: null, granted_by: null, granted_at: null }] } });
    const { container } = renderWithShell(<AccessScreen {...at()} />, { repos });
    await screen.findByRole('table', { name: 'Grants in force' });
    const row = tableText(container, 'Grants in force')[0];
    expect(row.slice(1, 3)).toEqual(['no capability', 'Unset The read reports no limit for this grant.']);
    expect(row[2]).not.toMatch(/\d/);
    expect(row[4]).toBe('no other');
    const kinds = [...container.querySelectorAll('.who dt')].map((d) => d.textContent);
    expect(kinds).toEqual(['Owners — 1 key', 'Runners — 1 key granted', 'Sync — 0 keys']);
    expect(container.querySelector('.who dd')!.textContent).toContain('Marked human-only: 0 of 1.');
  });

  it('S-BTN-477: an owner’s session reaches the four settings pages and no administrator page; a refused read explains nothing', async () => {
    const owned = repoList([repoRow('docs')], 'owner');
    mockFetch({ '/v1/repositories': owned, '/v1/actions': { actions: [] }, [GRANTS]: answer, '/v1/repositories/docs/policy': { version: 1, guarantees: {}, floors: [] }, '/v1/owner/docs/policy/log': { versions: [] } });
    const app = renderApp('/repositories/docs/access');
    await screen.findByRole('heading', { name: 'Who may act' });
    const nav = screen.getByRole('navigation', { name: 'Screens' });
    const links = within(nav).getAllByRole('link').map((a) => a.textContent);
    for (const label of ['Access', 'Policy', 'Rules', 'Attestations']) expect([label, links.some((t) => t?.startsWith(label))]).toEqual([label, true]);
    for (const label of ['Registry', 'Instances', 'Instance settings', 'Sessions']) expect([label, links.some((t) => t?.startsWith(label))]).toEqual([label, false]);
    // The page's own link goes to the screen it names, inside this repository.
    const who = screen.getByRole('heading', { name: 'Who may act' }).closest('section') as HTMLElement;
    fireEvent.click(within(who).getByRole('link', { name: 'Policy' }));
    await waitFor(() => expect(window.location.pathname).toBe('/repositories/docs/policy'));
    await screen.findByRole('heading', { name: 'What this policy requires' });
    app.unmount();
    resetShell();

    mockFetch({ [GRANTS]: () => refuse('forbidden') });
    const refused = renderWithShell(<AccessScreen {...at(owned)} />, { repos: owned });
    expect(await screen.findByRole('heading', { name: 'This repository is not yours or does not exist' })).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'Who may act' })).toBeNull();
    expect(refused.container.querySelector('.who, details.how, .fp')).toBeNull();
  });
});

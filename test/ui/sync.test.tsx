// sync.test.tsx — B-220: the Sync screen on `repo.sync`, with the real registry's entries.
// Resync and Accept send with one click and no dialog; Cut over and Confirm adoption are
// destructive — the confirm dialog, which sends `confirm: true` — and each is drawn only where
// the read's `allowed` names it, so a read that allows none draws none; no control forces a
// resync, and the page says it is not built. The head's sha links the forge commit through
// `web_base`; an outstanding observation is marked past ten minutes; the Discrepancies table
// links each ticket's history, strikes what Baton had, and draws a hostile `git` value as
// text; `?since=` round-trips through the URL and the read.
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ACTIONS, actionsFor } from '../../src/core/actions';
import { BoardScreen } from '../../src/dashboard/screens/board/BoardScreen';
import { SCREENS } from '../../src/core/screens';
import { commitHref, sinceOf, SyncScreen, type SyncView } from '../../src/dashboard/screens/sync/SyncScreen';
import type { Action } from '../../src/dashboard/lib/types';
import type { ScreenProps } from '../../src/dashboard/screens/contract';
import { goTo, mockFetch, refuse, renderApp, renderWithShell, repoList, repoRow, resetShell, type Route } from './helpers';

const HOSTILE = '<img src=x onerror=alert(1)>';
const NOW = Date.parse('2026-11-20T12:30:00Z');
const SCREEN = SCREENS.find((s) => s.id === 'repository/sync')!;
const SHA = 'cabec94c0123456789abcdef0123456789abcdef';
const HELD = 'feedbeef0123456789abcdef0123456789abcdef';
const row = repoRow('docs');
const repos = repoList([row]);
const props: ScreenProps = { screen: SCREEN, params: { repository: 'docs' }, repository: row, repos, role: 'administrator' };
const PATH = '/v1/repositories/docs/sync';
const actions = actionsFor('administrator') as Action[];
const held = [
  { sha: HELD, parent_sha: SHA, head_sha: SHA, ticket_count: 240, received_at: NOW - 3_600_000, auto_accept_at: NOW + 82_800_000, accepted_at: null },
  { sha: 'a'.repeat(40), parent_sha: SHA, head_sha: SHA, ticket_count: 239, received_at: NOW - 7_200_000, auto_accept_at: NOW + 79_200_000, accepted_at: NOW - 60_000 },
];

const view = (over: Partial<SyncView> = {}): SyncView => ({
  repository: 'docs',
  head: { sha: SHA, parent_sha: null, received_at: NOW - 120_000, ticket_count: 241, observation: 7, source: { kind: 'markdown', versions: null } },
  observation: { last: 7, last_handed_out: 7, outstanding: null },
  last_post: { at: NOW - 120_000, sha: SHA, accepted: true },
  dispatch: { sync_workflow: '.github/workflows/baton-sync.yml', adapter_configured: true, last_sync_dispatch_at: NOW - 300_000, window: null, last_resync_request_at: null, last_refusal: null },
  held: [], mode: { mode: 'cut-over', cutover_at: NOW - 86_400_000 },
  adoptions: [], discrepancies: { since: NOW - 7 * 86_400_000, by_kind: {}, rows: [], truncated: false },
  allowed: ['repo.resync'], not_built: { wants: 'R-BTN-94', force_resync: 'R-BTN-11' }, ...over,
});
const draw = (answer: SyncView, extra: Record<string, Route> = {}, acts: Action[] = actions) => {
  const fetched = mockFetch({ [PATH]: answer, ...extra });
  return { ...fetched, ...renderWithShell(<SyncScreen {...props} />, { actions: acts, repos, now: NOW }) };
};
const posts = (calls: { method: string; path: string; body: unknown }[]) => calls.filter((c) => c.method === 'POST').map((c) => [c.path, c.body]);

afterEach(() => {
  cleanup();
  resetShell();
});

describe('the Sync screen (B-220)', () => {
  it('S-BTN-281: separates a fresh snapshot, an older pending request and a dispatch refusal across refresh', async () => {
    const wanted = NOW - 17 * 3_600_000;
    const { routes, store, calls } = draw(view({
      sync_wanted_at: wanted, diagnostics: { sync_late: [{ wanted_at: wanted }] },
      dispatch: { ...view().dispatch, last_refusal: { at: NOW - 60_000, workflow: 'sync', reason: HOSTILE } },
    }));
    const summary = await screen.findByRole('region', { name: 'Sync status' });
    expect(summary.textContent).toContain('Source updateAccepted 2 min ago');
    expect(summary.textContent).toContain('Delayed · first requested 17 h ago');
    expect(summary.textContent).toContain('already underway');
    expect(summary.textContent).toContain(`refused to start a sync 1 min ago · ${HOSTILE}`);
    expect(summary.querySelector('img')).toBeNull();
    expect(summary.textContent).toContain('Resync records a request for a fresh update');
    expect(summary.textContent).toContain('Baton also tries to start the workflow through the forge when dispatch is available');
    fireEvent.click(within(summary).getByText('Snapshot details'));
    expect(within(summary).getByText(SHA)).toBeDefined();
    routes[PATH] = view({ sync_wanted_at: NOW - 3 * 60_000, allowed: [] });
    await act(() => store.refresh());
    expect(summary.textContent).toContain('Pending · first requested 3 min ago');
    expect(summary.textContent).not.toContain(HOSTILE);
    expect(summary.querySelector('details')?.open).toBe(true);
    expect(screen.queryByRole('button', { name: 'Resync' })).toBeNull();
    routes[PATH] = view({ sync_wanted_at: null });
    await act(() => store.refresh());
    expect(summary.textContent).toContain('No outstanding request');
    expect(posts(calls)).toEqual([]);
  });

  it('S-BTN-281: separates a refused unblocked workflow from a sync awaiting a forge credential', async () => {
    draw(view({
      dispatch: { ...view().dispatch, last_refusal: { at: NOW - 60_000, workflow: 'unblocked', reason: 'denied' } },
      diagnostics: { forge_secret_missing: [{ use: 'dispatch' }] },
    }));
    const summary = await screen.findByRole('region', { name: 'Sync status' });
    expect(summary.textContent).toContain('refused to start the unblocked workflow 1 min ago');
    expect(summary.textContent).toContain('Baton needs a forge credential to start the workflow');
    expect(summary.textContent).not.toContain('refused to start a sync');
  });

  it.each([
    [false, 'Baton has no dispatch adapter configured to start the workflow.'],
    [undefined, 'This read does not report whether Baton is configured to start the workflow.'],
  ])('S-BTN-281: explains Resync when adapter registration is %s', async (adapter_configured, message) => {
    draw(view({ dispatch: { ...view().dispatch, adapter_configured } }));
    const summary = await screen.findByRole('region', { name: 'Sync status' });
    expect(summary.textContent).toContain('Resync records a request for a fresh update');
    expect(summary.textContent).toContain(message);
    expect(summary.textContent).not.toContain('Baton also tries to start');
    expect(within(summary).getByRole('button', { name: 'Resync' })).toBeDefined();
  });

  it('S-BTN-281: keeps the last successful Sync read on refresh failure, but not on a scope refusal', async () => {
    const { routes, store } = draw(view({ held, allowed: ['repo.resync', 'repo.accept-post'] }));
    await screen.findByRole('button', { name: 'Resync' });
    routes[PATH] = () => refuse('internal', 'Temporary failure', 503);
    await act(() => store.refresh());
    expect(screen.getByText(/Sync could not be refreshed \(last successful read\)/)).toBeDefined();
    expect(screen.getByRole('region', { name: 'Sync status' }).textContent).toContain('Source updateAccepted 2 min ago');
    expect(screen.getByRole('button', { name: 'Resync' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Accept held post · feedbeef' })).toBeDefined();
    routes[PATH] = view({ head: null });
    await act(() => store.refresh());
    expect(screen.queryByText(/Sync could not be refreshed/)).toBeNull();
    expect(screen.getByRole('region', { name: 'Sync status' }).textContent).toContain('No source update accepted yet');
    routes[PATH] = () => refuse('forbidden');
    await act(() => store.refresh());
    expect(screen.getByText('This repository is not yours or does not exist')).toBeDefined();
    expect(screen.queryByRole('region', { name: 'Sync status' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Resync' })).toBeNull();
  });

  it('S-BTN-281: does not infer a pending hold or a refusal from omitted post statuses', async () => {
    const { accepted_at: _omitted, ...partial } = held[0];
    draw(view({ held: [partial], allowed: ['repo.accept-post'], last_post: { at: NOW, sha: HELD, code: 'snapshot-rejected' } }));
    const lastPost = await screen.findByRole('region', { name: 'Last post' });
    expect(within(lastPost).getByText('Post status unknown')).toBeDefined();
    expect(lastPost.textContent).not.toContain('refused and held');
    expect(lastPost.textContent).not.toContain('a rewritten history is held');
    expect(within(lastPost).getByText('Full post commit').closest('details')?.closest('p')).toBeNull();
    const heldPosts = screen.getByRole('region', { name: 'Held posts' });
    expect(within(heldPosts).getByText('Acceptance unknown')).toBeDefined();
    expect(heldPosts.textContent).not.toContain('automatic acceptance');
    expect(within(heldPosts).queryByRole('button')).toBeNull();
  });

  it('S-BTN-281: distinguishes two pending commits with the same prefix and sends the selected one', async () => {
    const other = HELD.slice(0, -1) + '0';
    const { calls } = draw(view({ held: [held[0], { ...held[0], sha: other }], allowed: ['repo.accept-post'] }),
      { 'POST /v1/ui/board/accept': { ok: true } });
    const section = await screen.findByRole('region', { name: 'Held posts' });
    expect(within(section).getByRole('button', { name: `Accept held post · ${HELD}` })).toBeDefined();
    fireEvent.click(within(section).getByRole('button', { name: `Accept held post · ${other}` }));
    await waitFor(() => expect(posts(calls)).toEqual([['/v1/ui/board/accept', { repository: 'docs', sha: other }]]));
  });

  it('S-BTN-281: older and partial reads preserve known delays and do not invent allocation, agreement or version advice', async () => {
    const { routes, store } = draw(view({ head: null, mode: undefined, diagnostics: { sync_late: [{ wanted_at: NOW - 3_600_000 }] } }));
    const summary = await screen.findByRole('region', { name: 'Sync status' });
    expect(summary.textContent).toContain('No source update accepted yet');
    expect(summary.textContent).toContain('first requested 1 h ago');
    expect(screen.getByText('Assignment mode unknown.')).toBeDefined();
    expect(screen.getByText('Not reported')).toBeDefined();
    expect(document.querySelector('.band .badge')).toBeNull();
    routes[PATH] = { repository: 'docs', allowed: [] };
    await act(() => store.refresh());
    for (const text of ['Accepted update unavailable', 'Request status unavailable', 'Discrepancies unavailable', 'Held posts unavailable']) {
      expect(document.body.textContent).toContain(text);
    }
    expect(screen.queryByRole('button')).toBeNull();
    routes[PATH] = view({ repository: 'other' });
    await act(() => store.refresh());
    expect(screen.getByRole('alert').textContent).toContain('unavailable for this repository');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each([
    ['0.1.17', '0.1.5', '0.1.4', 'Newer than recommended. No downgrade needed.', 'Meets the minimum.'],
    ['0.1.5+dev.1', '0.1.5', '0.1.5', 'Matches the recommendation.', 'Meets the minimum.'],
    ['0.1.5-rc.2', '0.1.5', '0.1.4', 'Below recommendation. This is advisory.', 'Meets the minimum.'],
    ['0.1.3', '0.1.5', '0.1.4', 'Below recommendation.', 'Below minimum. Baton refuses requests'],
    ['0.1.5', null, '0.1.4', 'Cannot compare versions.', 'Meets the minimum.'],
    ['0.1.5', '0.1.5', null, 'Matches the recommendation.', 'Cannot verify support.'],
    [null, '0.1.5', '0.1.4', 'Cannot compare versions.', 'Cannot verify support.'],
    [HOSTILE, '0.1.5', '0.1.4', 'Cannot compare versions.', 'Cannot verify support.'],
  ])('S-BTN-281: compares observed %s with advice %s and required minimum %s', async (version, recommended, min, advice, support) => {
    draw(view({ sync_client: { version, recommended, min, behind: false, missing_evidence: false } }));
    const client = await screen.findByRole('region', { name: 'Sync CLI' });
    expect(client.textContent).toContain(version ?? 'Not reported');
    expect(client.textContent).toContain(advice);
    expect(client.textContent).toContain(support);
    expect(client.querySelector('img')).toBeNull();
  });

  it('S-BTN-281: makes an unclassified discrepancy identifiable without dumping unrelated fields', async () => {
    const event = { id: 937, ticket_id: null, claim_id: null, at: NOW, extra: 'private value' };
    draw(view({ discrepancies: { ...view().discrepancies, rows: [event] } }));
    const table = await screen.findByRole('table', { name: 'Discrepancies' });
    expect(table.textContent).toContain('Unknown discrepancy');
    expect(table.textContent).toContain('Event 937 · comparison unavailable');
    expect(table.textContent).not.toContain('private value');
  });
  it('draws the recorded control evidence as text', async () => {
    draw(view({ diagnostics: {
      unsigned_control: [{ changes: [{ path: '.baton/baton.json', commits: [SHA] }] }],
      sync_control_changes: [{ changes: [{ path: '<b>control</b>', pusher: 'runner-a', commit: 'abc1234' }] }],
    } }));
    const diagnostics = await screen.findByRole('region', { name: 'Sync diagnostics' });
    for (const value of ['.baton/baton.json', SHA, '<b>control</b>', 'runner-a', 'abc1234']) {
      expect(within(diagnostics).getByText(value)).toBeDefined();
    }
    expect(diagnostics.querySelector('b')).toBeNull();
  });

  it('S-BTN-202: shows and acknowledges a finding with no ticket', async () => {
    const { calls } = draw(view({ scope_findings: [{ id: 21, target: 'example-org/docs', detail: { pusher: 'runner-a' }, updated_at: NOW }] }),
      { 'POST /v1/scope/21/resolve': { ok: true } });
    const region = await screen.findByRole('region', { name: 'Unclaimed writes' });
    expect(within(region).getByText('example-org/docs')).toBeDefined();
    expect(within(region).getByText('runner-a')).toBeDefined();
    fireEvent.click(within(region).getByRole('button', { name: /resolve/i }));
    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    expect(posts(calls)[0][0]).toBe('/v1/scope/21/resolve');
  });

  it('S-BTN-338: explains why tickets are waiting for the sync', async () => {
    const failure = 'The sync failed before it could post. Check its job log.';
    draw(view({ diagnostics: { awaiting_sync: [{ waiting_tickets: 2, last_sync_at: NOW - 60_000, failure }] } }));
    const diagnostics = await screen.findByRole('region', { name: 'Sync diagnostics' });
    expect(diagnostics.textContent).toContain('waiting tickets: 2');
    expect(within(diagnostics).getByText(failure)).toBeDefined();
  });

  it('draws the mode, the head linking its forge commit, the observation counter and the last post', async () => {
    draw(view());
    const head = await screen.findByRole('region', { name: 'Sync status' });
    const commit = within(head).getByRole('link', { name: /cabec94c/ });
    expect([commit.getAttribute('href'), commit.textContent]).toEqual([`https://github.com/example-org/docs/commit/${SHA}`, 'cabec94c (github.com)']);
    expect(head.textContent).toContain('241 tickets · source markdown');
    expect(screen.queryByText('SHADOW')).toBeNull();
    expect(document.querySelector('.band')!.textContent).toContain('Baton assigns work.');
    expect(screen.getByText(/No observation outstanding/)).toBeDefined();
    expect(screen.getByText('accepted')).toBeDefined();
    expect(head.textContent).toContain('Request status unavailable');
    // The forge link is web_base's alone: a git repository has no commit page, a hostile base none.
    expect(commitHref({ forge: 'git', web_base: 'https://git.example/x' }, SHA)).toBeNull();
    expect(commitHref({ forge: 'gitlab', web_base: 'https://gitlab.example/g/p/' }, SHA)).toBe(`https://gitlab.example/g/p/-/commit/${SHA}`);
    expect(commitHref({ forge: 'github', web_base: 'https://github.com/example-org/docs' }, '../../x')).toBeNull();
  });

  it('Resync is one click with no dialog, and refetches', async () => {
    const { calls } = draw(view(), { 'POST /v1/repositories/docs/resync': { ok: true } });
    fireEvent.click(await screen.findByRole('button', { name: 'Resync' }));
    await waitFor(() => expect(posts(calls)).toEqual([['/v1/repositories/docs/resync', { repository: 'docs' }]]));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET' && c.path === PATH).length).toBeGreaterThan(1));
  });

  it('shows the reported sync version beside the recommendation and explains the evidence warning', async () => {
    draw(view({ sync_client: { version: '0.1.4', recommended: '0.1.5', behind: true, missing_evidence: true } }));
    const client = await screen.findByRole('region', { name: 'Sync CLI' });
    expect(client.textContent).toContain('Observed0.1.4');
    expect(client.textContent).toContain('Recommended0.1.5 · Below recommendation.');
    expect(screen.getByText(/did not declare evidence support/).textContent).toContain('warning did not block the post');
  });

  it('a refused resync is drawn as its code and message, as text', async () => {
    draw(view(), { 'POST /v1/repositories/docs/resync': () => refuse('conflict', `a resync was asked ${HOSTILE}`) });
    fireEvent.click(await screen.findByRole('button', { name: 'Resync' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(`conflict — a resync was asked ${HOSTILE}`);
    expect(document.querySelector('img')).toBeNull();
  });

  it('a held post is accepted with one click; one already accepted has no control', async () => {
    const { calls } = draw(view({ held, allowed: ['repo.resync', 'repo.accept-post'], last_post: { at: NOW - 3_600_000, sha: HELD, accepted: false, code: 'snapshot-rejected' } }), { 'POST /v1/ui/board/accept': { ok: true } });
    const section = (await screen.findByRole('heading', { name: 'Held posts' })).closest('section') as HTMLElement;
    const rows = [...section.querySelectorAll('.needs-row')] as HTMLElement[];
    expect(rows.map((r) => r.querySelector('.needs-kind')!.textContent)).toEqual(['‖Held', '‖Accepted']);
    expect(within(rows[1]).queryByRole('button')).toBeNull();
    fireEvent.click(within(rows[0]).getByRole('button', { name: 'Accept held post · feedbeef' }));
    await waitFor(() => expect(posts(calls)).toEqual([['/v1/ui/board/accept', { repository: 'docs', sha: HELD }]]));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('refused and held')).toBeDefined();
  });

  it('S-BTN-463: the Board links to held posts without counting the pending subset', async () => {
    mockFetch({
      '/v1/repositories': repos, '/v1/actions': { actions },
      '/v1/repositories/docs/needs-you': { conditions: [], questions: [], held_posts: 1 },
      [PATH]: view({ held }),
    });
    renderApp('/repositories/docs/board');
    const notice = await screen.findByRole('link', { name: 'Review held sync posts' });
    expect(notice.closest('li')?.textContent).toBe('Review held sync posts');
    fireEvent.click(notice);
    const posts = within(await screen.findByRole('region', { name: 'Held posts' }));
    expect(posts.getAllByRole('listitem')).toHaveLength(2);
    expect(posts.getByText('Held')).toBeDefined();
    expect(posts.getByText('Accepted')).toBeDefined();
  });

  it('Cut over opens the confirm dialog and sends confirm: true; nothing forces a resync', async () => {
    const { calls } = draw(view({ mode: { mode: 'shadow', cutover_at: null }, allowed: ['repo.resync', 'repo.cutover'] }), {
      'POST /v1/ui/cutover': { ok: true },
    });
    expect(await screen.findByText('SHADOW')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Cut a repository over…' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('docs');
    expect(posts(calls)).toEqual([]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cut a repository over' }));
    await waitFor(() => expect(posts(calls)).toEqual([['/v1/ui/cutover', { repository: 'docs', confirm: true }]]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // No entry forces a resync, and the page says why.
    expect(ACTIONS.filter((a) => a.ui?.view.includes('repository/sync')).map((a) => a.id).sort()).toEqual(['repo.accept-post', 'repo.cutover', 'repo.resync', 'scope.resolve']);
    expect(screen.queryByRole('button', { name: /[Ff]orc/ })).toBeNull();
    expect(screen.getByText(/Resync cannot force a history change/).textContent).toContain('R-BTN-11');
  });

  it('confirms a pending adoption from Running on the Board', async () => {
    const adoptions = [{ ticket_id: 'docs:R3-9001', claim_id: 12, runner_id: 5, requested_at: NOW - 30_000, hostname: 'vm-a', session_name: 's-vm-a', legacy_session: 'item-R3-9001' }];
    const { calls } = mockFetch({
      '/v1/repositories/docs/board': { running_diagnostics: { adoptions, fence_pending: [], unacknowledged_releases: [] } },
      'POST /v1/ui/adoptions/docs%3AR3-9001/confirm': { ok: true },
    });
    renderWithShell(<BoardScreen {...props} />, { actions, repos, now: NOW });
    // The adoption names the requesting runner as the read shows it, in the row and the dialog.
    const section = (await screen.findByRole('heading', { name: 'Adoptions' })).closest('section') as HTMLElement;
    expect(section.textContent).toContain('by s-vm-a on vm-a (runner 5)');
    fireEvent.click(within(section).getByRole('button', { name: 'Confirm an adoption…' }));
    const second = await screen.findByRole('dialog');
    expect(second.textContent).toContain('s-vm-a');
    fireEvent.click(within(second).getByRole('button', { name: 'Confirm an adoption' }));
    await waitFor(() => expect(posts(calls).at(-1)).toEqual(['/v1/ui/adoptions/docs%3AR3-9001/confirm', { confirm: true }]));
  });

  it('a read that allows none draws no control, whatever the registry lists; an owner’s read has no adoptions section', async () => {
    const { adoptions: _none, ...owner } = view({ mode: { mode: 'shadow', cutover_at: null }, allowed: [], held: [{ sha: HELD, parent_sha: SHA, head_sha: SHA, ticket_count: 1, received_at: NOW, auto_accept_at: NOW + 1, accepted_at: null }] });
    draw(owner as SyncView);
    await screen.findByRole('heading', { name: 'Sync status' });
    expect(screen.queryByRole('button', { name: /Resync|Accept|Cut|Confirm/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Adoptions' })).toBeNull();
  });

  it('marks an outstanding observation past ten minutes', async () => {
    draw(view({ observation: { last: 7, last_handed_out: 8, outstanding: { number: 8, handed_out_at: NOW - 120_000, age_s: 120, void: false } } }));
    const fresh = (await screen.findByText(/handed out 2 min ago/)).closest('.status') as HTMLElement;
    expect([fresh.className, fresh.textContent]).toEqual(['status tone-run', '◆number 8, handed out 2 min ago']);
    cleanup();
    draw(view({ observation: { last: 7, last_handed_out: 8, outstanding: { number: 8, handed_out_at: NOW - 660_000, age_s: 660, void: true } } }));
    const late = (await screen.findByText(/handed out 11 min ago/)).closest('.status') as HTMLElement;
    expect(late.className).toBe('status tone-warn');
    expect(late.textContent).toContain('void: the next sync takes a new one');
  });

  it('the Discrepancies table links each ticket’s history, strikes what Baton had, and draws a hostile git value as text', async () => {
    draw(view({ discrepancies: { since: NOW - 7 * 86_400_000, by_kind: { regressed: 1, 'dispatch-refused': 1 }, truncated: false, rows: [
      { id: 9, ticket_id: 'docs:R3-425', claim_id: 4, at: NOW - 3_600_000, sub: 'regressed', baton: { station: 'reviewed' }, git: HOSTILE, observation: 7 },
      { id: 8, ticket_id: null, claim_id: null, at: NOW - 7_200_000, kind: 'dispatch-refused', workflow: 'sync', reason: 'forbidden by the forge' },
    ] } }));
    const table = await screen.findByRole('table', { name: 'Discrepancies' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Kind', 'Ticket', 'Baton had', 'Git showed', 'Observation', 'Age']);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(within(rows[0]).getByRole('link', { name: 'docs:R3-425' }).getAttribute('href')).toBe('/repositories/docs/tickets/R3-425#history');
    const had = rows[0].querySelector('.had') as HTMLElement;
    expect(had.textContent).toBe('{"station":"reviewed"}');
    expect(rows[0].textContent).toContain(HOSTILE);
    expect(document.querySelector('img')).toBeNull();
    expect(rows[1].textContent).toContain('dispatch-refused');
    expect(rows[1].textContent).toContain('forbidden by the forge');
    expect(rows[1].querySelector('.had')).toBeNull();
    // Cards at phone width: each cell carries its heading.
    expect(rows[0].querySelector('td[data-label="Git showed"]')).not.toBeNull();
  });

  it('?since= round-trips: the URL names the window, the read gets its instant, the default sends nothing', async () => {
    expect(sinceOf('7d', NOW)).toBeNull();
    expect(sinceOf('1d', Date.parse('2026-11-20T12:59:59.999Z'))).toBe('2026-11-19T13:00:00.000Z');
    expect(sinceOf('30d', Date.parse('2026-11-20T12:00:00.000Z'))).toBe('2026-10-21T12:00:00.000Z');
    expect(sinceOf('nope', NOW)).toBeNull();
    goTo('/repositories/docs/sync?since=1d');
    const { calls } = draw(view(), { [`${PATH}?since=${encodeURIComponent('2026-11-19T13:00:00.000Z')}`]: view() });
    await screen.findByRole('heading', { name: 'Discrepancies' });
    const reads = () => calls.filter((c) => c.method === 'GET' && c.path.startsWith(PATH)).map((c) => c.path);
    expect(reads()).toEqual([`${PATH}?since=${encodeURIComponent('2026-11-19T13:00:00.000Z')}`]);
    expect(screen.getByRole('tab', { name: '24 hours' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: '7 days' }));
    await waitFor(() => expect(window.location.search).toBe(''));
    await waitFor(() => expect(reads().at(-1)).toBe(PATH));
    fireEvent.click(screen.getByRole('tab', { name: '30 days' }));
    await waitFor(() => expect(window.location.search).toBe('?since=30d'));
  });
});

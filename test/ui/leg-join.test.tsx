// leg-join.test.tsx — B-459 (BATON_SPEC §8.3 R-BTN-113), the dashboard's half: Open leg page on a
// running leg whose run reported a Spotter target (`session_join`) opens a tab inside the click,
// with no opener, mints a join (`POST /v1/ui/claims/{claim}/join`) and sends the tab to the
// leg page with the join in the fragment, `#spotter-join=<jws>`; a refused mint sends it to the
// plain link; a leg with no target, a modified click and a link off `session_hosts` mint
// nothing. Drawn on a ticket's page and a runner's card.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { actionsFor, type Action } from '../../src/core/actions';
import { joinedHref, withJoin } from '../../src/dashboard/lib/legJoin';
import { ExtLink } from '../../src/dashboard/lib/links';
import { RunnerCard } from '../../src/dashboard/screens/runners/RunnerCard';
import type { RunnerRow } from '../../src/dashboard/screens/runners/types';
import { mockFetch, refuse, renderWithShell, repoList, repoRow, resetShell, type Route } from './helpers';

const NOW = Date.parse('2026-12-07T12:00:00Z');
const LINK = 'https://claude.ai/code/session_1';
const JWS = 'eyJhbGciOiJFZERTQSIsImtpZCI6ImsxIn0.eyJzdWIiOiJhIn0.c2ln';
const CTX = { webBases: [], linkHosts: [], sessionHosts: ['claude.ai'] };
const repos = repoList([repoRow('docs')]);
const actions = actionsFor('administrator') as Action[];

afterEach(() => {
  cleanup();
  resetShell();
});

/** `window.open` replaced: each call answers a tab whose `location.replace` is recorded. */
function stubOpen(blocked = false) {
  const tabs: { opener: unknown; location: { replace: ReturnType<typeof vi.fn> } }[] = [];
  const open = vi.fn(() => {
    if (blocked) return null;
    const tab = { opener: window as unknown, location: { replace: vi.fn() } };
    tabs.push(tab);
    return tab;
  });
  vi.stubGlobal('open', open);
  return { open, tabs };
}

const minted = (): Route => ({ ok: true, url: LINK, join: JWS, mode: 'steer', expires_at: NOW + 600_000 });

describe('B-459 the join in the leg page’s fragment', () => {
  it('puts the join in the fragment, after anything the link carried there', () => {
    expect(withJoin(LINK, JWS)).toBe(`${LINK}#spotter-join=${JWS}`);
    expect(withJoin(`${LINK}#tab=log`, JWS)).toBe(`${LINK}#tab=log&spotter-join=${JWS}`);
    // Only a mint for the drawn link, on the rule's hosts, carrying a compact JWS, is joined.
    expect(joinedHref(LINK, { url: LINK, join: JWS }, CTX)).toBe(`${LINK}#spotter-join=${JWS}`);
    expect(joinedHref(LINK, { url: 'https://claude.ai/code/other', join: JWS }, CTX)).toBe(LINK);
    expect(joinedHref(LINK, { url: LINK, join: 'not a jws' }, CTX)).toBe(LINK);
    expect(joinedHref(LINK, { url: LINK, join: JWS }, { ...CTX, sessionHosts: [] })).toBe(LINK);
    expect(joinedHref(LINK, null, CTX)).toBe(LINK);
  });

  it('mints on a click and opens the leg page with the join, the tab opened first with no opener', async () => {
    const { open, tabs } = stubOpen();
    const { calls } = mockFetch({ 'POST /v1/ui/claims/7/join': minted() });
    renderWithShell(<ExtLink kind="session" href={LINK} showHost join={7} />, { repos, actions, now: NOW });
    const link = screen.getByRole('link', { name: /Open leg page/ });
    expect(link.getAttribute('href')).toBe(LINK); // what a person copies or middle-clicks: the plain link
    expect(fireEvent.click(link)).toBe(false); // the click is the page's
    expect(open.mock.calls).toEqual([['about:blank', '_blank']]);
    expect(tabs[0].opener).toBeNull();
    await waitFor(() => expect(tabs[0].location.replace).toHaveBeenCalledWith(`${LINK}#spotter-join=${JWS}`));
    expect(calls.filter((c) => c.method === 'POST')).toEqual([expect.objectContaining({ path: '/v1/ui/claims/7/join', body: {}, headers: expect.objectContaining({ 'content-type': 'application/json' }) })]);
  });

  it('opens the plain link when the mint is refused or the tab is blocked', async () => {
    const { open, tabs } = stubOpen();
    mockFetch({ 'POST /v1/ui/claims/7/join': refuse('unavailable', 'leg joins are not configured', 503) });
    renderWithShell(<ExtLink kind="session" href={LINK} join={7} />, { repos, actions, now: NOW });
    fireEvent.click(screen.getByRole('link', { name: 'Open leg page' }));
    await waitFor(() => expect(tabs[0].location.replace).toHaveBeenCalledWith(LINK));
    expect(open).toHaveBeenCalledOnce();
    cleanup();

    const blocked = stubOpen(true);
    const { calls } = mockFetch({ 'POST /v1/ui/claims/7/join': minted() });
    renderWithShell(<ExtLink kind="session" href={LINK} join={7} />, { repos, actions, now: NOW });
    fireEvent.click(screen.getByRole('link', { name: 'Open leg page' }));
    expect(blocked.open.mock.calls).toEqual([['about:blank', '_blank'], [LINK, '_blank', 'noopener,noreferrer']]);
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
  });

  it('mints nothing for a leg with no target, a modified click or a link off the rule', () => {
    const { open } = stubOpen();
    const { calls } = mockFetch({ 'POST /v1/ui/claims/7/join': minted() });
    renderWithShell(<>
      <ExtLink kind="session" href={LINK}>no target</ExtLink>
      <ExtLink kind="session" href={LINK} join={null}>null target</ExtLink>
      <ExtLink kind="session" href={LINK} join={7}>modified</ExtLink>
      <ExtLink kind="session" href="https://evil.example/s/1" join={7}>off the rule</ExtLink>
    </>, { repos, actions, now: NOW });
    expect(fireEvent.click(screen.getByRole('link', { name: 'no target' }))).toBe(true);
    expect(fireEvent.click(screen.getByRole('link', { name: 'null target' }))).toBe(true);
    expect(fireEvent.click(screen.getByRole('link', { name: 'modified' }), { ctrlKey: true })).toBe(true);
    expect(screen.queryByRole('link', { name: 'off the rule' })).toBeNull();
    fireEvent.click(screen.getByText('off the rule'));
    expect(open).not.toHaveBeenCalled();
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
  });

  it('mints from a runner’s card for its claim when the read says the leg has a target', async () => {
    const { tabs } = stubOpen();
    const claim = (session_join: boolean) => ({
      claim_id: 7, ticket_id: 'docs:T-1', station: 'st-one', leg: 'leg-one', run_id: 'r_01', claimed_at: NOW - 60_000, lease_ends_at: NOW + 600_000, deadline_at: null,
      attempt: 1, max_runs: 3, next_backoff_until: null, session_url: LINK, session_join, log_dir: null, activity: null,
    });
    const row = (session_join: boolean): RunnerRow => ({
      runner_id: 3, hostname: 'host-a', session_name: 's-3', alive: true, last_seen_at: NOW - 60_000, last_activity_at: NOW - 60_000, reaped_at: null,
      harness: 'opencode', kind: 'vm', isolation: 'process', capabilities: [], granted: [], tags: [],
      courses: [], lease_timeout_s: 900, credential: { kind: 'runner', granted: true, role: null, domain: null }, last_report: null, transcript_url: null,
      claim: claim(session_join), claims: [claim(session_join)], busy_elsewhere: false, reaped_claim: null,
    } as unknown as RunnerRow);
    const { calls } = mockFetch({ 'POST /v1/ui/claims/7/join': minted() });
    renderWithShell(<RunnerCard repository="docs" row={row(true)} now={NOW} />, { repos, actions, now: NOW });
    fireEvent.click(within(document.body).getByRole('link', { name: /Open leg page/ }));
    await waitFor(() => expect(tabs[0]?.location.replace).toHaveBeenCalledWith(`${LINK}#spotter-join=${JWS}`));
    cleanup();

    renderWithShell(<RunnerCard repository="docs" row={row(false)} now={NOW} />, { repos, actions, now: NOW });
    expect(fireEvent.click(screen.getByRole('link', { name: /Open leg page/ }))).toBe(true);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });
});

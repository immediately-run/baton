// ticket-page.test.tsx — B-210 and B-222: the ticket's page from fixture reads. Every section
// draws its read; a log directory, a `git:` URI and a session link off `session_hosts` are
// text, an `https://` URI under `web_base` is a link; the show and history lines are text; a
// hostile title is text. The controls are the registry's: an owner's entries draw hold, Stop
// and the acknowledgement and no force-reap; an administrator's draw force-reap, the fence
// clear and the completion's confirm and release too; unhold only where the read's `allowed`
// names it; Stop confirms with `to_runner_id`; a destructive entry opens the confirm dialog.
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ACTIONS, actionsFor } from '../../src/core/actions';
import { legsOf } from '../../src/dashboard/screens/tickets/TicketPage';
import { ticketRowIds } from '../../src/dashboard/screens/tickets/TicketControls';
import type { TicketShow } from '../../src/dashboard/screens/tickets/types';
import { mockFetch, renderApp, repoList, repoRow, resetShell, type Route } from './helpers';

const HOSTILE = '<img src=x onerror=alert(1)>';
const NOW = Date.now();
const HOUR = 3_600_000;
const BASE = '/v1/repositories/docs/tickets/T-1';

afterEach(() => {
  cleanup();
  resetShell();
});

const show = (over: Partial<TicketShow> = {}): TicketShow => ({
  ticket_id: 'docs:T-1', repository: 'docs', course_id: 'course-a', course: 'course-a', title: 'The first ticket', path: 'tickets/T-1.mdx', requires: ['cap-a', 'cap-x'], requires_unmet: ['cap-x'], tags: ['tag-a'], order: null, parent: 'docs:T-0', expedite: false,
  children: [{ ticket_id: 'docs:T-2', station: 'station-a' }],
  station: { station: 'station-b', path: [{ leg: 'leg-a', reached: 'station-b' }], next_leg: 'leg-b', to_end: 2 },
  position: { station: 'station-b', path_len: 1, next_leg: 'leg-b', next_source: 'course' },
  last_written_by: { pusher: 'a-person', commit: 'abcdef0123456789', at: NOW - HOUR, landing_role: 'human_owner' },
  state: 'running', reasons: [],
  detail: { claim_id: 7, runner_id: 1, hostname: 'host-one', session_name: 'sess-one', leg: 'leg-b', since: NOW - HOUR, lease_ends_at: NOW + HOUR, stalled: false, alive: true, condition_wait: null },
  claim: {
    claim_id: 7, runner_id: 1, hostname: 'host-one', session_name: 'sess-one', leg: 'leg-b', run_id: 'r_01RUN', claimed_at: NOW - HOUR, lease_ends_at: NOW + HOUR,
    deadline_at: NOW + 2 * HOUR, attempt: 2, max_runs: 3, next_backoff_until: null, session_url: 'https://claude.ai/code/session_1', log_dir: '/var/log/baton/T-1/leg-b', alive: true, stalled: false,
  },
  attempts: [{ run: 1, claim_id: 5, runner_id: 2, hostname: 'host-two', started_at: NOW - 5 * HOUR, ended_at: NOW - 4 * HOUR, end_reason: 'released:cannot-finish:transient', detail: 'the build host was down' }],
  overrides: { expedite: true, hold: null },
  conditions: [{ condition_id: 31, type: 'x.wait', severity: 'high', leg: 'leg-b', restarts: ['retry', 'park'] }],
  scope: [{ id: 12, kind: 'scope-exceeded', target: 'example-org/other', ref: 'refs/heads/x', at: NOW - HOUR }],
  fence: null,
  resume: { end_reason: 'released:cannot-finish:transient', ended_at: NOW - 4 * HOUR, branches: ['claude/T-1-x'], prs: ['https://github.com/example-org/docs/pull/9'] },
  web_url: 'https://github.com/example-org/docs/blob/main/tickets/T-1.mdx',
  allowed: [],
  ...over,
});

const READS: Record<string, Route> = {
  [`${BASE}/history?stream=overrides`]: { rows: [] },
  [`${BASE}/blocks`]: { blocked: false, blocks: [{ kind: 'ticket', ref: 'docs:T-9', since: NOW - HOUR }, { kind: 'capability', ref: 'cap-x', leg: 'leg-b', since: NOW - HOUR, until: NOW + HOUR }], other: [{ kind: 'claimed', detail: { claim_id: 7 } }] },
  [`${BASE}/children`]: { children: [{ ticket_id: 'docs:T-2', station: 'station-a', blocked: true }, { ticket_id: 'docs:T-3', station: null, blocked: false, closed: { as: 'done', closed_at: NOW - HOUR } }] },
  [`${BASE}/history`]: { rows: [
    { id: 9, at: NOW - HOUR, kind: 'leg-started', leg: 'leg-b', run: 2, run_id: 'r_01RUN', detail: null, rationale: { ranking: HOSTILE } },
    { id: 8, at: NOW - 2 * HOUR, kind: 'leg-finished', leg: 'leg-a', run: 1, reached: 'station-b', next_leg: 'leg-b', detail: {
      inputs: [{ name: 'spec', uri: 'git:example-org/docs@abc:spec.md', digest: 'sha256:1111' },
        { name: 'result', uri: 'https://github.com/example-org/docs/pull/9' },
        { name: 'elsewhere', uri: 'https://evil.example/x' }, { name: 'blob', uri: 's3://bucket/key' }],
    } },
  ], next_before: 8 },
  [`${BASE}/history?before=8`]: { rows: [{ id: 3, at: NOW - 9 * HOUR, kind: 'position-confirmed', reached: 'station-a', detail: { note: HOSTILE } }] },
  [`${BASE}/legs/leg-a/runs`]: { runs: [{ run: 1, claim: 5, runner: 2, leg: 'leg-a', run_id: 'r_01OLD', started_at: NOW - 5 * HOUR, ended_at: NOW - 4 * HOUR, end: 'done', session_url: 'https://evil.example/session', log_dir: '/var/log/baton/T-1/leg-a', transcripts: [{ repo: 'example-org/sessions', path: 'a/b.jsonl' }] }] },
  [`${BASE}/legs/leg-b/runs`]: { runs: [{ run: 1, claim: 7, runner: 1, leg: 'leg-b', run_id: 'r_01RUN', started_at: NOW - HOUR, ended_at: null, end: null, session_url: 'https://claude.ai/code/session_1' }] },
};

function serve(ticket: TicketShow, role: 'administrator' | 'owner' = 'administrator', routes: Record<string, Route> = {}) {
  return mockFetch({
    '/v1/repositories': repoList([repoRow('docs')], role),
    '/v1/actions': { actions: actionsFor(role, { ownsRepository: true }) },
    [BASE]: ticket,
    ...READS,
    ...routes,
  });
}
const section = (name: string) => screen.getByRole('region', { name }) as HTMLElement;
const controlNames = () => [...document.querySelectorAll('.tp-controls button, .tp-controls summary')].map((b) => b.textContent);

it.each([
  ['intake', 'Automatic offers paused'],
  ['max-claims', 'Waiting for a free slot'],
  ['missing-capability', 'Claim gate: Runners lack a required capability'],
  [HOSTILE, 'No eligible offer; reason unavailable'],
])('S-BTN-462: ticket detail explains %s and links to the queued leg', async (failed_rule, label) => {
  serve(show({ state: 'ready', claim: null, eligible_runners: [], failed_rule }));
  renderApp('/repositories/docs/tickets/T-1');
  const link = await screen.findByRole('link', { name: label });
  expect(link.getAttribute('href')).toBe('/repositories/docs/queue-health?ticket=docs%3AT-1&leg=leg-b');
  expect(link.title).toBe(failed_rule);
});

it('S-BTN-289: keeps both evidence links beside runner checks', async () => {
  serve(show({ state: 'ready', claim: null, eligible_runners: [], failed_rule: 'station-pressure',
    capacity: { live: 1, sampled: 1, groups: [{ leg: 'leg-b', tickets: ['docs:T-1'], sessions: [
      { runner_id: 6, version: 7, full: false, key_full: false, busy_elsewhere: false, code: 'station-pressure' },
    ] }] } }));
  renderApp('/repositories/docs/tickets/T-1');
  const status = await screen.findByRole('region', { name: 'Current status' });
  expect(within(status).getByRole('link', { name: 'Claim gate: Station paused' }).getAttribute('href'))
    .toBe('/repositories/docs/queue-health?ticket=docs%3AT-1&leg=leg-b');
  expect(within(status).getByRole('link', { name: 'Review recovery plan' }).getAttribute('href')).toBe('/repositories/docs/courses/course-a');
  expect(status.textContent).toContain('1 waiting for station space');
});

describe('S-BTN-465 ticket status and timeline', () => {
  it('S-BTN-12: follows IR-300 from reported work to repository ready #8 without inferring success', async () => {
    const ticket = show({
      ticket_id: 'docs:IR-300', state: 'unconfirmed', reasons: ['blocked'], claim: null, rank: 138,
      detail: { reported_leg: 'run-tests', hostname: 'vm', reported_at: NOW, claim_id: 17 },
      position: { station: 'fixed', next_leg: 'review' }, labels: { stations: { fixed: 'Findings addressed' }, legs: { review: 'Inspect changes' } },
      resume: { end_reason: 'suspended:fixed', ended_at: NOW, branches: [], prs: [] },
    });
    const { routes } = serve(ticket);
    const { store } = renderApp('/repositories/docs/tickets/T-1');
    const status = await screen.findByRole('region', { name: 'Current status' });
    expect(status.textContent).toContain('vm reported finishing run-tests');
    expect(status.textContent).toContain('Waiting for a sync to confirm the report');
    expect(status.textContent).toContain('fixed · Findings addressed');
    expect(status.textContent).toContain('review · Inspect changes');
    expect(status.textContent).not.toMatch(/reported it done|passed|merged|#138/);
    expect(within(status).getByRole('link', { name: 'Check Sync' }).getAttribute('href')).toBe('/repositories/docs/sync');
    expect(await within(status).findByRole('link', { name: 'docs:T-9' })).toBeDefined();
    routes[BASE] = { ...ticket, state: 'ready', ready_position: 8, reasons: [], detail: {} };
    routes[`${BASE}/blocks`] = { blocks: [], other: [] };
    await act(() => store.refresh());
    expect(status.textContent).toContain('Ready for review · Inspect changes');
    expect(within(status).getByRole('link', { name: '#8 in the repository queue' }).getAttribute('href')).toBe('/repositories/docs/tickets?state=ready');
    expect(status.textContent).not.toMatch(/reported finishing|Waiting for a sync|#138/);
    expect(screen.queryByRole('group', { name: 'The unconfirmed completion' })).toBeNull();
  });

  it('S-BTN-76: promotes only structured, allowed links and keeps a custom label inert', async () => {
    const { routes } = serve(show({
      labels: { stations: {}, legs: { 'leg-b': HOSTILE } },
      evidence: [{ ref: 'javascript:alert(1)', kind: HOSTILE }, { ref: 'https://elsewhere.test/no', kind: 'PR' }],
      station: { station: 'unusual', next_leg: 'leg-b', path: [], handoff_url: 'https://github.com/example-org/docs/pull/42' },
    }));
    const { store } = renderApp('/repositories/docs/tickets/T-1');
    const status = await screen.findByRole('region', { name: 'Current status' });
    const urls = () => [...status.querySelectorAll('a.ext')].map(a => a.getAttribute('href'));
    expect(urls()).toContain(show().web_url);
    expect(urls()).toContain('https://github.com/example-org/docs/pull/42');
    expect(status.textContent).toContain(`leg-b · ${HOSTILE}`);
    expect(status.querySelector('img')).toBeNull();
    expect(status.textContent).not.toContain('Next leg');
    expect(urls().join(' ')).not.toMatch(/javascript|elsewhere/);
    routes[BASE] = show({ state: 'closed', detail: { end: 'withdrawn', at: NOW }, web_url: 'https://elsewhere.test/source', resume: null });
    routes[`${BASE}/history`] = { rows: [{ id: 8, at: NOW, kind: 'leg-finished', detail: { end_detail: show().web_url } }] };
    await act(() => store.refresh());
    expect(urls()).toEqual([]);
    expect(status.textContent).toContain('Closed as withdrawn');
    expect(status.textContent).toContain('Source link unavailable');
    expect(status.textContent).toContain('No evidence link available');
  });

  it('S-BTN-465: shows ticket.show output links even before any history is available', async () => {
    const url = 'https://github.com/example-org/docs/pull/57';
    serve(show({ resume: null, output_links: [url, 'https://elsewhere.test/no', 'javascript:alert(1)'] }), 'administrator', {
      [`${BASE}/history`]: { rows: [] },
    });
    renderApp('/repositories/docs/tickets/T-1');
    const status = await screen.findByRole('region', { name: 'Current status' });
    expect(within(status).getByRole('link', { name: /^Recorded output:/ }).getAttribute('href')).toBe(url);
    expect(within(status).getAllByRole('link').map(a => a.getAttribute('href')).join(' ')).not.toMatch(/elsewhere|javascript/);
  });

  it('groups adjacent unapplied arrivals, keeping focus from the first repeat through earlier pages', async () => {
    const row = (id: number) => ({ id, at: NOW - (10 - id) * HOUR, kind: 'arrival-unapplied', leg: 'custom',
      detail: { ref: `arrival-${id}`, station: 'draft', why: 'the fact does not leave the current station for that outcome' } });
    const decision = { id: 4, at: row(4).at, kind: 'decision-answered' };
    const changed = { ...row(1), detail: { ...row(1).detail, why: 'another cause' } };
    const { routes } = serve(show({ attempts: [] }), 'administrator', {
      [`${BASE}/history`]: { rows: [row(6)], next_before: 6 },
      [`${BASE}/history?before=6`]: { rows: [row(5), decision, row(3), row(2), changed] },
    });
    const { store } = renderApp('/repositories/docs/tickets/T-1');
    const list = await screen.findByRole('list', { name: 'Ticket events' });
    const event = within(list).getByText('Event details · 6');
    fireEvent.click(event);
    event.focus();
    routes[`${BASE}/history`] = { rows: [row(7), row(6)], next_before: 6 };
    await act(() => store.refresh());
    expect(document.activeElement).toBe(event);
    expect(event.closest('details')?.open).toBe(true);
    const repeat = within(list).getByText('Show 2 events through #7').closest('details');
    expect(repeat?.open).toBe(true);
    expect(within(list).getByText('Earlier course events are not shown yet.')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Earlier course events' }));
    expect((await within(list).findByText('Show 3 events through #7')).closest('details')).toBe(repeat);
    expect(repeat?.open).toBe(true);
    expect(document.activeElement).toBe(event);
    expect(within(list).queryByText('Earlier course events are not shown yet.')).toBeNull();
    expect(list.children).toHaveLength(4);
    expect(list.children[1].textContent).toContain('Decision answered');
    expect(list.children[3].textContent).toContain('Reason: another cause');
    expect(list.children[0].textContent).toContain('arrival-5');
  });

  it.each([
    ['T-1 — The first ticket', 'docs:T-1 The first ticket'],
    ['docs:T-1: The first ticket', 'docs:T-1 The first ticket'],
    ['T-10 — Compare T-1', 'docs:T-1 T-10 — Compare T-1'],
    ['T-1-fix elsewhere', 'docs:T-1 T-1-fix elsewhere'],
    ['T-1 — See T-10 and T-1', 'docs:T-1 See T-10 and T-1'],
    ['  ', 'docs:T-1'],
    ['T-1 —', 'docs:T-1'],
  ])('shows the qualified id and display title for %j', async (title, label) => {
    serve(show({ title }));
    renderApp('/repositories/docs/tickets/T-1');
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe(label);
  });

  it('reads the legs the path names, the claim’s and the queued one, each once', () => {
    expect(legsOf(show())).toEqual(['leg-a', 'leg-b']);
    expect(legsOf(show({ station: null, claim: null, position: null }))).toEqual([]);
  });

  it('shows a ready ticket with paused offers, not a stored block', async () => {
    serve(show({ state: 'ready', claim: null, conditions: [], scope: [], detail: {}, eligible_runners: [], failed_rule: 'intake' }), 'administrator', {
      [`${BASE}/blocks`]: { blocked: false, blocks: [], other: [] },
    });
    renderApp('/repositories/docs/tickets/T-1');
    const status = await screen.findByRole('region', { name: 'Current status' });
    expect(status.querySelector('.status-label')?.textContent).toBe('ready');
    expect(status.textContent).toContain('Ready for leg-b');
    expect(within(status).getByRole('link', { name: 'View repository queue' })).toBeDefined();
    expect(status.textContent).toContain('Offer delay: Automatic offers paused');
    expect(status.textContent).not.toMatch(/Recorded blocks|No runner holds|No condition/);
    expect(within(status).getByRole('link', { name: 'Review recovery plan' }).getAttribute('href')).toBe('/repositories/docs/courses/course-a');
  });

  it('S-BTN-465: retains secondary suspension and missing placement under a hold', async () => {
    serve(show({ state: 'held', position: null, reasons: ['suspended'], claim: null }),
      'administrator', { [`${BASE}/blocks`]: { blocked: true, blocks: [], other: [{ kind: 'hold' }] } });
    renderApp('/repositories/docs/tickets/T-1');
    const status = await screen.findByRole('region', { name: 'Current status' });
    expect(status.textContent).toContain('suspended');
    expect(status.textContent).toContain('Unplaced');
  });

  it('keeps the Queue health link for a stored capability block after the blocks read loads', async () => {
    serve(show({ state: 'blocked', position: { station: 'draft', next_leg: 'leg-a' }, claim: null, detail: { kind: 'capability', ref: 'cap-x' } }), 'administrator', {
      [`${BASE}/blocks`]: { blocked: true, blocks: ['cap-x', 'cap-y'].map(ref => ({ kind: 'capability', ref, leg: 'leg-b', since: NOW })), other: [] },
      '/v1/repositories/docs/queue-health': { legs: [], live_runners: [], by_runner: [] },
    });
    renderApp('/repositories/docs/tickets/T-1');
    const status = await screen.findByRole('region', { name: 'Current status' });
    await waitFor(() => expect(status.textContent).toContain('for leg-b · since'));
    const link = within(status).getAllByRole('link', { name: 'No capable runner' })[0];
    expect(link.getAttribute('href')).toBe('/repositories/docs/queue-health?ticket=docs%3AT-1&leg=leg-b');
    expect(link.closest('li')?.textContent).toContain('needs cap-x');
    fireEvent.click(link);
    const current = within(await screen.findByRole('region', { name: 'Current offer explanation' }));
    expect(await current.findByText('cap-y')).toBeDefined();
    expect(current.getByText('cap-x')).toBeDefined();
    expect(current.queryByText(/no longer ready/)).toBeNull();
  });

  it('S-BTN-448: distinguishes a missing next leg from a finished ticket', async () => {
    serve(show({ state: 'suspended', detail: { station: 'reviewed', reason: 'No leg is queued' }, claim: null,
      position: { station: 'reviewed', next_leg: null }, conditions: [{ condition_id: 31, type: 'baton.missing-next', restarts: ['queue:fix', 'park'] }] }));
    const page = renderApp('/repositories/docs/tickets/T-1');
    const status = await screen.findByRole('region', { name: 'Current status' });
    expect(within(status).getAllByText('No leg is queued')).toHaveLength(1);
    expect(status.textContent).toContain('queue:fix, park');
    expect(within(status).getByRole('link', { name: 'baton.missing-next (#31)' }).getAttribute('href')).toBe('/repositories/docs/conditions/31');
    page.unmount();
    resetShell();
    serve(show({ state: 'closed', detail: { end: 'merged' }, claim: null, conditions: [], scope: [], overrides: { expedite: false, hold: null }, position: { station: 'merged', next_leg: null } }));
    renderApp('/repositories/docs/tickets/T-1');
    const finished = await screen.findByRole('region', { name: 'Current status' });
    expect(within(finished).getByText('None — ticket finished')).toBeDefined();
    expect(within(finished).queryByText('Expedited')).toBeNull();
    expect(finished.textContent).not.toMatch(/No leg is queued|Recorded blocks|Offer delay|No runner holds/);
  });

  it('keeps the active claim and links each condition, a decision, and stored dependencies', async () => {
    serve(show({ waits_for: ['docs:T-4'], reasons: ['waiting-person', 'blocked'], conditions: [...show().conditions, { ...show().conditions[0], condition_id: 32 }] }));
    renderApp('/repositories/docs/tickets/T-1');
    const status = await screen.findByRole('region', { name: 'Current status' });
    expect(status.querySelector('.status-label')!.textContent).toBe('running');
    expect(within(status).getByText('Expedited')).toBeDefined();
    expect(status.textContent).toMatch(/leg-b · (1 h|60 min) elapsed/);
    const links = (name: string | RegExp) => within(status).getByRole('link', { name }).getAttribute('href');
    expect(links(/host-one/)).toBe('/repositories/docs/runners/1');
    expect(links(/Open leg page/)).toBe('https://claude.ai/code/session_1');
    expect(links('x.wait (#31)')).toBe('/repositories/docs/conditions/31');
    expect(links('x.wait (#32)')).toBe('/repositories/docs/conditions/32');
    expect(links(/outstanding decision/)).toBe('/repositories/docs/conditions?ticket=docs%3AT-1');
    expect(await within(status).findByRole('link', { name: 'docs:T-9' })).toBeDefined();
    expect(links('docs:T-4')).toBe('/repositories/docs/tickets/T-4');
  });

  it('S-BTN-76: keeps shell metacharacters out of ticket examples', async () => {
    serve(show({ ticket_id: 'docs:$(echo danger)' }));
    renderApp('/repositories/docs/tickets/T-1');
    const metadata = await screen.findByRole('region', { name: 'Ticket metadata and CLI' });
    expect([...metadata.querySelectorAll('code.cli')].map(c => c.textContent)).toEqual(['baton ticket show TICKET', 'baton ticket history TICKET']);
  });

  it('keeps source, CLI guidance, children and leg evidence in reach', async () => {
    serve(show());
    renderApp('/repositories/docs/tickets/T-1');
    const metadata = await screen.findByRole('region', { name: 'Ticket metadata and CLI' });
    const [source, claim] = [...metadata.querySelectorAll('details')];
    expect(source.open).toBe(false);
    source.open = claim.open = true;
    const forge = within(source).getByRole('link', { name: /tickets\/T-1\.mdx/ });
    expect(forge.getAttribute('href')).toBe('https://github.com/example-org/docs/blob/main/tickets/T-1.mdx');
    expect(source.textContent).toContain('a-person at abcdef01');
    expect(source.textContent).toContain('leg-a → station-b');
    expect(source.textContent).toContain('Landing account only');
    expect([...source.querySelectorAll('code.cli')].map((c) => c.textContent)).toEqual(['baton ticket show docs:T-1', 'baton ticket history docs:T-1']);
    expect(claim.textContent).toContain('2 of 3');
    expect(claim.textContent).toContain('/var/log/baton/T-1/leg-b');
    expect(claim.textContent).not.toContain('baton leg log');
    expect(claim.textContent).toContain('claude/T-1-x');

    const children = await screen.findByRole('table', { name: 'Children' });
    expect(within(children).getByRole('link', { name: 'docs:T-2' }).getAttribute('href')).toBe('/repositories/docs/tickets/T-2');
    expect(children.textContent).toContain('closed as done');
    const runs = await screen.findByRole('table', { name: 'Leg runs' });
    await waitFor(() => expect(runs.querySelectorAll('tbody tr')).toHaveLength(2));
    expect(runs.textContent).not.toContain('https://evil.example/session');
    expect([...runs.querySelectorAll('a')].map((a) => a.getAttribute('href')).filter((h) => h?.startsWith('http'))).toEqual(['https://claude.ai/code/session_1']);
    expect(runs.textContent).toContain('/var/log/baton/T-1/leg-a');
    expect(runs.textContent).toContain('example-org/sessions:a/b.jsonl');
    expect(runs.textContent).toContain('Ended at');
    expect(runs.textContent).toContain('Outcome');
    expect(runs.textContent).toContain('1 h');
    expect(runs.textContent).toContain('Not recordedClaim ended: done');
    expect(runs.querySelector('time')?.dateTime).toBe(new Date(NOW - 5 * HOUR).toISOString());
    expect(runs.querySelector('details')?.textContent).toContain(new Date(NOW - 4 * HOUR).toISOString());
  });

  it('S-BTN-467: asks the open decision above the actions and answers it on the page', async () => {
    const decision = { ticket_id: 'docs:T-1', decision_id: 'review-rounds-3', leg: 'adjudicate', asks: 'owner', url: null, since: NOW - HOUR, question: 'Start a 4th round?',
      options: [{ id: 'merge', action: 'records this answer', answerable: false }, { id: 'round', action: 'grants one more run', answerable: true }] };
    const { calls } = serve(show({ decisions: [decision] }), 'administrator', { 'POST /v1/ui/tickets/docs%3AT-1/decisions/review-rounds-3/answer': { ok: true } });
    renderApp('/repositories/docs/tickets/T-1');
    const asked = within(await screen.findByRole('region', { name: /Waiting for an answer/ }));
    expect(asked.getByText('Start a 4th round?')).toBeDefined();
    expect(asked.getAllByRole('button')).toHaveLength(1);
    expect(controlNames().some((name) => /[Aa]nswer/.test(name ?? ''))).toBe(false);
    fireEvent.click(asked.getByRole('button', { name: /^Answer round/ }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toMatchObject({ body: { answer: 'round' } }));
  });

  it('orders attempts, failures, holds and changes and pages both event streams without interpreting hostile or omitted details', async () => {
    const ticket = show();
    const { calls } = serve(show({ attempts: [...ticket.attempts, { ...ticket.attempts[0], run: 2, claim_id: 6, ended_at: NOW - 3 * HOUR, detail: 'second attempt failed' }] }), 'administrator', {
      [`${BASE}/history?stream=overrides`]: { rows: [{ id: 8, at: NOW - 90 * 60_000, kind: 'override', actor: 'owner:one', detail: { hold: 0 } }], next_before: 8 },
      [`${BASE}/history?stream=overrides&before=8`]: { rows: [{ id: 7, at: NOW - 8 * HOUR, kind: 'override', actor: HOSTILE, detail: { hold: 1, hold_reason: 'Investigate the failure' } }] },
      [`${BASE}/history?before=8`]: { rows: [
        { id: 5, at: NOW - 6 * HOUR, kind: 'leg-abandoned', leg: 'leg-a', run: 1, detail: { end_reason: 'released:host-setup', end_detail: HOSTILE } },
        { id: 4, at: NOW - 7 * HOUR, kind: HOSTILE, detail: { omitted: 'detail over 2048 bytes' } },
        { id: 3, at: NOW - 9 * HOUR, kind: 'position-confirmed', reached: 'station-a' },
      ] },
    });
    renderApp('/repositories/docs/tickets/T-1');
    const list = await screen.findByRole('list', { name: 'Ticket events' });
    const entries = () => [...list.children].map((li) => li.querySelector('strong')?.textContent);
    expect(entries()).toEqual(['Leg started', 'Hold lifted', 'Leg finished', 'Claim attempt 2', 'Claim attempt 1']);
    expect(within(list.children[1] as HTMLElement).getByText('Earlier override events are not shown yet.')).toBeDefined();
    expect(within(list.children[2] as HTMLElement).getByText('Earlier course events are not shown yet.')).toBeDefined();
    expect(list.querySelector('time')?.dateTime).toBe(new Date(NOW - HOUR).toISOString());
    expect(list.textContent).toContain('second attempt failed');
    expect(list.textContent).toContain('the build host was down');
    const evidence = [...list.querySelectorAll('details')][2];
    expect(evidence.open).toBe(false);
    evidence.open = true;
    expect(evidence.textContent).toContain('git:example-org/docs@abc:spec.md');
    expect(evidence.textContent).toContain('sha256:1111');
    expect(evidence.textContent).toContain('s3://bucket/key');
    expect(within(evidence).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['https://github.com/example-org/docs/pull/9']);
    expect(evidence.textContent).toContain('https://evil.example/x');
    fireEvent.click(screen.getByRole('button', { name: 'Earlier course events' }));
    fireEvent.click(screen.getByRole('button', { name: 'Earlier override events' }));
    await waitFor(() => expect(entries()).toEqual(['Leg started', 'Hold lifted', 'Leg finished', 'Claim attempt 2', 'Claim attempt 1', 'Leg ended without finishing', `Unrecognized event: ${HOSTILE}`, 'Hold set', 'Position confirmed']));
    expect(calls.map((c) => c.path)).toEqual(expect.arrayContaining([`${BASE}/history?before=8`, `${BASE}/history?stream=overrides&before=8`]));
    expect(list.textContent).toContain('Event details omitted: detail over 2048 bytes');
    expect(list.textContent).toContain('released:host-setup');
    expect(list.textContent).toContain('Investigate the failure');
    expect(document.querySelector('img')).toBeNull();
    expect(within(list).queryByText(/events are not shown yet/)).toBeNull();
  });

  it.each(['course', 'override'])('keeps paged %s history contiguous when the first page rolls forward', async (stream) => {
    const path = `${BASE}/history${stream === 'override' ? '?stream=overrides' : ''}`;
    const older = (before: number) => `${path}${path.includes('?') ? '&' : '?'}before=${before}`;
    const row = (id: number) => ({ id, at: NOW, kind: stream === 'override' ? 'override' : 'leg-abandoned', detail: { reason: `Event ${id}` } });
    const { routes } = serve(show({ attempts: [] }), 'administrator', {
      [`${BASE}/history`]: { rows: [] },
      [path]: { rows: [row(4), row(3)], next_before: 3 },
      [older(3)]: { rows: [row(2), row(1)] },
    });
    const { store } = renderApp('/repositories/docs/tickets/T-1');
    const earlier = () => screen.findByRole('button', { name: `Earlier ${stream} events` });
    fireEvent.click(await earlier());
    await screen.findByText('Reason: Event 1');
    const reasons = () => screen.getAllByText(/^Reason: Event /).map((el) => el.textContent);

    routes[path] = { rows: [row(5), row(4)], next_before: 4 };
    await act(() => store.refresh());
    expect(reasons()).toEqual([5, 4, 3, 2, 1].map((id) => `Reason: Event ${id}`));

    // A burst larger than a page must not leave the UI silently straddling a gap.
    routes[path] = { rows: [row(8), row(7)], next_before: 7 };
    routes[older(7)] = { rows: [row(6), row(5)], next_before: 5 };
    await act(() => store.refresh());
    expect(reasons()).toEqual(['Reason: Event 8', 'Reason: Event 7']);
    fireEvent.click(await earlier());
    await screen.findByText('Reason: Event 6');
    expect(reasons()).toEqual([8, 7, 6, 5].map((id) => `Reason: Event ${id}`));
  });

  it('draws a hostile title as text, and "No such ticket" for an id the repository does not hold', async () => {
    serve(show({ title: HOSTILE }));
    const page = renderApp('/repositories/docs/tickets/T-1');
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe(`docs:T-1 ${HOSTILE}`);
    expect(document.querySelector('img')).toBeNull();
    page.unmount();
    resetShell();
    serve(show(), 'administrator', { [BASE]: () => ({ status: 404, body: { ok: false, code: 'not-found', message: 'docs:T-1 is not on the board' } }) });
    renderApp('/repositories/docs/tickets/T-1');
    expect(await screen.findByText(/No such ticket/)).toBeDefined();
  });
});

describe('the ticket page’s controls (B-222)', () => {
  const VIEW = ACTIONS.filter((a) => a.ui?.view.includes('repository/tickets/{ticket}')).map((a) => a.id);

  it('the registry places hold, unhold, expedite, Stop, force-reap, the fence clear, confirm, release and the acknowledgement here', () => {
    for (const id of ['ticket.hold', 'ticket.unhold', 'ticket.expedite', 'leg.stop', 'claim.force-reap', 'claim.fence-clear', 'claim.confirm', 'claim.release', 'scope.resolve']) expect(VIEW).toContain(id);
  });

  it('the ticket’s row leaves out unhold unless allowed, the claim’s entries without a claim, and those with a row of their own', () => {
    const base = ticketRowIds(VIEW, { allowed: [], claim: show().claim });
    expect(base).toContain('ticket.hold');
    expect(base).toContain('leg.stop');
    expect(base).toContain('claim.force-reap');
    for (const id of ['ticket.unhold', 'claim.confirm', 'claim.release', 'claim.fence-clear', 'scope.resolve']) expect(base).not.toContain(id);
    expect(ticketRowIds(VIEW, { allowed: ['ticket.unhold'], claim: null })).toContain('ticket.unhold');
    expect(ticketRowIds(VIEW, { allowed: [], claim: null })).not.toContain('leg.stop');
  });

  it('an owner’s entries draw hold, expedite, Stop and the acknowledgement, and no force-reap', async () => {
    serve(show(), 'owner');
    renderApp('/repositories/docs/tickets/T-1');
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(controlNames().length).toBeGreaterThan(0));
    const names = controlNames().join(' | ');
    expect(names).toMatch(/Hold…/);
    expect(names).toMatch(/Stop/);
    expect(names).toMatch(/expedite/);
    expect(names).not.toMatch(/Force-reap/);
    expect(names).not.toMatch(/Lift a ticket/);
    expect(within(screen.getByRole('table', { name: 'Open scope findings' })).getByRole('button', { name: /Resolve a scope finding/ })).toBeDefined();
  });

  it('an administrator’s draw force-reap too; unhold appears only with allowed', async () => {
    serve(show({ state: 'held', reasons: [], detail: { set_by: 'owner:abc', reason: 'owner', since: NOW }, claim: null, overrides: { expedite: false, hold: { set_by: 'owner:abc', reason: 'owner', since: NOW } }, allowed: ['ticket.unhold'] }));
    const held = renderApp('/repositories/docs/tickets/T-1');
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(controlNames().join(' | ')).toMatch(/Lift a ticket’s hold/));
    // No live claim: nothing to stop and nothing to reap.
    expect(controlNames().join(' | ')).not.toMatch(/Stop|Force-reap/);
    held.unmount();
    resetShell();
    serve(show());
    renderApp('/repositories/docs/tickets/T-1');
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(controlNames().join(' | ')).toMatch(/Force-reap a live claim…/));
    expect(controlNames().join(' | ')).not.toMatch(/Lift a ticket’s hold|Confirm an unconfirmed|Clear a fenced/);
  });

  it('Stop confirms with to_runner_id', async () => {
    const { calls } = serve(show(), 'owner', { 'POST /v1/runners/1/messages': { ok: true } });
    renderApp('/repositories/docs/tickets/T-1');
    await screen.findByRole('heading', { level: 1 });
    fireEvent.click(await screen.findByRole('button', { name: 'Stop…' }));
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    const sent = calls.find((c) => c.method === 'POST')!;
    expect([sent.path, sent.body]).toEqual(['/v1/runners/1/messages', { to_runner_id: 1, kind: 'release', confirm: true, payload: { ticket_id: 'docs:T-1', reason: 'requested' } }]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('S-BTN-323: Hold and stop sends one confirmed override; a refusal is drawn beside it as text', async () => {
    const { calls } = serve(show(), 'owner', { 'POST /v1/repositories/docs/tickets/docs%3AT-1/overrides': () => ({ status: 409, body: { ok: false, code: 'conflict', message: HOSTILE } }) });
    renderApp('/repositories/docs/tickets/T-1');
    await screen.findByRole('heading', { level: 1 });
    fireEvent.click(await screen.findByRole('checkbox', { name: 'stop holder' }));
    fireEvent.click(screen.getByRole('button', { name: 'Hold…' }));
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Hold' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    const sent = calls.find((c) => c.method === 'POST')!;
    expect([sent.path, sent.body]).toEqual(['/v1/repositories/docs/tickets/docs%3AT-1/overrides', { hold: true, stop_holder: true, confirm: true }]);
    expect((await screen.findByRole('alert')).textContent).toContain(HOSTILE);
    expect(document.querySelector('img')).toBeNull();
  });

  it('force-reap opens the confirm dialog and sends confirm: true to the live claim', async () => {
    const { calls } = serve(show(), 'administrator', { 'POST /v1/ui/claims/7/reap': { ok: true, fence_pending: true } });
    renderApp('/repositories/docs/tickets/T-1');
    await screen.findByRole('heading', { level: 1 });
    fireEvent.click(await screen.findByRole('button', { name: 'Force-reap a live claim…' }));
    const dialog = await screen.findByRole('dialog');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    const go = within(dialog).getAllByRole('button').find((b) => !/cancel/i.test(b.textContent ?? ''))!;
    fireEvent.click(go);
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    const sent = calls.find((c) => c.method === 'POST')!;
    expect([sent.path, sent.body]).toEqual(['/v1/ui/claims/7/reap', { confirm: true }]);
  });

  it('confirm and release are drawn against the unconfirmed claim, the fence clear against the fenced one', async () => {
    const { calls } = serve(show({ state: 'unconfirmed', claim: null, detail: { claim_id: 41, reported_at: NOW - HOUR, runner_id: 1, hostname: 'host-one' }, fence: { claim_id: 40, runner_id: 2, hostname: 'host-two', since: NOW - HOUR } }),
      'administrator', { 'POST /v1/ui/claims/41/confirm': { ok: true }, 'POST /v1/ui/claims/40/fence-clear': { ok: true } });
    renderApp('/repositories/docs/tickets/T-1');
    await screen.findByRole('heading', { level: 1 });
    const completion = await screen.findByRole('group', { name: 'The unconfirmed completion' });
    expect(within(completion).getAllByRole('button').map((b) => b.textContent)).toEqual(['Confirm an unconfirmed completion…', 'Release an unconfirmed completion…']);
    expect(within(screen.getByRole('group', { name: 'The pending fence' })).getByRole('button', { name: 'Clear a fenced claim, releasing its seats…' })).toBeDefined();
    expect(section('Current status').textContent).toContain('fence is pending on host-two');
    fireEvent.click(within(completion).getByRole('button', { name: 'Confirm an unconfirmed completion…' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getAllByRole('button').find((b) => !/cancel/i.test(b.textContent ?? ''))!);
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    const sent = calls.find((c) => c.method === 'POST')!;
    expect([sent.path, sent.body]).toEqual(['/v1/ui/claims/41/confirm', { confirm: true }]);
  });

  it('the acknowledgement is one click on its finding', async () => {
    const { calls } = serve(show(), 'owner', { 'POST /v1/scope/12/resolve': { ok: true } });
    renderApp('/repositories/docs/tickets/T-1');
    const scope = await screen.findByRole('table', { name: 'Open scope findings' });
    fireEvent.click(await within(scope).findByRole('button', { name: /Resolve a scope finding/ }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')!.path).toBe('/v1/scope/12/resolve');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

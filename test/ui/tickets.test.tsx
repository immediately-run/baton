// tickets.test.tsx — B-209: the Tickets table and the Board, each from fixture reads. The table
// draws each state's shape and word and its reason band; the tabs carry the read's counts and
// set `?state=`; `?q=` round-trip through the URL; no sort control exists; a
// hostile title and hold reason stay text; load-more follows the cursor. The Board's Ready
// order is the read's, the failed rule is drawn for a ticket nobody can take, Running draws the
// lease bar, `stalled` and the condition a leg waits on.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { actionsFor } from '../../src/core/actions';
import { STATE_MARKS } from '../../src/dashboard/screens/tickets/parts';
import { tabCount, TICKET_TABS } from '../../src/dashboard/screens/tickets/TicketsScreen';
import type { TicketRow } from '../../src/dashboard/screens/tickets/types';
import { mockFetch, renderApp, repoList, repoRow, resetShell, type Route } from './helpers';

const HOSTILE = '<img src=x onerror=alert(1)>';
const NOW = Date.now();
const HOUR = 3_600_000;

// Only Date is frozen: the rows are written relative to NOW, and a slow run must not turn "1 h" into
// "60 min". The timers stay real, so waitFor still works.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  resetShell();
});

const row = (local: string, state: string, over: Partial<TicketRow> = {}): TicketRow => ({
  ticket_id: `docs:${local}`, title: `${local} title`, course: 'course-a', requires: [], requires_unmet: [], tags: [], order: null, parent: null, expedite: false,
  position: { station: 'station-a', path_len: 0, next_leg: 'leg-a' }, state, reasons: [], detail: {}, ...over,
});

const ROWS: TicketRow[] = [
  row('READY', 'ready', { eligible_runners: [{ runner_id: 4, hostname: 'host-four', session_name: 'sess-four' }], failed_rule: null, requires: ['cap-a'] }),
  row('STUCK', 'ready', { eligible_runners: [], failed_rule: 'missing-capability' }),
  row('UNCONF', 'unconfirmed', { detail: { claim_id: 9, reported_at: NOW - HOUR, runner_id: 2, hostname: 'host-two' } }),
  row('RUN', 'running', { detail: { claim_id: 7, runner_id: 1, hostname: 'host-one', session_name: 'sess-one', leg: 'leg-b', since: NOW - HOUR, lease_ends_at: NOW + HOUR, last_activity_at: NOW - 3 * HOUR, alive: true, stalled: true, condition_wait: 31 } }),
  row('PERSON', 'waiting-person', { detail: { leg: 'leg-p', question_id: 'q-7' } }),
  row('HELD', 'held', { reasons: ['blocked'], title: HOSTILE, detail: { set_by: 'owner:abc', reason: HOSTILE, since: NOW - 2 * HOUR } }),
  row('BLOCKED', 'blocked', { requires: ['cap-x'], requires_unmet: ['cap-x'], detail: { kind: 'capability', ref: 'cap-x', since: NOW - HOUR } }),
  row('DEP', 'blocked', { detail: { kind: 'ticket', ref: 'docs:READY', since: NOW - HOUR } }),
  row('BACKOFF', 'backing-off', { detail: { attempt: 2, max_runs: 3, until: NOW + HOUR } }),
  row('REST', 'suspended', { detail: { station: 'station-b', waits_for: 'label-w' } }),
  row('DONE', 'closed', { title: null, position: null, detail: { at: NOW - HOUR, end: 'done' } }),
];
const COUNTS = { external: 0, unconfirmed: 1, running: 2, 'waiting-person': 1, held: 1, blocked: 6, 'backing-off': 1, 'awaiting-sync': 0, suspended: 1, ready: 5, closed: 1, total: 19 };
const LIST = '/v1/repositories/docs/tickets';
const RUNNERS = '/v1/repositories/docs/runners';

function serve(routes: Record<string, Route> = {}) {
  return mockFetch({
    '/v1/repositories': repoList([repoRow('docs')], 'administrator', { session_hosts: ['claude.ai'] }),
    '/v1/actions': { actions: [] },
    [LIST]: { tickets: ROWS, counts: COUNTS, matched: ROWS.length },
    ...routes,
  });
}
const rowOf = (local: string) => [...document.querySelectorAll('tr.tk-row')].find((tr) => tr.querySelector('th .mono')?.textContent === `docs:${local}`) as HTMLElement;
const bandOf = (local: string) => rowOf(local).nextElementSibling as HTMLElement;

it.each(['board', 'tickets'])('S-BTN-260 / S-BTN-462: %s distinguishes capacity waits, claim gates, paused intake and unknown reasons', async (page) => {
  const ready = [
    row('FULL', 'ready', { eligible_runners: [], failed_rule: 'max-claims' }),
    row('SEATS', 'ready', { eligible_runners: [], failed_rule: 'capacity-full' }),
    row('GATE', 'ready', { eligible_runners: [], failed_rule: 'missing-capability' }),
    row('INTAKE', 'ready', { eligible_runners: [], failed_rule: 'intake' }),
    row('UNKNOWN', 'ready', { eligible_runners: [], failed_rule: HOSTILE }),
  ];
  const isBoard = page === 'board';
  serve({
    '/v1/repositories/docs/board': { granted_capabilities: null },
    [`${LIST}${isBoard ? '?state=ready' : ''}`]: { tickets: ready, counts: COUNTS, matched: ready.length },
    [`${LIST}?state=running`]: { tickets: [], counts: COUNTS, matched: 0 },
  });
  renderApp(`/repositories/docs/${page}`);
  await screen.findByRole('table', { name: isBoard ? 'Ready tickets' : 'Tickets' });
  const messageOf = (id: string) => isBoard ? rowOf(id).querySelector('.status')! : bandOf(id);
  const labelOf = (id: string) => isBoard ? messageOf(id).querySelector('.status-label')! : messageOf(id);

  expect(labelOf('FULL').textContent).toBe('Waiting for a free slot');
  expect(messageOf('FULL').classList.contains(isBoard ? 'tone-mut' : 'tk-band-mut')).toBe(true);
  expect(labelOf('SEATS').textContent).toBe('All seats for a required capability are occupied');
  expect(messageOf('SEATS').classList.contains(isBoard ? 'tone-mut' : 'tk-band-mut')).toBe(true);
  const gate = within(labelOf('GATE') as HTMLElement).getByRole('link', { name: 'Claim gate: Runners lack a required capability' });
  expect(gate.getAttribute('href')).toBe('/repositories/docs/queue-health?ticket=docs%3AGATE&leg=leg-a');
  expect(gate.title).toBe('missing-capability');
  expect(messageOf('GATE').classList.contains(isBoard ? 'tone-warn' : 'tk-band-warn')).toBe(true);
  expect(labelOf('INTAKE').textContent).toBe(isBoard ? 'See shared offer pause · Queue health' : 'Automatic offers paused · Review recovery plan');
  expect(labelOf('UNKNOWN').textContent).toBe('No eligible offer; reason unavailable');
  expect(labelOf('UNKNOWN').querySelector('a')?.title).toBe(HOSTILE);
});

it.each(['board', 'tickets'])('S-BTN-465: %s shows one id and preserves a distinct id in its accessible label', async (page) => {
  const ready = `${LIST}${page === 'board' ? '?state=ready' : ''}`;
  serve({ [ready]: { tickets: [{ ...ROWS[0], title: 'READY — Follow R-20' }], counts: COUNTS, matched: 1 } });
  renderApp(`/repositories/docs/${page}`);
  const link = await screen.findByRole('link', { name: 'docs:READY Follow R-20' });
  expect(link.getAttribute('href')).toBe('/repositories/docs/tickets/READY');
});

it.each(['board', 'tickets'])('S-BTN-22: %s shows a selected runner’s offers and falls back after it expires', async (page) => {
  const query = page === 'board' ? '?state=ready' : '';
  const answer = (ready_position: number) => ({ tickets: [{ ...ROWS[0], rank: 20, ready_position }], counts: COUNTS, matched: 1 });
  let expired = false;
  serve({
    '/v1/repositories/docs/board': { granted_capabilities: null },
    [RUNNERS]: { runners: [{ runner_id: 4, hostname: 'host-four', session_name: 'sess-four', alive: true, kind: 'vm' }] },
    [`${LIST}${query}`]: answer(3),
    [`${LIST}${query}${query ? '&' : '?'}offer_runner=4`]: () => ({ body: expired
      ? { ...answer(3), offer_view: 'unavailable' }
      : { ...answer(2), offer_view: 'fleet' } }),
    [`${LIST}?state=running`]: { tickets: [], counts: COUNTS, matched: 0 },
  });
  const { store } = renderApp(`/repositories/docs/${page}`);
  expect(await screen.findByText(/queue #3/)).toBeDefined();
  await screen.findByRole('option', { name: 'host-four · sess-four' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Order for' }), { target: { value: '4' } });
  expect(await screen.findByText(/offer #2/)).toBeDefined();
  expect(screen.getByText(/full offer order/)).toBeDefined();
  expired = true;
  await act(() => store.refresh());
  expect(await screen.findByText(/Selected runner unavailable; showing the repository queue/)).toBeDefined();
  expect(screen.getByText(/queue #3/)).toBeDefined();
  expect(screen.queryByText(/offer #2/)).toBeNull();
});

describe('the Tickets table (B-209 item 2)', () => {
  it('S-BTN-463: the Closed today tab uses the windowed total when following the Board link', async () => {
    serve({ [`${LIST}?state=closed-today`]: { tickets: [], counts: { ...COUNTS, closed: 49 }, matched: 3 } });
    renderApp('/repositories/docs/tickets?state=closed-today');
    await waitFor(() => expect(screen.getByRole('tab', { name: /^Closed today/ }).textContent).toBe('Closed today3'));
  });
  it('sums a tab’s count from the read’s counts, and draws none where the read has none', () => {
    const blocked = TICKET_TABS.find((t) => t.id === 'blocked')!;
    expect(tabCount(COUNTS, blocked.states)).toBe(10);
    expect(tabCount(COUNTS, null)).toBe(19);
    expect(tabCount(undefined, blocked.states)).toBeNull();
    expect(tabCount({ held: 1 }, blocked.states)).toBeNull();
  });

  it('draws each state’s shape and word, the reason band under the row, the position and the chips', async () => {
    serve();
    renderApp('/repositories/docs/tickets');
    const table = await screen.findByRole('table', { name: 'Tickets' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Ticket', 'State', 'Rank', 'Position', 'Requires']);
    // The order is the read's: no row is moved.
    expect([...table.querySelectorAll('tr.tk-row th')].map((th) => th.textContent!.split(' ')[0])).toEqual(ROWS.map((r) => r.ticket_id));
    for (const r of ROWS) {
      const cell = rowOf(r.ticket_id.slice(5)).querySelector('.tk-state') as HTMLElement;
      expect([r.state, cell.querySelector('.status-glyph')?.textContent, cell.querySelector('.status-label')?.textContent]).toEqual([r.state, STATE_MARKS[r.state].glyph, r.state]);
    }
    expect(rowOf('READY').querySelector('a')!.getAttribute('href')).toBe('/repositories/docs/tickets/READY');
    expect(rowOf('READY').classList.contains('tk-has-band')).toBe(false);
    expect(bandOf('STUCK').textContent).toContain('Claim gate: Runners lack a required capability');
    expect(bandOf('UNCONF').textContent).toMatch(/^host-two reported it done 1 h ago; no snapshot has confirmed it yet$/);
    expect(bandOf('RUN').textContent).toMatch(/^Stalled — no activity since 3 h ago · Waits on condition 31$/);
    expect(within(bandOf('RUN')).getByRole('link', { name: 'condition 31' }).getAttribute('href')).toBe('/repositories/docs/conditions/31');
    expect(rowOf('RUN').textContent).toContain('host-one');
    expect(within(rowOf('RUN')).getByRole('link', { name: /host-one/ }).getAttribute('href')).toBe('/repositories/docs/runners/1');
    expect(bandOf('PERSON').textContent).toBe('Decision open — a person answers leg-p (question q-7)');
    expect(rowOf('HELD').querySelector('.tk-also')!.textContent).toBe(' also blocked');
    expect(bandOf('BLOCKED').textContent).toBe('No capable runner — needs cap-x');
    expect(rowOf('BLOCKED').querySelector('.chip-unmet')!.textContent).toBe('▲ cap-x · no live runner');
    expect(rowOf('READY').querySelector('.chip')!.textContent).toBe('cap-a');
    expect(rowOf('READY').querySelector('.chip-unmet')).toBeNull();
    expect(bandOf('DEP').textContent).toBe('Waiting on docs:READY');
    expect(within(bandOf('DEP')).getByRole('link').getAttribute('href')).toBe('/repositories/docs/tickets/READY');
    expect(bandOf('BACKOFF').textContent).toBe('Backing off — 2 of 3 failed attempts; retry delay ends in 1 h');
    expect(bandOf('REST').textContent).toBe('Resting at station-b — waits for label-w');
    expect(bandOf('DONE').textContent).toBe('Closed as done 1 h ago');
    expect(rowOf('READY').querySelector('[data-label="Position"]')!.textContent).toBe('station-a → leg-a');
    expect(screen.getByText(`Showing ${ROWS.length} of ${ROWS.length}`)).toBeDefined();
    // No sort control: the headers are plain cells and no button or select orders the list.
    expect(table.querySelectorAll('thead button, thead a, thead select').length).toBe(0);
    expect(screen.queryByRole('button', { name: /sort/i })).toBeNull();
  });

  it('draws a hostile title and hold reason as text', async () => {
    serve();
    renderApp('/repositories/docs/tickets');
    await screen.findByRole('table', { name: 'Tickets' });
    expect(document.querySelector('img')).toBeNull();
    expect(rowOf('HELD').querySelector('.tk-title')!.textContent).toBe(HOSTILE);
    expect(bandOf('HELD').textContent).toBe(`Held by owner:abc: ${HOSTILE} · 2 h ago`);
  });

  it.each(['confirm', 'release'])('S-BTN-326 offers both actions for a dropped ticket and can %s its claim', async (action) => {
    const claim = 47;
    const path = `/v1/ui/claims/${claim}/${action}`;
    const view = `${LIST}?state=unconfirmed`;
    let resolved = false;
    const { calls } = serve({
      '/v1/actions': { actions: actionsFor('administrator', { ownsRepository: true }) },
      [view]: () => ({ body: { tickets: resolved ? [] : [row('GONE', 'unconfirmed', { title: null, course: null, position: null, detail: { claim_id: claim } })] } }),
      [`POST ${path}`]: () => { resolved = true; return { body: { ok: true } }; },
    });
    renderApp('/repositories/docs/tickets?state=unconfirmed');
    const controls = within(await screen.findByRole('group', { name: 'The unconfirmed completion' }));
    expect(within(rowOf('GONE')).queryByRole('link')).toBeNull();
    expect(controls.getAllByRole('button').map((b) => b.textContent)).toEqual(['Confirm an unconfirmed completion…', 'Release an unconfirmed completion…']);
    fireEvent.click(controls.getByRole('button', { name: new RegExp(`^${action} `, 'i') }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getAllByRole('button').find((b) => !/cancel/i.test(b.textContent ?? ''))!);
    await screen.findByText('No ticket matches this view.');
    expect(calls.filter((c) => c.method === 'POST')).toMatchObject([{ path, body: { confirm: true } }]);
  });

  it('the tabs carry the read’s counts and set ?state=; ?q= round-trip through the URL', async () => {
    const blocked = ROWS.filter((r) => ['held', 'blocked', 'waiting-person', 'backing-off', 'suspended'].includes(r.state));
    const { calls } = serve({
      [`${LIST}?state=blocked`]: { tickets: blocked, counts: COUNTS, matched: blocked.length },
      [`${LIST}?state=blocked&q=dep`]: { tickets: [ROWS[7]], counts: COUNTS, matched: 1 },
    });
    renderApp('/repositories/docs/tickets');
    const tabs = within(await screen.findByRole('tablist', { name: 'Ticket states' }));
    await screen.findByRole('table', { name: 'Tickets' });
    expect(tabs.getAllByRole('tab').map((t) => t.textContent)).toEqual(['All19', 'Ready5', 'Running2', 'External0', 'Blocked10', 'Unconfirmed1', 'Closed today']);
    expect(tabs.getByRole('tab', { name: /^All/ }).getAttribute('aria-selected')).toBe('true');

    fireEvent.click(tabs.getByRole('tab', { name: /^Blocked/ }));
    expect(window.location.search).toBe('?state=blocked');
    await waitFor(() => expect(screen.getByText(`Showing ${blocked.length} of ${blocked.length}`)).toBeDefined());
    expect(tabs.getByRole('tab', { name: /^Blocked/ }).getAttribute('aria-selected')).toBe('true');
    // The counts stay the whole repository's under a filter.
    expect(tabs.getByRole('tab', { name: /^All/ }).textContent).toBe('All19');

    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter by id or title' }), { target: { value: 'dep' } });
    expect(window.location.search).toBe('?state=blocked&q=dep');
    await waitFor(() => expect(screen.getByText('Showing 1 of 1')).toBeDefined());
    expect(calls.map((c) => c.path)).toContain(`${LIST}?state=blocked&q=dep`);
    expect((screen.getByRole('searchbox', { name: 'Filter by id or title' }) as HTMLInputElement).value).toBe('dep');
  });

  it('opens on the view its URL names, and follows the cursor on load-more', async () => {
    const { calls } = serve({
      [`${LIST}?state=ready&q=x`]: { tickets: [ROWS[0]], counts: COUNTS, matched: 2, next_cursor: 'c.1' },
      [`${LIST}?state=ready&q=x&cursor=c.1`]: { tickets: [ROWS[1]], counts: COUNTS, matched: 2 },
    });
    renderApp('/repositories/docs/tickets?state=ready&q=x');
    expect(await screen.findByText('Showing 1 of 2')).toBeDefined();
    expect((screen.getByRole('searchbox', { name: 'Filter by id or title' }) as HTMLInputElement).value).toBe('x');
    expect(screen.getByRole('tab', { name: /^Ready/ }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('Showing 2 of 2')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    expect(calls.some((c) => c.path === `${LIST}?state=ready&q=x&cursor=c.1`)).toBe(true);
    // Apart from the shell, only the list and the runner picker read.
    expect([...new Set(calls.map((c) => c.path.split('?')[0]))].sort()).toEqual(['/v1/actions', '/v1/repositories', RUNNERS, LIST]);
  });

  it('says so when the repository has no ticket, and draws the one refusal for a repository not the caller’s', async () => {
    serve({ [LIST]: { tickets: [], counts: { total: 0 }, matched: 0 } });
    const empty = renderApp('/repositories/docs/tickets');
    expect(await screen.findByText('No tickets were returned. Setup status is unavailable.')).toBeDefined();
    empty.unmount();
    resetShell();
    serve({ [LIST]: () => ({ status: 403, body: { ok: false, code: 'forbidden', message: 'no' } }) });
    renderApp('/repositories/docs/tickets');
    expect(await screen.findByText(/This repository is not yours or does not exist/)).toBeDefined();
  });
});

describe('the Board (B-209 item 1)', () => {
  const ready = [ROWS[0], ROWS[1]];
  const running = [ROWS[3], row('QUIET', 'running', { detail: { claim_id: 8, runner_id: 2, hostname: 'host-two', session_name: 'host-two', leg: 'leg-c', since: NOW - 600_000, lease_ends_at: NOW + 300_000, alive: true, stalled: false, condition_wait: null } })];
  const board = (over: object = {}) => ({ granted_capabilities: null, ...over });
  const serveBoard = (routes: Record<string, Route> = {}) => serve({
    '/v1/repositories/docs/board': board(),
    [`${LIST}?state=ready`]: { tickets: ready, counts: COUNTS, matched: 2 },
    [`${LIST}?state=running`]: { tickets: running, counts: COUNTS, matched: 2 },
    ...routes,
  });

  it('S-BTN-461: opts only Ready warnings into wrapping without shrinking the glyph', async () => {
    const tickets = [
      row('PAUSED', 'ready', { eligible_runners: [], failed_rule: 'intake' }),
      row('UNKNOWN', 'ready', { eligible_runners: [], failed_rule: HOSTILE }),
      row('FULL', 'ready', { eligible_runners: [], failed_rule: 'max-claims' }),
    ];
    serveBoard({ [`${LIST}?state=ready`]: { tickets, counts: COUNTS, matched: tickets.length } });
    renderApp('/repositories/docs/board');
    const table = await screen.findByRole('table', { name: 'Ready tickets' });
    // jsdom can check the styling contract, but not the rendered card geometry.
    const style = document.createElement('style');
    style.textContent = readFileSync('src/dashboard/dist/app.css', 'utf8');
    document.head.append(style);
    try {
      expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Ticket', 'Rank', 'Requires', 'Who can take it']);
      for (const [id, reason] of [['PAUSED', 'See shared offer pause'], ['UNKNOWN', 'No eligible offer; reason unavailable']]) {
        const mark = rowOf(id).querySelector('.status')!;
        const glyph = mark.querySelector('.status-glyph')!;
        expect(getComputedStyle(mark).whiteSpace).toBe('normal');
        expect(getComputedStyle(mark).overflowWrap).toBe('anywhere');
        expect(getComputedStyle(glyph).flexShrink).toBe('0');
        expect(glyph.textContent).toBe('▲');
        expect(within(mark as HTMLElement).getByRole('link', { name: reason }).getAttribute('href')).toContain(id === 'PAUSED' ? '#offer-issues' : '/repositories/docs/queue-health');
        if (id === 'PAUSED') expect(within(mark as HTMLElement).getByRole('link', { name: 'Queue health' }).getAttribute('href')).toContain('ticket=docs%3APAUSED&leg=leg-a');
        expect(mark.textContent).toContain(reason);
        expect(mark.querySelector('img')).toBeNull();
      }
      expect(getComputedStyle(rowOf('FULL').querySelector('.status')!).whiteSpace).toBe('nowrap');
    } finally {
      style.remove();
    }
  });

  it('S-BTN-289: the Board and intake refusal lead to the affected course', async () => {
    serveBoard({
      '/v1/repositories/docs/courses': { courses: [{ id: 'course-a', intake: 'closed',
        queues: [{ leg: 'test', depth: 28, max_queue: 15 }] }] },
      [`${LIST}?state=ready`]: { tickets: [{ ...ready[1], course: 'course-a', failed_rule: 'intake' }], counts: COUNTS, matched: 1 },
    });
    renderApp('/repositories/docs/board');
    const table = await screen.findByRole('table', { name: 'Ready tickets' });
    expect(table.textContent).toContain('See shared offer pause');
    expect(table.textContent).not.toContain('Nobody can take it');
    expect(await screen.findByText(/13 over/)).toBeDefined();
    expect(screen.getAllByRole('link', { name: /Review recovery plan/ }).map(a => a.getAttribute('href')))
      .toEqual(['/repositories/docs/courses/course-a']);
  });

  it('Ready keeps the read’s order, names the eligible runners, and draws the failed rule', async () => {
    serveBoard({ [`${LIST}?state=ready`]: { tickets: [{ ...ready[0], protocol_refusals: [
      { runner_id: 8, hostname: 'host-old', session_name: 'host-old', missing_protocol: ['std:owner-question@1'] },
    ] }, ready[1]], counts: COUNTS, matched: 2 } });
    renderApp('/repositories/docs/board');
    const table = await screen.findByRole('table', { name: 'Ready tickets' });
    expect([...table.querySelectorAll('tbody th')].map((th) => th.textContent!.split(' ')[0])).toEqual(['docs:READY', 'docs:STUCK']);
    const first = table.querySelectorAll('tbody tr')[0] as HTMLElement;
    expect(within(first).getByRole('link', { name: /host-four/ }).getAttribute('href')).toBe('/repositories/docs/runners/4');
    expect(within(first).getByRole('link', { name: /host-old/ }).getAttribute('href')).toBe('/repositories/docs/runners/8');
    expect(first.querySelector('[data-label="Who can take it"]')!.textContent).toContain('CLI does not declare support for std:owner-question@1');
    expect(first.querySelector('[data-label="Requires"]')!.textContent).toBe('cap-a');
    const stuck = table.querySelectorAll('tbody tr')[1] as HTMLElement;
    expect(stuck.querySelector('[data-label="Who can take it"]')!.textContent).toContain('Claim gate: Runners lack a required capability');
    // No control on the Board.
    expect(document.querySelector('.controls')).toBeNull();
    expect(screen.queryByText(/names a grant’s capabilities to the granted runner’s own key/)).toBeNull();
  });

  it('S-BTN-382 shows recovered runs, their hosts and durations, and per-file counts', async () => {
    serveBoard({ '/v1/repositories/docs/board': board({ host_flaky: {
      recent: [{ ticket_id: 'docs:READY', run: 2, value: { host: 'runner-a', files: [{ file: 'suite.test.ts', seconds: 1.25 }] } }],
      counts: [{ file: 'suite.test.ts', runs: 3 }],
    } }) });
    renderApp('/repositories/docs/board');
    expect(await screen.findByText('Recovered runs by file (last 7 days)')).toBeDefined();
    expect(screen.getByText(': 3 runs')).toBeDefined();
    expect(screen.getByText(': run 2 on runner-a')).toBeDefined();
    expect(screen.getByText(': 1.25 s')).toBeDefined();
  });

  it('Running draws the holder, the leg, the lease bar with now marked, stalled and the condition it waits on', async () => {
    serveBoard();
    renderApp('/repositories/docs/board');
    const table = await screen.findByRole('table', { name: 'Running tickets' });
    const [stalled, quiet] = [...table.querySelectorAll('tbody tr')] as HTMLElement[];
    expect(within(stalled).getByRole('link', { name: /host-one/ }).getAttribute('href')).toBe('/repositories/docs/runners/1');
    expect(stalled.querySelector('[data-label="Leg"]')!.textContent).toBe('leg-b');
    expect(stalled.querySelector('[data-label="Running for"]')!.textContent).toMatch(/^(1 h|60 min)$/);
    const lease = stalled.querySelector('.lease') as HTMLElement;
    expect(lease.getAttribute('aria-label')).toMatch(/^lease: (1 h|60 min) left$/);
    expect(lease.querySelector('.lease-now')).not.toBeNull();
    expect(Number.parseFloat((lease.querySelector('.lease-fill') as HTMLElement).style.width)).toBeGreaterThan(40);
    expect(within(stalled).getByText('stalled')).toBeDefined();
    expect(within(stalled).getByRole('link', { name: 'waits on condition 31' }).getAttribute('href')).toBe('/repositories/docs/conditions/31');
    expect(within(quiet).queryByText('stalled')).toBeNull();
    expect(quiet.querySelector('[data-label="Notes"]')!.textContent).toBe('—');
  });

  it('S-BTN-310: links only to the running row’s leg page, through the session link rule', async () => {
    const href = 'https://claude.ai/leg/synthetic-token';
    serveBoard({ [`${LIST}?state=running`]: { tickets: [
      { ...running[0], detail: { ...running[0].detail, session_url: href, session_link: true } },
      { ...running[1], detail: { ...running[1].detail, session_url: null, session_link: false } },
    ], counts: COUNTS, matched: 2 } });
    renderApp('/repositories/docs/board');
    const table = await screen.findByRole('table', { name: 'Running tickets' });
    const [withLink, withoutLink] = [...table.querySelectorAll('tbody tr')] as HTMLElement[];
    const link = within(withLink).getByRole('link', { name: /Open leg page.*claude\.ai/ });
    expect(link.getAttribute('href')).toBe(href);
    expect(link.getAttribute('rel')).toContain('noreferrer');
    expect(within(withoutLink).getByText('No leg page reported')).toBeDefined();
    expect(within(withoutLink).queryByRole('link', { name: /Open leg page/ })).toBeNull();
  });

  it('leaves ready pagination to Tickets, draws granted capabilities as chips, and says when nothing runs', async () => {
    const { calls } = serveBoard({
      '/v1/repositories/docs/board': board({ granted_capabilities: ['cap-a', HOSTILE] }),
      [`${LIST}?state=ready`]: { tickets: [ready[0]], counts: COUNTS, matched: 2, next_cursor: 'r.1' },
      [`${LIST}?state=ready&cursor=r.1`]: { tickets: [ready[1]], counts: COUNTS, matched: 2 },
      [`${LIST}?state=running`]: { tickets: [], counts: COUNTS, matched: 0 },
    });
    renderApp('/repositories/docs/board');
    const table = await screen.findByRole('table', { name: 'Ready tickets' });
    expect(table.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(calls.some((c) => c.path === `${LIST}?state=ready&cursor=r.1`)).toBe(false);
    expect(screen.getByRole('link', { name: 'Open full ready queue' }).getAttribute('href')).toBe('/repositories/docs/tickets?state=ready');
    expect(screen.getByText('No ticket is claimed.')).toBeDefined();
    const chips = [...screen.getByRole('region', { name: 'Granted capabilities', hidden: true }).querySelectorAll('.chip')].map((c) => c.textContent);
    expect(chips).toEqual(['cap-a', HOSTILE]);
    expect(document.querySelector('img')).toBeNull();
  });
});

it.each(['board', 'tickets'])('S-BTN-22: %s restarts pagination when the selected runner expires', async (page) => {
  const board = page === 'board';
  const base = `${LIST}${board ? '?state=ready' : ''}`;
  const selected = `${base}${board ? '&' : '?'}offer_runner=4`;
  const queue = Array.from({ length: 101 }, (_, i) => row(`T-${i + 1}`, 'ready', { ready_position: i + 1 }));
  // T-1 is not offered, so the selected first page ends one row later than the queue's.
  const offered = [...queue.slice(1).map((r, i) => ({ ...r, ready_position: i + 1 })), { ...queue[0], ready_position: null }];
  const answer = (tickets: TicketRow[], next_cursor?: string) => ({ tickets, next_cursor, counts: { ready: 101, total: 101 }, matched: 101 });
  let expired = false;
  const { calls } = serve({
    '/v1/repositories/docs/board': { granted_capabilities: null },
    [RUNNERS]: { runners: [{ runner_id: 4, hostname: 'host-four', session_name: 'sess-four', alive: true, kind: 'vm' }] },
    [base]: answer(queue.slice(0, 100), 'queue'),
    [`${LIST}?state=ready&cursor=queue`]: answer(queue.slice(100)),
    [`${LIST}?state=running`]: answer([]),
    [selected]: () => ({ body: expired
      ? { ...answer(queue.slice(0, 100), 'queue'), offer_view: 'unavailable' }
      : { ...answer(offered.slice(0, 100), 'offers'), offer_view: 'fleet' } }),
    [`${selected}&cursor=offers`]: () => ({ body: expired
      ? { ...answer([]), offer_view: 'unavailable' }
      : { ...answer(offered.slice(100)), offer_view: 'fleet' } }),
    [`${selected}&cursor=queue`]: () => ({ body: { ...answer(queue.slice(100)), offer_view: 'unavailable' } }),
  });
  const { store } = renderApp(`/repositories/docs/${page}`);
  await screen.findByRole('option', { name: 'host-four · sess-four' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Order for' }), { target: { value: '4' } });
  await screen.findByText(/full offer order/);
  if (!board) fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  if (board) expect(screen.getByRole('link', { name: 'Open full ready queue' }).getAttribute('href')).toBe('/repositories/docs/tickets?state=ready&offer_runner=4');
  else await screen.findByText('Showing 101 of 101');

  expired = true;
  await act(() => store.refresh());
  await screen.findByText(/Selected runner unavailable/);
  if (!board) {
    expect(screen.getByText('Showing 100 of 101')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await screen.findByText('Showing 101 of 101');
  }
  if (board) expect(rowOf('T-1')).toBeDefined();
  else await waitFor(() => expect(rowOf('T-101')).toBeDefined());
  expect(calls.some((c) => c.path === `${selected}&cursor=queue`)).toBe(!board);
});

it.each([
  100, 200,
] as const)('S-BTN-22: Tickets follows a live runner reorder at boundary %i', async (boundary) => {
  const selected = `${LIST}?offer_runner=4`;
  const total = boundary + 1;
  const queue = Array.from({ length: total }, (_, i) => row(`T-${i + 1}`, 'ready'));
  const reordered = [...queue.slice(0, boundary - 1), queue[boundary], queue[boundary - 1]];
  let swapped = false;
  const answer = (cursor?: string) => {
    const order = swapped ? reordered : queue;
    // The server resumes after the cursor ticket at its current position.
    const start = cursor ? order.findIndex((r) => r.ticket_id === cursor) + 1 : 0;
    const tickets = order.slice(start, start + 100).map((r, i) => ({ ...r, ready_position: start + i + 1 }));
    return { body: { tickets, next_cursor: start + 100 < total ? tickets.at(-1)!.ticket_id : undefined,
      counts: { ready: total, total }, matched: total, offer_view: 'fleet' } };
  };
  serve({
    '/v1/repositories/docs/board': { granted_capabilities: null },
    [RUNNERS]: { runners: [{ runner_id: 4, hostname: 'host-four', session_name: 'sess-four', alive: true, kind: 'vm' }] },
    [`${LIST}?state=running`]: { tickets: [], counts: { total }, matched: 0 },
    [selected]: () => answer(),
    ...Object.fromEntries([100, boundary, total].map((n) => [
      `${selected}&cursor=docs%3AT-${n}`, () => answer(`docs:T-${n}`),
    ])),
  });
  const { store } = renderApp('/repositories/docs/tickets');
  await screen.findByRole('option', { name: 'host-four · sess-four' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Order for' }), { target: { value: '4' } });
  await screen.findByText(/full offer order/);
  for (let shown = 100; shown <= boundary; shown += 100) {
    await screen.findByText(`Showing ${shown} of ${total}`);
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  }
  await waitFor(() => expect(rowOf(`T-${total}`).textContent).toContain(`offer #${total}`));

  swapped = true;
  await act(() => store.refresh());
  await screen.findByText(`Showing ${boundary} of ${total}`);
  fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  await screen.findByText(`Showing ${total} of ${total}`);
  await waitFor(() => expect(rowOf(`T-${boundary}`).textContent).toContain(`offer #${total}`));
  expect(rowOf(`T-${total}`).textContent).toContain(`offer #${boundary}`);
  expect(document.querySelectorAll('tr.tk-row')).toHaveLength(total);
});

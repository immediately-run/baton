import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { Condition } from '../../src/dashboard/screens/conditions/types';
import type { TicketRow } from '../../src/dashboard/screens/tickets/types';
import { mockFetch, refuse, renderApp, repoList, repoRow, resetShell, type Route } from './helpers';

const BASE = '/v1/repositories/docs';
const TICKETS = `${BASE}/tickets`;
const COUNTS = { running: 0, ready: 0, blocked: 2, 'waiting-person': 1, held: 1, suspended: 0, 'backing-off': 0, 'awaiting-sync': 0, closed: 49 };
const HOSTILE = '<img src=x onerror=alert(1)>';
const condition = (id: number, type: string, detail?: Condition['detail']): Condition => ({
  condition_id: id, type, detail, disposition: 'notify', severity: 'normal', raised_at: 1,
  ticket_id: 'docs:T-1', leg: '', url: null, restarts: null, default: null,
});
const ready = (id: string, course: string, failed_rule: string | null = 'intake', expedite = false): TicketRow => ({
  ticket_id: `docs:${id}`, title: id, course, failed_rule, expedite, state: 'ready', requires: [], reasons: [], detail: {}, position: null,
  eligible_runners: failed_rule ? [] : [{ runner_id: 1, hostname: 'runner', session_name: 'session' }],
});
const needs = (conditions: Condition[] = [], questions: object[] = []) => ({ repository: 'docs', conditions, questions, decisions: [], held_posts: 0 });
function serve(over: Record<string, Route> = {}) {
  return mockFetch({
    '/v1/repositories': repoList([repoRow('docs')]), '/v1/actions': { actions: [] },
    [`${BASE}/board`]: { granted_capabilities: null, running_diagnostics: { adoptions: [], fence_pending: [], unacknowledged_releases: [] } },
    [`${BASE}/runners`]: { runners: [] }, [`${BASE}/needs-you`]: needs(),
    [`${TICKETS}?state=ready`]: { tickets: [], counts: COUNTS, matched: 0 },
    [`${TICKETS}?state=running`]: { tickets: [], counts: COUNTS, matched: 0 },
    [`${TICKETS}?state=closed-today`]: { tickets: [], counts: COUNTS, matched: 3, next_cursor: 'not-needed' },
    ...over,
  });
}
afterEach(() => { cleanup(); resetShell(); });

it('S-BTN-463: idle overview links exact ticket filters and defers optional diagnostics', async () => {
  const { calls } = serve();
  renderApp('/repositories/docs/board');
  await screen.findByText('No ticket is claimed.');
  await screen.findByText('No ticket is ready.');
  const totals = within(screen.getByRole('region', { name: 'Ticket status' }));
  for (const [label, state] of [['Running: 0', 'running'], ['Ready: 0', 'ready'], ['Blocked: 4', 'blocked'], ['Closed today: 3', 'closed-today']]) {
    expect(totals.getByRole('link', { name: label }).getAttribute('href')).toBe(state === 'running'
      ? '/repositories/docs/board#running' : `/repositories/docs/tickets?state=${state}`);
  }
  for (const title of ['Needs attention', 'New offers paused', 'Adoptions', 'Granted capabilities']) {
    expect(screen.queryByRole('heading', { name: title })).toBeNull();
  }
  const summary = screen.getByText('Diagnostics');
  expect(summary.tagName).toBe('SUMMARY');
  expect(summary.parentElement?.hasAttribute('open')).toBe(false);
  summary.focus();
  expect(document.activeElement).toBe(summary);
  expect(calls.some(({ path }) => /cursor|report\/soak|history/.test(path))).toBe(false);
});

it('S-BTN-463: shows current ticket totals when only the closed-today read succeeds', async () => {
  const unavailable = () => refuse('unavailable', 'temporary failure', 503);
  serve({
    [`${TICKETS}?state=running`]: unavailable,
    [`${TICKETS}?state=ready`]: unavailable,
    [`${TICKETS}?state=closed-today`]: { tickets: [], counts: { ...COUNTS, running: 2, ready: 5 }, matched: 3 },
  });
  renderApp('/repositories/docs/board');
  const totals = within(await screen.findByRole('region', { name: 'Ticket status' }));
  await totals.findByRole('link', { name: 'Closed today: 3' });
  for (const label of ['Running: 2', 'Ready: 5', 'Blocked: 4']) {
    expect(totals.getByRole('link', { name: label })).toBeDefined();
  }
  expect(totals.queryByRole('alert')).toBeNull();
  for (const name of ['Active claims', 'Up next']) {
    expect(await within(screen.getByRole('region', { name })).findByRole('alert')).toBeDefined();
  }
});

it('S-BTN-463: groups shared pauses by course and leg, keeping expedite and unrelated gates', async () => {
  const rows = [ready('T-2', 'custom'), ready('T-1', 'custom'), ready('T-3', HOSTILE), ready('FAST', 'custom', null, true), ready('GATE', 'custom', 'missing-capability')];
  rows[0].position = { station: 'draft', next_leg: 'build' };
  rows[4].rank = 5;
  rows[4].inherited = { rank: { rank: 1, from: 'docs:A' }, expedite: 'docs:A' };
  const over = [condition(10, 'baton.queue-over', { course: 'custom', leg: 'review', depth: 12, max_queue: 10 }),
    condition(11, 'baton.queue-over', { course: HOSTILE, leg: 'review', depth: 8, max_queue: 7 }),
    condition(12, 'baton.queue-over', { course: 'custom', leg: 'merge', depth: 6, max_queue: 4 })];
  serve({ [`${BASE}/needs-you`]: needs(over), [`${TICKETS}?state=ready`]: { tickets: rows, counts: { ...COUNTS, ready: rows.length }, matched: rows.length } });
  renderApp('/repositories/docs/board');
  const issues = await screen.findByRole('region', { name: 'New offers paused' });
  expect(within(issues).getAllByRole('link', { name: /queued/ }).map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
    ['custom · review: 12 queued, limit 10', '/repositories/docs/conditions/10'],
    [`${HOSTILE} · review: 8 queued, limit 7`, '/repositories/docs/conditions/11'],
    ['custom · merge: 6 queued, limit 4', '/repositories/docs/conditions/12'],
  ]);
  expect(issues.compareDocumentPosition(screen.getByRole('region', { name: 'Ticket status' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const table = await screen.findByRole('table', { name: 'Ready tickets' });
  expect(within(table).getAllByRole('rowheader').map((cell) => cell.textContent?.split(' ')[0])).toEqual(rows.map((r) => r.ticket_id));
  expect(within(table).getAllByRole('link', { name: 'See shared offer pause' })).toHaveLength(3);
  expect(within(table).getAllByRole('link', { name: 'Queue health' })[0].getAttribute('href')).toBe('/repositories/docs/queue-health?ticket=docs%3AT-2&leg=build');
  expect(table.textContent).toContain('1 from docs:A (own 5)');
  expect(table.textContent).toContain('expedite from docs:A');
  expect(within(table).getByText('expedite')).toBeDefined();
  expect(within(table).getByText(/lack a required capability/)).toBeDefined();
  expect(screen.queryByRole('heading', { name: 'Needs attention' })).toBeNull();
  expect(document.querySelector('img')).toBeNull();
});

it('S-BTN-463: uses the offer reason for missing details and labels stale and failed reads independently', async () => {
  let phase = 'missing';
  const o = condition(10, 'baton.queue-over', { course: 'custom', leg: 'review', depth: 5, max_queue: 4 });
  serve({
    [`${BASE}/needs-you`]: () => phase === 'failed' ? refuse('unavailable', 'temporary failure', 503) : { body: needs(phase === 'current' ? [o] : [{ ...o, detail: { course: 'custom' } }]) },
    [`${TICKETS}?state=ready`]: { tickets: [ready('T-1', 'custom'), ready('T-2', 'custom')], counts: COUNTS, matched: 2 },
    [`${TICKETS}?state=closed-today`]: () => refuse('unavailable', 'temporary failure', 503),
  });
  const { store } = renderApp('/repositories/docs/board');
  await screen.findByRole('link', { name: 'Closed today: unavailable' });
  await screen.findByRole('link', { name: 'Queue over its limit: 1' });
  expect(screen.getAllByText(/Queue-limit details unavailable/)).toHaveLength(1);
  phase = 'current';
  await act(() => store.refresh());
  expect(screen.getByRole('link', { name: /5 queued, limit 4/ })).toBeDefined();
  phase = 'failed';
  await act(() => store.refresh());
  expect(screen.getByText(/Attention summary could not be refreshed/)).toBeDefined();
  expect(screen.queryByRole('link', { name: /5 queued, limit 4/ })).toBeNull();
  expect(screen.getAllByText(/Queue-limit details unavailable/)).toHaveLength(1);
  expect(screen.getByText('No ticket is claimed.')).toBeDefined();
});

it.each([
  ['Questions: 1', 'Question', 1], ['Interaction request: 2', 'Interaction request', 2],
  [`${HOSTILE}: 1`, HOSTILE, 1],
] as const)('S-BTN-463: %s opens precisely its inbox group', async (label, kind, count) => {
  serve({ [`${BASE}/needs-you`]: needs([
    condition(1, 'interact'), condition(2, 'interact.agent'), condition(3, HOSTILE), condition(4, `${HOSTILE}.nested`),
  ], [{ ticket_id: 'docs:ASK', leg: 'answer', options: [] }]) });
  renderApp('/repositories/docs/board');
  fireEvent.click(await screen.findByRole('link', { name: label }));
  const inbox = await screen.findByRole('region', { name: 'Matching entries' });
  expect(within(inbox).getAllByRole('listitem')).toHaveLength(count);
  for (const row of within(inbox).getAllByRole('listitem')) expect(within(row).getAllByText(kind).length).toBeGreaterThan(0);
  expect(within(inbox).getByRole('link', { name: 'Clear attention group' })).toBeDefined();
  expect(document.querySelector('img')).toBeNull();
});

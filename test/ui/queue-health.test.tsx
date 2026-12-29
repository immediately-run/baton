import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { TicketRow } from '../../src/dashboard/screens/tickets/types';
import type { QueueReport } from '../../src/shared/queueHealth';
import { mockFetch, renderApp, repoList, repoRow, resetShell } from './helpers';

const BASE = '/v1/repositories/docs';
const REPORT = '/repositories/docs/queue-health';
const FOCUS = `${REPORT}?ticket=docs%3AB-601&leg=review`;
const HOSTILE = '<img src=x onerror=alert(1)>';
const ticket: TicketRow = { ticket_id: 'docs:B-601', title: null, position: { station: 'implemented', next_leg: 'review' },
  state: 'ready', course: 'course-a', failed_rule: 'intake', eligible_runners: [], detail: {}, requires: [], reasons: [] };
const report: QueueReport = {
  repository: 'docs', live_runners: [],
  legs: [
    ...Array.from({ length: 203 }, (_, i) => ({ ticket_id: `docs:OTHER-${i}`, leg: 'review', queued_since: 1, queued_ms: 3_600_000, codes: [] })),
    { ticket_id: 'docs:B-601', leg: 'review', queued_since: 2, queued_ms: 900_000, codes: [{ code: 'max-claims', count: 7 }, { code: HOSTILE, count: 2 }] },
  ],
  by_runner: [
    { runner: { runner_id: 1, hostname: HOSTILE, session_name: HOSTILE, alive: false }, refusals: [
      { ticket_id: 'docs:B-601', leg: 'review', code: 'max-claims', count: 7 },
      { ticket_id: 'other:B-601', leg: 'review', code: 'wrong-arena', count: 42 },
      { ticket_id: 'docs:B-601', leg: 'implement', code: 'wrong-leg', count: 50 },
    ] },
    { runner: null, refusals: [{ ticket_id: 'docs:B-601', leg: 'review', code: HOSTILE, count: 2 }] },
  ],
};

function serve(queued = report, current = ticket) {
  return mockFetch({
    '/v1/repositories': repoList([repoRow('docs'), repoRow('other')]),
    '/v1/actions': { actions: [] },
    [`${BASE}/tickets`]: { tickets: [current], counts: { [current.state]: 1 }, matched: 1 },
    [`${BASE}/tickets/B-601`]: current,
    [`${BASE}/tickets/B-601/blocks`]: { blocked: false, blocks: [], other: [] },
    [`${BASE}/queue-health`]: queued,
    [`${BASE}/needs-you`]: { conditions: [
      { condition_id: 1, type: 'baton.queue-over', detail: { course: 'course-a', leg: 'publish', depth: 12, max_queue: 10 } },
      { condition_id: 2, type: 'baton.queue-over', detail: { course: 'course-b', leg: 'review', depth: 88, max_queue: 20 } },
    ] },
  });
}

afterEach(() => { cleanup(); resetShell(); });

it.each([
  ['frozen', 'frozen', 'Baton has paused new claims'],
  ['max-claims', 'paused', 'compatible but paused'],
])('S-BTN-289: names %s before expanding session details', async (failed_rule, code, label) => {
  const current = { ...ticket, failed_rule, capacity: { live: 1, sampled: 1, groups: [
    { leg: 'review', tickets: [ticket.ticket_id], sessions: [{ runner_id: 1, version: 7, full: false,
      key_full: false, busy_elsewhere: false, code }] },
  ] } };
  serve(report, current);
  renderApp(FOCUS);
  const section = await screen.findByRole('region', { name: 'Current offer explanation' });
  expect((await within(section).findByText('Technical reason')).parentElement).toBeDefined();
  expect(section.querySelector('.factory-fold > summary')?.textContent).toContain(label);
  expect(section.textContent).not.toContain('Waiting for a free slot');
});

it('S-BTN-462: follows a deep entry from Tickets, restores it on Back, and clears to the full report', async () => {
  serve();
  renderApp('/repositories/docs/tickets');
  const warning = await screen.findByRole('link', { name: 'Automatic offers paused' });
  expect(warning.getAttribute('href')).toBe(FOCUS);
  fireEvent.click(warning);
  const observations = await screen.findByRole('region', { name: 'Past refusal and offer exclusion observations' });
  expect(await within(observations).findByText(/waiting 15 min/)).toBeDefined();
  expect(within(observations).getAllByRole('link', { name: 'docs:B-601' })).toHaveLength(3);
  expect(screen.queryByText('docs:OTHER-0')).toBeNull();
  expect(screen.queryByText('wrong-arena')).toBeNull();
  expect(screen.queryByText('wrong-leg')).toBeNull();

  const current = within(screen.getByRole('region', { name: 'Current offer explanation' }));
  expect(await current.findByText(/does not itself refuse a claim/)).toBeDefined();
  expect(await current.findByText(/queued, limit/)).toBeDefined();
  expect(current.getByText('publish')).toBeDefined();
  expect(current.queryByText('88')).toBeNull();
  expect(current.getByRole('link', { name: 'View queue-over conditions' }).getAttribute('href'))
    .toBe('/repositories/docs/conditions?type=baton.queue-over');
  expect(current.getByText('Technical reason').parentElement?.hasAttribute('open')).toBe(false);

  const counts = within(observations).getByText('9 observations by reason').parentElement!;
  expect(counts.hasAttribute('open')).toBe(false);
  expect(within(counts).getByText('max-claims').parentElement?.textContent).toContain('7 × Waiting for a free slot');
  expect(within(counts).getByText(HOSTILE)).toBeDefined();
  const runners = within(observations).getByText('Observations by runner').parentElement!;
  expect(runners.hasAttribute('open')).toBe(false);
  expect(within(runners).getByRole('link', { name: HOSTILE }).getAttribute('href')).toBe('/repositories/docs/runners/1');
  expect(within(runners).getByText('max-claims').parentElement?.textContent).toContain('7 ×');
  expect(document.querySelector('img[src="x"]')).toBeNull();

  fireEvent.click(screen.getByRole('link', { name: 'Clear filters and view full report' }));
  expect(window.location.search).toBe('');
  expect(await screen.findByText('docs:OTHER-0')).toBeDefined();
  window.history.back();
  expect(await screen.findByText('Technical reason')).toBeDefined();
  expect(window.location.pathname + window.location.search).toBe(FOCUS);
  expect(screen.queryByText('docs:OTHER-0')).toBeNull();
  window.history.back();
  expect(await screen.findByRole('table', { name: 'Tickets' })).toBeDefined();
});

it('S-BTN-462: direct entry keeps a changed step separate from the selected episode', async () => {
  serve(report, { ...ticket, position: { station: 'filed', next_leg: 'implement' } });
  renderApp(`${REPORT}?ticket=docs%3AB-601&leg=test`);
  expect(await screen.findByText(/No matching queue entry/)).toBeDefined();
  expect(await screen.findByText(/selected ticket or step is no longer ready/)).toBeDefined();
  expect(screen.queryByText('Observations by runner')).toBeNull();
  expect(screen.queryByText('Automatic offers paused')).toBeNull();
});

it('S-BTN-462: direct entry works without a step and distinguishes no observations', async () => {
  serve({ ...report, legs: [{ ...report.legs[203], codes: [] }], by_runner: [] });
  renderApp(`${REPORT}?ticket=docs%3AB-601`);
  expect(await screen.findByText(/No observations recorded for this queue episode/)).toBeDefined();
  expect(screen.queryByText(/No matching queue entry/)).toBeNull();
});

it('S-BTN-462: shows the current diagnosis even before the queue episode enters the report', async () => {
  serve({ ...report, legs: [], by_runner: [] });
  renderApp(FOCUS);
  expect(await screen.findByText(/No matching queue entry/)).toBeDefined();
  expect(await screen.findByText('Automatic offers paused')).toBeDefined();
});

it('S-BTN-462: follows a capability block from Tickets before there are any observations', async () => {
  serve({ ...report, legs: [], by_runner: [] }, {
    ...ticket, state: 'blocked', detail: { kind: 'capability', ref: 'inference:review' }, failed_rule: undefined, eligible_runners: undefined,
  });
  renderApp('/repositories/docs/tickets?state=blocked');
  const warning = await screen.findByRole('link', { name: 'No capable runner' });
  expect(warning.getAttribute('href')).toBe(FOCUS);
  fireEvent.click(warning);

  const current = within(await screen.findByRole('region', { name: 'Current offer explanation' }));
  const capability = await current.findByText('inference:review');
  expect(capability.parentElement?.textContent).toContain('No capable runner — needs inference:review');
  expect(current.queryByText(/no longer ready/)).toBeNull();
  const observations = within(screen.getByRole('region', { name: 'Past refusal and offer exclusion observations' }));
  expect(await observations.findByText(/No matching queue entry/)).toBeDefined();
  expect(observations.queryByText('inference:review')).toBeNull();
});

it('S-BTN-462: ignores unrelated query parameters', async () => {
  const { calls } = serve();
  renderApp(`${REPORT}?utm=x`);
  expect(await screen.findByText('docs:OTHER-0')).toBeDefined();
  expect(screen.queryByText(/Invalid ticket or step filter/)).toBeNull();
  expect(screen.queryByRole('link', { name: 'Clear filters and view full report' })).toBeNull();
  expect(calls.some(({ path }) => path === `${BASE}/tickets/B-601`)).toBe(false);
});

it.each(['ticket=other%3AB-601&leg=review', `ticket=docs%3AB-601&leg=${encodeURIComponent(HOSTILE)}`,
  'ticket=docs%3AB-601&ticket=other%3AB-601'])('S-BTN-462: rejects invalid or foreign filters (%s)', async (query) => {
  const { calls } = serve();
  renderApp(`${REPORT}?${query}`);
  expect(await screen.findByText(/Invalid ticket or step filter/)).toBeDefined();
  expect(await screen.findByText('docs:OTHER-0')).toBeDefined();
  expect(calls.some(({ path }) => path.includes('/tickets/') && path.endsWith('B-601'))).toBe(false);
  expect(document.querySelector('img[src="x"]')).toBeNull();
});

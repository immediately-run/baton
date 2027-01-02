import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { navigate } from '../../src/dashboard/app/router';
import { mockFetch, refuse, renderApp, repoList, repoRow, resetShell } from './helpers';

const path = '/repositories/docs';
const empty = repoRow('docs', { running: 0, ready: 0, head: null, courses: [], setup: { tickets: 0, closed: 0, recorded_claim: false, source_kind: null } });
const response = { tickets: [], counts: { total: 0, closed: 0 } };

afterEach(() => { cleanup(); resetShell(); });

it('S-BTN-508 shows observed gaps on root, Overview and Tickets without background setup reads or writes', async () => {
  const { calls } = mockFetch({ '/v1/repositories': repoList([empty]), [`/v1${path}/tickets`]: response });
  renderApp('/');
  await screen.findByText('No tickets on the board yet.');
  expect(screen.getByText(/A repository owner should check the sync configuration/)).toBeDefined();
  expect(screen.getByText(/Eligibility cannot be confirmed/).textContent).toContain('3 online with a grant');
  expect(screen.getByText(/None reported/)).toBeDefined();
  expect(calls.every((c) => ['/v1/repositories', '/v1/actions'].includes(c.path))).toBe(true);
  fireEvent.click(screen.getByRole('link', { name: 'docs' }));
  await screen.findByRole('heading', { name: 'No tickets on the board yet' });
  act(() => navigate(`${path}/tickets`));
  await screen.findByText('No tickets on the board yet.');
  fireEvent.change(screen.getByRole('searchbox', { name: 'Filter by id or title' }), { target: { value: 'absent' } });
  await screen.findByRole('link', { name: 'Clear filters' });
  expect(screen.queryByText('Repository setup and next steps')).toBeNull();
  expect(calls.every((c) => c.method === 'GET')).toBe(true);
});

it('S-BTN-508 distinguishes retained history, an unavailable read and scope refusal', async () => {
  const old = { ...empty, setup: { ...empty.setup, recorded_claim: true, source_kind: 'custom' } };
  const { calls } = mockFetch({ '/v1/repositories': repoList([old], 'owner'), [`/v1${path}/tickets`]: response,
    [`/v1${path}/tickets?q=error`]: () => refuse('unavailable', 'tickets read failed', 503) });
  renderApp(`${path}/tickets`);
  await screen.findByText('Quiet now, with recorded work.');
  expect(screen.getByText(/retained claim; this does not prove a successful run/)).toBeDefined();
  expect(screen.getByText(/source's own filing instructions/)).toBeDefined();
  act(() => navigate(`${path}/tickets?q=error`));
  await within(screen.getByRole('main')).findByText(/tickets read failed/);
  expect(screen.queryByText('Quiet now, with recorded work.')).toBeNull();
  act(() => navigate('/repositories/hidden/board'));
  await screen.findByRole('heading', { name: 'This repository is not yours or does not exist' });
  expect(calls.some((c) => c.path.includes('hidden'))).toBe(false);
});

it('S-BTN-76 renders hostile source labels as text and rejects an unsafe source link', async () => {
  const label = '<img src=x onerror=alert(1)>';
  mockFetch({ '/v1/repositories': repoList([{ ...empty, setup: { ...empty.setup, source_kind: label }, web_base: 'javascript:alert(1)' }]) });
  const { container } = renderApp('/');
  await screen.findByText((text) => text.includes(label));
  expect(container.querySelector('img, a[href^="javascript:"]')).toBeNull();
  expect(screen.queryByRole('link', { name: /configuration repository/ })).toBeNull();
});

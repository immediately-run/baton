import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SCREENS } from '../../src/core/screens';
import { titleOf } from '../../src/dashboard/app/nav';
import { REPOSITORY_REFUSED } from '../../src/dashboard/app/Refusal';
import { navigate, pathOf } from '../../src/dashboard/app/router';
import { mockFetch, renderApp, repoList, repoRow, resetShell, type Answer } from './helpers';

const docs = '/repositories/docs';
const list = repoList([repoRow('docs', { ready: 2 }), repoRow('ops')]);
const shell = () => mockFetch({ '/v1/repositories': list, '/v1/actions': {} });

function deferredAnswer() {
  let resolve!: (answer: Answer) => void;
  const promise = new Promise<Answer>((done) => { resolve = done; });
  return { promise, resolve };
}

afterEach(() => {
  cleanup();
  resetShell();
  vi.restoreAllMocks();
});

describe('S-BTN-464 dashboard navigation', () => {
  it('keeps every list destination reachable, and opens settings on direct and legacy entry', async () => {
    shell();
    renderApp(`${docs}/board`);
    const nav = within(await screen.findByRole('navigation', { name: 'Screens' }));
    await nav.findByRole('link', { name: 'Overview' });
    expect(nav.getAllByRole('link').filter((link) => !link.closest('details')).map((link) => link.getAttribute('href'))).toEqual([
      '/', ...['board', 'conditions', 'tickets', 'courses', 'runners'].map((page) => `${docs}/${page}`),
    ]);
    const summary = nav.getByText('Repository settings');
    expect(summary.tagName).toBe('SUMMARY');
    const details = summary.closest('details')!;
    expect(details.open).toBe(false);
    act(() => summary.focus());
    expect(document.activeElement).toBe(summary);
    fireEvent.click(summary); // native summary's activation; keyboard default actions need a browser
    fireEvent.click(nav.getByText('Monitoring', { selector: 'summary' }));
    fireEvent.click(nav.getByText('System administration', { selector: 'summary' }));
    for (const route of SCREENS.filter((s) => !s.id.includes('{'))) {
      const link = nav.getAllByRole('link', { name: new RegExp(`^${titleOf(route.id)}`) })
        .find((a) => a.getAttribute('href') === pathOf(route.id, { repository: 'docs' }));
      expect(link, route.id).toBeDefined();
    }
    fireEvent.click(summary);
    expect(details.open).toBe(false);
    act(() => navigate(`${docs}/grants`));
    const access = await nav.findByRole('link', { name: 'Access', current: 'page' });
    expect(access.closest('details')?.open).toBe(true);
    act(() => navigate('/sessions'));
    expect(nav.getByRole('link', { name: 'Sessions' }).getAttribute('aria-current')).toBe('page');
  });

  it('links Queue health from Ready and Sync from freshness as well as Monitoring', async () => {
    shell();
    renderApp(`${docs}/board`);
    const ready = await screen.findByRole('region', { name: 'Up next' });
    expect(within(ready).getByRole('link', { name: 'Queue health' }).getAttribute('href')).toBe(`${docs}/queue-health`);
    expect(screen.getByRole('link', { name: 'Sync' }).getAttribute('href')).toBe(`${docs}/sync`);
    fireEvent.click(screen.getByText('Monitoring', { selector: 'summary' }));
    const nav = within(screen.getByRole('navigation', { name: 'Screens' }));
    expect(nav.getByRole('link', { name: 'Queue health' }).getAttribute('href')).toBe(`${docs}/queue-health`);
    expect(nav.getByRole('link', { name: /^Sync/ }).getAttribute('href')).toBe(`${docs}/sync`);
  });

  it('starts Inbox at the top, then restores the scrolled Overview on Back', async () => {
    let y = 0;
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
    vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(3200);
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation((_x, next) => { y = next ?? 0; });
    mockFetch({ '/v1/repositories': list, '/v1/actions': [], [`/v1${docs}/needs-you`]: { conditions: [], questions: [], decisions: [] } });
    renderApp(`${docs}/board`);
    await screen.findByRole('heading', { name: 'Overview' });
    y = 1095;
    const nav = within(screen.getByRole('navigation', { name: 'Screens' }));
    fireEvent.click(nav.getByRole('link', { name: /^Inbox/ }));
    const heading = await screen.findByRole('heading', { name: 'Inbox', level: 1 });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(y).toBe(0);
    act(() => window.history.back());
    await waitFor(() => expect(scroll).toHaveBeenLastCalledWith(0, 1095));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Overview' }));
  });

  it('keeps focus and input during filtering and refresh, and makes drawer help keyboard-reachable', async () => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const { calls } = mockFetch({ '/v1/repositories': repoList([repoRow('docs')], 'owner'), '/v1/actions': [], [`/v1${docs}/tickets`]: { tickets: [], counts: { total: 0 } } });
    const { store } = renderApp(`${docs}/tickets`);
    const filter = await screen.findByRole('searchbox', { name: 'Filter by id or title' });
    act(() => filter.focus());
    fireEvent.change(filter, { target: { value: '<b>literal</b>' } });
    await act(() => store.refresh());
    expect(document.activeElement).toBe(filter);
    expect((filter as HTMLInputElement).value).toBe('<b>literal</b>');
    expect(scroll).not.toHaveBeenCalled();
    const menu = screen.getByRole('button', { name: 'Menu' });
    fireEvent.click(menu);
    expect(menu.getAttribute('aria-expanded')).toBe('true');
    const help = screen.getByText('How Baton works', { selector: 'summary' });
    act(() => help.focus());
    fireEvent.click(help);
    expect(screen.getByText('baton course show COURSE')).toBeDefined();
    fireEvent.keyDown(help, { key: 'Escape' });
    expect(document.activeElement).toBe(menu);
    act(() => navigate('/sessions'));
    await screen.findByRole('heading', { name: 'No such page' });
    expect(calls.some((c) => c.path.includes('/sessions'))).toBe(false);
  });

  it('opens the Ready tab and requests only ready tickets from both counts', async () => {
    const { calls } = shell();
    renderApp('/');
    fireEvent.click(await screen.findByRole('link', { name: 'ready 2' }));
    expect(window.location.pathname + window.location.search).toBe(`${docs}/tickets?state=ready`);
    expect(screen.getByRole('tab', { name: 'Ready', selected: true })).toBeDefined();
    expect(screen.getByRole('searchbox', { name: 'Filter by id or title' })).toBeDefined();
    fireEvent.click(screen.getByRole('tab', { name: 'All' }));
    const strip = within(screen.getByRole('navigation', { name: 'Repository overview' }));
    fireEvent.click(strip.getByRole('link', { name: 'ready 2' }));
    expect(screen.getByRole('tab', { name: 'Ready', selected: true })).toBeDefined();
    expect(calls.some((c) => c.path === `/v1${docs}/tickets?state=ready`)).toBe(true);
  });

  it('focuses Running from a card, on the same board, and through browser history', async () => {
    shell();
    renderApp('/');
    const card = (await screen.findByRole('link', { name: 'docs' })).closest('.repo-card') as HTMLElement;
    const cardLink = within(card).getByRole('link', { name: /^running now/ });
    expect(cardLink.getAttribute('href')).toBe(`${docs}/board#running`);
    fireEvent.click(cardLink, { ctrlKey: true });
    expect(window.location.pathname).toBe('/');
    fireEvent.click(cardLink);
    const running = await screen.findByRole('heading', { name: 'Active claims' });
    await waitFor(() => expect(document.activeElement).toBe(running));
    const totals = within(screen.getByRole('region', { name: 'Ticket status' }));
    const runningLink = totals.getByRole('link', { name: /^Running:/ });
    act(() => runningLink.focus());
    const entries = window.history.length;
    fireEvent.click(runningLink);
    await waitFor(() => expect(document.activeElement).toBe(running));
    expect(window.history.length).toBe(entries);
    fireEvent.click(screen.getByRole('link', { name: 'Overview' }));
    expect(window.location.hash).toBe('');
    act(() => window.history.back());
    await waitFor(() => expect(window.location.hash).toBe('#running'));
    await waitFor(() => expect(document.activeElement).toBe(running));
  });

  it('follows a direct Running URL when the shell and Running data load asynchronously', async () => {
    const repositories = deferredAnswer();
    const ready = deferredAnswer();
    const tickets = deferredAnswer();
    mockFetch({
      '/v1/repositories': () => repositories.promise,
      [`/v1${docs}/tickets?state=ready`]: () => ready.promise,
      [`/v1${docs}/tickets?state=running`]: () => tickets.promise,
    });
    renderApp(`${docs}/board#running`);
    expect(screen.queryByRole('heading', { name: 'Active claims' })).toBeNull();
    repositories.resolve({ body: list });
    const heading = await screen.findByRole('heading', { name: 'Active claims' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    const scroll = vi.fn();
    heading.scrollIntoView = scroll;
    ready.resolve({ body: { tickets: [{ ticket_id: 'docs:B-1' }] } });
    await screen.findByRole('table', { name: 'Ready tickets' });
    expect(scroll).toHaveBeenCalledOnce();
    tickets.resolve({ body: { tickets: [] } });
    await screen.findByText('No ticket is claimed.');
    expect(document.activeElement).toBe(heading);
  });

  function jump(id: string) {
    fireEvent.change(screen.getByRole('textbox', { name: 'Ticket ID' }), { target: { value: id } });
    fireEvent.submit(screen.getByRole('form', { name: 'Jump to ticket' }));
  }

  it('jumps to a local legacy ID or to a qualified ID from a repository or root', async () => {
    const { calls } = shell();
    renderApp(`${docs}/board`);
    await screen.findByRole('textbox', { name: 'Ticket ID' });
    jump(' R3-1205 ');
    expect(window.location.pathname).toBe(`${docs}/tickets/R3-1205`);
    await screen.findByRole('heading', { name: 'No such ticket' });
    expect(screen.getByRole('link', { name: 'All tickets' }).getAttribute('href')).toBe(`${docs}/tickets`);
    expect(screen.getByRole('link', { name: /^Tickets/ }).getAttribute('aria-current')).toBe('page');
    jump('ops:B-658');
    expect(window.location.pathname).toBe('/repositories/ops/tickets/B-658');
    fireEvent.change(screen.getByRole('combobox', { name: 'Repository' }), { target: { value: '' } });
    expect(window.location.pathname).toBe('/');
    jump('B-658');
    expect(screen.getByText('Select a repository or enter repository:ID.')).toBeDefined();
    jump('docs:B-658');
    expect(window.location.pathname).toBe(`${docs}/tickets/B-658`);
    expect(calls.some((c) => c.path === `/v1${docs}/tickets/B-658`)).toBe(true);
    act(() => navigate(`${docs}/tickets/docs:R3-1205`));
    expect(calls.some((c) => c.path === `/v1${docs}/tickets/docs%3AR3-1205`)).toBe(true);
  });

  it('refuses malformed input and unauthorized or malformed repositories without reading them', async () => {
    const { calls } = mockFetch({ '/v1/repositories': repoList([repoRow('docs'), repoRow('bad:repo')], 'owner') });
    renderApp(`${docs}/board`);
    await screen.findByRole('textbox', { name: 'Ticket ID' });
    expect(screen.queryByText('System administration', { selector: 'summary' })).toBeNull();
    act(() => navigate('/'));
    for (const id of ['', '../ticket', 'docs:%2FB-1', 'docs:ops:B-1', '<img src=x>', 'https://example.net']) {
      jump(id);
      expect(screen.getByText('Enter a ticket ID or repository:ID.').getAttribute('role')).toBe('alert');
    }
    for (const repo of ['ops', 'unknown']) {
      jump(`${repo}:B-1`);
      expect(screen.getByRole('heading', { name: REPOSITORY_REFUSED })).toBeDefined();
      expect(window.location.pathname).toBe('/');
    }
    act(() => navigate('/repositories/bad:repo/tickets/B-1'));
    jump('B-2');
    expect(screen.getByRole('heading', { name: REPOSITORY_REFUSED })).toBeDefined();
    expect(window.location.pathname).toBe('/repositories/bad:repo/tickets/B-1');
    expect(calls.some((c) => /\/(ops|unknown)\/|\/tickets\/B-2/.test(c.path))).toBe(false);
  });
});

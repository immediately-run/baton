// conditions.test.tsx — B-219: the Conditions list and the Resolve page, on B-195's reads.
// The list draws `repo.needs-you`: open conditions in the read's order with the questions
// among them, each kind under its plain name (a course's own type under its own); restarts are
// controls only where the read's `allowed` names one, else text; a person leg's options are
// buttons never — the CLI line and the read's reason are text; an interaction request's link
// is a link only on an allowed session host; the listings that are not conditions yet are
// drawn under their names; `?type=`, `?ticket=` and `?open=0` are the URL's. The Resolve page
// draws one condition, says when it closed after a poll, keeps its path signed out, and
// `/conditions/{id}` finds the page in the tree. A hostile string stays text everywhere.
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { actionsFor } from '../../src/core/actions';
import { SCREENS } from '../../src/core/screens';
import { ConditionScreen } from '../../src/dashboard/screens/conditions/ConditionScreen';
import { ConditionsScreen } from '../../src/dashboard/screens/conditions/ConditionsScreen';
import { conditionAddress } from '../../src/dashboard/screens/conditions/ConditionRedirect';
import { kindOf } from '../../src/dashboard/screens/conditions/kit';
import type { Condition, NeedsYou, Question } from '../../src/dashboard/screens/conditions/types';
import type { Action } from '../../src/dashboard/lib/types';
import type { ScreenProps } from '../../src/dashboard/screens/contract';
import { goTo, mockFetch, refuse, renderApp, renderWithShell, repoList, repoRow, resetShell } from './helpers';

const HOSTILE = '<img src=x onerror=alert(1)>';
const NOW = Date.parse('2026-11-20T12:00:00Z');
const LIST = SCREENS.find((s) => s.id === 'repository/conditions')!;
const ONE = SCREENS.find((s) => s.id === 'repository/conditions/{condition}')!;
const repos = repoList([repoRow('docs')]);
const actions = actionsFor('administrator') as Action[];

const condition = (id: number, over: Partial<Condition> = {}): Condition => ({
  condition_id: id, ticket_id: 'docs:A', leg: 'leg-a', run_id: 'r_1', type: 'hitl', disposition: 'suspend', severity: 'normal', raised_at: NOW - 60_000, url: null,
  restarts: { retry: 'run it again', park: 'hold it' }, default: 'retry', outcome: 'open', closed_at: null, closed_how: null, resolve_url: `/repositories/docs/conditions/${id}`, allowed: [], ...over,
});
const question = (over: Partial<Question> = {}): Question => ({
  ticket_id: 'docs:P', leg: 'leg-p', asks: 'owner', title: 'P — a fixture', question_id: 'q-1', url: null, severity: 'high',
  options: [{ id: 'ship', reached: 'station-a', action: 'moves the ticket to ‘station-a’' }, { id: 'hold', reached: 'station-b' }],
  answerable: false, why: 'an administrator’s session answers no person leg', human_only: false, ...over,
});
const needs = (over: Partial<NeedsYou> = {}): NeedsYou => ({
  repository: 'docs', conditions: [], questions: [], held_posts: 0, server_time: NOW, ...over,
});
const props = (screen: typeof LIST, params: Record<string, string>): ScreenProps => ({ screen, params, repository: repoRow('docs'), repos, role: 'administrator' });
const renderList = (answer: NeedsYou, extra: Record<string, object> = {}, acts: Action[] = actions) => {
  const fetched = mockFetch({ '/v1/repositories/docs/needs-you': answer, ...extra });
  const view = renderWithShell(<ConditionsScreen {...props(LIST, { repository: 'docs' })} />, { actions: acts, repos, now: NOW });
  return { ...fetched, ...view };
};
const rowsOf = () => [...document.querySelectorAll('.needs-row')] as HTMLElement[];

afterEach(() => {
  cleanup();
  resetShell();
});

describe('the Conditions list (B-219 item 1)', () => {
  it('S-BTN-289: surfaces the over-limit queue above the repository-wide batch', async () => {
    renderList(needs({ conditions: [condition(4, { type: 'baton.queue-over', disposition: 'notify', restarts: null,
      detail: { course: 'course-a', leg: 'test', depth: 28, max_queue: 15 } })] }));
    const link = await screen.findByRole('link', { name: 'Review affected tickets' });
    expect(link.getAttribute('href')).toBe('/repositories/docs/courses/course-a');
    expect(link.parentElement?.textContent).toContain('13 over');
  });

  it('S-BTN-131: explains the courier warning and shows its counts without a resolve action', async () => {
    renderList(needs({ conditions: [condition(9, { type: 'baton.old-form', disposition: 'notify', ticket_id: undefined, leg: undefined,
      restarts: null, detail: { codes: [{ code: 'personal-courier', count: 2 }, { code: 'runner-heartbeat', count: 3 }] } })] }));
    await screen.findByText('Legacy courier forms still in use');
    expect(screen.getByText('Personal courier keys: 2')).toBeDefined();
    expect(screen.getByText('Runner sessions sending the couriers field: 3')).toBeDefined();
    expect(screen.getByText(/This warning clears automatically/)).toBeDefined();
    expect(screen.queryByRole('link', { name: 'Resolve page' })).toBeNull();
  });

  it('S-BTN-409: shows transitive waiters on both kinds of entry and marks a partial count', async () => {
    renderList(needs({
      conditions: [condition(1, { ticket_id: 'docs:B', type: 'baton.dependents-on-hold', unblocks: ['docs:A'],
        waiting: { count: 2, ids: ['docs:A', 'docs:C'] } })],
      questions: [question({ waiting: { count: 1000, ids: ['docs:D', 'docs:E'], truncated: true } })],
    }));
    await screen.findByRole('heading', { name: 'Needs you' });
    const [asked, held] = rowsOf().map((row) => within(row));
    expect(held.getByText(/^2 tickets are waiting/).textContent).toBe('2 tickets are waiting on this ticket: docs:A, docs:C.');
    expect(held.getByRole('link', { name: 'docs:C' }).getAttribute('href')).toBe('/repositories/docs/tickets/C');
    expect(asked.getByText(/^At least 1000 tickets/).textContent).toContain('(showing 2)');
    expect(asked.getByRole('link', { name: 'docs:E' }).getAttribute('href')).toBe('/repositories/docs/tickets/E');
  });

  it('S-BTN-460: lists sync diagnostics and links to Sync', async () => {
    renderList(needs({ diagnostics: {
      sync_late: [{ kind: 'baton.sync-late', wanted_at: NOW - 31 * 60_000 }],
      forge_secret_missing: [{ kind: 'baton.forge-secret-missing', use: 'dispatch' }],
    } }));
    await screen.findByText('baton.sync-late');
    expect(screen.getByText('baton.forge-secret-missing')).toBeDefined();
    expect(screen.getAllByRole('link', { name: 'Open Sync' }).map((link) => link.getAttribute('href')))
      .toEqual(['/repositories/docs/sync', '/repositories/docs/sync']);
  });

  it('draws the read’s order, the questions among the conditions of their severity, each kind under its name', async () => {
    renderList(needs({
      conditions: [condition(3, { severity: 'critical', type: 'baton.retries', restarts: null }), condition(1, { type: 'ask.owner' }), condition(2, { type: 'interact', disposition: 'notify', restarts: null, url: 'https://claude.ai/s/r_1' })],
      questions: [question()],
    }));
    await screen.findByRole('heading', { name: 'Needs you' });
    const kinds = rowsOf().map((r) => r.querySelector('.needs-kind')!.textContent);
    expect(kinds).toEqual(['■Retries exhausted', '?Question', '▲ask.owner', '◆Interaction request']);
    // A name is tied to the type that renders it; a course's own type is its own name.
    expect(kindOf({ type: 'hitl.review', disposition: 'suspend' }).name).toBe('Waiting on a person');
    expect(kindOf({ type: 'ask.owner', disposition: 'suspend' }).name).toBeNull();
    const first = within(rowsOf()[0]);
    expect(first.getByRole('link', { name: 'docs:A' }).getAttribute('href')).toBe('/repositories/docs/tickets/A');
    expect(first.getByRole('link', { name: 'Resolve page' }).getAttribute('href')).toBe('/repositories/docs/conditions/3');
    expect(first.getByText('critical')).toBeDefined();
    expect(screen.queryByText(/whole instance/)).toBeNull();
  });

  it('S-BTN-338: opens the arena report from its advisory and shows age, counts and runners', async () => {
    mockFetch({ '/v1/repositories': repos, '/v1/actions': { actions },
      '/v1/repositories/docs/needs-you': needs({ conditions: [condition(9, { type: 'baton.queue-health', disposition: 'notify', ticket_id: undefined, leg: undefined, restarts: null })] }),
      '/v1/repositories/docs/queue-health': { repository: 'docs', live_runners: [{ runner_id: 3, hostname: HOSTILE, alive: true }],
        legs: [{ ticket_id: 'docs:A', leg: 'review', queued_ms: 900_000, codes: [{ code: 'chain', count: 2 }, { code: 'max-claims', count: 1 }] }],
        by_runner: [{ runner: { runner_id: 4, hostname: 'runner-four', alive: false }, refusals: [{ ticket_id: 'docs:A', leg: 'review', code: 'chain', count: 2 }] }],
      },
    });
    renderApp('/repositories/docs/conditions');
    fireEvent.click(await screen.findByRole('link', { name: 'Open queue health report' }));
    expect(await screen.findByText(/waiting 15 min/)).toBeDefined();
    expect(screen.getAllByText('chain')).toHaveLength(2);
    expect(screen.getByText('max-claims').parentElement?.textContent).toContain('Waiting for a free slot');
    expect(screen.getByText('runner-four')).toBeDefined();
    expect(screen.getByRole('link', { name: HOSTILE })).toBeDefined();
    expect(document.querySelector('img[src="x"]')).toBeNull();
  });

  it('restarts are text where the read allows none, and a control only where it names one', async () => {
    const { calls } = renderList(needs({ conditions: [condition(1), condition(2, { allowed: ['ticket.resolve'], unblocks: ['docs:B'] })] }), { 'POST /v1/ui/conditions/2/resolve': { ok: true } });
    await screen.findByRole('heading', { name: 'Needs you' });
    const [denied, allowed] = rowsOf();
    expect(denied.querySelector('.needs-restarts')!.textContent).toBe('retry (default) — run it againpark — hold it');
    expect(within(denied).queryByRole('button')).toBeNull();
    expect(within(allowed).getByRole('link', { name: 'docs:B' }).getAttribute('href')).toBe('/repositories/docs/tickets/B');
    fireEvent.click(within(allowed).getByRole('button', { name: 'Apply retry' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ restart: 'retry' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a person leg’s options are text with the CLI line and the read’s reason, never buttons', async () => {
    const { calls } = renderList(needs({ questions: [question(), question({ ticket_id: 'docs:Q', answerable: true, why: null, human_only: true })] }));
    await screen.findByRole('heading', { name: 'Needs you' });
    const [denied, mine] = rowsOf();
    expect(within(denied).queryByRole('button')).toBeNull();
    expect([...denied.querySelectorAll('.cli')].map((c) => c.textContent)).toEqual(['baton decision answer -i KEY docs:P ship', 'baton decision answer -i KEY docs:P hold']);
    expect(denied.querySelector('.needs-options')!.textContent).toContain('moves the ticket to ‘station-a’');
    expect(denied.querySelector('.needs-why')!.textContent).toBe('This page cannot answer it — an administrator’s session answers no person leg. KEY is an owner key of this repository, or a human-only key.');
    // Even where the read says the caller may answer, the page posts nothing: the line is the caller's to run.
    expect(within(mine).queryByRole('button')).toBeNull();
    expect(mine.querySelector('.needs-why')!.textContent).toBe('Your key may answer: run the line where the key is.');
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('an interaction request’s link is a link on an allowed session host, text on any other', async () => {
    renderList(needs({ conditions: [
      condition(1, { type: 'interact', disposition: 'notify', restarts: null, url: 'https://claude.ai/s/r_1' }),
      condition(2, { type: 'interact', disposition: 'notify', restarts: null, url: 'https://evil.example/s/r_2' }),
      condition(3, { url: 'https://evil.example/question' }),
    ] }));
    await screen.findByRole('heading', { name: 'Needs you' });
    const [ok, bad, asked] = rowsOf();
    const link = within(ok).getByRole('link', { name: /Open leg page/ });
    expect([link.getAttribute('href'), link.getAttribute('rel'), link.textContent]).toEqual(['https://claude.ai/s/r_1', 'noopener noreferrer', 'Open leg page (claude.ai)']);
    expect(within(bad).queryByRole('link', { name: /Open leg page/ })).toBeNull();
    expect(bad.querySelector('.unlinked')!.textContent).toBe('Open leg page');
    // A condition's own url on a host outside the repository's web_base is text too.
    expect(asked.querySelector('.unlinked')!.textContent).toBe('where it is asked');
    expect(asked.querySelector('a.ext')).toBeNull();
  });

  it('draws condition details as text and leaves legacy sections out', async () => {
    renderList(needs({ conditions: [condition(1, { type: 'baton.queue-over', detail: { course: HOSTILE, leg: 'fix', depth: 3, max_queue: 2 } })], held_posts: 2 }));
    await screen.findByText('Queue over its limit');
    expect(document.querySelector('img')).toBeNull();
    expect(document.body.textContent).toContain(HOSTILE);
    expect(document.body.textContent).toContain('3 queued, limit 2');
    expect(screen.queryByRole('heading', { name: 'Also waiting' })).toBeNull();
    expect(screen.getByRole('link', { name: /2 held on Sync/ }).getAttribute('href')).toBe('/repositories/docs/sync');
  });

  it('?type= and ?ticket= filter and stay in the URL; ?open=0 reads the whole list', async () => {
    goTo('/repositories/docs/conditions?type=interact');
    const { calls } = renderList(
      needs({ conditions: [condition(1, { type: 'interact.review', disposition: 'notify' }), condition(2, { type: 'hitl', ticket_id: 'docs:B' })], questions: [question()] }),
      { '/v1/repositories/docs/conditions': { conditions: [condition(9, { outcome: 'closed', closed_at: NOW - 5000, type: 'warning' })], cursor: null } },
    );
    await screen.findByRole('heading', { name: 'Needs you' });
    expect(rowsOf().map((r) => r.querySelector('.needs-kind')!.textContent)).toEqual(['◆Interaction request']);
    expect((screen.getByLabelText('Condition type') as HTMLInputElement).value).toBe('interact');
    fireEvent.change(screen.getByLabelText('Condition type'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Ticket'), { target: { value: 'B' } });
    await waitFor(() => expect(window.location.search).toBe('?ticket=B'));
    expect(rowsOf().map((r) => within(r).getAllByRole('link')[0].textContent)).toEqual(['docs:B']);
    // Closed conditions sit behind the toggle, and cost a read only then.
    expect(calls.some((c) => c.path.startsWith('/v1/repositories/docs/conditions'))).toBe(false);
    fireEvent.click(screen.getByLabelText('Show closed conditions'));
    await waitFor(() => expect(window.location.search).toBe('?ticket=B&open=0'));
    const table = await screen.findByRole('table', { name: 'Every condition of the repository' });
    expect(within(table).getByRole('link', { name: '9' }).getAttribute('href')).toBe('/repositories/docs/conditions/9');
    expect(calls.find((c) => c.path.startsWith('/v1/repositories/docs/conditions'))!.path).toBe('/v1/repositories/docs/conditions?ticket=B');
  });

  it('says so when nothing waits', async () => {
    renderList(needs());
    expect(await screen.findByText('Nothing needs you right now.')).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'Also waiting' })).toBeNull();
  });

  it('counts a retry condition once and leaves the batch controls outside the filtered list', async () => {
    renderList(needs({
      conditions: [condition(1, { type: 'baton.retries' })],
      retry_decisions: [{ ticket_id: 'docs:A', station: 'filed', opened_at: NOW }],
    }));
    const section = await screen.findByRole('region', { name: 'Needs you' });
    const badge = section.querySelector('.count')!;
    expect(badge.textContent).toBe('1');
    expect(badge.classList.contains('tone-warn')).toBe(true);
    expect(within(section).getByText('1 open retry decisions')).toBeDefined();

    fireEvent.change(screen.getByLabelText('Ticket'), { target: { value: 'B' } });
    await within(section).findByText('Nothing needs you right now.');
    expect(badge.textContent).toBe('0');
    expect(badge.classList.contains('tone-mut')).toBe(true);
    expect(within(section).queryByText('1 open retry decisions')).toBeNull();
  });

  it('S-BTN-461: keeps the collapsible retry summary outside the row layout', async () => {
    renderList(needs({
      conditions: Array.from({ length: 94 }, (_, i) => condition(i + 1)),
      retry_decisions: Array.from({ length: 46 }, (_, i) => ({ ticket_id: `docs:R-${i + 1}`, station: HOSTILE, opened_at: NOW })),
    }));
    const section = await screen.findByRole('region', { name: 'Needs you' });
    const toggle = within(section).getByText('Tickets with open retry decisions');
    const details = toggle.closest('details')!;
    const summary = details.parentElement!;
    expect(summary.classList.contains('retry-summary')).toBe(true);
    expect(summary.classList.contains('needs-main')).toBe(false);
    expect(summary.nextElementSibling?.classList.contains('needs-list')).toBe(true);
    expect(rowsOf()).toHaveLength(94);
    expect(details.open).toBe(false);
    fireEvent.click(toggle);
    expect(details.open).toBe(true);
    expect(within(details).getAllByRole('link')).toHaveLength(46);
    expect(within(details).getByRole('link', { name: 'docs:R-46' }).getAttribute('href')).toBe('/repositories/docs/tickets/R-46');
    expect(details.textContent).toContain(HOSTILE);
    expect(details.querySelector('img')).toBeNull();
  });
});

describe('the Resolve page (B-219 item 2)', () => {
  const shown = (over: Record<string, unknown> = {}) => ({
    ...condition(4, { severity: 'high' }), repository: 'docs', claim_id: 9,
    ticket: { ticket_id: 'docs:A', title: 'A — a fixture', course_id: 'course-a', station: 'station-a', next_leg: 'leg-b' }, unblocks: ['docs:B'], ...over,
  });
  const renderOne = (answer: () => object) => {
    const fetched = mockFetch({ '/v1/repositories/docs/conditions/4': () => ({ body: answer() }) });
    const view = renderWithShell(<ConditionScreen {...props(ONE, { repository: 'docs', condition: '4' })} />, { actions, repos, now: NOW });
    return { ...fetched, ...view };
  };

  it('S-BTN-289: a queue notice explains automatic reopening and leads to the course without dead-end restart text', async () => {
    renderOne(() => shown({ type: 'baton.queue-over', disposition: 'notify', ticket: null, ticket_id: null,
      restarts: null, detail: { course: 'course-a', leg: 'test', depth: 28, max_queue: 15 } }));
    const link = await screen.findByRole('link', { name: 'Review recovery plan' });
    expect(link.getAttribute('href')).toBe('/repositories/docs/courses/course-a');
    expect(screen.getByText(/clears automatically/)).toBeDefined();
    expect(screen.queryByText(/offers no restart/)).toBeNull();
  });

  it('draws the condition, the ticket’s position, the restarts and what waits on it — and says when it closed after a poll', async () => {
    let closed = false;
    const { store } = renderOne(() => shown(closed ? { outcome: 'closed', closed_at: NOW, closed_how: 'resolved', unblocks: [] } : {}));
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('▲Waiting on a personhigh');
    expect(document.querySelector('.page-sub')!.textContent).toBe('Condition 4 on docs:A — A — a fixture');
    expect(document.querySelector('.kv')!.textContent).toContain('stands atstation-a · next leg leg-b');
    expect(document.querySelector('.resolve-restarts')!.textContent).toBe('retry (default) — run it againpark — hold it');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('This session cannot resolve the condition.')).toBeDefined();
    const waiting = screen.getByRole('heading', { name: 'Waiting on its ticket' }).closest('section') as HTMLElement;
    expect(within(waiting).getByRole('link', { name: 'docs:B' }).getAttribute('href')).toBe('/repositories/docs/tickets/B');
    expect(screen.queryByText(/This condition is closed/)).toBeNull();
    closed = true;
    await act(() => store.refresh());
    expect((await screen.findByText(/This condition is closed/)).textContent).toContain('closed (resolved). Nothing waits on it.');
    expect(screen.queryByText('This session cannot resolve the condition.')).toBeNull();
  });

  it('an interaction request shows its session link and takes no restart; a hostile value is text', async () => {
    renderOne(() => shown({ type: 'interact', disposition: 'notify', restarts: null, default: null, url: 'https://claude.ai/s/r_1', leg: HOSTILE, ticket: { ticket_id: 'docs:A', title: HOSTILE, station: HOSTILE } }));
    const link = await screen.findByRole('link', { name: /Open leg page/ });
    expect(link.getAttribute('href')).toBe('https://claude.ai/s/r_1');
    expect(screen.getByText(/takes no restart/)).toBeDefined();
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('.page-sub')!.textContent).toContain(HOSTILE);
  });

  it('another repository’s id is "No such condition" with the id as text', async () => {
    mockFetch({ '/v1/repositories/docs/conditions/4': () => refuse('not-found') });
    renderWithShell(<ConditionScreen {...props(ONE, { repository: 'docs', condition: '4' })} />, { actions, repos });
    expect((await screen.findByRole('heading', { name: 'No such condition' })).parentElement!.textContent).toContain('4');
  });
});

describe('signed out, and the address of a notification (B-219, B-195)', () => {
  it('signed out, the Resolve page shows sign-in in place and keeps its path', async () => {
    mockFetch({ '/v1/repositories': () => refuse('unauthenticated'), '/v1/actions': () => refuse('unauthenticated') });
    renderApp('/repositories/docs/conditions/4');
    await waitFor(() => expect(document.querySelector('.signin')).not.toBeNull());
    expect(window.location.pathname).toBe('/repositories/docs/conditions/4');
  });

  it('/conditions/{id} finds the condition’s page in the tree; an id the session does not hold is not found', async () => {
    expect([conditionAddress('/conditions/12'), conditionAddress('/conditions/a/b'), conditionAddress('/repositories/docs/conditions/12')]).toEqual(['12', null, null]);
    mockFetch({
      '/v1/repositories': repos, '/v1/actions': { actions: [] },
      '/v1/conditions/12': { condition_id: 12, repository: 'docs', path: 'https://evil.example/' },
      '/v1/repositories/docs/conditions/12': { ...condition(12), repository: 'docs', ticket: null, unblocks: [] },
      '/v1/conditions/13': () => refuse('not-found'),
    });
    renderApp('/conditions/12');
    // The page is built from the read's two ids, never from the path it spelt.
    await waitFor(() => expect(window.location.pathname).toBe('/repositories/docs/conditions/12'));
    cleanup();
    renderApp('/conditions/13');
    expect((await screen.findByRole('heading', { name: 'No such condition' })).parentElement!.textContent).toContain('13');
    expect(window.location.pathname).toBe('/conditions/13');
  });
});

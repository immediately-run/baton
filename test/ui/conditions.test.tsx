// conditions.test.tsx — B-219: the Conditions list and the Resolve page, on B-195's reads.
// The inbox draws `repo.needs-you`: open conditions and queued questions under their plain
// names (a course's own type under its own); restarts are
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
  repository: 'docs', conditions: [], questions: [], decisions: [], held_posts: 0, server_time: NOW, ...over,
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
  it('S-BTN-455: 45 open entries and 22 actionable entries link to their full sets across filters', async () => {
    goTo('/repositories/docs/conditions?ticket=A');
    const data = needs({
      conditions: [
        ...Array.from({ length: 20 }, (_, i) => condition(100 + i, { allowed: ['ticket.resolve'] })),
        ...Array.from({ length: 20 }, (_, i) => condition(200 + i, { type: 'warning.notice', disposition: 'notify', restarts: null })),
        condition(3, { type: 'interact', restarts: null, url: 'https://claude.ai/s/r_1' }),
        condition(4, { type: 'interact', restarts: null, url: 'https://evil.example/s/r_2' }),
        condition(5, { allowed: undefined }),
      ],
      questions: [question()],
      decisions: [{ ticket_id: 'docs:X', decision_id: 'round', leg: null, asks: 'owner', since: NOW, url: null, question: HOSTILE,
        options: [{ id: 'more', action: 'Allow one more review', answerable: true }, { id: 'park', action: 'Hold', answerable: true }] }],
      diagnostics: { sync_late: [{ kind: 'baton.sync-late', wanted_at: NOW }], forge_secret_missing: [] },
      held_posts: 3, retry_decisions: [{ ticket_id: 'docs:A', station: 'filed', opened_at: NOW }],
    });
    const { routes, store } = renderList(data);
    const actHere = await screen.findByRole('link', { name: 'You can act here · 22' });
    expect(actHere.getAttribute('href')).toBe('/repositories/docs/conditions?authority=here');
    fireEvent.click(actHere);
    expect(rowsOf()).toHaveLength(22);
    expect(screen.queryByRole('button', { name: /Answer retry decisions/ })).toBeNull();
    expect(rowsOf().every(r => r.querySelector('button, a.ext'))).toBe(true);
    fireEvent.click(screen.getByRole('link', { name: 'All open · 45' }));
    expect(window.location.search).toBe('');
    expect(rowsOf()).toHaveLength(45);
    expect(rowsOf()[0].textContent).toContain('docs:P');
    fireEvent.change(screen.getByLabelText('Choose condition type'), { target: { value: 'warning.notice' } });
    expect(rowsOf()).toHaveLength(20);
    expect(window.location.search).toBe('?type=warning.notice');
    expect(screen.queryByRole('button', { name: /Answer retry decisions/ })).toBeNull();
    routes['/v1/repositories/docs/needs-you'] = { ...data, decisions: [], conditions: data.conditions.map(c => ({ ...c, allowed: [] })) };
    await act(() => store.refresh());
    expect(screen.getByRole('link', { name: 'You can act here · 1' })).toBeDefined();
    expect(window.location.search).toBe('?type=warning.notice');
  });

  it('S-BTN-455: a partial read shows known entries without an exact total, empty claim or batch', async () => {
    renderList(needs({ decisions: undefined, questions: [question()], retry_decisions: [{ ticket_id: 'docs:A', station: null, opened_at: NOW }] }));
    await screen.findByText(/Incomplete Inbox/);
    expect(rowsOf()).toHaveLength(1);
    expect(screen.queryByRole('navigation', { name: 'Inbox totals' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Answer retry decisions/ })).toBeNull();
    expect(document.querySelector('.count')).toBeNull();
    fireEvent.change(screen.getByLabelText('Who can act'), { target: { value: 'here' } });
    expect(screen.queryByText('No entries match these filters.')).toBeNull();
  });

  it('S-BTN-455: an unknown session or failed registry refresh cannot supply an exact actionable count or stale button', async () => {
    const granted = condition(4, { allowed: ['ticket.resolve'] });
    const decision = { ticket_id: 'docs:X', decision_id: 'round', leg: null, asks: 'owner', since: NOW, url: null,
      question: 'Run another review?', options: [{ id: 'more', action: 'Allow another review', answerable: true }] };
    const { routes } = mockFetch({
      '/v1/repositories': repoList([repoRow('docs')], null), '/v1/actions': { actions },
      '/v1/repositories/docs/needs-you': needs({ conditions: [granted, condition(5, { ticket_id: 'docs:Y' })], decisions: [decision] }),
    });
    const { store } = renderApp('/repositories/docs/conditions');
    await screen.findByText(/Incomplete Inbox/);
    expect(screen.queryByRole('button', { name: /Choose retry/ })).toBeNull();
    routes['/v1/repositories'] = repos;
    await act(() => store.refresh());
    await screen.findByRole('link', { name: 'You can act here · 2' });
    routes['/v1/actions'] = () => refuse('unavailable', 'temporary failure', 503);
    await act(() => store.refresh());
    expect(screen.queryByRole('navigation', { name: 'Inbox totals' })).toBeNull();
    expect(rowsOf().every(row => !within(row).queryByRole('button'))).toBe(true);
    fireEvent.change(screen.getByLabelText('Who can act'), { target: { value: 'unknown' } });
    expect(window.location.search).toBe('?authority=unknown');
    expect(rowsOf()).toHaveLength(2);
    expect(rowsOf().map(row => row.textContent?.match(/docs:[AX]/)?.[0]).sort()).toEqual(['docs:A', 'docs:X']);
    const headings = [...document.querySelectorAll('.inbox-group > summary')];
    expect(headings).toHaveLength(2);
    expect(headings.every(heading => heading.textContent?.includes('Permission unknown'))).toBe(true);
    fireEvent.change(screen.getByLabelText('Who can act'), { target: { value: 'elsewhere' } });
    expect(rowsOf()).toHaveLength(1);
    expect(rowsOf()[0].textContent).toContain('docs:Y');
  });

  it('S-BTN-467: a posted-only read needs a drawable action and a specific option grant', async () => {
    const d = { ticket_id: 'docs:X', decision_id: 'round', leg: null, asks: 'owner', since: NOW, url: null, question: HOSTILE,
      options: [{ id: 'more', action: 'Allow another review', answerable: true }] };
    const { store, routes } = renderList(needs({ decisions: [d] }), {}, []);
    await screen.findByRole('link', { name: 'You can act here · 0' });
    expect(screen.queryByRole('button')).toBeNull();
    expect(document.body.textContent).toContain('No answer control');
    routes['/v1/repositories/docs/needs-you'] = needs({ decisions: [{ ...d, options: [{ ...d.options[0], answerable: undefined as unknown as boolean }] }] });
    await act(() => store.refresh());
    fireEvent.change(screen.getByLabelText('Who can act'), { target: { value: 'unknown' } });
    expect(rowsOf()).toHaveLength(1);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each(['retry', 'park'])('S-BTN-455: condition 2621 keeps the effect and submitted %s together after reordering', async id => {
    const blocker = condition(2621, { ticket_id: 'docs:B-720', type: 'baton.retries', allowed: ['ticket.resolve'],
      detail: { reason: 'non-retryable:blocked' }, waiting: { count: 13, ids: ['docs:B-721'] },
      retry_context: { next_leg: 'run-tests', held: true, reason: 'non-retryable:blocked' } });
    const path = '/v1/ui/conditions/2621/resolve';
    const { calls, routes, store } = renderList(needs({ conditions: [blocker] }), { [`POST ${path}`]: { ok: true } });
    const label = id === 'retry' ? 'Allow another attempt' : 'Keep paused';
    const button = await screen.findByRole('button', { name: `${label} · docs:B-720 #2621` });
    expect(document.body.textContent).toContain('The runner reported a blocker');
    expect(document.body.textContent).not.toContain('Retries exhausted');
    expect(document.body.textContent).toContain('13 waiting');
    expect(document.body.textContent).toContain('No further failure details available here');
    expect(document.body.textContent).toContain('run-tests');
    button.focus();
    routes['/v1/repositories/docs/needs-you'] = needs({ conditions: [{ ...blocker, restarts: { park: 'pause', retry: 'again' } }] });
    await act(() => store.refresh());
    expect(document.activeElement).toBe(button);
    const effect = document.getElementById(button.getAttribute('aria-describedby')!)!;
    expect(effect.closest('li')).toBe(button.closest('li'));
    expect(effect.textContent).toContain(id === 'retry' ? 'clear the retry delay' : 'leave the ticket paused');
    fireEvent.click(button);
    await waitFor(() => expect(calls.filter(c => c.method === 'POST')).toMatchObject([{ path, body: { restart: id } }]));
  });

  it('S-BTN-455: one refused choice stays on its ticket when another succeeds, without replay', async () => {
    const a = condition(7, { ticket_id: 'docs:X', allowed: ['ticket.resolve'] });
    const b = condition(8, { ticket_id: 'docs:Y', allowed: ['ticket.resolve'] });
    const { routes, calls } = renderList(needs({ conditions: [a, b] }));
    routes['POST /v1/ui/conditions/7/resolve'] = () => refuse('conflict', 'This choice expired.');
    routes['POST /v1/ui/conditions/8/resolve'] = () => {
      routes['/v1/repositories/docs/needs-you'] = needs({ conditions: [a] });
      return { body: { ok: true } };
    };
    fireEvent.click(await screen.findByRole('button', { name: /Choose retry · docs:X/ }));
    await screen.findByText(/This choice expired/);
    fireEvent.click(screen.getByRole('button', { name: /Choose park · docs:Y/ }));
    await waitFor(() => expect(rowsOf()).toHaveLength(1));
    expect(rowsOf()[0].textContent).toContain('This choice expired');
    expect(calls.filter(c => c.method === 'POST').map(c => c.body)).toEqual([{ restart: 'retry' }, { restart: 'park' }]);
  });

  it('S-BTN-455: waiting for selection resets a clock, exhaustion can have an automatic retry', async () => {
    renderList(needs({ conditions: [
      condition(1, { type: 'baton.stalled', allowed: ['ticket.resolve'] }),
      condition(2, { type: 'baton.retries', detail: { reason: 'attempts-exhausted' },
        retry_context: { next_leg: null, reason: 'attempts-exhausted', held: true, eligible_at: NOW + 60_000, end_detail: HOSTILE, message: 'last known error' } }),
    ] }));
    const reset = await screen.findByRole('button', { name: /Restart the waiting period/ });
    expect(reset.closest('li')!.textContent).toContain('reset the stall clock');
    expect(reset.closest('li')!.textContent).not.toContain('retry delay');
    expect(screen.getByText('Retries exhausted')).toBeDefined();
    expect(screen.getByText(/Eligible for one automatic retry/)).toBeDefined();
    expect(screen.getByText(/Last message: last known error/)).toBeDefined();
    expect(document.body.textContent).toContain(HOSTILE);
    expect(document.querySelector('img')).toBeNull();
  });

  it('S-BTN-468: shows the capability upgrade guidance once, as text', async () => {
    const reason = `A runner operator can upgrade ${HOSTILE} to a supporting build.`;
    renderList(needs({ conditions: [condition(1, { type: 'baton.capability-missing', disposition: 'notify',
      restarts: null, detail: { capability: 'runner:std:review-question.1', reason } })] }));
    expect(await screen.findAllByText(reason)).toHaveLength(1);
    expect(document.querySelector('img[src="x"]')).toBeNull();
  });

  it('S-BTN-289: surfaces the over-limit queue above the repository-wide batch', async () => {
    renderList(needs({ conditions: [condition(4, { type: 'baton.queue-over', disposition: 'notify', restarts: null,
      detail: { course: 'course-a', leg: 'test', depth: 28, max_queue: 15 } })] }));
    const link = await screen.findByRole('link', { name: 'Review affected tickets' });
    expect(link.getAttribute('href')).toBe('/repositories/docs/courses/course-a');
    expect(link.parentElement?.textContent).toContain('13 over');
  });

  it('S-BTN-468: draws a posted decision with a button for what this session may answer', async () => {
    const decision = (local: string) => ({ ticket_id: `docs:${local}`, title: `${local} — a fixture`, decision_id: 'review-rounds-3', leg: 'adjudicate', asks: 'owner', url: null, since: NOW - 60_000,
      question: `${HOSTILE} start a 4th round?`, options: [
        { id: 'merge', action: 'records this answer', answerable: false }, { id: 'round', action: 'grants one more run', answerable: true }] });
    const answer = needs({ decisions: [decision('A'), decision('B')] });
    const { calls } = renderList(answer, { 'POST /v1/ui/tickets/docs%3AB/decisions/review-rounds-3/answer': { ok: true } });
    const list = await screen.findByRole('list', { name: 'Decisions waiting for an answer' });
    expect(list.textContent).toContain(HOSTILE);
    expect(document.querySelector('img')).toBeNull();
    expect(screen.queryByText('No open Inbox entries.')).toBeNull();
    const b = rowsOf()[1];
    expect(within(b).queryByRole('button', { name: /merge/ })).toBeNull();
    expect(b.textContent).toContain('baton owner -i KEY resolve docs B review-rounds-3 merge');
    fireEvent.click(within(b).getByRole('button', { name: /^Answer round/ }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toMatchObject({ body: { answer: 'round' } }));
    // The ticket page's link lands on that ticket's decision alone.
    for (const [query, left] of [['ticket=docs%3AA', 1], ['authority=here', 2], ['authority=elsewhere', 0], ['type=hitl', 0]] as const) {
      cleanup();
      goTo(`/repositories/docs/conditions?${query}`);
      renderList(answer);
      await screen.findByRole('heading', { name: 'Matching entries' });
      expect(rowsOf(), query).toHaveLength(left);
    }
  });

  it('S-BTN-131: explains the courier warning and shows its counts without a resolve action', async () => {
    renderList(needs({ conditions: [condition(9, { type: 'baton.old-form', disposition: 'notify', ticket_id: undefined, leg: undefined,
      restarts: null, detail: { codes: [{ code: 'personal-courier', count: 2 }, { code: 'runner-heartbeat', count: 3 }] } })] }));
    await screen.findAllByText('Legacy courier forms still in use');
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
    await screen.findByRole('heading', { name: 'Open entries' });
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

  it('shows critical entries first and keeps unfamiliar condition kinds', async () => {
    renderList(needs({
      conditions: [condition(3, { severity: 'critical', type: 'baton.retries', restarts: null }), condition(1, { type: 'ask.owner' }), condition(2, { type: 'interact', disposition: 'notify', restarts: null, url: 'https://claude.ai/s/r_1' })],
      questions: [question()],
    }));
    await screen.findByRole('heading', { name: 'Open entries' });
    const kinds = rowsOf().map((r) => r.querySelector('.needs-kind')!.textContent);
    expect(kinds).toEqual(['■Retry decision', '?Question', '▲ask.owner', '◆Interaction request']);
    expect(within(rowsOf()[1]).getByRole('link', { name: 'docs:P a fixture' }).getAttribute('href')).toBe('/repositories/docs/tickets/P');
    // A name is tied to the type that renders it; a course's own type is its own name.
    expect(kindOf({ type: 'hitl.review', disposition: 'suspend' }).name).toBe('Waiting on a person');
    expect(kindOf({ type: 'ask.owner', disposition: 'suspend' }).name).toBeNull();
    const first = within(rowsOf()[0]);
    expect(first.getByRole('link', { name: 'docs:A' }).getAttribute('href')).toBe('/repositories/docs/tickets/A');
    expect(first.getByRole('link', { name: 'Resolve page' }).getAttribute('href')).toBe('/repositories/docs/conditions/3');
    expect(first.getByText('critical')).toBeDefined();
    expect(screen.queryByText(/whole instance/)).toBeNull();
  });

  it('S-BTN-442: labels the arena Dibber notice in Needs you', async () => {
    renderList(needs({ conditions: [condition(9, { type: 'baton.dibber', disposition: 'notify', ticket_id: undefined, leg: undefined, restarts: null })] }));
    expect(await screen.findByText('Dibber compatibility notice', { selector: '.inbox-group-title' })).toBeDefined();
    expect(within(rowsOf()[0]).getByText('Dibber compatibility notice')).toBeDefined();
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
    const { calls } = renderList(needs({ conditions: [condition(1), condition(2, { allowed: ['ticket.resolve'], waiting: { count: 1, ids: ['docs:B'] } })] }), { 'POST /v1/ui/conditions/2/resolve': { ok: true } });
    await screen.findByRole('heading', { name: 'Open entries' });
    const [allowed, denied] = rowsOf();
    fireEvent.click(within(allowed).getByText(/View waiting tickets/));
    expect(denied.querySelector('.needs-restarts')!.textContent).toBe('retry (default) — run it againpark — hold it');
    expect(within(denied).queryByRole('button')).toBeNull();
    expect(within(allowed).getByRole('link', { name: 'docs:B' }).getAttribute('href')).toBe('/repositories/docs/tickets/B');
    fireEvent.click(within(allowed).getByRole('button', { name: 'Choose retry · docs:A #2' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ restart: 'retry' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a person leg’s options are text with the CLI line and the read’s reason, never buttons', async () => {
    const { calls } = renderList(needs({ questions: [question(), question({ ticket_id: 'docs:Q', answerable: true, why: null, human_only: true })] }));
    await screen.findByRole('heading', { name: 'Open entries' });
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
    await screen.findByRole('heading', { name: 'Open entries' });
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
    await screen.findByRole('heading', { name: 'Open entries' });
    expect(screen.getAllByText('Queue over its limit')).toHaveLength(2);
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
    await screen.findByRole('heading', { name: 'Matching entries' });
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
    expect(await screen.findByText('No open Inbox entries.')).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'Also waiting' })).toBeNull();
  });

  it('points to Sync when held posts are the only work, without counting them as inbox entries', async () => {
    renderList(needs({ held_posts: 2 }));
    const section = await screen.findByRole('region', { name: 'Open entries' });
    expect(section.querySelector('.count')?.textContent).toBe('0');
    expect(within(section).getByText('No open inbox entries. Review held posts on Sync.')).toBeDefined();
    expect(screen.getByRole('link', { name: '2 held on Sync' }).getAttribute('href')).toBe('/repositories/docs/sync');
  });

  it('S-BTN-455: visibly rejects an unknown authority filter without making the batch available', async () => {
    goTo('/repositories/docs/conditions?authority=mine');
    renderList(needs({ conditions: [condition(1, { type: 'baton.retries' })],
      retry_decisions: [{ ticket_id: 'docs:A', station: 'filed', opened_at: NOW }] }));
    await screen.findByText('No entries match these filters.');
    const select = screen.getByLabelText<HTMLSelectElement>('Who can act');
    expect(select.selectedOptions[0].textContent).toBe('Unknown authority filter');
    expect(screen.queryByRole('button', { name: /Answer retry decisions/ })).toBeNull();
    fireEvent.change(select, { target: { value: '' } });
    expect(screen.getByRole('button', { name: /Answer retry decisions/ })).toBeDefined();
    expect(rowsOf()).toHaveLength(1);
  });

  it('S-BTN-455: consent and end confirmation require action even without a restart', async () => {
    goTo('/repositories/docs/conditions?authority=elsewhere');
    renderList(needs({ conditions: ['baton.dependency-unconsented', 'baton.unconfirmed', 'baton.queue-health']
      .map((type, i) => condition(i + 1, { type, disposition: 'notify', restarts: null, default: null })) }));
    const section = await screen.findByRole('region', { name: 'Matching entries' });
    expect(section.querySelector('.count')?.textContent).toBe('2');
  });

  it('S-BTN-455: a person need has no restart but requires acknowledgment outside the session', async () => {
    goTo('/repositories/docs/conditions?authority=elsewhere');
    renderList(needs({ conditions: [
      condition(1, { type: 'baton.person-need', disposition: 'notify', restarts: null, default: null,
        detail: { index: 1, text: HOSTILE } }),
      condition(2, { type: 'baton.queue-health', disposition: 'notify', ticket_id: null, restarts: null, default: null }),
    ] }));
    const section = await screen.findByRole('region', { name: 'Matching entries' });
    expect(section.querySelector('.count')?.textContent).toBe('1');
    const [row] = rowsOf();
    expect(within(row).getByText('Person need')).toBeDefined();
    expect(within(row).getByText(/waits for a person to acknowledge/)).toBeDefined();
    fireEvent.click(within(row).getByText(/Technical details/, { selector: 'summary' }));
    expect(within(row).getByText('baton owner need met')).toBeDefined();
    expect(row.textContent).toContain(HOSTILE);
    expect(row.querySelector('img')).toBeNull();
    expect(within(row).queryByRole('button')).toBeNull();
    fireEvent.change(screen.getByLabelText('Who can act'), { target: { value: 'notice' } });
    expect(section.querySelector('.count')?.textContent).toBe('1');
    expect(within(section).queryByText('Person need')).toBeNull();
  });

  it('counts a retry condition once and leaves the batch controls outside the filtered list', async () => {
    renderList(needs({
      conditions: [condition(1, { type: 'baton.retries' })],
      retry_decisions: [{ ticket_id: 'docs:A', station: 'filed', opened_at: NOW }],
    }), { '/v1/repositories/docs/conditions': { conditions: [], cursor: null } });
    const section = await screen.findByRole('region', { name: 'Open entries' });
    const badge = section.querySelector('.count')!;
    expect(badge.textContent).toBe('1');
    expect(badge.classList.contains('tone-warn')).toBe(true);
    expect(within(section).getByText('1 open retry decisions')).toBeDefined();
    expect(within(section).getByText('1 open retry decisions').parentElement?.textContent)
      .toContain('unless a separate hold remains');

    fireEvent.click(screen.getByLabelText('Show closed conditions'));
    await screen.findByRole('heading', { name: 'Every condition' });
    expect(badge.textContent).toBe('1');
    expect(within(section).getByRole('button', { name: /Answer retry decisions/ })).toBeDefined();

    fireEvent.change(screen.getByLabelText('Ticket'), { target: { value: 'B' } });
    await within(section).findByText('No entries match these filters.');
    expect(badge.textContent).toBe('0');
    expect(badge.classList.contains('tone-mut')).toBe(true);
    expect(within(section).queryByText('1 open retry decisions')).toBeNull();
  });

  it('S-BTN-461: keeps the collapsible retry summary outside the row layout', async () => {
    renderList(needs({
      conditions: Array.from({ length: 94 }, (_, i) => condition(i + 1)),
      retry_decisions: Array.from({ length: 46 }, (_, i) => ({ ticket_id: `docs:R-${i + 1}`, station: HOSTILE, opened_at: NOW })),
    }));
    const section = await screen.findByRole('region', { name: 'Open entries' });
    const toggle = within(section).getByText('Tickets with open retry decisions');
    const details = toggle.closest('details')!;
    const summary = details.parentElement!;
    expect(summary.classList.contains('retry-summary')).toBe(true);
    expect(summary.classList.contains('needs-main')).toBe(false);
    expect(summary.nextElementSibling?.classList.contains('inbox-groups')).toBe(true);
    expect(rowsOf()).toHaveLength(94);
    expect(details.open).toBe(false);
    fireEvent.click(toggle);
    expect(details.open).toBe(true);
    expect(within(details).getAllByRole('link')).toHaveLength(46);
    expect(within(details).getByRole('link', { name: 'docs:R-46' }).getAttribute('href')).toBe('/repositories/docs/tickets/R-46');
    expect(details.textContent).toContain(HOSTILE);
    expect(details.querySelector('img')).toBeNull();
  });

  it('S-BTN-455: preserves zero and never ranks or counts legacy direct blocks as waiters', async () => {
    renderList(needs({ conditions: [
      condition(3, { ticket_id: 'docs:Legacy', unblocks: ['docs:Z'] }),
      condition(2, { ticket_id: 'docs:Zero', waiting: { count: 0, ids: [] } }),
      condition(4, { ticket_id: 'docs:Older', unblocks: [], raised_at: NOW - 120_000 }),
    ], questions: [question({ severity: 'normal' })] }));
    await screen.findByRole('heading', { name: 'Open entries' });
    expect(rowsOf().map(row => within(row).getAllByRole('link')[0].getAttribute('href'))).toEqual([
      '/repositories/docs/tickets/Older', '/repositories/docs/tickets/Zero',
      '/repositories/docs/tickets/Legacy', '/repositories/docs/tickets/P',
    ]);
    const [older, zero, legacy, asked] = rowsOf();
    expect(older.textContent).toContain('Waiting count unavailable.');
    expect(zero.textContent).toContain('0 tickets are waiting on this ticket.');
    expect(legacy.textContent).toContain('Waiting count unavailable.');
    expect(asked.textContent).toContain('Waiting count unavailable.');
    expect(screen.queryByText('docs:Z')).toBeNull();
    expect(screen.getByText('Most known waiting tickets: 0')).toBeDefined();
    expect(screen.getByText('Waiting count unavailable')).toBeDefined();
  });

  it('S-BTN-455: ranks urgency then impact and age, without adding overlapping waits or merging issues on one ticket', async () => {
    const shared = { count: 61, ids: ['docs:W'] };
    renderList(needs({ conditions: [
      condition(8, { type: 'baton.retries', waiting: shared, allowed: ['ticket.resolve'] }),
      condition(7, { type: 'baton.retries', waiting: shared, allowed: ['ticket.resolve'], raised_at: NOW - 120_000 }),
      condition(6, { type: 'baton.retries', waiting: shared, allowed: ['ticket.resolve'] }),
      condition(5, { type: 'baton.contract', severity: 'critical' }),
      condition(4, { type: 'future.kind', allowed: undefined, raised_at: NOW - 120_000 }),
      condition(3, { type: 'baton.queue-health', disposition: 'notify', ticket_id: null, restarts: null }),
    ], questions: [question({ ticket_id: 'docs:A', severity: 'normal', answerable: true, waiting_since: NOW - 60_000, waiting: shared })] }));
    const section = await screen.findByRole('region', { name: 'Open entries' });
    const summaries = [...section.querySelectorAll('.inbox-group > summary')];
    expect(summaries.map((s) => s.firstElementChild?.textContent)).toEqual([
      'Contract refused', 'Retry decision', 'Question', 'future.kind', 'Queued legs waiting 15 minutes or more',
    ]);
    expect(summaries[1].textContent).toContain('3 entriesYou can act herenormal');
    expect(summaries[1].textContent).toContain('Most waiting tickets: 61 on docs:A');
    expect(summaries[2].textContent).toContain('Action elsewhere');
    expect(summaries[3].textContent).toContain('Permission unknown');
    expect(summaries[4].textContent).toContain('Information');
    expect(section.querySelector('.count')?.textContent).toBe('7');
    expect(within(summaries[1].parentElement!).getAllByRole('link', { name: 'Resolve page' }).map((a) => a.getAttribute('href'))).toEqual([
      '/repositories/docs/conditions/7', '/repositories/docs/conditions/6', '/repositories/docs/conditions/8',
    ]);
    fireEvent.change(screen.getByLabelText('Who can act'), { target: { value: 'elsewhere' } });
    fireEvent.click(screen.getByLabelText('Questions only'));
    expect(window.location.search).toBe('?authority=elsewhere&questions=1');
    expect(section.querySelector('.count')?.textContent).toBe('1');
    expect(rowsOf()[0].textContent).toContain('P — a fixture');
  });

  it('S-BTN-455: retains disclosures, focus and a pending batch form on refresh, but never submits it from a filtered view', async () => {
    const decisions = [{ ticket_id: 'docs:A', station: 'filed', opened_at: NOW }];
    const first = condition(1, { type: 'baton.retries', allowed: ['ticket.resolve'] });
    const second = condition(2, { type: 'baton.retries', allowed: ['ticket.resolve'] });
    const notice = condition(3, { type: 'warning.other', disposition: 'notify', restarts: null });
    const { routes, store, calls } = renderList(needs({ conditions: [first, second, notice], retry_decisions: decisions }));
    const batch = await screen.findByRole('button', { name: /Answer retry decisions/ });
    fireEvent.click(batch);
    const station = screen.getByLabelText('station');
    fireEvent.change(station, { target: { value: 'filed' } });
    const details = within(rowsOf()[0]).getByText(/Technical details/);
    fireEvent.click(details);
    details.focus();
    const group = details.closest('.inbox-group') as HTMLDetailsElement;
    routes['/v1/repositories/docs/needs-you'] = needs({ retry_decisions: decisions, conditions: [
      { ...notice, waiting: { count: 99, ids: [] } }, second, first,
    ] });
    await act(() => store.refresh());
    expect(document.querySelector('.inbox-group')).not.toBe(group);
    expect(group.open).toBe(true);
    expect((details.parentElement as HTMLDetailsElement).open).toBe(true);
    expect(document.activeElement).toBe(details);
    expect((station as HTMLInputElement).value).toBe('filed');

    routes['POST /v1/repositories/docs/resolve'] = (call) => ({ body: { dry_run: (call.body as { dry_run: boolean }).dry_run, tickets: decisions } });
    fireEvent.click(screen.getByLabelText('dry run'));
    fireEvent.click(batch);
    expect(await screen.findByText(/^Would answer 1 decisions/)).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual([{ decision: 'baton.retries', answer: 'retry', station: 'filed', dry_run: true }]);

    // The answer shows before the page's refresh ends; until then the button is disabled.
    await waitFor(() => expect((batch as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(batch);
    expect((screen.getByLabelText('station') as HTMLInputElement).value).toBe('filed');
    fireEvent.click(screen.getByLabelText('dry run'));
    batch.focus();
    fireEvent.click(batch);
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(batch);
    fireEvent.click(batch);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Answer retry decisions' }));
    expect(await screen.findByText(/^Answered 1 decisions/)).toBeDefined();
    expect(calls.filter((c) => c.method === 'POST').at(-1)?.body).toEqual({ decision: 'baton.retries', answer: 'retry', station: 'filed', dry_run: false, confirm: true });

    fireEvent.click(screen.getByLabelText('Questions only'));
    expect(screen.getByText(/Inbox filters do not limit that batch/)).toBeDefined();
    expect(screen.queryByRole('button', { name: /Answer retry decisions/ })).toBeNull();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(2);
  });

  it('S-BTN-455: does not offer a restart or batch when the session registry lacks the actions', async () => {
    renderList(needs({ conditions: [condition(1, { allowed: ['ticket.resolve'] })],
      retry_decisions: [{ ticket_id: 'docs:A', station: null, opened_at: NOW }] }), {}, []);
    await screen.findByRole('heading', { name: 'Open entries' });
    expect(document.querySelector('.inbox-group > summary')?.textContent).toContain('Action elsewhere');
    expect(screen.queryByRole('button', { name: /Choose|Answer retry decisions/ })).toBeNull();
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

  it('S-BTN-455: a direct blocker link explains waiting and loses its controls when permission changes', async () => {
    let allowed = ['ticket.resolve'];
    const { store, calls } = renderOne(() => shown({ condition_id: 2621, ticket_id: 'docs:B-720', type: 'baton.retries',
      detail: { reason: 'non-retryable:blocked' }, allowed, waiting: { count: 13, ids: [] },
      retry_context: { next_leg: 'leg-b', held: true, reason: 'non-retryable:blocked' } }));
    const button = await screen.findByRole('button', { name: /Allow another attempt · docs:B-720/ });
    expect(document.getElementById(button.getAttribute('aria-describedby')!)?.textContent).toContain('reset failed attempts');
    expect(screen.getByText(/Leaving this decision open/)).toBeDefined();
    expect(screen.getByText(/13 tickets are waiting/)).toBeDefined();
    expect(screen.getByRole('link', { name: 'View ticket history' }).getAttribute('href')).toBe('/repositories/docs/tickets/B-720');
    allowed = [];
    await act(() => store.refresh());
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(/This session cannot resolve/)).toBeDefined();
    expect(calls.every(c => c.method === 'GET')).toBe(true);
  });

  it('S-BTN-455: a direct link distinguishes failed permissions from denial', async () => {
    const { routes } = mockFetch({
      '/v1/repositories': repos, '/v1/actions': { actions },
      '/v1/repositories/docs/conditions/4': shown({ allowed: ['ticket.resolve'] }),
    });
    const { store } = renderApp('/repositories/docs/conditions/4');
    await screen.findByRole('button', { name: /Choose retry/ });
    routes['/v1/actions'] = () => refuse('unavailable', 'temporary failure', 503);
    await act(() => store.refresh());
    expect(screen.getByText(/high urgency · Permission unknown/)).toBeDefined();
    expect(screen.queryByText(/Action elsewhere|This session cannot resolve/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Choose retry/ })).toBeNull();
  });

  it('S-BTN-455: a legacy retry decision does not promise to clear a separate hold', async () => {
    renderOne(() => shown({ type: 'baton.retries', allowed: ['ticket.resolve'] }));
    const button = await screen.findByRole('button', { name: /Close the retry decision/ });
    expect(document.getElementById(button.getAttribute('aria-describedby')!)?.textContent)
      .toContain('unless a separate hold remains');
  });

  it('S-BTN-455: resolved condition 2641 retains its outcome without a live pause or offered action', async () => {
    renderOne(() => shown({ condition_id: 2641, type: 'baton.retries', allowed: ['ticket.resolve'],
      detail: { reason: 'non-retryable:blocked' }, outcome: 'closed', closed_how: 'retry', closed_at: NOW }));
    expect((await screen.findByText(/This condition is closed/)).textContent).toContain('retry');
    expect(screen.queryByText(/Leaving this decision open/)).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('S-BTN-289: a queue notice explains automatic reopening and leads to the course without dead-end restart text', async () => {
    renderOne(() => shown({ type: 'baton.queue-over', disposition: 'notify', ticket: null, ticket_id: null,
      restarts: null, detail: { course: 'course-a', leg: 'test', depth: 28, max_queue: 15 } }));
    const link = await screen.findByRole('link', { name: 'Review recovery plan' });
    expect(link.getAttribute('href')).toBe('/repositories/docs/courses/course-a');
    expect(screen.getByText(/clears automatically/)).toBeDefined();
    expect(screen.queryByText(/offers no restart/)).toBeNull();
  });

  it('S-BTN-455: displays the same chain, sample and lower bound in Inbox and on a fresh detail read', async () => {
    const ids = Array.from({ length: 50 }, (_, i) => `docs:W${i}`);
    for (const waiting of [{ count: 9, ids: ids.slice(0, 9) }, { count: 60, ids }, { count: 60, ids, truncated: true as const }]) {
      renderList(needs({ conditions: [condition(4, { waiting, unblocks: ['docs:B'] })] }));
      const impact = await screen.findByText(/tickets are waiting on this ticket/);
      const headline = impact.textContent;
      expect(headline).toContain(`${waiting.truncated ? 'At least ' : ''}${waiting.count} tickets are waiting`);
      expect(impact.querySelectorAll('a')).toHaveLength(waiting.ids.length);
      expect(headline?.includes('showing 50')).toBe(waiting.count > 50);
      cleanup();
      renderOne(() => shown({ waiting, unblocks: [] }));
      expect((await screen.findByText(/tickets are waiting on this ticket/)).textContent).toBe(headline);
      cleanup();
    }
  });

  it('draws the condition, the ticket’s position, the restarts and what waits on it — and says when it closed after a poll', async () => {
    let closed = false;
    const { store } = renderOne(() => shown(closed ? { outcome: 'closed', closed_at: NOW, closed_how: 'resolved', unblocks: [] } : {}));
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('▲Waiting on a personhigh');
    expect(document.querySelector('.page-sub')!.textContent).toBe('Condition 4 on docs:A — A — a fixture');
    expect(document.querySelector('.kv')!.textContent).toContain('stands atstation-a · next leg leg-b');
    expect(document.querySelector('.resolve-restarts')!.textContent).toBe('retry (default) — run it againpark — hold it');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(/This session cannot resolve the condition/)).toBeDefined();
    const waiting = screen.getByRole('heading', { name: 'Waiting on its ticket' }).closest('section') as HTMLElement;
    expect(waiting.textContent).toContain('Waiting count unavailable.');
    fireEvent.click(within(waiting).getByText('Direct blocks naming this ticket'));
    expect(within(waiting).getByRole('link', { name: 'docs:B' }).getAttribute('href')).toBe('/repositories/docs/tickets/B');
    expect(screen.queryByText(/This condition is closed/)).toBeNull();
    closed = true;
    await act(() => store.refresh());
    expect((await screen.findByText(/This condition is closed/)).textContent).toContain('closed (resolved).');
    expect(screen.queryByRole('heading', { name: 'Waiting on its ticket' })).toBeNull();
    expect(screen.queryByText(/This session cannot resolve the condition/)).toBeNull();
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

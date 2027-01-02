// attestations.test.tsx — B-213: `/attestations` draws `attestation.list` as a table — type,
// subject (a ticket linking its page), value behind a disclosure, writer and class, state by
// word — with the filters in the URL and load-more by the read's cursor. Add attestation is
// the registry's to offer and the read's to allow: with the real registry no session is
// offered one, whatever `writable_types` says; with a fixture entry it is drawn only when the
// read names a writable type. A `human` row shows its class; lapsed and revoked rows are
// marked by word; a hostile subject and value are text; what is not built is said.
// S-BTN-477 (B-732): each row says what was reported, about what, by whom and until when; a
// known-type picker sits beside the exact filter and keeps an unfamiliar type; raw values and
// exact fields are one disclosure away; a statement is a report, never called proof.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ACTIONS, actionsFor } from '../../src/core/actions';
import { SCREENS } from '../../src/core/screens';
import { AttestationsScreen, KNOWN_TYPES, stateOf, typeOptions, type Attestation, type AttestationList } from '../../src/dashboard/screens/attestations/AttestationsScreen';
import type { Action } from '../../src/dashboard/lib/types';
import type { ScreenProps } from '../../src/dashboard/screens/contract';
import { STD } from '../../src/shared/std.mjs';
import { goTo, mockFetch, renderWithShell, repoList, repoRow, resetShell, type Call } from './helpers';

const HOSTILE = '<img src=x onerror=alert(1)>';
const NOW = Date.now();
const SCREEN = SCREENS.find((s) => s.id === 'repository/attestations')!;
const repos = repoList([repoRow('docs')]);
const props: ScreenProps = { screen: SCREEN, params: { repository: 'docs' }, repository: repoRow('docs'), repos, role: 'administrator' };
const PATH = '/v1/repositories/docs/attestations';

const row = (id: number, over: Partial<Attestation> = {}): Attestation => ({
  id, type: 'std:decision@1', subject: { ticket: 'docs:A' }, value: { leg: 'leg-a', option: 'ship' }, writer: { credential: 'SHA256:abc', class: 'owner' },
  domain: null, at: NOW - 60_000, lapses_at: null, revoked_at: null, ...over,
});
const list = (attestations: Attestation[], over: Partial<AttestationList> = {}): AttestationList => ({
  attestations, writable_types: [], writable_why: 'an administrator’s session answers no person leg', types: ['std:decision@1'], not_built: { store: 'B-146', session_write: 'B-76' }, ...over,
});
const draw = (answer: AttestationList | ((c: Call) => AttestationList), actions: Action[] = actionsFor('administrator') as Action[]) => {
  const fetched = mockFetch({ [PATH]: typeof answer === 'function' ? (c: Call) => ({ body: answer(c) }) : answer });
  return { ...fetched, ...renderWithShell(<AttestationsScreen {...props} />, { actions, repos, now: NOW }) };
};

afterEach(() => {
  cleanup();
  resetShell();
});

describe('the Attestations screen (B-213)', () => {
  it('draws each row: type, subject linking its ticket, writer and class, state by word', async () => {
    draw(list([
      row(3, { writer: { credential: 'SHA256:human', class: 'human' } }),
      row(2, { subject: { commit: 'abc1234' }, lapses_at: NOW - 1000 }),
      row(1, { revoked_at: NOW - 500, writer: { credential: null, class: 'sync' } }),
    ]));
    const table = await screen.findByRole('table', { name: 'Attestations of the repository' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell')[3].textContent)).toEqual(['in forceno end recorded', 'lapsedlapsed 1 s ago', 'revokedrevoked 1 s ago']);
    expect(within(rows[0]).getByRole('link', { name: 'docs:A' }).getAttribute('href')).toBe('/repositories/docs/tickets/A');
    expect(rows[0].textContent).toContain('human · SHA256:human');
    expect(rows[1].textContent).toContain('abc1234');
    expect(within(rows[1]).queryByRole('link')).toBeNull();
    expect(rows[2].textContent).toContain('sync');
    expect([rows[0].className, rows[1].className, rows[2].className]).toEqual(['', 'row-lapsed', 'row-lapsed']);
    expect(stateOf({ lapses_at: NOW + 1000, revoked_at: null }, NOW)).toBe('in force');
    // What is not built is said, with the ticket that builds it.
    expect(screen.getByText(/with lapses and revocation is not built yet/).textContent).toContain('B-146');
  });

  it('with the real registry no session is offered Add attestation; the CLI line is named instead', async () => {
    const { calls } = draw(list([row(1)], { writable_types: ['std:decision@1'], writable_why: null }));
    await screen.findByRole('heading', { name: 'Add attestation' });
    expect(ACTIONS.some((a) => a.ui?.view.includes('repository/attestations'))).toBe(false);
    const add = screen.getByRole('heading', { name: 'Add attestation' }).closest('section') as HTMLElement;
    expect(within(add).queryByRole('button')).toBeNull();
    expect(add.querySelector('.cli')!.textContent).toBe('baton decision answer -i KEY docs:<ticket> <option>');
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('a registry entry is drawn only when the read names a writable type, its type a select of them', async () => {
    const entry: Action = {
      id: 'attestation.add', summary: 'Add attestation: write a typed statement.', effect: 'write', http: { method: 'POST', path: '/v1/ui/attestations' },
      callers: [{ principal: 'session', scope: 'instance', roles: ['owner'] }],
      input: { type: 'object', required: ['repository', 'type', 'subject'], properties: { repository: { type: 'string' }, type: { type: 'string', enum: ['std:decision@1'] }, subject: { type: 'string' } } },
      ui: { view: ['repository/attestations'] },
    };
    draw(list([row(1)]), [entry]);
    await screen.findByRole('heading', { name: 'Add attestation' });
    expect(screen.queryByRole('button', { name: /Add attestation/ })).toBeNull();
    expect(screen.getByText(/This page writes no attestation/).textContent).toContain('an administrator’s session answers no person leg');
    cleanup();
    draw(list([row(1)], { writable_types: ['std:decision@1'], writable_why: null }), [entry]);
    const button = await screen.findByRole('button', { name: /Add attestation/ });
    fireEvent.click(button);
    const select = await screen.findByLabelText(/^type/);
    expect([...select.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['std:decision@1']);
  });

  it('a hostile subject, type, writer and value are text', async () => {
    draw(list([row(1, { type: HOSTILE, subject: HOSTILE, value: { note: HOSTILE }, writer: { credential: HOSTILE, class: HOSTILE }, domain: HOSTILE })]));
    await screen.findByRole('table', { name: 'Attestations of the repository' });
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('.value-cell pre')!.textContent).toContain(HOSTILE);
    expect(document.querySelector('tbody tr')!.textContent).toContain(HOSTILE);
    // A type and a writer class this page cannot name are said to be unfamiliar, verbatim.
    expect(document.querySelector('tbody th')!.textContent).toContain(`Unfamiliar type`);
    expect(document.querySelector('tbody th')!.textContent).toContain(`type ${HOSTILE}`);
    expect(document.querySelector('tbody tr')!.textContent).toContain('an unfamiliar writer class');
    // A type or class named for an inherited property is unfamiliar too, never a table hit.
    cleanup();
    draw(list([row(2, { type: 'constructor', writer: { credential: null, class: 'toString' } })], { types: ['constructor'] }));
    await screen.findByRole('table', { name: 'Attestations of the repository' });
    expect(document.querySelector('tbody th')!.textContent).toContain('Unfamiliar typeThis page has no description');
    expect(document.querySelector('tbody tr')!.children[2].textContent).toBe('an unfamiliar writer classtoString');
    expect([...(screen.getByLabelText('Known attestation type') as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(['Any type', 'constructor (no description)']);
  });

  it('S-BTN-477: hostile evidence is a report drawn as text: no element, no link, no claim that it is true', async () => {
    const value = { ref: 'javascript:alert(1)', kind: HOSTILE, leg: '<a href="https://evil.example/x">open</a>', note: '{{x}} `${alert(1)}`' };
    draw(list([row(9, { type: 'std:evidence@1', value, writer: { credential: null, class: 'sync' }, subject: { ticket: 'docs:A' } })]));
    const table = await screen.findByRole('table', { name: 'Attestations of the repository' });
    const cells = within(table).getAllByRole('row')[1].children;
    expect(cells[0].textContent).toBe(`EvidenceFinding: ${HOSTILE}A reference to possible outside work or to a refused arrival.type std:evidence@1`);
    expect(cells[1].textContent).toBe('ticket docs:A');
    expect(cells[2].textContent).toBe('the repository’s syncsync');
    expect(document.querySelector('.value-cell pre')!.textContent).toBe(JSON.stringify(value, null, 2));
    expect(document.querySelectorAll('main img, img, script, iframe').length).toBe(0);
    expect([...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'))).toEqual(['/repositories/docs/tickets/A']);
    // Provenance, not proof: the page says who reported it and never that it is verified.
    expect(document.querySelector('.page-note')!.textContent).toMatch(/is a report, not proof.*depends on who the writer is/);
    expect(document.body.textContent).not.toMatch(/\bverified\b|\bproven\b|\bconfirmed\b/i);
  });

  it('S-BTN-477: raw values and exact fields are kept on demand in a keyboard-operable disclosure', async () => {
    const at = Date.parse('2026-11-20T12:00:00Z');
    draw(list([row(7, { type: 'std:arrival@1', value: { reached: 'station-b', next: 'leg-c' }, writer: { credential: 'SHA256:run', class: 'runner' }, domain: 'trusted', at, lapses_at: at + 3_600_000 })]));
    await screen.findByRole('table', { name: 'Attestations of the repository' });
    const details = document.querySelector('.value-cell details') as HTMLDetailsElement;
    const summary = details.querySelector('summary') as HTMLElement;
    // A native disclosure: closed until asked, its summary in the tab order, named for its row.
    expect([details.open, summary.getAttribute('tabindex'), summary.textContent]).toEqual([false, null, 'Raw value and exact fields of attestation 7']);
    const kv = Object.fromEntries([...details.querySelectorAll('.kv-row')].map((r) => [r.querySelector('dt')?.textContent, r.querySelector('dd')?.textContent]));
    expect(kv).toEqual({
      id: '7', type: 'std:arrival@1', subject: '{"ticket":"docs:A"}', 'writer class': 'runner', 'writer credential': 'SHA256:run', domain: 'trusted',
      'reported at': '2026-11-20 12:00 UTC', 'lapses at': '2026-11-20 13:00 UTC', 'revoked at': 'not revoked',
    });
    expect(details.querySelector('pre')!.textContent).toBe(JSON.stringify({ reached: 'station-b', next: 'leg-c' }, null, 2));
    // The command is kept too, behind its own disclosure.
    const command = screen.getByText('Command that records a person’s answer').closest('details') as HTMLDetailsElement;
    expect([command.open, command.querySelector('.cli')!.textContent]).toEqual([false, 'baton decision answer -i KEY docs:<ticket> <option>']);
  });

  it('S-BTN-477: shows different options and subject heads, the replacement, and fields omitted by the decision schema view', async () => {
    const head = 'a'.repeat(40);
    const otherHead = 'b'.repeat(40);
    const value = { id: 'release', leg: 'decide', option: 'ship', reached: 'released', ref: 'refs/answers/release', commit: head };
    expect(JSON.stringify(STD['std:decision@1']['x-baton-view'])).not.toMatch(/\/ref|\/commit/);
    const old = row(9, { subject: { ticket: 'docs:A', head: otherHead }, value: { ...value, option: 'wait', commit: otherHead }, superseded_by: 10 });
    const replacement = row(10, { subject: { ticket: 'docs:A', head }, value });
    const { calls } = draw((call) => list(call.path.includes('live=1') ? [replacement] : [replacement, old]));
    const table = await screen.findByRole('table', { name: 'Attestations of the repository' });
    const [, latest, earlier] = within(table).getAllByRole('row');
    expect(within(latest).getByRole('rowheader').textContent).toContain('Option chosen: ship');
    expect(within(earlier).getByRole('rowheader').textContent).toContain('Option chosen: wait');
    expect(latest.children[1].textContent).toContain(`head ${head}`);
    expect(earlier.children[1].textContent).toContain(`head ${otherHead}`);
    expect(earlier.children[4].textContent).toContain('superseded');
    expect(latest.children[4].textContent).toContain('in force');
    expect(earlier.querySelector('.kv')?.textContent).toContain('superseded_by10');
    expect(latest.querySelector('.value-cell pre')?.textContent).toBe(JSON.stringify(value, null, 2));
    fireEvent.click(screen.getByLabelText('In force only'));
    await waitFor(() => expect(calls.at(-1)?.path).toBe(`${PATH}?live=1`));
    await waitFor(() => expect(screen.queryByText('wait', { exact: true })).toBeNull());
  });

  it('S-BTN-477: the known-type picker and the exact filter write one URL parameter, and an unfamiliar type is kept', async () => {
    goTo('/repositories/docs/attestations?subject=A');
    const types = ['std:decision@1', 'std:arrival@1', 'std:evidence@1', 'acme:scan@2'];
    const { calls } = draw(() => list([row(1)], { types }));
    await screen.findByRole('table', { name: 'Attestations of the repository' });
    const picker = screen.getByLabelText('Known attestation type') as HTMLSelectElement;
    const exact = screen.getByLabelText('Attestation type') as HTMLInputElement;
    const options = () => [...picker.options].map((o) => [o.value, o.textContent]);
    // The types this page can name come first with their names; one the read lists and the page
    // cannot name is offered by its exact id.
    expect(options()).toEqual([
      ['', 'Any type'], ['std:decision@1', 'Decision — std:decision@1'], ['std:arrival@1', 'Arrival — std:arrival@1'],
      ['std:evidence@1', 'Evidence — std:evidence@1'], ['acme:scan@2', 'acme:scan@2 (no description)'],
    ]);
    const reads = () => calls.filter((c) => c.path.startsWith(PATH)).map((c) => c.path);
    fireEvent.change(picker, { target: { value: 'std:arrival@1' } });
    await waitFor(() => expect(window.location.search).toBe('?subject=A&type=std%3Aarrival%401'));
    await waitFor(() => expect(reads().at(-1)).toBe(`${PATH}?subject=A&type=std%3Aarrival%401`));
    expect(exact.value).toBe('std:arrival@1');
    // An exact type neither the page nor the read names: sent as typed, and still selected.
    fireEvent.change(exact, { target: { value: ' zeta:thing@9 ' } });
    await waitFor(() => expect(window.location.search).toBe('?subject=A&type=zeta%3Athing%409'));
    await waitFor(() => expect(reads().at(-1)).toBe(`${PATH}?subject=A&type=zeta%3Athing%409`));
    await waitFor(() => expect(picker.value).toBe('zeta:thing@9'));
    expect(options().at(-1)).toEqual(['zeta:thing@9', 'zeta:thing@9 (no description)']);
    // "Any type" drops the type alone.
    fireEvent.change(picker, { target: { value: '' } });
    await waitFor(() => expect(window.location.search).toBe('?subject=A'));
    expect(exact.value).toBe('');
  });

  it('S-BTN-477: typeOptions offers named types the read lists, then the rest, then the selected one', () => {
    expect(typeOptions(['acme:scan@2', 'std:evidence@1', 7, '', 'std:evidence@1'], '')).toEqual(['std:evidence@1', 'acme:scan@2']);
    expect(typeOptions([], 'std:review@1')).toEqual(['std:review@1']);
    expect(typeOptions(['std:decision@1'], HOSTILE)).toEqual(['std:decision@1', HOSTILE]);
    expect(Object.keys(KNOWN_TYPES)).toEqual(expect.arrayContaining(['std:decision@1', 'std:arrival@1', 'std:evidence@1']));
  });

  it('the filters are the URL’s and the read’s; the cursor loads the next page', async () => {
    goTo('/repositories/docs/attestations?subject=A');
    const { calls } = draw((c) => (c.path.includes('cursor=c2') ? list([row(1)]) : list([row(2)], { next_cursor: 'c2' })));
    await screen.findByRole('table', { name: 'Attestations of the repository' });
    const reads = () => calls.filter((c) => c.path.startsWith(PATH)).map((c) => c.path);
    expect(reads()).toEqual([`${PATH}?subject=A`]);
    fireEvent.click(screen.getByLabelText('In force only'));
    await waitFor(() => expect(window.location.search).toBe('?subject=A&live=1'));
    await waitFor(() => expect(reads()).toContain(`${PATH}?subject=A&live=1`));
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    await waitFor(() => expect(reads()).toContain(`${PATH}?subject=A&live=1&cursor=c2`));
    fireEvent.change(screen.getByLabelText('Attestation type'), { target: { value: 'std:decision@1' } });
    await waitFor(() => expect(window.location.search).toBe('?subject=A&live=1&type=std%3Adecision%401'));
    // A new filter starts from the first page again.
    await waitFor(() => expect(reads().at(-1)).toBe(`${PATH}?subject=A&type=std%3Adecision%401&live=1`));
  });
});

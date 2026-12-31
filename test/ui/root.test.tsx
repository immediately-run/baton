// root.test.tsx — B-208: the root screen and the overview strip, both from `GET
// /v1/repositories` alone. The cards order by `needs_you` descending, then id; an
// administrator's `seed_owners` notice; an owner's single repository goes to its board; the
// strip's three links, the SHADOW mark, the "needs you" label and no link to removed Goals; a
// hostile forge path is text; an empty list says which CLI line fills it.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { Strip } from '../../src/dashboard/app/Strip';
import { orderRepositories } from '../../src/dashboard/screens/root/RootScreen';
import { mockFetch, renderApp, renderWithShell, repoList, repoRow, resetShell } from './helpers';

const HOSTILE = '<img src=x onerror=alert(1)>';

afterEach(() => {
  cleanup();
  resetShell();
});

const serve = (list: ReturnType<typeof repoList>) => mockFetch({ '/v1/repositories': list, '/v1/actions': { actions: [] } });

describe('the root screen (B-208 item 1)', () => {
  it('S-BTN-464: links each accepted update to Sync and explains only known assignment modes', async () => {
    const { calls } = serve(repoList([
      repoRow('docs', { mode: 'cut-over', head: { sha: 'cafebabe', received_at: Date.now() - 120_000 } }),
      repoRow('ops', { mode: 'shadow', head: null }),
      repoRow('other', { mode: undefined, head: { sha: 'abcdef00', received_at: null } }),
    ]));
    renderApp('/');
    const sync = await screen.findByRole('link', { name: 'Sync for docs' });
    expect(sync.getAttribute('href')).toBe('/repositories/docs/sync');
    expect(sync.closest('.repo-card')?.textContent).toContain('Accepted 2 min ago · cafebabe');
    expect(screen.getByText('Baton assigns work.')).toBeDefined();
    expect(screen.getByText('Git assigns work. Baton records assignments.')).toBeDefined();
    expect(screen.getByText(/No source update accepted yet/)).toBeDefined();
    const unknown = screen.getByRole('link', { name: 'Sync for other' }).closest('.repo-card')!;
    expect(unknown.querySelector('.badge')).toBeNull();
    expect(unknown.textContent).toContain('Assignment mode unknown');
    expect(unknown.textContent).toContain('Acceptance time unknown');
    expect(calls.some(c => c.path.endsWith('/sync'))).toBe(false);
  });
  it('orders by needs_you descending, then id', () => {
    const rows = [repoRow('b', { needs_you: 0 }), repoRow('c', { needs_you: 3 }), repoRow('a', { needs_you: 0 }), repoRow('d', { needs_you: 3 })];
    expect(orderRepositories(rows).map((r) => r.id)).toEqual(['c', 'd', 'a', 'b']);
  });

  it('lists the caller’s repositories as cards from repo.list, the one that needs a person first', async () => {
    const { calls } = serve(repoList([
      repoRow('docs', { needs_you: 0, mode: 'cut-over' }),
      repoRow('ops', { needs_you: 4, mode: 'shadow', running: 1, ready: 9, runners_alive: 2, runners_total: 5, courses: [{ id: 'course-a', version: 3 }, { id: 'course-b', version: 1 }] }),
    ]));
    renderApp('/');
    await screen.findByRole('heading', { name: 'Repositories' });
    const cards = [...document.querySelectorAll('.repo-card')] as HTMLElement[];
    expect(cards.map((c) => within(c).getByRole('heading').textContent)).toEqual(['ops', 'docs']);
    const ops = within(cards[0]);
    expect(ops.getByRole('link', { name: 'ops' }).getAttribute('href')).toBe('/repositories/ops/board');
    expect(ops.getByText('SHADOW')).toBeDefined();
    expect(cards[0].querySelector('.repo-counts')?.textContent).toBe('running now 1 · ready 9 · needs you 4');
    expect(ops.getByRole('link', { name: /^needs you/ }).getAttribute('href')).toBe('/repositories/ops/conditions');
    expect(cards[0].textContent).toContain('cabec94c');
    expect(cards[0].textContent).toContain('2 alive of 5');
    expect(cards[0].textContent).toContain('course-a, course-b');
    // The forge link is built from web_base (R-BTN-92), its host shown.
    const forge = ops.getByRole('link', { name: /example-org\/ops/ });
    expect([forge.getAttribute('href'), forge.getAttribute('rel'), forge.textContent]).toEqual(['https://github.com/example-org/ops', 'noopener noreferrer', 'example-org/ops (github.com)']);
    expect(within(cards[1]).queryByText('SHADOW')).toBeNull();
    // No second read: the shell's two, and nothing of the root's own.
    expect([...new Set(calls.map((c) => c.path))].sort()).toEqual(['/v1/actions', '/v1/repositories']);
  });

  it('draws a hostile forge path as text, and a web_base that is no clean https URL as no link', async () => {
    serve(repoList([repoRow('docs', { github: HOSTILE, web_base: 'javascript:alert(1)' })]));
    renderApp('/');
    await screen.findByRole('heading', { name: 'Repositories' });
    const card = document.querySelector('.repo-card') as HTMLElement;
    expect(card.querySelector('img')).toBeNull();
    expect(card.querySelector('.repo-forge')?.textContent).toBe(HOSTILE);
    expect(card.querySelector('.repo-forge a')).toBeNull();
  });

  it('an administrator’s root names the repositories owned only by the seed, with the CLI line', async () => {
    serve(repoList([repoRow('docs'), repoRow('ops')], 'administrator', { seed_owners: ['ops'] }));
    renderApp('/');
    const note = (await screen.findByText(/Owned only by the seeded owner keys/)).closest('.band') as HTMLElement;
    expect(note.textContent).toContain('ops');
    expect(within(note).getByText(/baton admin repo set <repository> --add-owner-key/)).toBeDefined();
  });

  it('an owner’s session with one repository is sent to its board; with several it lists them', async () => {
    serve(repoList([repoRow('docs')], 'owner'));
    const one = renderApp('/');
    await waitFor(() => expect(window.location.pathname).toBe('/repositories/docs/board'));
    one.unmount();
    resetShell();
    serve(repoList([repoRow('docs'), repoRow('ops')], 'owner', { seed_owners: ['ops'] }));
    renderApp('/');
    expect(await screen.findByText('The repositories your key owns.')).toBeDefined();
    expect(window.location.pathname).toBe('/');
    expect(screen.queryByText(/Owned only by the seeded owner keys/)).toBeNull();
  });

  it('an empty list says so for each role, with the CLI line', async () => {
    serve(repoList([], 'administrator'));
    const admin = renderApp('/');
    expect(await screen.findByText(/No repository is registered/)).toBeDefined();
    expect(screen.getByText(/^baton admin repo add/)).toBeDefined();
    admin.unmount();
    resetShell();
    serve(repoList([], 'owner'));
    renderApp('/');
    expect(await screen.findByText(/Your key owns no repository/)).toBeDefined();
    expect(screen.getByText(/^baton owner owners/)).toBeDefined();
  });
});

describe('the overview strip (B-208 item 2)', () => {
  it('draws the three counts as links, the head and the SHADOW mark, from the row alone', () => {
    const { container } = renderWithShell(<Strip row={repoRow('docs', { mode: 'shadow', running: 2, ready: 5, needs_you: 3 })} />);
    const strip = within(container.querySelector('nav.strip') as HTMLElement);
    expect(container.querySelector('.strip-counts')?.textContent).toBe('running now 2·ready 5·needs you 3');
    expect(strip.getByRole('link', { name: 'running now 2' }).getAttribute('href')).toBe('/repositories/docs/board#running');
    expect(strip.getByRole('link', { name: 'ready 5' }).getAttribute('href')).toBe('/repositories/docs/tickets?state=ready');
    expect(strip.getByRole('link', { name: 'needs you 3' }).getAttribute('href')).toBe('/repositories/docs/conditions');
    expect(strip.getByText('SHADOW')).toBeDefined();
    expect(container.textContent).toContain('head cabec94c');
    expect(container.textContent).toMatch(/received 1 min ago/);
  });

  it('draws no SHADOW mark once cut over, and no Goals link', () => {
    const plain = renderWithShell(<Strip row={repoRow('docs')} />);
    expect(plain.queryByText('SHADOW')).toBeNull();
    expect(plain.queryByText(/exclusive goal/)).toBeNull();
    plain.unmount();
    const { container } = renderWithShell(<Strip row={repoRow('docs', { exclusive_goal: { id: 'g1', title: HOSTILE } })} />);
    expect(within(container).queryByText(/exclusive goal/)).toBeNull();
  });

  it('is on every repository screen and on no other', async () => {
    serve(repoList([repoRow('docs')]));
    const repo = renderApp('/repositories/docs/policy');
    expect(await screen.findByRole('navigation', { name: 'Repository overview' })).toBeDefined();
    repo.unmount();
    renderApp('/');
    await screen.findByRole('heading', { name: 'Repositories' });
    expect(screen.queryByRole('navigation', { name: 'Repository overview' })).toBeNull();
  });

  it('draws a count the row does not carry as a dash, never a zero', () => {
    const { container } = renderWithShell(<Strip row={{ id: 'docs' }} />);
    expect(container.querySelector('.strip-counts')?.textContent).toBe('running now —·ready —·needs you —');
  });
});

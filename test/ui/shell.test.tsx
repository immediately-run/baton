// shell.test.tsx — the shell's frame and sign-in (B-206), and its theme and drawer (B-221):
// a one-time link's token signs in and lands on `/`; a read answering `unauthenticated` draws
// the sign-in in place and keeps the URL, and the screen continues once a session stands; the
// sidebar draws the brand, the repository's screens with `repo.list`'s counts, and the tenant
// screens by the session's role; logout posts `ui.logout` and returns to the sign-in; the theme
// override round-trips through `localStorage`; the drawer opens from the top bar.
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { THEME_KEY } from '../../src/dashboard/app/theme';
import { tokenOf } from '../../src/dashboard/app/SignIn';
import { mockFetch, refuse, renderApp, repoList, repoRow, resetShell } from './helpers';

const TOKEN = 'ab'.repeat(32);

afterEach(() => {
  cleanup();
  resetShell();
});

/** A Baton with one session: signed out until `POST /v1/login`, then answering. */
function baton(signedIn: boolean, accessBound = false) {
  const state = { signedIn };
  const gate = <T,>(body: T) => () => (state.signedIn ? { body } : refuse('unauthenticated', 'the dashboard session ended or is unknown'));
  const mock = mockFetch({
    'POST /v1/login': (call) => {
      const login = call.body as { token?: string; access?: boolean };
      if (login.access && !accessBound) return refuse('unauthenticated', 'no bound Access email');
      if (!login.access && login.token !== TOKEN) return refuse('unauthenticated', 'the link is used, expired or unknown');
      state.signedIn = true;
      return { body: { ok: true } };
    },
    'POST /v1/ui/logout': () => {
      state.signedIn = false;
      return { body: { ok: true } };
    },
    '/v1/ui/session': gate({ ok: true }),
    '/v1/repositories': gate(repoList([repoRow('docs', { needs_you: 2, ready: 5, running: 1, runners_alive: 3, runners_total: 4, discrepancies_7d: 6 }), repoRow('ops')])),
    '/v1/actions': gate({ actions: [] }),
  });
  return { ...mock, state };
}

describe('sign-in (B-206 item 4)', () => {
  it('reads the link’s token from the fragment only', () => {
    expect(tokenOf(`#${TOKEN}`)).toBe(TOKEN);
    expect([tokenOf(''), tokenOf('#abc'), tokenOf(`#${TOKEN}x`), tokenOf(`#${TOKEN.toUpperCase()}`)]).toEqual([null, null, null, null]);
  });

  it('a link token signs in, leaves the address bar, and lands on /', async () => {
    const { calls } = baton(false);
    renderApp(`/login#${TOKEN}`);
    expect(window.location.hash).toBe(''); // gone before the request is answered
    expect(await screen.findByRole('heading', { name: 'Repositories' })).toBeDefined();
    expect(window.location.pathname).toBe('/');
    const login = calls.find((c) => c.path === '/v1/login')!;
    expect([login.method, login.body, login.headers['content-type']]).toEqual(['POST', { token: TOKEN }, 'application/json']);
    expect(screen.getByRole('link', { name: 'docs' })).toBeDefined();
  });

  it('a link that does not sign in says so, with the one CLI line', async () => {
    baton(false);
    renderApp(`/login#${'cd'.repeat(32)}`);
    expect((await screen.findByRole('alert')).textContent).toBe('The link did not sign in: unauthenticated — the link is used, expired or unknown');
    expect(screen.getByText('baton admin open')).toBeDefined();
    expect(window.location.pathname).toBe('/login');
  });

  it('/login without a token names the CLI line; no owner button is drawn; ?as=owner says what is not built', async () => {
    baton(false);
    const plain = renderApp('/login');
    expect(await screen.findByRole('heading', { name: 'Sign in as an administrator' })).toBeDefined();
    expect(screen.getByText('baton admin open')).toBeDefined();
    expect(screen.queryByText(/owner/i)).toBeNull();
    plain.unmount();
    renderApp('/login?as=owner');
    expect(await screen.findByText(/Signing in as an owner is not built yet/)).toBeDefined();
    expect(screen.getByText('B-76')).toBeDefined();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Sign in with Cloudflare Access', 'I have signed in — continue']);
  });

  it('/login with a session standing goes to /', async () => {
    baton(true);
    renderApp('/login');
    expect(await screen.findByRole('heading', { name: 'Repositories' })).toBeDefined();
    expect(window.location.pathname).toBe('/');
  });

  it('an unauthenticated read draws the sign-in in place, keeps the URL, and continues there', async () => {
    const { state } = baton(false);
    renderApp('/repositories/docs/conditions');
    expect(await screen.findByRole('heading', { name: 'Sign in to Baton' })).toBeDefined();
    expect(screen.getByText(/this page continues where it is/)).toBeDefined();
    expect(window.location.pathname).toBe('/repositories/docs/conditions'); // no redirect, no return URL
    expect(window.location.search).toBe('');

    // Not signed in yet: the button says so and stays.
    fireEvent.click(screen.getByRole('button', { name: 'I have signed in — continue' }));
    expect(await screen.findByText(/No session yet/)).toBeDefined();

    // The link was opened in another tab: this one continues where it was.
    state.signedIn = true;
    fireEvent.click(screen.getByRole('button', { name: 'I have signed in — continue' }));
    expect(await screen.findByRole('navigation', { name: 'Repository overview' })).toBeDefined();
    expect(window.location.pathname).toBe('/repositories/docs/conditions');
  });

  it('a session that ends mid-way draws the sign-in in place', async () => {
    const { calls, state } = baton(true, true);
    const { store } = renderApp('/repositories/docs/board');
    await screen.findByRole('navigation', { name: 'Repository overview' });
    state.signedIn = false;
    await act(() => store.refresh());
    expect(await screen.findByRole('heading', { name: 'Sign in to Baton' })).toBeDefined();
    expect(window.location.pathname).toBe('/repositories/docs/board');
    expect(calls.some((c) => c.path === '/v1/login')).toBe(false);
  });

  it('S-BTN-308: posts access only on a click, then opens the dashboard', async () => {
    const { calls } = baton(false, true);
    renderApp('/login');
    const button = await screen.findByRole('button', { name: 'Sign in with Cloudflare Access' });
    await act(() => window.dispatchEvent(new Event('focus')));
    expect(calls.some((c) => c.path === '/v1/login')).toBe(false);
    fireEvent.click(button);
    expect(await screen.findByRole('heading', { name: 'Repositories' })).toBeDefined();
    const logins = calls.filter((c) => c.path === '/v1/login');
    expect(logins).toHaveLength(1);
    expect(logins[0]).toMatchObject({ method: 'POST', body: { access: true }, headers: { 'content-type': 'application/json' } });
    expect(window.location.pathname).toBe('/');
  });

  it('S-BTN-308: explains an unbound email without naming it and keeps the link fallback', async () => {
    baton(false);
    renderApp('/login');
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with Cloudflare Access' }));
    expect((await screen.findByRole('alert')).textContent).toContain('No verified Cloudflare Access email is bound');
    expect(screen.getByText('baton admin open')).toBeDefined();
  });

  it.each([
    ['not-configured', /set ACCESS_TEAM_DOMAIN and ACCESS_AUD as secrets/],
    ['no-assertion', /No Cloudflare Access token reached Baton: .*cover \/v1\/login on this hostname/],
    ['unverified', /token did not verify: .*sign in to Access again.*ACCESS_AUD and ACCESS_TEAM_DOMAIN/],
    ['not-bound', /No verified Cloudflare Access email is bound .*ACCESS_IDENTITIES.*BATON_ADMIN_KEYS/],
    [undefined, /No verified Cloudflare Access email is bound .*ACCESS_IDENTITIES.*BATON_ADMIN_KEYS/],
  ] as const)('S-BTN-318: explains %s and offers a one-time link', async (reason, message) => {
    const { routes } = baton(false);
    routes['POST /v1/login'] = () => ({ status: 401, body: { code: 'unauthenticated', message: 'operator@example.com', reason } });
    renderApp('/login');
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with Cloudflare Access' }));
    const text = (await screen.findByRole('alert')).textContent;
    expect(text).toMatch(message);
    expect(text).not.toContain('operator@example.com');
    expect(text).toContain('Use a one-time link instead.');
    expect(screen.getByText('baton admin open')).toBeDefined();
  });
});

describe('the frame (B-206 item 1)', () => {
  it('draws the brand and origin, the repository’s screens with repo.list’s counts, and the freshness line', async () => {
    const { routes } = baton(true);
    routes['/v1/owner/docs/grants'] = {};
    renderApp('/repositories/docs/access');
    const nav = await screen.findByRole('navigation', { name: 'Screens' });
    await within(nav).findByRole('link', { name: /^Overview/ });
    expect(screen.getByText(window.location.host)).toBeDefined();
    const text = (name: RegExp) => within(nav).getByRole('link', { name }).textContent;
    expect(text(/^Tickets/)).toBe('Tickets1 running · 5 ready');
    expect(text(/^Runners/)).toBe('Runners3 online');
    expect(within(nav).getByLabelText('3 online with a grant on this repository')).toBeDefined();
    expect(text(/^Inbox/)).toBe('Inbox · 2 open');
    fireEvent.click(within(nav).getByText('Monitoring', { selector: 'summary' }));
    expect(text(/^Sync/)).toBe('Sync6 in 7d');
    for (const label of ['Courses', 'Access', 'Policy', 'Rules', 'Attestations']) {
      expect(within(nav).getByRole('link', { name: label })).toBeDefined();
    }
    for (const label of ['Goals', 'Grants', 'Owners', 'Members', 'Tokens', 'MCP keys', 'Sync keys', 'Settings', 'Bars', 'Consents', 'Check-runners']) {
      expect(within(nav).queryByRole('link', { name: label })).toBeNull();
    }
    expect(within(nav).getByRole('link', { name: 'Access' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByText(/Live · updated/)).toBeDefined();
    expect(screen.getByText('Polls every 10 s')).toBeDefined();
    expect(screen.getAllByRole('main')).toHaveLength(1);
  });

  it('logout posts ui.logout, forgets the session and returns to the sign-in', async () => {
    const { calls, state } = baton(true, true);
    renderApp('/repositories/docs/board');
    fireEvent.click(await screen.findByRole('button', { name: 'Log out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to Baton' })).toBeDefined();
    const out = calls.find((c) => c.path === '/v1/ui/logout')!;
    expect([out.method, out.body, out.headers['content-type']]).toEqual(['POST', {}, 'application/json']);
    expect(state.signedIn).toBe(false);
    expect(window.location.pathname).toBe('/login');
    expect(calls.some((c) => c.path === '/v1/login')).toBe(false);
  });
});

describe('theme and drawer (B-221 item 4)', () => {
  it('the theme override round-trips: system, light, dark — the only thing in localStorage', async () => {
    baton(true);
    const first = renderApp('/');
    const dark = await screen.findByRole('radio', { name: 'dark' });
    expect((screen.getByRole('radio', { name: 'system' }) as HTMLInputElement).checked).toBe(true);
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    fireEvent.click(dark);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(window.localStorage.getItem(THEME_KEY)).toBe('dark');
    expect(window.localStorage.length).toBe(1);
    // A reload keeps it.
    first.unmount();
    document.documentElement.removeAttribute('data-theme');
    renderApp('/');
    await waitFor(() => expect(document.documentElement.getAttribute('data-theme')).toBe('dark'));
    expect((await screen.findByRole('radio', { name: 'dark' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'light' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    fireEvent.click(screen.getByRole('radio', { name: 'system' }));
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(window.localStorage.length).toBe(0);
  });

  it('the drawer opens from the top bar, and closes on Escape and on navigation', async () => {
    baton(true);
    const { container } = renderApp('/repositories/docs/board');
    const menu = await screen.findByRole('button', { name: 'Menu' });
    const side = container.querySelector('#side')!;
    expect(menu.getAttribute('aria-controls')).toBe('side');
    expect([menu.getAttribute('aria-expanded'), side.classList.contains('open')]).toEqual(['false', false]);
    fireEvent.click(menu);
    expect([menu.getAttribute('aria-expanded'), side.classList.contains('open')]).toEqual(['true', true]);
    fireEvent.keyDown(side, { key: 'Escape' });
    expect(side.classList.contains('open')).toBe(false);
    fireEvent.click(menu);
    fireEvent.click(await screen.findByRole('link', { name: /^Tickets/ }));
    expect(window.location.pathname).toBe('/repositories/docs/tickets');
    expect(side.classList.contains('open')).toBe(false);
  });
});

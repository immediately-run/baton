// Policy and Rules: live reads, signed-key guidance, and hostile values rendered as text.
// S-BTN-477 (B-732): required floors against optional guarantees, values in force with readable
// units, unset values that name no default, and exact keys, values and commands on demand.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import { COMMANDS } from '../../src/dashboard/screens/credentials/commands';
import { COOPERATIVE, GUARANTEE_NAMES, guaranteesOf } from '../../src/core/policy';
import { secondsInUnits } from '../../src/dashboard/screens/credentials/kit';
import { guaranteeRows, PolicyScreen } from '../../src/dashboard/screens/governance/PolicyScreen';
import { retryInWords, RulesScreen } from '../../src/dashboard/screens/governance/RulesScreen';
import { mockFetch, refuse, renderWithShell, repoList, repoRow, resetShell } from './helpers';
import { cliLines, expectNoControl, FP, HOSTILE, propsFor, tableText } from './readonlyFixture';

const GRANTS = '/v1/owner/docs/grants';
const T = Date.parse('2026-11-20T12:00:00Z');
const DAY = 86_400_000;

const repos = repoList([repoRow('docs', { weight: 3 })]);
const at = (id: string) => propsFor(id, repos, { repository: 'docs' });

const grants = {
  repository: 'docs', owners: [], grants: [], sync_keys: [],
  settings: {
    repository_id: 'docs', forge: 'github', web_base: 'https://github.com/example-org/docs',
    required_bars: JSON.stringify([{ course: 'course-a', leg: '*', except: ['leg-x'], tag_prefix: 'family:' }]),
    retry: JSON.stringify({ backoff: { first_s: 60, factor: 1, cap_s: 60 }, max_failed: 3 }), transcript_repos: null, unblocked_trigger: null, remind_after_s: 86400,
    scope_policy: 'report', runner_pushers: null, pushers: null, require_signed_control: 1,
    code_repos: [{ path: 'example-org/app', forge: 'github', host: 'github.com', repo_id: '1', owner_id: '2', web_base: 'https://github.com/example-org/app' }],
    a_setting_this_page_does_not_know: HOSTILE,
  },
  bars: [
    { id: 4, repository_id: 'docs', course: '*', tag: 'family:x', legs: [], applies: 'claim', starts_at: T - DAY, ends_at: null, release_holders: false, reason: HOSTILE, set_by: `owner:${FP}` },
    { id: 7, repository_id: 'docs', course: 'course-a', tag: 'family:y', legs: ['leg-a', 'leg-b'], applies: 'claim+advance', starts_at: T + DAY, ends_at: T + 2 * DAY, release_holders: true, reason: 'audit', set_by: 'mcp:key-9' },
  ],
  dependency_consents: [{ repository: 'ops', granted_by: `owner:${FP}`, granted_at: T }],
  not_built: { tokens: 'R-BTN-117', mcp_keys: 'B-124', grant_acceptance: 'R-BTN-146', code_repo_consents: 'R-BTN-140' },
  server_time: T,
};

const policy = {
  repository: 'docs', tenant: 't', version: 2, hash: 'h2h2h2h2h2h2h2h2h2h2h2h2h2h2h2h2', policy: { merge: { trusted: true }, note: HOSTILE },
  guarantees: { 'control-paths-human': true, 'independent-review': false, 'human-gates': true },
  floors: ['control-paths-human', 'independent-review'],
  at: T, kid: 'k', signature: 'SIGNATURE-VALUE-XYZ',
};
const log = { versions: [
  { version: 1, hash: 'h1', previous_hash: null, changed_by: 'baton', approver: null, preset: null, at: T - DAY, changed: [] },
  { version: 2, hash: 'h2h2h2h2h2h2h2h2h2h2h2h2h2h2h2h2', previous_hash: 'h1', changed_by: `owner:${FP}`, approver: `owner:${FP}`, preset: 'protected', at: T, changed: ['merge.trusted', 'floors'] },
] };

afterEach(() => {
  cleanup();
  resetShell();
});

describe('the governance screens (B-200)', () => {
  it('/policy shows the version in force, marks each guarantee met and the floors, and lists the log newest first', async () => {
    mockFetch({ '/v1/repositories/docs/policy': policy, '/v1/owner/docs/policy/log': log });
    const { container } = renderWithShell(<PolicyScreen {...at('repository/policy')} />, { repos });
    await screen.findByRole('table', { name: 'Policy versions' });
    const kv = Object.fromEntries([...container.querySelectorAll('.kv-row')].map((r) => [r.querySelector('dt')?.textContent, r.querySelector('dd')?.textContent]));
    expect([kv.version, kv['last preset applied']]).toEqual(['2', 'protected']);
    // The guarantees are the read's: a floor is required and holds or is broken, any other is
    // optional — none computed here. The broken floor leads.
    const items = [...container.querySelectorAll('.guarantees li')].map((li) => [li.querySelector('.status-label')!.textContent, li.querySelector('.badge')!.textContent]);
    expect(items).toEqual([['independent-review', 'REQUIRED — BROKEN'], ['control-paths-human', 'REQUIRED — HOLDS'], ['human-gates', 'OPTIONAL — PROVIDED']]);
    expect(tableText(container, 'Floors')).toEqual([['control-paths-human'], ['independent-review']]);
    // The document: pretty-printed text, a hostile value inside it text.
    const doc = container.querySelector('.doc-box pre') as HTMLElement;
    expect(doc.textContent).toBe(JSON.stringify(policy.policy, null, 2));
    // Every exact key and value stays, one keyboard-operable disclosure away.
    expect([(doc.closest('details') as HTMLDetailsElement).open, doc.closest('details')!.querySelector('summary')!.textContent]).toEqual([false, 'Show the policy document']);
    expect(doc.closest('.doc-box')!.getAttribute('tabindex')).toBe('0');
    expect(container.querySelector('img')).toBeNull();
    const versions = tableText(container, 'Policy versions');
    expect(versions.map((v) => v[0])).toEqual(['2 IN FORCE', '1']);
    expect([versions[0][5], versions[0][7], versions[1][2], versions[1][5]]).toEqual(['protected', 'merge.trustedfloors', '—', '—']);
    expect(cliLines(container)).toEqual([COMMANDS.policySet.line, COMMANDS.policyApply.line, COMMANDS.policyFloorAdd.line]);
    // The signature is the read's own check, not the page's: not drawn.
    expect(container.textContent).not.toContain('SIGNATURE-VALUE-XYZ');
    expectNoControl(container);
  });

  it('/policy is drawn while its log is refused, and says which read failed', async () => {
    mockFetch({ '/v1/repositories/docs/policy': policy, '/v1/owner/docs/policy/log': () => refuse('invalid-params', 'no log today') });
    const { container } = renderWithShell(<PolicyScreen {...at('repository/policy')} />, { repos });
    expect((await screen.findByRole('alert')).textContent).toContain('no log today');
    expect(container.querySelectorAll('.guarantees li')).toHaveLength(3);
  });

  it('/policy distinguishes a broken legacy floor from a floor in the policy document', async () => {
    const legacy_floors = [
      { name: 'protection-check', guarantees: ['independent-review'], remove_by: 'human', broken_guarantees: [] },
      { name: 'people-check', guarantees: ['human-gates'], remove_by: 'owner', broken_guarantees: ['human-gates'] },
    ];
    mockFetch({ '/v1/repositories/docs/policy': { ...policy, floors: [], legacy_floors }, '/v1/owner/docs/policy/log': log });
    const { container } = renderWithShell(<PolicyScreen {...at('repository/policy')} />, { repos });
    await screen.findByRole('table', { name: 'Legacy named floors' });
    expect(tableText(container, 'Floors')).toEqual([]);
    expect(tableText(container, 'Legacy named floors')).toEqual([
      ['protection-check', 'independent-review', 'Human-only key', 'Blocking work independent-review'],
      ['people-check', 'human-gates', 'Owner key', 'Met'],
    ]);
    expect(container.querySelector('.band-bad')?.textContent).toContain('Broken legacy floor: protection-check');
    expect(container.querySelector('.requires')?.textContent).toContain('Legacy named floors: 2. 1 broken, 0 not reported, 1 holding.');
    expect(container.querySelector('.requires')?.textContent).toContain('Optional guarantees: 1.');
    expect(cliLines(container)).toContain(COMMANDS.policyFloorLegacyRemove.line);
  });

  it('/settings shows each owner setting with its meaning, and weight from repo.list', async () => {
    const { calls } = mockFetch({ [GRANTS]: grants });
    const { container } = renderWithShell(<RulesScreen {...at('repository/rules')} />, { repos });
    await screen.findByRole('table', { name: 'Owner settings' });
    const rows = tableText(container, 'Owner settings');
    const byKey = Object.fromEntries(rows.map((r) => [r[0], r]));
    // The registry's columns and the required bars are drawn elsewhere, not among the settings.
    const keyed = Object.fromEntries(rows.map((r) => [/key (\S+)$/.exec(r[0])?.[1] ?? r[0], r]));
    expect(Object.keys(keyed).sort()).toEqual(['a_setting_this_page_does_not_know', 'code_repos', 'pushers', 'remind_after_s', 'require_signed_control', 'retry', 'runner_pushers', 'scope_policy', 'transcript_repos', 'unblocked_trigger']);
    // A plain name leads; the exact key stays beside it.
    expect(keyed.remind_after_s[0]).toBe('Reminder intervalkey remind_after_s');
    // Readable units first, the stored number beside them; a flag as a word.
    expect([keyed.remind_after_s[1], keyed.scope_policy[1], keyed.require_signed_control[1]]).toEqual(['1 d (86400 s)', 'report', '● yes']);
    expect(keyed.remind_after_s[2]).toMatch(/waits for its decision/);
    // An unset value says so and names no default: no number, no "default" promise.
    expect(keyed.pushers[1]).toBe('Unset No value is stored, and this read reports no default.');
    for (const key of ['pushers', 'transcript_repos', 'unblocked_trigger', 'runner_pushers']) {
      expect([key, /\d/.test(keyed[key][1]), keyed[key][3]]).toEqual([key, false, `Exact value of ${key}null`]);
      expect([key, /default when unset|Baton’s default/.test(keyed[key].join(' '))]).toEqual([key, false]);
    }
    // The retry setting in words, its exact stored JSON on demand; a list of objects as the blob it is.
    expect(keyed.retry[1]).toBe('Wait 1 min before the first retry, multiply the wait by 1 each time up to 1 min, and pause the ticket after 3 failed attempts.');
    expect(keyed.retry[3]).toBe(`Exact value of retry${JSON.stringify({ backoff: { first_s: 60, factor: 1, cap_s: 60 }, max_failed: 3 }, null, 2)}`);
    expect(keyed.remind_after_s[3]).toBe('Exact value of remind_after_s86400');
    expect(keyed.code_repos[1]).toContain('"path": "example-org/app"');
    expect(keyed.a_setting_this_page_does_not_know.slice(0, 3)).toEqual(['a_setting_this_page_does_not_know', HOSTILE, 'This page has no description of this setting.']);
    const stored = [...container.querySelectorAll('table[aria-label="Owner settings"] details.exact')] as HTMLDetailsElement[];
    expect([stored.length, stored.some((d) => d.open)]).toEqual([10, false]);
    const kv = Object.fromEntries([...container.querySelectorAll('.kv-row')].map((r) => [r.querySelector('dt')?.textContent, r.querySelector('dd')?.textContent]));
    expect(kv.weight).toBe('3');
    expect(cliLines(container)).toEqual([
      COMMANDS.settingsSet.line, COMMANDS.registrySet.line, COMMANDS.barAdd.line, COMMANDS.barLift.line,
      COMMANDS.requiredBarsSet.line, COMMANDS.requiredBarsClear.line,
    ]);
    // One read: no administrator read is needed for the registry's two fields.
    expect(calls.map((c) => c.path)).toEqual([GRANTS]);
    expectNoControl(container);
  });

  it('/bars lists the owner bars in force and scheduled with who set each, and the required bars', async () => {
    mockFetch({ [GRANTS]: grants });
    const { container } = renderWithShell(<RulesScreen {...at('repository/rules')} />, { repos });
    await screen.findByRole('table', { name: 'Owner bars' });
    const bars = tableText(container, 'Owner bars');
    expect(bars.map((b) => [b[0], b[1], b[2], b[3], b[4], b[5]])).toEqual([
      ['4', '▲in force', 'every course', 'family:x', 'every leg', 'claimwhen a runner takes the ticket'],
      ['7', '○scheduled', 'course-a', 'family:y', 'leg-aleg-b', 'claim+advancewhen a runner takes the ticket and at each later leg'],
    ]);
    expect([bars[0][7], bars[0][9], bars[1][8], bars[1][10]]).toEqual(['until lifted', HOSTILE, '● yes', 'mcp: key-9']);
    expect(tableText(container, 'Required bars')).toEqual([['course-a', '*', 'leg-x', 'family:']]);
    expect(screen.getByText(/an approver’s, by key — never a session’s/)).toBeDefined();
    expectNoControl(container);
  });

  it('/consents lists the dependency consents and the code repositories, and says what is not built', async () => {
    mockFetch({ [GRANTS]: grants });
    const { container } = renderWithShell(<RulesScreen {...at('repository/rules')} />, { repos });
    await screen.findByRole('table', { name: 'Dependency consents' });
    expect(tableText(container, 'Dependency consents').map((r) => [r[0], r[1]])).toEqual([['ops', '● consented']]);
    expect(tableText(container, 'Code repositories')).toEqual([['example-org/app', 'github', 'github.com']]);
    // No command gives this consent: the page names the signed request, as text.
    expect(screen.getByText(/POST \/v1\/owner\/<repository>\/dependency-consents/).textContent).toContain('{"repository": "<dependent>", "confirm": true}');
    const note = screen.getByText(/own consent to being a code repository is not built yet/).closest('.band') as HTMLElement;
    expect(within(note).getByText('R-BTN-140')).toBeDefined();
    expectNoControl(container);
  });

  // ── S-BTN-477 ──────────────────────────────────────────────────────────────────────────

  const drawPolicy = async (over: Record<string, unknown>, versions: unknown[] = log.versions) => {
    mockFetch({ '/v1/repositories/docs/policy': { ...policy, ...over }, '/v1/owner/docs/policy/log': { versions } });
    const { container } = renderWithShell(<PolicyScreen {...at('repository/policy')} />, { repos });
    await screen.findByRole('table', { name: 'Policy versions' });
    const requires = screen.getByRole('heading', { name: 'What this policy requires' }).closest('section') as HTMLElement;
    const badges = () => [...container.querySelectorAll('.guarantees li')].map((li) => [li.querySelector('.status-label')!.textContent, li.querySelector('.badge')!.textContent]);
    return { container, requires, badges };
  };

  it('S-BTN-477: the cooperative preset’s six unmet optional guarantees are a choice, not six failures', async () => {
    // The real preset's document through the real computation: six guarantees, none met, no floor.
    const guarantees = guaranteesOf(COOPERATIVE);
    expect(Object.values(guarantees)).toEqual([false, false, false, false, false, false]);
    const { container, requires, badges } = await drawPolicy({ policy: COOPERATIVE, guarantees, floors: COOPERATIVE.floors });
    expect(badges()).toEqual(GUARANTEE_NAMES.map((name) => [name, 'OPTIONAL — NOT PROVIDED']));
    const lines = [...requires.querySelectorAll('.requires li')].map((li) => li.textContent);
    expect(lines).toEqual([
      'Document floors: 0. The policy document requires no guarantee.',
      'Optional guarantees: 6. 0 provided and 6 not provided by the current policy. An optional guarantee that is not provided is a choice of this policy, not a failure.',
    ]);
    // Nothing on the page is drawn as a failure: no bad tone, no band, no "broken", no "not met".
    expect(container.querySelectorAll('.tone-bad, .band-bad, .guarantee-floor-broken').length).toBe(0);
    expect(container.textContent).not.toMatch(/BROKEN|not met|refuses claims/);
    expect(tableText(container, 'Floors')).toEqual([]);
    expect(screen.getByText('No floor is set in the policy document.')).toBeDefined();
    // Each says what it would promise, and that nothing is blocked without it.
    const first = container.querySelector('.guarantees li') as HTMLElement;
    expect(first.textContent).toContain('change only when a person lands the change');
    expect(first.textContent).toContain('This does not block work.');
    expectNoControl(container);
  });

  it('S-BTN-477: a broken required floor is named with its consequence; the same guarantee unfloored is not a failure', async () => {
    const guarantees = { ...guaranteesOf(COOPERATIVE), 'human-gates': true };
    const broken = await drawPolicy({ guarantees, floors: ['independent-review', 'human-gates'] });
    const band = broken.container.querySelector('.band-bad') as HTMLElement;
    expect(band.textContent).toContain('Broken document floors: independent-review');
    expect(band.textContent).toContain('refuses claims and advances on tickets that reach this repository and releases the claims already held there');
    expect(broken.badges().slice(0, 3)).toEqual([['independent-review', 'REQUIRED — BROKEN'], ['human-gates', 'REQUIRED — HOLDS'], ['control-paths-human', 'OPTIONAL — NOT PROVIDED']]);
    expect(broken.requires.querySelector('.requires li')!.textContent).toBe('Document floors: 2. 1 broken, 0 not reported, 1 holding.');
    expect(broken.container.querySelectorAll('.guarantee-floor-broken').length).toBe(1);
    cleanup();
    resetShell();
    const optional = await drawPolicy({ guarantees, floors: ['human-gates'] });
    expect(optional.container.querySelector('.band-bad')).toBeNull();
    expect(optional.badges().find(([name]) => name === 'independent-review')).toEqual(['independent-review', 'OPTIONAL — NOT PROVIDED']);
    expect(optional.requires.querySelector('.requires li')!.textContent).toBe('Document floors: 1. Each one holds.');
  });

  it('S-BTN-477: the state is the read’s guarantees and floors, whatever preset the log names', async () => {
    const named = (preset: string) => [{ ...log.versions[1], preset }];
    // The log says `protected`, the read says nothing holds and nothing is required.
    const loose = await drawPolicy({ guarantees: guaranteesOf(COOPERATIVE), floors: [] }, named('protected'));
    expect(loose.badges().every(([, badge]) => badge === 'OPTIONAL — NOT PROVIDED')).toBe(true);
    expect(loose.container.querySelector('.band-bad')).toBeNull();
    expect(loose.container.textContent).toContain('never from the preset’s name');
    cleanup();
    resetShell();
    // The log says `cooperative`, the read says a floor is broken.
    const strict = await drawPolicy({ guarantees: { 'control-paths-human': false }, floors: ['control-paths-human'] }, named('cooperative'));
    expect(strict.badges()).toEqual([['control-paths-human', 'REQUIRED — BROKEN']]);
    expect(strict.container.querySelector('.band-bad')).not.toBeNull();
  });

  it('S-BTN-477: an unreported floor, an unknown guarantee and a missing knob are said as they are', async () => {
    const { container, badges } = await drawPolicy({ guarantees: { [HOSTILE]: false }, floors: ['tickets-approved'], policy: { merge: { reviews: { count: 0 }, checks: 'required' }, approvers: { policy: ['human', `key:${FP}`] } } });
    expect(badges()).toEqual([['tickets-approved', 'REQUIRED — NOT REPORTED'], [HOSTILE, 'OPTIONAL — NOT PROVIDED']]);
    expect(container.querySelector('.band-bad')).toBeNull();
    expect(container.querySelectorAll('.guarantees li')[1].textContent).toContain('This page has no description of this guarantee');
    expect(container.querySelector('img')).toBeNull();
    const knobs = Object.fromEntries(tableText(container, 'Policy settings in force').map((r) => [/key (\S+)$/.exec(r[0])![1], r]));
    // A stored zero is a value; a key the document lacks is unset, with no default named.
    expect(knobs['merge.reviews'][1]).toBe(JSON.stringify({ count: 0 }, null, 2));
    expect(knobs['merge.checks']).toBeUndefined();
    const stored = screen.getByRole('heading', { name: 'Stored but not yet enforced' }).closest('section');
    expect(stored?.querySelector('dd')?.textContent).toBe('required');
    expect(stored?.textContent).toContain('not enforced by Baton yet');
    expect(knobs['approvers.policy'][1]).toBe(`humankey:${FP}`);
    for (const key of ['human_key', 'merge.trusted', 'paths.control', 'tickets.created', 'repos.unlisted', 'approvers.members']) {
      expect([key, knobs[key][1]]).toEqual([key, 'Unset The document holds no value for this key, and this read reports no default.']);
    }
    expect(knobs['merge.reviews'][0]).toBe('Reviews a merge needskey merge.reviews');
  });

  it('S-BTN-477: a guarantee, setting or bar named for an inherited property is an unknown name like any other', async () => {
    const policyDraw = await drawPolicy({ guarantees: { constructor: true, toString: false }, floors: ['hasOwnProperty'] });
    expect(policyDraw.badges()).toEqual([['hasOwnProperty', 'REQUIRED — NOT REPORTED'], ['constructor', 'OPTIONAL — PROVIDED'], ['toString', 'OPTIONAL — NOT PROVIDED']]);
    for (const li of policyDraw.container.querySelectorAll('.guarantees li')) expect(li.textContent).toContain('This page has no description of this guarantee');
    cleanup();
    resetShell();
    mockFetch({ [GRANTS]: { ...grants, settings: { constructor: 'x', toString: null }, bars: [{ ...grants.bars[0], applies: 'valueOf' }] } });
    const { container } = renderWithShell(<RulesScreen {...at('repository/rules')} />, { repos });
    await screen.findByRole('table', { name: 'Owner settings' });
    expect(tableText(container, 'Owner settings').map((r) => r.slice(0, 3))).toEqual([
      ['constructor', 'x', 'This page has no description of this setting.'],
      ['toString', 'Unset No value is stored, and this read reports no default.', 'This page has no description of this setting.'],
    ]);
    expect(tableText(container, 'Owner bars')[0][5]).toBe('valueOfThis page has no description of this value.');
  });

  it('S-BTN-477: guaranteeRows reads only the computed guarantees and the floors list', () => {
    expect(guaranteeRows({ a: true, b: false, c: 'yes' }, ['a', 'b', 'd', 7])).toEqual([
      { name: 'a', state: 'floor-holds' }, { name: 'b', state: 'floor-broken' }, { name: 'c', state: 'not-provided' }, { name: 'd', state: 'floor-unreported' },
    ]);
    expect(guaranteeRows(null, undefined)).toEqual([]);
    expect(guaranteeRows(['x'], 'cooperative')).toEqual([]);
  });

  it('S-BTN-477: Rules says how it differs from Policy, keeps each command on demand and each duration in readable units', async () => {
    mockFetch({ [GRANTS]: { ...grants, settings: { ...grants.settings, remind_after_s: 5400, exhausted_retry_s: null, retry: '{"backoff":"soon"}' } } });
    const { container } = renderWithShell(<RulesScreen {...at('repository/rules')} />, { repos });
    await screen.findByRole('table', { name: 'Owner settings' });
    const note = container.querySelector('.page-note') as HTMLElement;
    expect(note.textContent).toMatch(/operating settings.*Policy is the separate versioned document/);
    expect(within(note).getByRole('link', { name: 'Policy' }).getAttribute('href')).toBe('/repositories/docs/policy');
    const keyed = Object.fromEntries(tableText(container, 'Owner settings').map((r) => [/key (\S+)$/.exec(r[0])?.[1] ?? r[0], r]));
    expect(keyed.remind_after_s[1]).toBe('1 h 30 min (5400 s)');
    // A setting this page has no words for is drawn by its key, unset without a default.
    expect(keyed.exhausted_retry_s.slice(0, 2)).toEqual(['exhausted_retry_s', 'Unset No value is stored, and this read reports no default.']);
    // A retry of an unexpected shape is the blob it is, never a sentence built from guesses.
    expect(keyed.retry[1]).toBe(JSON.stringify({ backoff: 'soon' }, null, 2));
    const how = [...container.querySelectorAll('details.how')] as HTMLDetailsElement[];
    expect(how.map((d) => [d.open, d.querySelector('summary')!.textContent])).toEqual([
      [false, 'Command that changes an owner setting'], [false, 'Command an administrator uses to change the registry’s values'], [false, 'Commands that set or lift a bar'],
    ]);
    const consent = screen.getByText('Request that gives or withdraws a consent').closest('details') as HTMLDetailsElement;
    expect([consent.open, consent.textContent!.includes('POST /v1/owner/<repository>/dependency-consents')]).toEqual([false, true]);
    expect(screen.getByText(/has no consent recorded: a withdrawn consent is removed/)).toBeDefined();
    expectNoControl(container);
  });

  it('S-BTN-477: unset retry uses the built-in default without guessing its value', async () => {
    mockFetch({ [GRANTS]: { ...grants, settings: { ...grants.settings, retry: null } } });
    const { container } = renderWithShell(<RulesScreen {...at('repository/rules')} />, { repos });
    await screen.findByRole('table', { name: 'Owner settings' });
    const retry = tableText(container, 'Owner settings').find((cells) => cells[0].endsWith('key retry'));
    expect(retry?.[1]).toBe('Unset Baton uses its built-in retry default; this read does not report its value.');
  });

  it('S-BTN-477: seconds are whole units or the value as it stands; a retry is words only in its stored shape', () => {
    expect([0, 59, 60, 3600, 86_400, 90_061, 604_800].map(secondsInUnits)).toEqual(['0 s', '59 s', '1 min', '1 h', '1 d', '1 d 1 h 1 min 1 s', '7 d']);
    expect([-1, 1.5, '86400', null, Number.NaN, 2 ** 60].map(secondsInUnits)).toEqual([null, null, null, null, null, null]);
    expect(retryInWords({ backoff: { first_s: 3600, factor: 4, cap_s: 14_400 }, max_failed: 3 })).toBe('Wait 1 h before the first retry, multiply the wait by 4 each time up to 4 h, and pause the ticket after 3 failed attempts.');
    expect([retryInWords(null), retryInWords([1]), retryInWords({ backoff: { first_s: '60', factor: 1, cap_s: 60 }, max_failed: 3 }), retryInWords({ max_failed: 3 })]).toEqual([null, null, null, null]);
  });

  it('S-BTN-477: on a narrow layout the disclosures, commands and long values wrap inside their own box', () => {
    const css = readFileSync('src/dashboard/screens/credentials/readonly.css', 'utf8');
    const rule = (selector: string) => {
      const from = css.indexOf(`\n${selector}`);
      return from < 0 ? '' : css.slice(from, css.indexOf('}', from));
    };
    expect(rule('details.exact > summary')).toMatch(/min-block-size: 24px/);
    expect(rule('details.exact > summary:focus-visible')).toMatch(/outline: 2px solid/);
    expect(rule('.exact-body pre,')).toMatch(/white-space: pre-wrap;\s*overflow-wrap: anywhere/);
    expect(rule('.guarantee {')).toMatch(/overflow-wrap: anywhere/);
    expect(rule('.unset,')).toMatch(/overflow-wrap: anywhere/);
    // At phone width the guarantee and credential grids are one column.
    expect(/@media \(max-width: 520px\) \{[\s\S]*\.guarantees,\s*\.who \{\s*grid-template-columns: 1fr;/.test(css)).toBe(true);
  });
});

// courses.test.tsx — B-212 and B-223: the Courses screens on B-197's `course.show`.
// `CourseGraph` marks a blocked leg as an edge and draws no station for it (R-BTN-126), marks a
// leg over `max_queue` with its intake as text, and gives every group a name; the list's card
// draws the header line, the table's p50 figures from the read and the refused notice; the
// course page's edge panel lists the leg's runs with the log directory as text and an unlisted
// session link as text, its station panel the resting tickets, its tickets table a second page
// by cursor; `?since=` round-trips; hostile strings stay text; and the fixture's station and leg
// names appear nowhere in the screens' source (course-agnostic).
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { SCREENS } from '../../src/core/screens';
import { actionsFor } from '../../src/core/actions';
import { validateCourse } from '../../src/core/course';
import { PAGES, screenRoutes } from './screenFixtures';
import { CourseGraph, legMark, type Picked } from '../../src/dashboard/screens/courses/CourseGraph';
import { CoursePage } from '../../src/dashboard/screens/courses/CoursePage';
import { CoursesScreen } from '../../src/dashboard/screens/courses/CoursesScreen';
import { RecoveryPlan } from '../../src/dashboard/screens/courses/Recovery';
import { FactoryHealth } from '../../src/dashboard/screens/courses/FactoryHealth';
import { fileLeg, type CourseAnswer, type CourseLeg, type CourseTicket } from '../../src/dashboard/screens/courses/types';
import { rankedCourse } from '../fixtures/ranked-course';
import { goTo, mockFetch, refuse, renderApp, renderWithShell, repoList, repoRow, resetShell } from './helpers';

const NOW = Date.parse('2026-11-20T12:00:00Z');
const H = 3_600_000;
const HOSTILE = '<img src=x onerror=alert(1)>';
const repos = repoList([repoRow('docs')]);
const screenOf = (id: string) => SCREENS.find((s) => s.id === id)!;
const props = (id: string, params: Record<string, string>) => ({ screen: screenOf(id), params, repository: repos.repositories[0], repos, role: 'administrator' as const });

// The fixture course: four stations, three legs and a way back. Its names are checked against
// the screens' source below, so they are words no source would hold by accident.
const STATIONS = ['zarf-drafted', 'zarf-built', 'zarf-vetted', 'zarf-landed'];
const LEGS = ['quux-build', 'quux-vet', 'quux-redo', 'quux-land'];
const FILE = {
  start: STATIONS[0], end: [STATIONS[3]],
  stations: Object.fromEntries(STATIONS.map((s) => [s, {}])),
  legs: {
    [LEGS[0]]: { from: [STATIONS[0]], to: STATIONS[1], max_queue: 2, requires: { capabilities: ['cap-make'] }, max_runs: 3, max_duration: 5400, outputs: [{ name: 'out-result' }] },
    [LEGS[1]]: { from: [STATIONS[1]], to: STATIONS[2], kind: 'person' },
    [LEGS[2]]: { from: [STATIONS[2]], to: STATIONS[1], max_runs: 2 },
    [LEGS[3]]: { from: [STATIONS[2]], to: STATIONS[3] },
  },
};
const leg = (i: number, from: number, to: number, over: Partial<CourseLeg> = {}): CourseLeg => ({
  leg: LEGS[i], from: [STATIONS[from]], to: [STATIONS[to]], queue: { depth: 0, max_queue: null, over: false, intake: 'closed' },
  state: { ready: 0, running: 0, waiting: 0, backing_off: 0, blocked: [] }, window: null, ...over,
});
const RUN = {
  run: 2, claim: 31, leg: LEGS[1], run_id: 'r_0002', ticket_id: 'docs:T-7', runner: 4, hostname: 'host-a', session_name: 's-4', from: STATIONS[1], reached: null,
  started_at: NOW - H, ended_at: null, outcome: 'running', end: null, claim_end: 'running', detail: null,
  session_url: 'https://evil.example/s/9', log_dir: '/var/log/baton/r_0002', transcripts: [{ repo: 'example-org/sessions', path: 'a/b.jsonl', role: 'session' }],
};
const ticket = (id: string, station: number, over: Partial<CourseTicket> = {}): CourseTicket => ({
  ticket_id: `docs:${id}`, title: `${id} title`, station: STATIONS[station], path: [], claim_legs: [], waits_for: null, handoff: null, blocks: [],
  backing_off_until: null, next_leg: LEGS[0], source: 'course', parent: null, children: [], ...over,
});
const course = (over: Partial<CourseAnswer> = {}): CourseAnswer => ({
  course: { id: 'course-a', version: 7, file: FILE, min_runner_version: 7 },
  refused: null, runners: { declaring: 5, alive: 3 }, intake: 'closed',
  legs: [
    leg(0, 0, 1, { queue: { depth: 4, max_queue: 2, over: true, intake: 'closed' }, state: { ready: 3, running: 0, waiting: 0, backing_off: 0, blocked: [] },
      window: { started: 10, finished: 8, abandoned: 2, wait_p50_s: 5400, run_p50_s: 720, fail_rate: 0.2 } }),
    leg(1, 1, 2, { state: { ready: 1, running: 1, waiting: 0, backing_off: 0, blocked: [{ kind: 'capability', found: 'during', count: 2, tickets: ['docs:T-7', 'docs:T-8'] }, { kind: 'ticket', found: 'before', count: 1, tickets: ['docs:T-9'] }] },
      window: { started: 4, finished: 4, abandoned: 0, wait_p50_s: 30, run_p50_s: 90_000, fail_rate: 0 }, runs: [RUN] }),
    leg(2, 2, 1, { state: { ready: 0, running: 0, waiting: 0, backing_off: 1, blocked: [] } }),
    leg(3, 2, 3, { state: { ready: 0, running: 1, waiting: 0, backing_off: 0, blocked: [] } }),
  ],
  stations: [
    { station: STATIONS[0], start: true, end: false, resting: 235, claimed: 0, arrived_today: 0 },
    { station: STATIONS[1], start: false, end: false, resting: 2, claimed: 1, arrived_today: 3 },
    { station: STATIONS[2], start: false, end: false, resting: 0, claimed: 1, arrived_today: 1 },
    { station: STATIONS[3], start: false, end: true, resting: 0, claimed: 0, arrived_today: 18 },
  ],
  counts: { tickets: 239 }, window: { since: NOW - 7 * 24 * H, until: NOW },
  stats: {
    course: { legs: { [LEGS[0]]: { started: 10, finished: 8, abandoned: 2, waited: { count: 10, median_s: 5400, max_s: 9000 }, ran: { count: 8, median_s: 720, max_s: 800 }, ready_now: { tickets: 3, oldest_s: 7200 }, queue: { depth: 4, max_queue: 2 } } },
      stations: { [STATIONS[1]]: { waited: { count: 2, median_s: 60, max_s: 90 } } }, intake: 'closed' },
    ends: [{ end_reason: 'released:cannot-finish:spec', detail: HOSTILE, claims: 2 }], suspensions: [{ station: STATIONS[2], detail: 'ci', claims: 1 }],
    advice_overridden: { count: 1, tickets: ['docs:T-3'] },
  },
  off_graph: { count: 1, tickets: ['docs:T-5'] }, server_time: NOW, ...over,
});

afterEach(() => {
  cleanup();
  resetShell();
});

describe('CourseGraph (B-212 item 2)', () => {
  it('marks the blocked step as an edge, never a stage, and the over-queue step with its intake', () => {
    const c = course();
    expect(c.legs.map((l) => legMark(l))).toEqual(['ready', 'blocked', 'backing-off', 'running']);
    const picks: Picked[] = [];
    renderWithShell(<CourseGraph file={FILE} stations={c.stations} legs={c.legs} onPick={(p) => picks.push(p)} label="the workflow" />);
    const nodes = [...document.querySelectorAll('.cg-node')];
    expect(nodes.map((n) => n.getAttribute('data-station'))).toEqual(STATIONS);
    expect(nodes.map((n) => n.querySelector('.cg-count')!.textContent)).toEqual(['235', '2', '0', '0']);
    expect(nodes[3].getAttribute('aria-label')).toContain('end of workflow');
    expect(document.querySelector('.cg-node.cg-blocked')).toBeNull();
    expect(document.querySelector('svg[aria-hidden="true"] .cg-edge.cg-blocked')?.getAttribute('stroke-dasharray')).toBe('6 5');
    const blocked = screen.getByRole('button', { name: `Step ${LEGS[1]}: 3 blocked, 1 running, 1 ready` });
    expect(blocked.classList.contains('cg-blocked')).toBe(true);
    expect(blocked.textContent).toContain('▲ 3  ● 1  ○ 1');
    expect(document.querySelector('.cg-queue')?.textContent).toBe('intake closed');
    expect(document.querySelectorAll('.cg-map button[aria-label][aria-pressed]')).toHaveLength(8);
    const legend = screen.getByRole('list', { name: 'Legend' });
    expect(legend.textContent).toContain('◷ backing off');
    expect(legend.textContent).toContain('◌ waiting');
    fireEvent.click(blocked);
    fireEvent.click(nodes[0]);
    expect(picks).toEqual([{ kind: 'leg', id: LEGS[1] }, { kind: 'station', id: STATIONS[0] }]);
  });

  it('S-BTN-457: distinguishes pressure, queue warnings and resting work as a legacy queue drains', () => {
    const c = course();
    const first = c.legs[0];
    for (const [depth, tone] of [[7, 'below'], [8, 'near'], [10, 'full'], [11, 'full'], [7, 'below']] as const) {
      first.queue = { depth, max_queue: 10, over: depth > 10, intake: depth > 10 ? 'closed' : 'open' };
      first.state.at = { [STATIONS[0]]: { ready: depth, blocked: 0, backing_off: 0, waiting: 0 } };
      const { unmount } = renderWithShell(<CourseGraph file={FILE} stations={c.stations} legs={c.legs} label="map" />);
      const node = document.querySelector('.cg-node')!;
      expect(node.getAttribute('data-pressure')).toBe(tone);
      expect(node.textContent).toContain(`${depth}/10`);
      expect(node.getAttribute('title')).toContain(`${LEGS[0]} queue: ${depth} of 10`);
      expect(document.querySelector('.cg-queue') != null).toBe(depth > 10);
      unmount();
    }
  });

  it('S-BTN-457: prioritizes real occupancy, including a pause below high, over outgoing queues', () => {
    const c = course();
    const at = { ready: 1, waiting: 0, blocked: 0, backing_off: 0 };
    c.legs[0].from.push(STATIONS[1]);
    c.legs[0].state.at = { [STATIONS[0]]: at };
    const other = leg(1, 0, 2, { queue: { depth: 8, max_queue: 10, over: false, intake: 'open' } });
    other.state.at = { [STATIONS[0]]: at };
    const graph = () => renderWithShell(<CourseGraph file={FILE} stations={c.stations} legs={[other, c.legs[0], c.legs[2]]} label="map" />);
    const { unmount } = graph();
    expect(document.querySelector('.cg-node')?.textContent).toContain('4/2');
    expect(document.querySelectorAll('.cg-node[data-pressure]')).toHaveLength(1);
    unmount();
    Object.assign(c.stations[0], { occupancy: 5, high_watermark: 10, low_watermark: 3, paused: true });
    graph();
    const node = document.querySelector('.cg-node')!;
    expect(node.getAttribute('aria-label')).toContain('Admitted: 5 of 10, below 80%, producers paused until 3');
    expect(node.textContent).toContain('Ⅱ 5/10');
  });

  it('S-BTN-457: identifies held work even with open intake and an over-limit queue', () => {
    const c = course({ intake: 'open' });
    const first = c.legs[0];
    first.queue.intake = 'open';
    first.state = { ...first.state, held: 4, ready: 0,
      at: { [STATIONS[0]]: { held: 4, ready: 0, blocked: 0, backing_off: 0, waiting: 0 } } };
    renderWithShell(<CourseGraph file={FILE} stations={c.stations} legs={c.legs} label="map" />);
    expect(screen.getByRole('button', { name: `Step ${LEGS[0]}: 4 held; queue 4 of 2 · over limit` }).textContent).toContain('‖ 4');
    expect(document.querySelector('.cg-node')!.textContent).toContain('4/2');
    expect(within(screen.getByRole('list', { name: 'Legend' })).getAllByText('‖ held')).toHaveLength(1);
    expect(screen.queryByText('intake closed')).toBeNull();
  });

  it('S-BTN-457: running checks and rework are visible only at the stage with the running claim', () => {
    const c = course();
    const file = { ...FILE, legs: { ...FILE.legs,
      audit: { from: STATIONS.slice(0, 2), to: STATIONS.slice(0, 2), drawn_as: 'check' } } };
    const active = { waiting: 0, ready: 0, backing_off: 0, blocked: 0, running: 1 };
    const check = { ...leg(0, 0, 1), leg: 'audit', from: STATIONS.slice(0, 2), to: STATIONS.slice(0, 2) };
    Object.assign(check.state, { running: 1, at: { [STATIONS[1]]: active } });
    Object.assign(c.legs[2].state, { running: 1, backing_off: 0, at: { [STATIONS[2]]: active } });
    renderWithShell(<CourseGraph file={file} stations={c.stations} legs={[...c.legs, check]} label="map" />);
    expect([...document.querySelectorAll('.cg-check .cg-words')].map(e => e.textContent)).toEqual(['idle', '● 1']);
    expect(document.querySelector('.cg-rework')?.getAttribute('aria-label')).toContain('1 running');
  });

  it('S-BTN-457: checks carry only local counts and rework names its target', () => {
    const c = course();
    const file = { ...FILE, legs: { ...FILE.legs, [LEGS[2]]: { from: [STATIONS[2]], to: [STATIONS[1], STATIONS[3]] },
      [HOSTILE]: { from: STATIONS.slice(0, 2), to: STATIONS.slice(0, 2), drawn_as: 'check', label: HOSTILE } } };
    const check = { ...c.legs[0], leg: HOSTILE, state: { ...c.legs[0].state, at: {
      [STATIONS[0]]: { waiting: 5, ready: 0, backing_off: 0, blocked: 0 },
      [STATIONS[1]]: { waiting: 0, ready: 0, backing_off: 2, blocked: 0 },
    } } };
    renderWithShell(<CourseGraph file={file} stations={c.stations} legs={[...c.legs, check]} label="map" />);
    expect([...document.querySelectorAll('.cg-check .cg-words')].map((e) => e.textContent)).toEqual(['◌ 5', '◷ 2']);
    expect(document.querySelector('.cg-check')?.getAttribute('title')).toContain(HOSTILE);
    expect(document.querySelector('.cg-rework')?.getAttribute('aria-label')).toContain(`rework sends the ticket to ${STATIONS[1]}`);
    expect(document.querySelector('img')).toBeNull();
  });

  it('S-BTN-457: uses workflow order to break saturation ties and ignores unbounded queues', () => {
    const c = course();
    const a = c.legs[0];
    const b = leg(1, 0, 2, { queue: { depth: 8, max_queue: 4, over: true, intake: 'closed' } });
    const unbounded = leg(2, 0, 3, { queue: { depth: 999, max_queue: null, over: false, intake: 'open' } });
    for (const l of [a, b, unbounded]) l.state.at = { [STATIONS[0]]: { ready: 1, waiting: 0, blocked: 0, backing_off: 0 } };
    renderWithShell(<CourseGraph file={FILE} stations={c.stations} legs={[a, b, unbounded]} label="map"
      picked={{ kind: 'leg', id: LEGS[1] }} onPick={() => undefined} faded={(kind, id) => kind === 'station' && id === STATIONS[0]} />);
    const node = document.querySelector('.cg-node')!;
    expect(node.getAttribute('aria-label')).toContain(`${LEGS[0]} queue: 4 of 2`);
    expect(node.getAttribute('data-faded')).toBe('true');
    expect(document.querySelector('.cg-chip[aria-pressed="true"]')?.getAttribute('data-leg')).toBe(LEGS[1]);
    expect(document.querySelector(`.cg-edge[data-leg="${LEGS[1]}"]`)?.getAttribute('stroke-width')).toBe('3');
  });

  it('draws hostile names as text, and reads a file of any shape', () => {
    const file = { start: HOSTILE, stations: { [HOSTILE]: { label: HOSTILE }, b: {} }, legs: { [`step ${HOSTILE}`]: { from: HOSTILE, to: 'b', label: HOSTILE } } };
    renderWithShell(<CourseGraph file={file} stations={[]} legs={[]} label={HOSTILE} />);
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('.cg-node')!.getAttribute('aria-label')).toContain(HOSTILE);
    expect(document.querySelector('.cg-node')!.getAttribute('title')).toContain(`${HOSTILE} — Stage`);
    expect(document.querySelector('.cg-chip')!.getAttribute('title')).toContain(`${HOSTILE} — Step`);
    expect(fileLeg({ legs: { a: { requires: 'x', outputs: 7, max_runs: 'many' } } }, 'a')).toEqual({ kind: null, requires: [], maxRuns: null, maxQueue: null, timeoutS: null, outputs: [] });
    expect(fileLeg(FILE, LEGS[0])).toEqual({ kind: null, requires: ['cap-make'], maxRuns: 3, maxQueue: 2, timeoutS: 5400, outputs: ['out-result'] });
    expect(fileLeg(null, 'a').requires).toEqual([]);
  });
});

describe('the Workflows list (B-212 item 3)', () => {
  it('S-BTN-457: ranks a stage reached only by an advancing check outcome before the end', async () => {
    const file = {
      start: 'entry', start_leg: 'begin', end: ['finish'],
      stations: { entry: {}, work: {}, finish: {}, side: {} },
      legs: {
        begin: { from: ['entry'], to: ['work'] },
        check: { from: ['work'], to: ['work', 'side'], drawn_as: 'check', max_runs: 3 },
        complete: { from: ['side'], to: ['finish'] },
      },
    };
    expect(validateCourse(file)).toEqual([]);
    const c = course({
      summary: true, intake: 'open',
      course: { id: 'course-a', version: 7, file, min_runner_version: null },
      legs: Object.entries(file.legs).map(([name, { from, to }]) => ({ ...leg(0, 0, 1), leg: name, from, to })),
      stations: Object.keys(file.stations).map(station => ({
        station, start: station === file.start, end: file.end.includes(station), resting: 0, claimed: 0, arrived_today: 0,
      })),
    });
    mockFetch({
      '/v1/repositories/docs/courses': { courses: [{ id: 'course-a', version: 7 }] },
      '/v1/repositories/docs/courses/course-a?summary=1': c,
    });
    renderWithShell(<CoursesScreen {...props('repository/courses', { repository: 'docs' })} />, { repos, now: NOW });
    const card = await screen.findByRole('link', { name: /course-a v7/ });
    expect(card.querySelector('.course-line')?.textContent).toBe('entry → work → side → finish');
  });

  it('S-BTN-457: elides long progress lines and separates a stage pause from multiple queue warnings', async () => {
    const c = course({ summary: true, intake: 'open' });
    c.course.file = { ...FILE, stations: { ...FILE.stations, extra: {}, another: {} } };
    Object.assign(c.stations[1], { paused: true });
    c.legs[1].queue = { depth: 8, max_queue: 4, over: true, intake: 'open' };
    mockFetch({
      '/v1/repositories/docs/courses': { courses: [{ id: 'course-a', version: 7 }] },
      '/v1/repositories/docs/courses/course-a?summary=1': c,
    });
    renderWithShell(<CoursesScreen {...props('repository/courses', { repository: 'docs' })} />, { repos, now: NOW });
    const card = await screen.findByRole('link', { name: /6 stages/ });
    expect(card.textContent).toContain(`${STATIONS[0]} → … → ${STATIONS[3]} · 6 stages · 4 steps`);
    expect(card.textContent).toContain(`Stage pause: ${STATIONS[1]}`);
    expect(card.textContent).toContain('1 more over limit');
    expect(card.textContent).not.toContain('Intake closed');
  });

  it('S-BTN-457: makes each workflow a single link with progress, pressure and refusal', async () => {
    const short = course({ summary: true, refused: { version: 8, reason: `oneOf is ${HOSTILE}` } });
    short.course.file = { ...FILE, stations: Object.fromEntries([...STATIONS].reverse().map(s => [s, {}])) };
    const { calls } = mockFetch({
      '/v1/repositories/docs/courses': { courses: [{ id: 'course-a', version: 7 }, { id: 'course-b', version: null }] },
      '/v1/repositories/docs/courses/course-a?summary=1': short,
      '/v1/repositories/docs/courses/course-b?summary=1': course({ summary: true, course: { id: 'course-b', version: null, file: null, min_runner_version: null }, legs: [], stations: [], refused: { version: 1, reason: 'no start' } }),
    });
    renderWithShell(<CoursesScreen {...props('repository/courses', { repository: 'docs' })} />, { repos, now: NOW });
    await screen.findByRole('heading', { name: 'Workflows' });
    await screen.findByText(/stays in force/);
    const cards = [...document.querySelectorAll('.course-card')] as HTMLElement[];
    expect(cards.length).toBe(2);
    expect(within(screen.getByRole('list', { name: 'Workflows' })).getAllByRole('listitem')).toHaveLength(2);
    expect(within(screen.getByRole('list', { name: 'Workflows' })).getAllByRole('link')).toHaveLength(2);
    expect(screen.getByRole('link', { name: /course-a v7/ }).getAttribute('href')).toBe('/repositories/docs/courses/course-a');
    expect(cards[0].querySelector('.course-line')!.textContent).toBe(STATIONS.join(' → '));
    expect(cards[0].textContent).toContain(`239 tickets on it · 18 ${STATIONS[3]} / 24 h`);
    expect(cards[0].textContent).toContain('Intake closed');
    expect(cards[0].textContent).toContain(`${LEGS[0]} · 4 queued, limit 2`);
    expect(cards[0].querySelector('table, button, a')).toBeNull();
    // The refused notice names the version kept; its reason is text.
    expect(cards[0].querySelector('.band')!.textContent).toContain(`version 8, was refused: oneOf is ${HOSTILE}`);
    expect(document.querySelector('img')).toBeNull();
    expect(cards[0].querySelector('.cg-map')).toBeNull();
    // A course whose only file was refused.
    expect(cards[1].textContent).toContain('No file of this workflow was ever accepted.');
    expect(cards[1].textContent).toContain('No version is in force.');
    // The summary read only: no full course read, no ticket page.
    expect(calls.map((c) => c.path).sort()).toEqual(['/v1/repositories/docs/courses', '/v1/repositories/docs/courses/course-a?summary=1', '/v1/repositories/docs/courses/course-b?summary=1']);
  });

  it('S-BTN-457: names both end counts in the card link and renders hostile stage names as text', async () => {
    const names = ['entry', 'step-one', 'step-two', 'step-three', HOSTILE, 'other-end'];
    const c = course({
      summary: true, intake: 'open', counts: { tickets: 1 },
      course: { id: 'course-b', version: 2, min_runner_version: null, file: {
        start: names[0], end: names.slice(-2), stations: Object.fromEntries([...names.slice(-2), ...names.slice(0, 4).reverse()].map(s => [s, {}])),
        legs: Object.fromEntries(names.slice(1).map((s, i) => [`leg-${i}`, { from: names[Math.min(i, 3)], to: s }])),
      } },
      legs: Array.from({ length: 5 }, (_, i) => ({ ...course().legs[0], leg: `leg-${i}` })),
      stations: names.map((station, i) => ({ station, start: i === 0, end: i >= 4, resting: 0, claimed: 0, arrived_today: i })),
    });
    mockFetch({
      '/v1/repositories/docs/courses': { courses: [{ id: 'course-b', version: 2 }] },
      '/v1/repositories/docs/courses/course-b?summary=1': c,
    });
    renderWithShell(<CoursesScreen {...props('repository/courses', { repository: 'docs' })} />, { repos, now: NOW });
    const card = await screen.findByRole('link', { name: /course-b v2 .*1 ticket on it.*5 other-end/ });
    expect(card.querySelector('.course-line')?.textContent).toBe(`entry → … → ${HOSTILE} · 6 stages · 5 steps`);
    expect(card.textContent).toContain(`1 ticket on it · 4 ${HOSTILE} / 24 h · 5 other-end / 24 h`);
    expect(card.querySelector('img')).toBeNull();
  });

  it('says so when the repository has no workflow', async () => {
    mockFetch({ '/v1/repositories/docs/courses': { courses: [] } });
    renderWithShell(<CoursesScreen {...props('repository/courses', { repository: 'docs' })} />, { repos });
    expect(await screen.findByText(/This repository has no workflow/)).toBeDefined();
  });
});

describe('the workflow page (B-223)', () => {
  it('S-BTN-289: promotes the next current check when the largest excess has expired advice', () => {
    const c = course();
    for (const i of [0, 1]) {
      c.legs[i].queue = { over: true, depth: 6 - i, max_queue: 2, intake: 'closed',
        recovery: { notice: null, held: 0, groups: [], stalled: 0,
          investigation: { created: NOW - H, expires: NOW + i * H, hypothesis: 'Check waits', check: `Check ${i}`,
            uncertainty: 'Unconfirmed', sources: ['queue'] } } };
    }
    renderWithShell(<><FactoryHealth repository="docs" course={c} />
      <RecoveryPlan repository="docs" course={c} stale={false} fold /></>, { repos, now: NOW });
    expect(screen.queryByText('Check 0')).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Factory health' })).getByText('Check 1')).toBeDefined();
    expect(screen.getAllByText('Check 1')).toHaveLength(1);
  });

  it('S-BTN-459: distinguishes a stage pause without a queue warning from a warning with open intake', () => {
    const c = course({ entries: [{ leg: LEGS[0], pending: 2, paused: [STATIONS[1]] }] });
    const warning = c.legs[0].queue;
    c.legs[0].queue = { ...warning, depth: 1, over: false };
    Object.assign(c.stations[1], { occupancy: 7, high_watermark: 8, low_watermark: 4, paused: true });
    const plan = () => <RecoveryPlan course={c} repository="docs" stale={false} />;
    const view = renderWithShell(plan(), { repos, now: NOW });
    expect(screen.getByText('3 fewer needed')).toBeDefined();
    expect(screen.getByText(/New admissions paused/)).toBeDefined();
    expect(screen.queryByText(/Queue details unavailable/)).toBeNull();
    c.intake = 'open';
    c.entries![0].paused = [];
    c.stations[1].paused = false;
    c.legs[0].queue = { ...warning, intake: 'open' };
    view.rerender(plan());
    expect(screen.getByText(/Intake open/)).toBeDefined();
    expect(screen.getByText(/Queue warnings are separate/)).toBeDefined();
    expect(screen.queryByText(/direct claim or expedite/)).toBeNull();
  });

  it('S-BTN-289: each queue has its own target; stale data removes the plan and an open workflow needs none', () => {
    const c = course();
    c.legs[1].queue = { depth: 28, max_queue: 15, over: true, intake: 'closed',
      recovery: { notice: null, held: 28, groups: [{ reason: 'owner', count: 28, oldest: NOW }], stalled: 0 } };
    const plan = (stale: boolean) => <RecoveryPlan course={c} repository="docs" stale={stale} />;
    const view = renderWithShell(plan(false), { repos, now: NOW });
    expect(screen.getByText('2 fewer needed')).toBeDefined();
    expect(screen.getByText('13 fewer needed')).toBeDefined();
    expect(screen.getByText('All 28 held')).toBeDefined();
    c.legs[1].queue.recovery!.investigation = { created: NOW - 1000, expires: NOW, hypothesis: 'Expired idea',
      check: 'Check activity', uncertainty: 'Unconfirmed', sources: ['queue'] };
    view.rerender(plan(false));
    expect(screen.queryByText('Expired idea')).toBeNull();
    expect(screen.getByText(/No current model assessment/)).toBeDefined();
    expect(screen.queryByRole('checkbox')).toBeNull();
    view.rerender(plan(true));
    expect(screen.queryByRole('region')).toBeNull();
    c.intake = 'open';
    view.rerender(plan(false));
    expect(screen.queryByText(/offers paused/)).toBeNull();
  });

  it('S-BTN-289: confirms only the selected open decision, separately from the previous step and model suggestion', async () => {
    const routes = screenRoutes('last attempt', '', actionsFor('administrator'));
    const answer = routes['/v1/repositories/docs/courses/course-a'] as CourseAnswer;
    const recovery = answer.legs[0].queue.recovery!;
    recovery.investigation = { hypothesis: HOSTILE, check: 'Check the runner', uncertainty: 'Unknown', sources: ['queue'], created: NOW };
    recovery.stalled = 1;
    recovery.stalled_runs = [{ claim_id: 7, ticket_id: 'docs:T-7', hostname: 'vm-a', leg: 'leg-b' }];
    const path = '/v1/repositories/docs/resolve';
    const { calls } = mockFetch({ ...routes, [`POST ${path}`]: { ok: true } });
    renderApp(PAGES['repository/courses/{course}']);
    const health = within(await screen.findByRole('region', { name: 'Factory health' }));
    expect(health.getByText('Model suggestion · unverified')).toBeDefined();
    expect(health.getByText('Check the runner').closest('details')).toBeNull();
    fireEvent.click(health.getByText(/Why this check/));
    expect(health.getByText(HOSTILE)).toBeDefined();
    expect(health.getByText(/Uncertainty: Unknown/)).toBeDefined();
    expect(health.getByText(/Sources: queue/)).toBeDefined();
    fireEvent.click(await screen.findByText('Recovery controls and supporting evidence'));
    const plan = within(await screen.findByRole('region', { name: 'Intake recovery' }));
    expect(plan.getByText('All 2 held')).toBeDefined();
    expect(plan.getByText(/on vm-a/)).toBeDefined();
    expect(plan.queryByText(HOSTILE)).toBeNull();
    expect(document.querySelector('img')).toBeNull();
    fireEvent.click(plan.getByText(/Reported blocked/, { selector: 'summary' }));
    expect(plan.getByText('leg-a')).toBeDefined();
    expect(plan.getAllByRole('link', { name: 'Review decision' })[0].getAttribute('href')).toBe('/repositories/docs/conditions/4');
    fireEvent.click(plan.getByLabelText('Select docs:HELD'));
    fireEvent.click(plan.getByRole('button', { name: 'Retry 1 selected…' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('docs:HELD')).toBeDefined();
    expect(calls.filter(c => c.method === 'POST')).toHaveLength(0);
    fireEvent.click(dialog.getByRole('button', { name: 'Retry 1 selected' }));
    await screen.findByText(/Retry accepted for docs:HELD/);
    expect(calls.filter(c => c.method === 'POST')).toMatchObject([{ path, body: {
      decision: 'baton.retries', answer: 'retry', confirm: true,
      selection: { course: 'course-a', leg: 'leg-b', notice: 8, reraised: 0, reason: 'non-retryable:blocked',
        tickets: [{ ticket_id: 'docs:HELD', condition_id: 4 }] },
    } }]);
  });

  it('S-BTN-289: puts the ranked remedy first, links the exact decision and investigates without selecting a retry', async () => {
    const routes = screenRoutes('last attempt', '', actionsFor('administrator'));
    const answer = routes['/v1/repositories/docs/courses/course-a'] as CourseAnswer;
    const r = answer.legs[0].queue.recovery!;
    const common = { count: 1, decisions: 1, other_leg: true, runners: 1, changed: 0, reheld: 0, matches: 0, reports: 0 };
    r.findings = [{ ...common, remedy: 'inspect' }, { ...common, remedy: 'conflict' }];
    r.groups[0].examples!.forEach((item, index) => { item.finding = index; });
    r.investigation = { hypothesis: 'Check the first group', check: 'Check', sources: ['queue'], created: NOW,
      priority: [1], trigger: 'pattern', uncertainty: 'Unconfirmed' };
    const path = '/v1/ui/repositories/docs/courses/course-a/investigate';
    const { calls } = mockFetch({ ...routes, [`POST ${path}`]: { created: NOW } });
    renderApp(PAGES['repository/courses/{course}']);
    const plan = within(await screen.findByRole('region', { name: 'Intake recovery' }));
    expect(plan.getAllByRole('heading', { level: 4 })[0].textContent).toContain('Resolve branch conflicts');
    expect(plan.getAllByRole('link', { name: 'Review first decision' })[0].getAttribute('href')).toBe('/repositories/docs/conditions/5');
    fireEvent.change(plan.getByLabelText('Investigation focus'), { target: { value: 'runner' } });
    fireEvent.click(plan.getByRole('button', { name: 'Reinvestigate' }));
    await screen.findByText(/Investigation completed/);
    expect(calls.filter(c => c.method === 'POST')).toMatchObject([{ path, body: { leg: 'leg-b', notice: 8, reraised: 0, focus: 'runner' } }]);
    expect(document.querySelector('.recovery input[type=checkbox]:checked')).toBeNull();
  });

  it('S-BTN-289: shows the manual call requirement and the exact cooldown without retrying', async () => {
    const routes = screenRoutes('last attempt', '', actionsFor('administrator'));
    const answer = routes['/v1/repositories/docs/courses/course-a'] as CourseAnswer;
    const r = answer.legs[0].queue.recovery!;
    r.findings = [{ count: 2, decisions: 2, other_leg: true, runners: 1, changed: 0, reheld: 0, matches: 0, reports: 0, remedy: 'inspect' }];
    r.investigation = null;
    const path = '/v1/ui/repositories/docs/courses/course-a/investigate';
    const { calls, routes: replies } = mockFetch({ ...routes, [`POST ${path}`]: { created: NOW } });
    renderApp(PAGES['repository/courses/{course}']);
    const plan = within(await screen.findByRole('region', { name: 'Intake recovery' }));
    expect(plan.getByText('Requires budget for two model calls.')).toBeTruthy();
    fireEvent.click(plan.getByRole('button', { name: 'Investigate now' }));
    await plan.findByText(/Investigation completed/);
    replies[`POST ${path}`] = () => refuse('rate-limited', 'Try again in 17 seconds.', 429);
    fireEvent.click(plan.getByRole('button', { name: 'Investigate now' }));
    expect((await plan.findByRole('alert')).textContent).toContain('Try again in 17 seconds.');
    expect(plan.queryByText(/Investigation completed/)).toBeNull();
    expect(calls.filter(c => c.method === 'POST')).toHaveLength(2);
    expect(document.querySelector('.recovery input[type=checkbox]:checked')).toBeNull();
  });

  const PAGE1 = [ticket('T-1', 0), ticket('T-2', 0, { blocks: [{ leg: '', kind: 'ticket', ref: 'docs:T-1', since: NOW, until: null }] }),
    ticket('T-7', 1, { claim_legs: [{ claim_id: 31, leg: LEGS[1], run_id: 'r_0002', from: STATIONS[1], reached: null, started_at: NOW - H, outcome: 'running' }], path: [{ leg: LEGS[0], reached: STATIONS[1] }] })];
  const PAGE2 = [ticket('T-8', 1, { handoff: HOSTILE, title: HOSTILE, path: [{ leg: LEGS[0], reached: STATIONS[1] }], waits_for: { leg: LEGS[1], on: 'ci', since: NOW }, parent: 'T-1', children: ['docs:T-9'], next_leg: LEGS[1], source: 'course' })];
  const base = '/v1/repositories/docs/courses/course-a';

  it('S-BTN-289: leads with the bottleneck, separates compatibility from capacity and keeps outcomes inspectable', async () => {
    const session = { version: 7, busy_elsewhere: false, full: false, key_full: false };
    const c = course({ metrics: {
      capacity: { live: 2, sampled: 2, groups: [{ leg: LEGS[0], tickets: ['docs:T-1', 'docs:T-2'], sessions: [
        { ...session, runner_id: 1, code: 'max-claims', full: true },
        { ...session, runner_id: 2, code: 'missing-protocol', missing: ['runner:check'] },
      ] }] },
      flows: [{ leg: LEGS[0], points: [{ hour: NOW, depth: 4, arrivals: null, returns: null, departures: null, finished: 1, moved: 0 }], routes: [{ leg: LEGS[2], runs: 1 }], estimate_ms: null }],
      decisions: [], decision_count: 0, question_count: 1, questions: [{ ticket_id: 'docs:T-9', leg: LEGS[1], severity: 'high' }],
      stalled: 0, truncated: false, interventions: [{ at: NOW - H, answer: 'retry', comparison: { before: 0, after: 0, duration: H },
        tickets: [{ ticket_id: 'docs:T-1', leg: LEGS[0], state: 'ready', claimed: true, started: false, moved: false, held_again: false, reconciled: false }] }],
    } });
    mockFetch({ [base]: c });
    goTo('/repositories/docs/courses/course-a');
    renderWithShell(<CoursePage {...props('repository/courses/{course}', { repository: 'docs', course: 'course-a' })} />, { repos, now: NOW });
    const summary = await screen.findByRole('region', { name: 'Factory health' });
    expect(summary.textContent).toContain('2 fewer needed');
    expect(summary.textContent).toContain('No reliable reopening estimate');
    expect(summary.textContent).toContain('1 compatible at capacity · 1 missing protocol');
    expect(summary.textContent).toContain('Check when compatible sessions will free up');
    expect(screen.getByText('Workflow map and configuration').parentElement?.hasAttribute('open')).toBe(false);
    fireEvent.click(screen.getByText('Inspect capacity and affected tickets'));
    fireEvent.click(within(summary).getByText(/2 tickets · 1 compatible/));
    expect(within(summary).getByText('runner:check')).toBeDefined();
    expect(screen.getByRole('region', { name: 'Queue throughput' }).textContent).toContain('0 changed stage');
    fireEvent.click(screen.getByText(/Hourly figures/));
    const hourly = screen.getByRole('table', { name: 'Queue changes by hour' });
    expect(within(hourly).getAllByRole('columnheader').map(h => h.textContent))
      .toEqual(['Hour', 'Entered', 'Left queue', 'Step finished', 'Changed stage', 'Returns', 'Depth']);
    expect(within(hourly).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['—', '—', '1', '0', '—', '4']);
    expect(screen.getByText(/Top next steps/).textContent).toContain('1 to ' + LEGS[2]);
    const attention = screen.getByRole('region', { name: 'Operator attention' });
    expect(attention.textContent).toContain('Waiting for a person · 1');
    expect(attention.textContent).toContain('1 claimed · 0 started');
    fireEvent.click(within(attention).getByText('Ticket outcomes'));
    expect(within(attention).getByText('docs:T-1').closest('a')?.getAttribute('href')).toBe('/repositories/docs/tickets/T-1');
    expect(screen.getByRole('table', { name: 'Active step executions' }).textContent).toContain('(n=4)');
  });

  it('S-BTN-289: distinguishes paused sessions from claims that can finish', async () => {
    const c = course({ metrics: {
      capacity: { live: 1, sampled: 1, groups: [{ leg: LEGS[0], tickets: ['docs:T-1'], sessions: [
        { runner_id: 1, code: 'paused', full: false, version: 7, busy_elsewhere: false, key_full: false },
      ] }] },
      flows: [], decisions: [], decision_count: 0, question_count: 0, questions: [],
      stalled: 0, truncated: false, interventions: [],
    } });
    mockFetch({ [base]: c });
    goTo('/repositories/docs/courses/course-a');
    renderWithShell(<CoursePage {...props('repository/courses/{course}', { repository: 'docs', course: 'course-a' })} />, { repos, now: NOW });
    const summary = await screen.findByRole('region', { name: 'Factory health' });
    expect(summary.textContent).toContain('Check why compatible runner sessions are paused');
    expect(summary.textContent).not.toContain('will free up');
  });

  it('S-BTN-457: names paused entries, links the deadlock and shows the release threshold and slots', async () => {
    const c = course({ entries: [{ leg: LEGS[0], pending: 4, paused: [STATIONS[1]] }],
      deadlocks: [{ tickets: ['docs:T-7'], stations: [STATIONS[1]], recovery: null }] });
    Object.assign(c.stations[1], { occupancy: 4, high_watermark: 5, low_watermark: 2, paused: true });
    Object.assign(c.legs[0], { slots_held: 1, max_concurrency: 2 });
    mockFetch({ [base]: c });
    goTo('/repositories/docs/courses/course-a');
    renderWithShell(<CoursePage {...props('repository/courses/{course}', { repository: 'docs', course: 'course-a' })} />, { repos, now: NOW });
    const summary = await screen.findByRole('region', { name: 'Factory health' });
    expect(summary.textContent).toContain('Stage limits govern new admissions');
    expect(summary.textContent).not.toContain('reopening estimate');
    fireEvent.click(await screen.findByText('Recovery controls and supporting evidence'));
    fireEvent.click(screen.getByText('Workflow map and configuration'));
    const warning = await screen.findByText(/owner action needed/);
    expect(within(warning).getByRole('link').getAttribute('href')).toBe('/repositories/docs/tickets/T-7');
    expect(screen.getByText(/4 pending · paused by/).textContent).toContain(`paused by ${STATIONS[1]}`);
    expect(screen.getByText(/1\/2 slots held/)).toBeDefined();
    fireEvent.click(document.querySelectorAll('.cg-node')[1]);
    expect(screen.getByText(/4 admitted · pause at/).textContent).toContain('resume at 2');
  });

  it('S-BTN-457: restores rework focus, shows the real destination and clears a second pick or Show all', async () => {
    mockFetch({ [base]: course() });
    goTo(`/repositories/docs/courses/course-a?focus=leg%3A${LEGS[2]}`);
    renderWithShell(<CoursePage {...props('repository/courses/{course}', { repository: 'docs', course: 'course-a' })} />, { repos, now: NOW });
    const aside = await screen.findByRole('complementary', { name: 'Map details' });
    expect(aside.textContent).toContain(`Possible destinations: ${STATIONS[1]}`);
    const tag = document.querySelector(`.cg-rework[data-leg="${LEGS[2]}"]`)!;
    expect(tag.getAttribute('aria-pressed')).toBe('true');
    expect(tag.getAttribute('aria-label')).toContain(`rework sends the ticket to ${STATIONS[1]}`);
    fireEvent.click(tag);
    expect(location.search).toBe('');
    expect(tag.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(tag);
    fireEvent.click(within(aside).getByRole('button', { name: 'Show all' }));
    expect(location.search).toBe('');
    expect(document.querySelector('[data-faded="true"]')).toBeNull();
  });

  it('S-BTN-289: distinguishes unfinished waits, hours, sample size and execution by route', async () => {
    const empty = { ready: 0, blocked: 0, held: 0, person: 0, waiting: 0, backing_off: 0 };
    mockFetch({ [base]: course({ station_waits: { observed_since: NOW - 2 * H, deliveries: 3, routes: [{
      station: HOSTILE, leg: 'review', arrivals: 6, departures: 2, queued: { ...empty, ready: 3, held: 1 },
      ticket_ms: { ...empty, ready: 4 * H, held: H }, ready_halves_ms: [H, 3 * H], oldest_ms: 2 * H, peak_age_ms: 3 * H,
      completed_waits: 2, median_ms: H / 2, p90_ms: H, starts: 2, repeat_starts: 1, abandoned: 1, running: 1, run_ms: H,
    }] } }) });
    goTo('/repositories/docs/courses/course-a');
    renderWithShell(<CoursePage {...props('repository/courses/{course}', { repository: 'docs', course: 'course-a' })} />, { repos, now: NOW });
    fireEvent.click(await screen.findByText(/Stage waits and execution · 3 tickets finished/));
    expect(screen.getByText(/Ready means the next step is ready and unblocked/)).toBeTruthy();
    const table = screen.getByRole('table', { name: 'Queue pressure by stage and next step' });
    expect(within(table).getByRole('columnheader', { name: 'Stage → next step' })).toBeTruthy();
    expect(table.querySelector('img')).toBeNull();
    expect([...within(table).getAllByRole('row')[1].children].map(c => c.textContent)).toEqual([
      `${HOSTILE} → review`, '4.0', '1.0 → 3.0', '1.0 held', '6 / 2', '4 · 2 h / 3 h', '30 min / 1 h (n 2)', '1 h',
      '2 started · 1 repeated · 1 abandoned · 1 running',
    ]);
  });

  it('opens an edge’s panel of runs and a stage’s panel of resting tickets, and loads the tickets by cursor', async () => {
    const { calls } = mockFetch({
      [base]: course({ tickets: PAGE1, next_cursor: 'cur-2' }),
      [`${base}?cursor=cur-2`]: course({ tickets: PAGE2 }),
    });
    goTo('/repositories/docs/courses/course-a');
    renderWithShell(<CoursePage {...props('repository/courses/{course}', { repository: 'docs', course: 'course-a' })} />, { repos, now: NOW });
    await screen.findByRole('heading', { level: 1, name: 'Workflow course-a' });
    fireEvent.click(screen.getByText('Workflow map and configuration'));
    fireEvent.click(screen.getByText(/Ticket history and paths/));
    fireEvent.click(screen.getByText(/Statistics, overrides/));
    expect(document.querySelector('.cg-map')).not.toBeNull();
    const rows = within(screen.getByRole('table', { name: 'The workflow’s steps' })).getAllByRole('row');
    expect([...rows[0].querySelectorAll('th')].map((h) => h.textContent)).toEqual(['Step', 'From → to', 'State', 'Queue', 'Requires', 'Outputs', 'Timeout', 'Max runs', 'p50 wait', 'p50 run', 'Runs', 'Fail rate']);
    expect([...rows[1].children].map((c) => c.textContent)).toEqual([LEGS[0], `${STATIONS[0]} → ${STATIONS[1]}`, '○ 3 ready', '4 of 2 ▲ intake closed', 'cap-make', 'out-result', '1.5 h', '3', '1.5 h', '12 min', '10', '20 %']);
    expect([...rows[2].children].map((c) => c.textContent).slice(2, 4)).toEqual(['▲ 3 blocked · 1 running · 1 ready', '0']);
    expect(rows[2].children[9].textContent).toBe('1 d');

    // The blocked edge: its panel.
    const edge = document.querySelector(`.cg-chip[data-leg="${LEGS[1]}"]`)!;
    fireEvent.click(edge);
    const panel = screen.getByRole('region', { name: 'The chosen step' });
    expect(edge.getAttribute('aria-pressed')).toBe('true');
    expect(new URLSearchParams(location.search).get('focus')).toBe(`leg:${LEGS[1]}`);
    expect(document.querySelectorAll('.cg-node[data-faded="true"]')).toHaveLength(2);
    expect(screen.getByRole('complementary', { name: 'Map details' }).textContent).toContain('Forward step');
    expect(panel.textContent).toContain('kindperson');
    const blocked = within(panel).getByRole('table', { name: 'Blocked tickets of the step, by kind and when found' });
    expect(within(blocked).getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual(['▲ capabilityduring a run2docs:T-7, docs:T-8', '▲ ticketbefore a start1docs:T-9']);
    const runs = within(panel).getByRole('table', { name: 'The step’s runs in the window' });
    const run = within(runs).getAllByRole('row')[1];
    expect(run.textContent).toContain('2 · r_0002');
    // The runner links its page; the log directory is text beside the CLI line (R-BTN-128).
    expect(within(run).getByRole('link', { name: 'host-a / s-4' }).getAttribute('href')).toBe('/repositories/docs/runners/4');
    expect(run.textContent).toContain('/var/log/baton/r_0002');
    expect(run.textContent).toContain('/var/log/baton/r_0002');
    expect(run.textContent).not.toContain('baton step log');
    expect(run.textContent).toContain('example-org/sessions:a/b.jsonl');
    // An unlisted session host is drawn as a neutral label, not an address or a link.
    expect(run.textContent).not.toContain('https://evil.example/s/9');
    expect(within(run).queryByRole('link', { name: /Open step page/ })).toBeNull();
    expect(document.querySelector('a[href^="https://evil"]')).toBeNull();

    // A station: its resting tickets, linking their pages (the claimed one is not resting).
    fireEvent.click(document.querySelector(`.cg-node[data-station="${STATIONS[0]}"]`)!);
    const station = screen.getByRole('region', { name: 'The chosen stage' });
    expect(within(station).getAllByRole('link').map((l) => [l.textContent, l.getAttribute('href')])).toEqual([['docs:T-1', '/repositories/docs/tickets/T-1'], ['docs:T-2', '/repositories/docs/tickets/T-2']]);
    expect(station.textContent).toContain('Showing 2 of 235');
    fireEvent.click(document.querySelector(`.cg-node[data-station="${STATIONS[1]}"]`)!);
    expect(screen.getByRole('region', { name: 'The chosen stage' }).textContent).toContain('Its resting tickets are on a page not loaded yet.');

    // The tickets table, then a second page by cursor.
    const table = screen.getByRole('table', { name: 'The tickets on the workflow' });
    expect(within(table).getAllByRole('row').length).toBe(1 + 3);
    expect(within(table).getAllByRole('row')[3].textContent).toContain(`${LEGS[0]} → ${STATIONS[1]}`);
    expect(within(table).getAllByRole('row')[3].textContent).toContain(`${LEGS[1]} (running)`);
    expect(screen.getByText('3 of 239 loaded')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    await screen.findByText('4 of 239 loaded');
    expect(calls.map((c) => c.path)).toContain(`${base}?cursor=cur-2`);
    const last = within(table).getAllByRole('row')[4];
    // A hostile hand-off pointer and title are text; parent and children link their pages.
    expect(last.textContent).toContain(HOSTILE);
    expect(document.querySelector('img')).toBeNull();
    expect(last.textContent).toContain(`${LEGS[1]}: ci`);
    expect(last.textContent).toContain(`${LEGS[1]} (course)`);
    expect(within(last).getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual(['/repositories/docs/tickets/T-8', '/repositories/docs/tickets/T-1', '/repositories/docs/tickets/T-9']);
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
    // The station panel now holds the second page's resting ticket too.
    expect(screen.getByRole('region', { name: 'The chosen stage' }).textContent).toContain('docs:T-8');

    // Off-graph rows and the stats tables, as the read gives them.
    expect(screen.getByRole('heading', { name: 'Off-graph transitions' }).closest('section')!.textContent).toContain('docs:T-5');
    const waits = screen.getByRole('table', { name: 'Each step’s wait and run times in the window' });
    expect(within(waits).getAllByRole('row')[1].textContent).toBe(`${LEGS[0]}10821.5 h (max 2.5 h, n 10)12 min (max 13 min, n 8)3 (oldest 2 h)`);
    const ends = screen.getByRole('table', { name: 'Claims ended in the window, by reason and detail' });
    expect(within(ends).getAllByRole('row')[1].textContent).toBe(`released:cannot-finish:spec${HOSTILE}2`);
    expect(screen.getByRole('table', { name: 'Suspensions in the window, by stage' }).textContent).toContain(`${STATIONS[2]}ci1`);
    expect(document.body.textContent).toContain('Advice overridden: 1 — docs:T-3');
  });

  it('?since= round-trips, and an unknown workflow is “No such workflow”', async () => {
    const { calls } = mockFetch({
      [`${base}?since=3d`]: course({ tickets: [], window: { since: NOW - 3 * 24 * H, until: NOW } }),
      [`${base}?since=7d`]: course({ tickets: [] }),
      '/v1/repositories/docs/courses/nope': () => refuse('not-found'),
    });
    goTo('/repositories/docs/courses/course-a?since=3d');
    const first = renderWithShell(<CoursePage {...props('repository/courses/{course}', { repository: 'docs', course: 'course-a' })} />, { repos, now: NOW });
    await screen.findByText(/window 3 d/);
    const picker = screen.getByRole('navigation', { name: 'Window' });
    expect(within(picker).getByText('3 d').getAttribute('aria-current')).toBe('true');
    fireEvent.click(within(picker).getByText('7 d'));
    await screen.findByText(/window 7 d/);
    expect(window.location.search).toBe('?since=7d');
    expect(calls.map((c) => c.path)).toEqual([`${base}?since=3d`, `${base}?since=7d`]);
    first.unmount();
    renderWithShell(<CoursePage {...props('repository/courses/{course}', { repository: 'docs', course: 'nope' })} />, { repos });
    expect(await screen.findByRole('heading', { name: 'No such workflow' })).toBeDefined();
  });
});

describe('course-agnostic (B-212 item 4, B-223 item 3)', () => {
  it('no stage, step or workflow name of a workflow is a word of the screens’ source', () => {
    const root = resolve(import.meta.dirname, '../../src/dashboard');
    const files = ['courseMapLayout', 'courseParts', 'timeline'].map((f) => join(root, 'lib', `${f}.ts`)).concat(
      ['courses', 'runners'].flatMap((d) => readdirSync(join(root, 'screens', d)).map((f) => join(root, 'screens', d, f))));
    expect(files.length).toBeGreaterThan(8);
    // The fixture's own names, and the names of the courses this repository ships and tests with.
    const shipped = JSON.parse(readFileSync(resolve(import.meta.dirname, '../fixtures/courses/roadmap-pr/course.json'), 'utf8')) as { stations: Record<string, unknown>; legs: Record<string, unknown> };
    const words = [...STATIONS, ...LEGS, 'course-a', 'roadmap-pr', ...Object.keys(shipped.stations), ...Object.keys(shipped.legs),
      ...Object.keys(rankedCourse.stations), ...Object.keys(rankedCourse.legs)]
      // Baton's own words for a leg's state and a claim's end are not a course's.
      .filter((w) => !['fix'].includes(w));
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const w of words) expect([file.slice(root.length + 1), w, new RegExp(`(^|[^A-Za-z-])${w}([^A-Za-z-]|$)`).test(text)]).toEqual([file.slice(root.length + 1), w, false]);
    }
  });
});

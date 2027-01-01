/// <reference path="../src/modules.d.ts" />
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { HELP_TOPICS, main, plan } from '../cli/baton.mjs';
import { actionsFor, matchAction } from '../src/core/actions';
import { NAV_LABEL } from '../src/dashboard/app/nav';
import * as gitClient from '../src/defaults/git.mjs';
import { initMain, showCourseMain } from '../src/defaults/init';
import { requestMain } from '../src/defaults/request';
import { parseSyncArgs } from '../src/defaults/sync';
import { parseRunArgs } from '../src/runner/main';
import { parseReplayArgs } from '../src/runner/replay';
import { sessionMain } from '../src/session/main';
import * as transport from '../src/client/send.mjs';
import { definitionOf, vocabulary } from '../src/shared/publicVocabulary.mjs';
import * as bundle from './bundle.mjs';
import { checkVocabularyDocs } from './public-vocabulary.mjs';

// Independent examples for the positions that must migrate together. Check each
// term, even when two terms use the same command (course/leg, condition/restart).
const inputs = {
  course: ['course test', 'test-course', 'repo init --course', 'request TEXT --course',
    'owner bar REPO --course', 'owner settings REPO --required-bar LEG --course',
    ...['run', 'runner start'].flatMap(cmd => ['--course', '--course-commit', '--follow-course-branch'].map(flag => `${cmd} ${flag}`))],
  station: ['--station STATION', '--eject stations'],
  leg: ['leg why', 'leg stop', 'leg replay', 'leg raise', 'leg status', 'leg output',
    'leg release', 'session claim TICKET --leg', 'owner bar REPO --course COURSE --tag TAG --applies claim+advance --reason TEXT --legs',
    'owner settings REPO --required-bar', 'run --course COURSE --legs LEGS --max-legs', 'runner start --course COURSE --legs LEGS --max-legs'],
  run_id: ['--run N', '--run-id ID'],
  claim: ['admin claim confirm', 'admin claim release', 'admin claim reap', 'admin claim fence-clear',
    'owner grant REPO --key FILE --max-claims', 'admin grant REPO --key FILE --max-claims'],
  holder: ['--stop-holder', '--release-holders'],
  'session.claim': ['session claim', 'session release'],
  'runner.status-request': ['runner status ID'],
  'runner.wind-down': ['runner wind-down ID'],
  'repo.board': ['board REPO'],
  'tickets and stations': ['course test ROOT COURSE --board FILE', 'test-course ROOT COURSE --board FILE'],
  condition: ['--condition ID'],
  restart: ['ticket resolve TICKET RESTART'],
  lease: ['--lease SECONDS'],
  ticket: ['ticket show TICKET', 'ticket history TICKET'],
  runner: ['runner status ID', 'runner wind-down ID'],
  sync: ['repo sync'], 'repo.resync': ['repo resync REPO'], sync_key: ['repo sync --sync-key FILE'],
  held_snapshots: ['admin repo accept-post'], 'repo.cutover': ['admin repo cutover'],
  grant: ['owner grants', 'admin grant', 'owner grant'], grantsView: ['owner grants'],
  owner: ['owner grants'], runner_key: ['owner grant', 'admin grant'], dependency_consents: ['owner grants'],
  policy: ['owner policy show'], floor: ['floor add', 'floor remove', 'floor legacy-remove'],
  guarantee: ['floor add', 'floor remove'], bar: ['owner bar REPO', 'owner bar lift'], required_bars: ['--required-bar'],
  pusher: ['--pushers'], 'admin.repo.list': ['admin repos'], resource: ['admin resource add'],
  instance: ['admin instance add'], probe: ['admin probe add'], capability: ['--capabilities'],
  reading: ['admin resource set INSTANCE --available', 'admin resource set INSTANCE --unavailable'],
  capacity: ['admin capacity list', 'admin capacity set'], 'admin.settings.show': ['admin settings set'],
  stateView: ['admin state'], freeze: ['admin freeze', 'admin unfreeze'], seal: ['admin seal'],
};

// A longer example can contain the entire shorter one and do the opposite.
// Check complete forms independently of the shared flag and operand inventory.
const exactInputs = {
  course: ['course show COURSE', 'course show COURSE LEG'],
  expedite: ['ticket expedite TICKET', 'ticket expedite TICKET --clear'],
  hold: ['ticket hold TICKET', 'ticket hold TICKET --stop-holder', 'ticket hold TICKET --stop-holder --yes',
    'ticket unhold TICKET', 'owner settings REPO --exhausted-retry-s DURATION'],
  backoff: ['owner settings REPO --retry-first-s FIRST --retry-factor FACTOR --retry-cap-s CAP --max-failed N',
    'owner settings REPO --retry default'],
  station: ['leg done --reached STATION --next LEG', 'leg suspend --reached STATION --next LEG'],
  leg: ['course show COURSE LEG', 'repo init --override LEG', 'repo init --instructions LEG',
    'leg done --reached STATION', 'leg done --reached STATION --next LEG',
    'leg suspend --reached STATION', 'leg suspend --reached STATION --next LEG'],
};

function checkInputs(rows, topics) {
  const advertised = new Set();
  for (const [core, positions] of Object.entries(inputs)) {
    const row = rows.find(row => row.core.includes(core));
    for (const position of positions) {
      if (!row?.syntax.some(usage => ` ${usage} `.includes(` ${position} `))) throw new Error(`missing ${core}: ${position}`);
    }
  }
  for (const [core, examples] of Object.entries(exactInputs)) {
    const row = rows.find(row => row.core.includes(core));
    for (const usage of examples) {
      if (!row?.syntax.includes(usage)) throw new Error(`missing ${core}: ${usage}`);
    }
  }
  for (const row of rows) {
    if (!row.meaning || !row.core.length || Boolean(row.syntax.length) === Boolean(row.displayOnly)) throw new Error(row.term);
    for (const usage of row.syntax) {
      const [noun, verb] = usage.split(' ');
      const topic = topics[noun];
      const matches = (topic ?? '').split(' | ').filter(line => {
        const base = line.replace(/\s*\[[^\[\]]+\]/g, '').trim();
        return line && `${usage} `.startsWith(`${noun}${base ? ` ${base}` : ''} `);
      });
      if (!matches.length) {
        throw new Error(`help missing ${noun} ${verb}`);
      }
      for (const line of matches) {
        // A short help entry may just list a verb. If it advertises optional
        // arguments, test those exact arguments rather than only testing the prefix.
        if (line.includes('[')) advertised.add(`${noun} ${line.replace(/[\[\]]/g, '')}`);
      }
    }
  }
  return advertised;
}

// Bind API examples to the existing registry where available. Older commands without
// registry entries are checked against the route emitted by the shipped plan function.
const actions = {
  'repo resolve': 'owner.resolve-all', 'leg why': 'leg.why', 'leg stop': 'leg.stop',
  'admin claim confirm': 'claim.confirm', 'admin claim release': 'claim.release',
  'admin claim reap': 'claim.force-reap', 'admin claim fence-clear': 'claim.fence-clear',
  'ticket hold': 'ticket.hold', 'ticket unhold': 'ticket.unhold', 'ticket expedite': 'ticket.expedite', 'ticket resolve': 'ticket.resolve',
  'ticket show': 'ticket.show', 'ticket history': 'ticket.history', 'runner status': 'runner.status-request',
  'runner wind-down': 'runner.wind-down', board: 'repo.board', 'repo resync': 'repo.resync',
  'admin repo accept-post': 'repo.accept-post', 'admin repo cutover': 'repo.cutover',
  'owner grants': 'owner.grant.list', 'admin repos': 'admin.repo.list', 'admin capacity list': 'admin.capacity.list',
  'admin freeze': 'admin.freeze',
};
const routes = {
  'admin state': '/v1/admin/state',
  'admin resource set': '/v1/admin/readings',
  'owner settings': '/v1/owner/docs/settings', 'owner bar': '/v1/owner/docs/bars',
  'owner bar lift': '/v1/owner/docs/bars/7/lift', 'owner grant': '/v1/owner/docs/grants',
  'admin grant': '/v1/admin/grants', 'admin resource add': '/v1/admin/resources',
  'admin instance add': '/v1/admin/instances', 'admin probe add': '/v1/admin/probes',
  'admin capacity set': '/v1/admin/capacities', 'admin settings set': '/v1/admin/settings',
  'admin unfreeze': '/v1/admin/unfreeze', 'admin seal': '/v1/admin/seal',
};
const values = {
  REPO: 'docs', TICKET: 'docs:T-1', ID: '7', N: '2', NAME: 'test', RESTART: 'park',
  COURSE: 'create-pr', LEG: 'review', LEGS: 'review,fix', STATION: 'filed', TAG: 'family:x',
  PREFIX: 'family:', SECONDS: '900', SHA: 'a'.repeat(40), JSON: '{}', TYPE: 'ask.owner', LIST: 'agent-venue',
  FIRST: '60', FACTOR: '5', CAP: '300', DURATION: '2h',
};
const example = usage => usage.split(' ').map(word => values[word] ?? word);
const cli = (...args) => spawnSync(process.execPath, ['cli/baton.mjs', ...args], {
  encoding: 'utf8', env: { PATH: process.env.PATH, BATON_HOME: '/nonexistent', BATON_URL: 'invalid' },
});

async function checkCourse(argv, usage) {
  const root = mkdtempSync(join(tmpdir(), 'vocabulary-course-'));
  try {
    const dir = join(root, '.baton/courses/create-pr');
    mkdirSync(join(dir, 'legs'), { recursive: true });
    writeFileSync(join(root, '.baton/baton.json'), JSON.stringify({ courses: [{ id: 'create-pr' }] }));
    writeFileSync(join(dir, 'course.json'), '{}');
    writeFileSync(join(dir, 'legs/review.md'), 'Review fixture');
    const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test',
      '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: root });
    git('init', '-q');
    git('add', '-f', '.baton');
    git('commit', '-qm', 'Course fixture');
    if (argv[1] !== 'show') {
      git('update-ref', 'refs/remotes/origin/main', 'HEAD');
      // Stop where the CLI hands the parsed checkout and flags to the test kit.
      const stop = new Error('fixture checkout');
      const checkCheckout = vi.fn().mockRejectedValue(stop);
      const kit = vi.spyOn(bundle, 'bundleLocal').mockResolvedValue({ checkCheckout });
      try {
        await main(argv.map(arg => arg === 'ROOT' ? root : arg)).catch(error => {
          if (error !== stop) throw error;
        });
        expect(checkCheckout).toHaveBeenCalledWith(root, values.COURSE, {
          base: argv.includes('--base') ? 'REF' : 'origin/main',
          board: argv.includes('--board') ? 'FILE' : null,
        });
      } finally { kit.mockRestore(); }
      return;
    }
    const log = vi.fn();
    expect(await showCourseMain(argv.slice(2), root, log), usage).toBe(0);
    expect(log).toHaveBeenCalledWith('--- legs/review.md ---\nReview fixture');
    if (argv.length === 3) expect(log).toHaveBeenCalledWith('--- course.json ---\n{}');
    else expect(log).toHaveBeenCalledTimes(1);
  } finally { rmSync(root, { force: true, recursive: true }); }
}

async function checkInit(argv, usage) {
  const root = mkdtempSync(join(tmpdir(), 'vocabulary-init-'));
  try {
    expect(await initMain(argv, { root, log: vi.fn() }), usage).toBe(0);
    const dir = join(root, '.baton/courses/create-pr');
    if (argv.includes('--eject')) {
      expect(readFileSync(join(dir, 'sync.mjs'), 'utf8')).not.toBe('');
      return;
    }
    const settings = JSON.parse(readFileSync(join(root, '.baton/baton.json'), 'utf8'));
    expect(settings.default_course).toBe(values.COURSE);
    if (argv.includes('--override')) expect(readFileSync(join(dir, 'legs/review.run.mjs'), 'utf8')).not.toBe('');
    if (argv.includes('--instructions')) expect(readFileSync(join(dir, 'legs/review.md'), 'utf8')).not.toBe('');
  } finally { rmSync(root, { force: true, recursive: true }); }
}

async function checkSessionClaim(argv) {
  const cwd = mkdtempSync(join(tmpdir(), 'vocabulary-session-'));
  const send = vi.spyOn(transport, 'send').mockResolvedValue({ status: 403, json: { code: 'fixture' } });
  try {
    execFileSync('git', ['init', '-q', cwd]);
    const env = { BATON_KEY_FILE: 'fixture', BATON_URL: 'https://fixture.invalid' };
    expect(await sessionMain(argv, { cwd, env, err: vi.fn() })).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1]).toMatchObject({
      method: 'POST', path: '/v1/session/claims',
      body: {
        ticket_id: values.TICKET,
        ...(argv.includes('--leg') ? { leg: values.LEG } : {}),
        ...(argv.includes('--lease') ? { lease_timeout_s: Number(values.SECONDS) } : {}),
      },
    });
  } finally { send.mockRestore(); rmSync(cwd, { force: true, recursive: true }); }
}

async function checkParser(usage) {
  const argv = example(usage);
  const command = usage.split(/ (?:[A-Z]|--)/)[0].replace(/ retry$/, '');
  if (command === 'run' || command === 'runner start') {
    const run = parseRunArgs(argv.slice(command.split(' ').length), {});
    if (argv.includes('--course')) expect(run).toMatchObject({ course: 'create-pr', bounds: { legs: ['review', 'fix'], maxLegs: 2 } });
    if (argv.includes('--course-commit')) expect(run.courseCommit).toBe(values.SHA);
    if (argv.includes('--follow-course-branch')) expect(run.followCourseBranch).toBe(true);
  } else if (command === 'leg replay') {
    const replay = parseReplayArgs([...argv.slice(2), '-i', 'fixture'], {});
    expect(replay).toMatchObject({ leg: 'review', ...(argv.includes('--run') ? { run: 2 } : { runId: '7' }) });
  } else if (command === 'repo sync') {
    expect(parseSyncArgs(argv.slice(2), {})).toBeDefined();
  } else if (['course show', 'course test', 'test-course'].includes(command)) {
    await checkCourse(argv, usage);
  } else if (command === 'repo init') {
    await checkInit(argv.slice(2), usage);
  } else if (command === 'request') {
    // --repo can override the fixture root. Stop at the first Git lookup even
    // for a real path, before allocation, fetch or any write to a checkout.
    const root = mkdtempSync(join(tmpdir(), 'vocabulary-request-'));
    const lookup = vi.spyOn(gitClient, 'gitText').mockImplementation(() => { throw new Error('fixture checkout'); });
    try {
      await expect(requestMain(argv.slice(1), { root, env: {}, offline: true }), usage).rejects.toThrow('fixture checkout');
      expect(lookup, 'request must stay in the fixture checkout').toHaveBeenCalledWith(root, 'rev-parse', '--show-toplevel');
    } finally { lookup.mockRestore(); rmSync(root, { force: true, recursive: true }); }
  } else if (command === 'session claim') {
    await checkSessionClaim(argv.slice(1));
  } else if (command.startsWith('owner policy ')) {
    const send = vi.spyOn(transport, 'send').mockRejectedValue(new Error('fixture request'));
    try {
      const yes = command.endsWith('legacy-remove') ? ['--yes'] : [];
      await expect(main([...argv, ...yes, '--dev', '-i', 'fixture'])).rejects.toThrow('fixture request');
      expect(send.mock.calls[0][1].path).toBe(yes.length ? '/v1/owner/docs/policy/floors' : '/v1/repositories/docs/policy');
    } finally { send.mockRestore(); }
  } else if (command === 'session release') {
    const cwd = mkdtempSync(join(tmpdir(), 'empty-session-'));
    try {
      execFileSync('git', ['init', '-q', cwd]);
      const err = vi.fn();
      expect(await sessionMain(argv.slice(1), { cwd, err })).toBe(1);
      expect(err).toHaveBeenCalledWith('no session claims in this checkout');
    } finally { rmSync(cwd, { force: true, recursive: true }); }
  } else if (['leg raise', 'leg status', 'leg output', 'leg done', 'leg suspend', 'leg release'].includes(command)) {
    // The channel is opened only after the actual operation and its flags parse.
    vi.stubEnv('BATON_SOCKET', '/nonexistent/fixture.sock');
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    try {
      expect(await main(argv), usage).toBe(1);
      expect(err).toHaveBeenCalledWith(expect.stringContaining('fixture.sock) is not serving'));
    } finally { err.mockRestore(); vi.unstubAllEnvs(); }
  } else {
    const parsed = plan(argv[0], argv.slice(1), () => 'fixture', () => '{}');
    if (command === 'ticket expedite') expect(parsed.body, usage).toEqual({ expedite: !argv.includes('--clear') });
    if (command === 'ticket hold' || command === 'ticket unhold') {
      const stopHolder = argv.includes('--stop-holder');
      expect(parsed.body, usage).toEqual({ hold: command === 'ticket hold', ...(stopHolder ? { stop_holder: true, confirm: true } : {}) });
      expect(parsed.confirm, usage).toEqual(stopHolder ? {
        question: 'hold docs:T-1 and stop its current holder?', yes: argv.includes('--yes'),
      } : undefined);
    }
    if (command === 'owner settings') {
      if (argv.includes('--retry-first-s')) expect(parsed.body, usage).toEqual({ retry: { backoff: { first_s: 60, factor: 5, cap_s: 300 }, max_failed: 2 } });
      if (argv.includes('--retry')) expect(parsed.body, usage).toEqual({ retry: null });
      if (argv.includes('--exhausted-retry-s')) expect(parsed.body, usage).toEqual({ exhausted_retry_s: 7200 });
    }
    if (Object.hasOwn(routes, command)) expect(parsed.path, usage).toBe(routes[command]);
    else {
      expect(Object.hasOwn(actions, command), usage).toBe(true);
      const route = parsed.path.split('?')[0].replace('{to_runner_id}', '7');
      expect(matchAction(parsed.method, route, parsed.body)?.action.id, usage).toBe(actions[command]);
    }
  }
}

async function checkParserFixtures(rows, topics) {
  const usages = new Set([...checkInputs(rows, topics), ...rows.flatMap(row => row.syntax)]);
  for (const usage of usages) await checkParser(usage);
}

describe('S-BTN-97 public vocabulary and shipped CLI', () => {
  it('keeps implementation keys, public names, help and both checked excerpts in sync', () => {
    checkVocabularyDocs(vocabulary);
    checkInputs(vocabulary, HELP_TOPICS);
    for (const row of vocabulary) {
      for (const name of [row.term, row.plural, ...row.labels, ...row.core]) expect(definitionOf(name.toUpperCase()), name).toBe(row);
    }
    for (const name of ['repo.needs-you', 'rank', 'to_end', 'policy', 'capacity', 'probe', 'admin.session.list',
      'admin.tenant', 'capacity envelope', 'instrument', 'reading', 'minting key', 'fingerprint', 'observation',
      'dispatch', 'want', 'forge secret', 'consent', 'std:arrival@1', 'std:evidence@1', 'subject', 'writer', 'domain', 'in force', 'lapses']) {
      expect(definitionOf(name)?.meaning).toBeTruthy();
    }
    expect(HELP_TOPICS.leg.split(' | ')).not.toContain('log');
    expect(cli('help', 'vocabulary').stdout).toContain('baton vocabulary show TERM');
  });

  it('resolves every displayed sidebar label without advertising pending commands', () => {
    for (const [screen, label] of Object.entries(NAV_LABEL)) expect(definitionOf(label)?.meaning, screen).toBeTruthy();
    expect(cli('vocabulary', 'show', NAV_LABEL['repository/board']).stdout).toContain('baton board REPO');
    expect(definitionOf(NAV_LABEL['repository/conditions'])?.syntax).toEqual([]);
    expect(cli('vocabulary', 'show', NAV_LABEL['repository/conditions']).stdout).toContain('decision list has a different scope');
  });

  it('fails closed on missing positions, glossary-only inputs, bad help and stale spec names', () => {
    const change = patch => vocabulary.map(row => row.term === 'Station' ? { ...row, ...patch } : row);
    expect(() => checkInputs(change({ syntax: ['repo init --eject stations'] }), HELP_TOPICS)).toThrow('--station');
    expect(() => checkInputs(change({ syntax: [], displayOnly: 'Glossary only' }), HELP_TOPICS)).toThrow('missing station');
    expect(() => checkInputs(vocabulary, { ...HELP_TOPICS, leg: 'start' })).toThrow('help missing');
    expect(() => checkInputs(vocabulary, { ...HELP_TOPICS, course: 'show BAD | test ROOT COURSE' })).toThrow('help missing');
    expect(() => checkVocabularyDocs(change({ term: 'Other' }))).toThrow('stale vocabulary');
    expect(() => checkInputs(change({ syntax: [...definitionOf('station').syntax, 'repo imaginary'] }), HELP_TOPICS)).toThrow('repo imaginary');
  });

  it('rejects optional help flags the parser does not accept', async () => {
    const topics = { ...HELP_TOPICS, runner: HELP_TOPICS.runner.replace('status ID', 'status ID [--made-up VALUE]') };
    await expect(checkParserFixtures(vocabulary, topics)).rejects.toThrow('--made-up');
  });

  it.each([
    ['session', 'claim', 'claim TICKET [EXTRA]', 'usage: baton session claim'],
    ['repo', 'init', 'init [--check --override LEG]', '--check is read-only'],
    ['request', 'TEXT --course COURSE', 'TEXT --course COURSE [--forge WRONG]', 'not a forge'],
    ['request', 'TEXT --course COURSE', 'TEXT --course COURSE [--repo .]', 'request must stay in the fixture checkout'],
    ['course', 'test ROOT COURSE', 'test ROOT COURSE [EXTRA]', 'no further argument'],
    ['test-course', HELP_TOPICS['test-course'], 'ROOT COURSE [EXTRA]', 'no further argument'],
  ])('checks %s help when "%s" becomes "%s"', async (noun, from, to, error) => {
    const topics = { ...HELP_TOPICS, [noun]: HELP_TOPICS[noun].replace(from, to) };
    await expect(checkParserFixtures(vocabulary, topics)).rejects.toThrow(error);
  });

  it.each([
    ['course', 'course show COURSE'],
    ['course', 'course show COURSE LEG'],
    ['expedite', 'ticket expedite TICKET'],
    ['expedite', 'ticket expedite TICKET --clear'],
    ['leg', 'leg done --reached STATION'],
    ['leg', 'leg suspend --reached STATION'],
    ['leg', 'repo init --override LEG'],
    ['leg', 'repo init --instructions LEG'],
    ...['hold', 'backoff'].flatMap(core => exactInputs[core].map(usage => [core, usage])),
  ])('requires the complete %s example: %s', (core, omitted) => {
    const rows = vocabulary.map(row => row.core.includes(core)
      ? { ...row, syntax: row.syntax.filter(usage => usage !== omitted) } : row);
    expect(() => checkInputs(rows, HELP_TOPICS)).toThrow(`missing ${core}: ${omitted}`);
  });

  it.each(['hold', 'backoff'])('requires the %s term in the inventory', core => {
    const rows = vocabulary.filter(row => !row.core.includes(core));
    expect(() => checkInputs(rows, HELP_TOPICS)).toThrow(`missing ${core}:`);
  });

  it('rejects extra operands in a listed course example', async () => {
    const rows = vocabulary.map(row => row.term === 'Course' ? { ...row,
      syntax: [...row.syntax, 'course show COURSE LEG EXTRA'],
    } : row);
    await expect(checkParserFixtures(rows, HELP_TOPICS)).rejects.toThrow('usage: baton course show');
  });

  it('S-BTN-76: handles phrases and core names locally, rejecting hostile text without echo or execution', () => {
    const result = cli('vocabulary', 'show', 'LeG RuNs');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('baton leg replay TICKET LEG --run-id ID');
    expect(cli('vocabulary', 'show', 'run_id').stdout).toBe(result.stdout);
    expect(cli('vocabulary', 'show', 'leg run').stdout).toBe(result.stdout);
    for (const word of ['__proto__', 'unknown', '$(echo danger)\x1b[31m', '--help', 'workflow']) {
      const denied = cli('vocabulary', 'show', word);
      expect(denied.status).toBe(2);
      expect(denied.stdout).toBe('');
      expect(denied.stderr).toBe('baton: unknown vocabulary term; use a displayed term or its implementation name\n');
    }
    expect(cli('vocabulary', 'show', 'leg', 'run').status).toBe(2);
  });

  it('S-BTN-255: knowing the name of a claim confers no actions', () => {
    const before = actionsFor('owner');
    expect(cli('vocabulary', 'show', 'claims').stdout).toContain('baton admin claim confirm ID');
    expect(actionsFor('owner')).toEqual(before);
    expect(before.some(a => a.id === 'claim.confirm')).toBe(false);
    expect(actionsFor('administrator').some(a => a.id === 'claim.confirm')).toBe(true);
    expect(plan('help', [])).toEqual({ method: 'GET', path: '/v1/actions' });
  });

  it('checks every listed position in a parser, never sending a planned request', async () => {
    await checkParserFixtures(vocabulary, HELP_TOPICS);
  });
});

// main.ts — `baton session …` (BATON_SPEC §9 R-BTN-372, §9.2 R-BTN-26, §11 R-BTN-127; B-328): a
// person takes a ticket's leg in their own checkout, with their own key, and no runner. `claim`
// takes the session claim, checks out the ticket's branch, installs the `pre-push` fence and
// starts the holder; `status` reads the claims this checkout holds; `release` ends one. The
// holder (`hold`, started detached by `claim`) renews the lease and serves the leg's channel —
// `baton leg done | suspend | release | raise | output | status` with BATON_SOCKET set — checking
// each move as a runner does before it forwards it (R-BTN-72, R-BTN-108). The fence (`fence`,
// the hook's command) asks `branch-holder` with the person's key and refuses a push to a ticket
// branch the person no longer holds. The holder is no runner; the leg's own commands never see
// the key (they speak to the socket only).
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { send } from '../client/send.mjs';
import { DEFAULT_URL, identityFile } from '../client/config.mjs';
import { resolveHomes } from '../defaults/homes';
import { checkRaise, dispositionOf, errorClassOf, raiseRestarts, SEVERITIES } from '../core/conditionTypes';
import { checkEnd, isHttpsPointer } from '../core/validate';
import { callChannel, LegChannel, type ChannelAnswer, type ChannelRequest } from '../runner/channel';
import { dropCourse, loadCourse, type CourseLoad } from '../runner/home';
import { checkedOutputs, checkMoveOutputs, decide } from '../runner/protocol';
import { chooseBranch, fenceVerdict, forgePath, pushedBranch, renewEveryMs, type HolderAnswer } from './pure';

type Fetch = typeof fetch;

/** What the commands reach outside themselves; a test hands in its own. */
export interface SessionIo {
  cwd: string;
  env: NodeJS.ProcessEnv;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The `baton` CLI's path, which the hook and the holder run (`process.argv[1]` by default). */
  cli: string;
  /** `--dev`: the CLI runs from a working tree (B-138); the hook and the holder run it so too. */
  dev: boolean;
  fetch?: Fetch;
  /** The client's clock (R-BTN-32's discipline here too: one place reads it). */
  now: () => number;
  /** Start the holder; by default a detached `baton session hold`. */
  startHolder?: (stateFile: string) => void;
}

/** One claim this checkout holds, as `claim` writes it and the holder keeps it. */
interface ClaimState {
  claim_id: number;
  ticket_id: string;
  url: string;
  key: string;
  checkout: string;
  branch: string;
  course_id: string;
  snapshot_sha: string;
  leg: string;
  station: string;
  lease_timeout_s: number;
  lease_ends_at: number | null;
  deadline_at: number | null;
  socket: string;
  status: string;
  end_reason: string | null;
  pid?: number;
}

const USAGE = [
  'usage: baton session claim <repository>:<ticket> [-i KEY] [--leg LEG] [--lease SECONDS] [--url URL] [--home NAME]',
  '       baton session status',
  '       baton session release [<claim id> | <repository>:<ticket>]',
  '',
  'A session claim (R-BTN-372) holds a ticket\'s leg for you, in this checkout, with your own key: an',
  'owner\'s key of the ticket\'s arena. `claim` checks out the ticket\'s branch, installs a pre-push',
  'fence and starts a small process that renews the lease and serves the leg\'s channel; work the',
  'leg, then end it with `baton leg done --reached <station> --next <leg>` (BATON_SOCKET as printed).',
].join('\n');

export async function sessionMain(argv: string[], over: Partial<SessionIo> = {}): Promise<number> {
  const io: SessionIo = {
    cwd: process.cwd(), env: process.env, cli: process.argv[1] ?? 'baton', dev: false, now: () => Date.now(),
    out: (l) => process.stdout.write(`${l}\n`), err: (l) => process.stderr.write(`${l}\n`), ...over,
  };
  const [verb, ...rest] = argv;
  if (verb === 'claim') return claim(io, rest);
  if (verb === 'status') return status(io);
  if (verb === 'release') return release(io, rest);
  if (verb === 'hold') return hold(io, flagValue(rest, '--state') ?? fail('hold needs --state FILE'));
  if (verb === 'fence') return fence(io, rest, readFileSync(0, 'utf8'));
  io.err(USAGE);
  return verb === undefined || verb === '--help' || verb === '-h' ? 0 : 2;
}

// ── the commands ────────────────────────────────────────────────────────────────────────────

export function sessionClaimOptions(argv: string[], env: NodeJS.ProcessEnv, defaults?: { keyFile: string | null; url: string }) {
  const f = parseFlags(argv, ['-i', '--identity', '--leg', '--lease', '--url', '--home'], ['--no-hold']);
  const ticket = f.positional[0];
  if (f.positional.length !== 1 || !ticket) throw new Error(USAGE);
  const key = identityFile(f.values['-i'] ?? f.values['--identity'] ?? defaults?.keyFile ?? undefined, env)
    ?? fail('-i KEY: your own key, an owner key of the ticket\'s arena (R-BTN-372); BATON_KEY_FILE also works');
  const url = baseUrl(env, f.values['--url'] ?? (f.values['--home'] === undefined ? defaults?.url : undefined), f.values['--home']);
  return { ticket, key, url, f };
}

async function claim(io: SessionIo, argv: string[]): Promise<number> {
  const { ticket, key, url, f } = sessionClaimOptions(argv, io.env);
  if (!ticket.includes(':')) throw new Error(`${ticket}: name the ticket with its repository, <repository>:<id> (R-BTN-372)`);
  const lease = f.values['--lease'] != null ? Number(f.values['--lease']) : undefined;
  if (lease !== undefined && !Number.isFinite(lease)) throw new Error('--lease: a number of seconds (900 to 86400)');
  const checkout = gitText(io.cwd, ['rev-parse', '--show-toplevel']).trim();
  const dir = stateDir(checkout);

  const answer = await call(io, url, key, 'POST', '/v1/session/claims', {
    request_id: `session-${randomBytes(8).toString('hex')}`, ticket_id: ticket,
    ...(f.values['--leg'] ? { leg: f.values['--leg'] } : {}), ...(lease !== undefined ? { lease_timeout_s: lease } : {}),
  });
  if (!answer.ok) { io.err(refusal('the claim', answer.json)); return 1; }
  const a = answer.json as ClaimAnswer;
  const brief = a.brief;
  const st: ClaimState = {
    claim_id: a.claim_id, ticket_id: a.ticket_id, url, key, checkout, branch: '', course_id: brief.course_id ?? '',
    snapshot_sha: brief.snapshot_sha, leg: brief.leg, station: a.station, lease_timeout_s: a.lease_timeout_s,
    lease_ends_at: a.lease_ends_at, deadline_at: a.deadline_at, socket: socketPath(dir, a.claim_id), status: a.status, end_reason: null,
  };
  const endNow = async (body: Record<string, unknown>) => { await call(io, url, key, 'POST', `/v1/session/claims/${st.claim_id}/end`, body); };
  try {
    // The ticket's branch (R-BTN-25): its existing one continued, else a new one from the snapshot.
    tryGit(checkout, ['fetch', '-q', 'origin']);
    if (!hasCommit(checkout, st.snapshot_sha)) tryGit(checkout, ['fetch', '-q', 'origin', st.snapshot_sha]);
    const remote = gitText(checkout, ['ls-remote', '--heads', 'origin']).split('\n')
      .map((l) => l.split('\t')[1]?.replace(/^refs\/heads\//, '')).filter((b): b is string => !!b);
    const { branch, existing } = chooseBranch(brief.branch_pattern, remote);
    st.branch = branch;
    let start = st.snapshot_sha;
    if (existing) {
      gitText(checkout, ['fetch', '-q', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`]);
      start = gitText(checkout, ['rev-parse', `refs/remotes/origin/${branch}`]).trim();
    }
    // R-BTN-372: the head the lapsed claim last reported, if the branch stands elsewhere, is a
    // person's to look at — the next claimant raises rather than build on it.
    if (a.lapsed_head && a.lapsed_head !== start) {
      await call(io, url, key, 'POST', `/v1/session/claims/${st.claim_id}/conditions`, { type: 'error.needs-person', disposition: 'interrupt' });
      await endNow({ end_reason: 'released:cannot-finish:spec', reached: st.station, next: st.leg, detail: `the lapsed claim reported ${a.lapsed_head}; ${branch} stands at ${start}` });
      io.err(`baton: ${st.ticket_id}: the claim before yours lapsed at ${a.lapsed_head.slice(0, 12)}, and ${branch} stands at ${start.slice(0, 12)} — raised error.needs-person and released; look at the branch before claiming again (R-BTN-372)`);
      return 1;
    }
    if (localBranchExists(checkout, branch)) gitText(checkout, ['checkout', '-q', branch]);
    else gitText(checkout, ['checkout', '-q', '-b', branch, start]);
    // The leg starts here, reporting the head the checkout stands at (§13.5).
    const head = gitText(checkout, ['rev-parse', 'HEAD']).trim();
    const started = await call(io, url, key, 'POST', `/v1/session/claims/${st.claim_id}/advance`, { leg: st.leg, head_sha: head });
    if (!started.ok) {
      io.err(refusal(`starting ${st.leg}`, started.json));
      await endNow({ end_reason: 'released:requested', reached: st.station, next: st.leg });
      return 1;
    }
    absorb(st, (started.json as { session?: SessionStateAnswer }).session);
  } catch (e) {
    await endNow({ end_reason: 'released:requested', reached: st.station, next: st.leg }).catch(() => {});
    throw e;
  }

  installFence(io, checkout, dir, url, key);
  const stateFile = join(dir, `claim-${st.claim_id}.json`);
  writeState(stateFile, st);
  if (!f.flags.has('--no-hold')) {
    (io.startHolder ?? ((file) => spawnHolder(io, file, dir)))(stateFile);
    await waitFor(() => existsSync(st.socket), 10_000);
  }
  printBrief(io, st, a, brief);
  return 0;
}

async function status(io: SessionIo): Promise<number> {
  const checkout = gitText(io.cwd, ['rev-parse', '--show-toplevel']).trim();
  const held = states(stateDir(checkout));
  if (!held.length) { io.out('no session claims in this checkout'); return 0; }
  for (const { st } of held) {
    const r = await call(io, st.url, st.key, 'GET', `/v1/session/claims/${st.claim_id}`).catch((e: Error) => ({ ok: false, status: 0, json: { message: e.message } }));
    const s = r.ok ? r.json as SessionStateAnswer : null;
    const holder = st.pid != null && alive(st.pid) ? `holder ${st.pid}` : 'no holder running';
    io.out(s
      ? `${s.ticket_id} claim ${s.claim_id}: ${s.status}${s.end_reason ? ` (${s.end_reason})` : ''} · ${s.leg ?? st.leg} at ${s.station} · lease ends ${when(s.lease_ends_at)} · deadline ${when(s.deadline_at)} · ${st.branch} · ${holder} · BATON_SOCKET=${st.socket}`
      : `${st.ticket_id} claim ${st.claim_id}: unreadable — ${refusal('the read', r.json)}`);
  }
  return 0;
}

/** Compatibility ticket verbs report through the named ticket's own holder, not an ambient socket. */
export async function reportTicketMove(verb: 'set' | 'done', ticket: string, argv: string[], io: Partial<SessionIo> & { cwd: string }, url?: string): Promise<number> {
  const f = parseFlags(argv, verb === 'set' ? ['--next', '--pr'] : ['--reached', '--pr'], []);
  const reached = verb === 'set' ? f.positional[0] : f.values['--reached'];
  if (!reached || f.positional.length !== (verb === 'set' ? 1 : 0)) {
    throw new Error(verb === 'set' ? 'usage: baton ticket set <id> <station> [--next LEG] [--pr URL]' : 'usage: baton ticket done <id> --reached STATION [--pr URL]');
  }
  const evidence = f.values['--pr'];
  if (evidence !== undefined && !isHttpsPointer(evidence)) throw new Error('--pr must be an HTTPS URL of at most 1000 characters');
  const next = f.values['--next'];
  const held = activeTicketHolders(io.cwd).filter(({ st }) => st.ticket_id === ticket && (url === undefined || sameBaton(st.url, url)));
  if (held.length !== 1) throw new Error(`${ticket}: this checkout does not have exactly one active session holder for the ticket`);
  const result = await callChannel(held[0].st.socket, { op: 'done', result: {
    reached, ...(next ? { next } : verb === 'set' ? { suspend: true } : {}), ...(evidence ? { evidence } : {}),
  } });
  if (!result.ok) throw new Error(result.error);
  (io.out ?? ((l) => process.stdout.write(`${l}\n`)))(`${ticket}: reported ${reached} to Baton`);
  return 0;
}

async function release(io: SessionIo, argv: string[]): Promise<number> {
  const checkout = gitText(io.cwd, ['rev-parse', '--show-toplevel']).trim();
  const held = states(stateDir(checkout));
  const which = argv[0];
  const pick = which == null ? held : held.filter(({ st }) => String(st.claim_id) === which || st.ticket_id === which);
  if (pick.length !== 1) {
    io.err(held.length ? `name one of: ${held.map(({ st }) => `${st.claim_id} (${st.ticket_id})`).join(', ')}` : 'no session claims in this checkout');
    return 1;
  }
  const { st, file } = pick[0];
  const r = await call(io, st.url, st.key, 'POST', `/v1/session/claims/${st.claim_id}/end`, { end_reason: 'released:requested', reached: st.station, next: st.leg });
  if (!r.ok && (r.json as { code?: string } | null)?.code !== 'claim-ended') { io.err(refusal('the release', r.json)); return 1; }
  if (st.pid != null && alive(st.pid)) { try { process.kill(st.pid, 'SIGTERM'); } catch { /* gone */ } }
  rmSync(file, { force: true });
  io.out(`${st.ticket_id}: released; the work stays on ${st.branch}`);
  return 0;
}

/**
 * The pre-push fence (R-BTN-26, R-BTN-372): every branch the push updates is asked of
 * `branch-holder` with the person's key, and the push is refused when one maps to a ticket the
 * person does not hold live. A Baton that cannot answer refuses the push too: the fence fails
 * closed.
 */
export async function fence(io: SessionIo, argv: string[], input: string): Promise<number> {
  const remoteUrl = argv[1] ?? argv[0] ?? '';
  const checkout = gitText(io.cwd, ['rev-parse', '--show-toplevel']).trim();
  const cfgFile = join(stateDir(checkout), 'fence.json');
  if (!existsSync(cfgFile)) return 0;
  const cfg = JSON.parse(readFileSync(cfgFile, 'utf8')) as { url: string; key: string };
  const branches = input.split('\n').map(pushedBranch).filter((b): b is string => b != null);
  if (!branches.length) return 0;
  const repo = forgePath(remoteUrl);
  if (repo == null) { io.err(`baton session fence: ${remoteUrl} names no forge path; the fence cannot ask about it, so it lets the push through`); return 0; }
  let refused = false;
  for (const branch of branches) {
    const path = `/v1/runner/branch-holder?repo=${encodeURIComponent(repo)}&branch=${encodeURIComponent(`refs/heads/${branch}`)}`;
    const r = await call(io, cfg.url, cfg.key, 'GET', path).catch((e: Error) => ({ ok: false, status: 0, json: { message: e.message } }));
    if (!r.ok) { io.err(`baton session fence: ${branch}: Baton did not answer the holder query (${refusal('it', r.json)}); the push is refused`); refused = true; continue; }
    const v = fenceVerdict(branch, r.json as HolderAnswer);
    if (!v.ok) { io.err(`baton session fence: ${v.why} — the push is refused (R-BTN-26)`); refused = true; }
  }
  return refused ? 1 : 0;
}

// ── the holder ──────────────────────────────────────────────────────────────────────────────

/**
 * `baton session hold --state FILE`: renews the claim's lease (R-BTN-372) and serves the leg's
 * channel until the claim ends — by a move, a delivered release, the leg's deadline or a lapse.
 * A move is checked as the runner checks it (`decide`, the outputs, the station's entry) against
 * the course the claim's snapshot holds, then forwarded as the claim's advance or end.
 */
export async function hold(io: SessionIo, stateFile: string): Promise<number> {
  const h = await startHolder(io, stateFile);
  process.on('SIGTERM', () => h.stop('stopped'));
  process.on('SIGINT', () => h.stop('stopped'));
  await h.finished;
  return 0;
}

/** The holder's run, for `hold` and a test: it serves and renews until `finished`. */
export async function startHolder(io: SessionIo, stateFile: string): Promise<{ stop: (why: string) => void; renew: () => Promise<void>; finished: Promise<void> }> {
  const st = JSON.parse(readFileSync(stateFile, 'utf8')) as ClaimState;
  st.pid = process.pid;
  writeState(stateFile, st);
  const course = await loadCourse(st.checkout, st.snapshot_sha, st.course_id);
  const log = (line: string) => io.out(`${new Date(io.now()).toISOString()} ${line}`);
  let stopped = false;
  let channel: LegChannel | null = null;
  let timer: NodeJS.Timeout | null = null;
  let done: () => void = () => {};
  const finished = new Promise<void>((resolve) => { done = resolve; });
  const stop = (why: string) => {
    if (stopped) return;
    stopped = true;
    log(`baton session: ${st.ticket_id} claim ${st.claim_id} — ${why}; the holder stops`);
    if (timer) clearInterval(timer);
    channel?.close();
    writeState(stateFile, st);
    dropCourse(course.scratch);
    done();
  };
  const post = async (path: string, body: unknown) => call(io, st.url, st.key, 'POST', `/v1/session/claims/${st.claim_id}${path}`, body);
  const renew = async () => {
    try {
      const r = await post('/renew', {});
      if (!r.ok) {
        const code = (r.json as { code?: string } | null)?.code;
        log(`baton session: renew refused — ${refusal('it', r.json)}`);
        if (code === 'not-holder' || code === 'forbidden') stop('the claim is not yours to renew');
        return;
      }
      absorb(st, r.json as SessionStateAnswer);
      writeState(stateFile, st);
      for (const m of (r.json as SessionStateAnswer).messages ?? []) log(`baton session: delivered ${m.kind}`);
      if (st.status !== 'active') stop(`the claim ended ${st.status}${st.end_reason ? ` (${st.end_reason})` : ''}`);
    } catch (e) {
      log(`baton session: renew failed — ${(e as Error).message}`);
      if (st.lease_ends_at != null && io.now() > st.lease_ends_at) stop('the lease lapsed while Baton was unreachable');
    }
  };
  const serve = async () => {
    channel = await LegChannel.serve(st.socket);
    const ch = channel;
    ch.listen(legHandler(st, course, post, log, stateFile, () => stopped));
    void ch.posted.then(() => {
      // An advance keeps the claim and starts the next leg on a fresh channel; an end stops.
      if (st.status !== 'active') { stop(`the leg ended ${st.end_reason ?? st.status}`); return; }
      ch.close();
      if (!stopped) void serve();
    });
  };
  await serve();
  timer = setInterval(() => void renew(), renewEveryMs(st.lease_timeout_s));
  timer.unref?.();
  await renew();
  return { stop, renew, finished };
}

/** The leg's channel, served by the holder: the runner's checks (claimRun.ts's handler), with
 *  the claim's advance and end forwarded here rather than reported later. */
function legHandler(st: ClaimState, course: CourseLoad, post: (path: string, body: unknown) => Promise<CallResult>,
  log: (l: string) => void, stateFile: string, stopping: () => boolean) {
  const staged = new Map<string, ReturnType<typeof checkedOutputs>[number]>();
  const leg = st.leg;
  const from = st.station;
  const expected = (name: string) => course.outputSchema(leg, name);
  return async (req: ChannelRequest): Promise<ChannelAnswer> => {
    if (stopping()) return { ok: false, error: 'the session claim is stopping' };
    if (req.op === 'status') {
      return { ok: true, leg, station: from, deadline: st.deadline_at, lease_ends_at: st.lease_ends_at, outputs: [...staged.keys()] };
    }
    if (req.op === 'output') {
      const schema = typeof req.name === 'string' ? expected(req.name) : undefined;
      if (!schema) return { ok: false, error: 'the leg declares no output of that name' };
      if (Object.hasOwn(req, 'value') && (req.uri != null || req.digest != null)) return { ok: false, error: 'give either a value or a pointer' };
      const content = Object.hasOwn(req, 'value') ? { value: req.value } : { uri: req.uri, digest: req.digest };
      const [output] = checkedOutputs([{ name: req.name, schema, ...content }], course.schema, expected);
      staged.set(output.name, output);
      return { ok: true };
    }
    if (req.op === 'raise') {
      const type = typeof req.type === 'string' ? req.type : '';
      if (typeof req.subject !== 'string' || req.subject.trim() === '') return { ok: false, error: 'a raise carries a subject (--subject, R-BTN-160)' };
      const declared = course.graph.conditionTypes ?? new Map();
      const def = course.graph.legs.get(leg);
      // A session claim's person is already in the session: there is no link to ask them into.
      const verdict = checkRaise(type, declared, { conditions: def?.conditionTypes ?? null, autonomous: def?.autonomous === true, deadlineS: def?.maxDuration ?? null, sessionUrl: null });
      if (!verdict.ok) return { ok: false, error: verdict.reason };
      const severity = req.severity == null ? 'normal' : SEVERITIES.includes(req.severity as never) ? req.severity : null;
      if (severity == null) return { ok: false, error: `severity must be one of ${SEVERITIES.join(', ')} (R-BTN-125)` };
      const options = raiseRestarts(type, declared, req.restarts, req.default);
      if (!options.ok) return { ok: false, error: options.reason };
      const disposition = dispositionOf(type, declared) ?? 'notify';
      // R-BTN-33: the subject and body stay in this log; Baton is sent the filter fields.
      log(`baton session: ${st.ticket_id}'s ${leg} raised ${type} — ${req.subject.slice(0, 200)}`);
      const r = await post('/conditions', {
        type, disposition, ...(Object.keys(options.restarts).length ? { restarts: options.restarts } : {}),
        ...(options.defaultRestart != null ? { default: options.defaultRestart } : {}), ...(severity !== 'normal' ? { severity } : {}),
      });
      if (!r.ok) return { ok: false, error: refusal('Baton refused the raise', r.json) };
      // An interrupt ends the leg `released:cannot-finish:<class>` (R-BTN-160, R-BTN-122).
      if (disposition === 'interrupt') {
        const ended = await post('/end', { end_reason: `released:cannot-finish:${errorClassOf(type, declared)}`, reached: from, next: leg });
        if (ended.ok) { absorb(st, (ended.json as { session?: SessionStateAnswer }).session); writeState(stateFile, st); }
      }
      return { ok: true, ...(r.json as Record<string, unknown>) };
    }
    const raw = req.op === 'release' ? { release: req.reason, reached: from, next: leg }
      : req.op === 'suspend' ? { suspend: true, reached: req.reached, next: req.next }
      : req.result ?? { reached: req.reached, next: req.next };
    if (typeof raw !== 'object' || raw == null || Array.isArray(raw)) return { ok: false, error: 'expected a leg result' };
    const result = { ...raw } as Record<string, unknown>;
    if (Object.keys(result).some((k) => !['reached', 'next', 'end', 'suspend', 'release', 'outputs', 'detail', 'evidence'].includes(k))) {
      return { ok: false, error: 'unexpected field in channel result' };
    }
    const move = decide(result, course.graph, leg, from);
    if ('bug' in move) return { ok: false, error: move.why };
    const evidence = result.evidence;
    if (evidence !== undefined && (!isHttpsPointer(evidence) || move.kind === 'release')) {
      return { ok: false, error: 'evidence must be an HTTPS URL on a completed move' };
    }
    const outputs = checkedOutputs(result.outputs ?? [...staged.values()], course.schema, expected);
    checkMoveOutputs(outputs, course.graph, move, from, course.schema);
    const head = gitText(st.checkout, ['rev-parse', 'HEAD']).trim();
    let r: CallResult;
    if (move.kind === 'advance') {
      if (result.detail !== undefined) return { ok: false, error: 'detail is only available on an end' };
      r = await post('/advance', { reached: move.reached, leg: move.leg, bars: move.bars, head_sha: head, ...(evidence ? { evidence } : {}), ...(outputs.length ? { outputs } : {}) });
      if (r.ok) { st.leg = move.leg; st.station = move.reached; }
    } else {
      const body = {
        end_reason: move.kind === 'suspend' ? `suspended:${move.reached}` : move.kind === 'release' ? `released:${move.reason}` : 'done',
        reached: move.reached, next: move.kind === 'done' ? null : move.next,
        ...(evidence ? { ended_at_sha: evidence } : {}),
        ...(typeof result.detail === 'string' ? { detail: result.detail } : {}),
        ...(move.kind !== 'release' && outputs.length ? { outputs } : {}),
      };
      checkEnd(body);
      r = await post('/end', body);
    }
    if (!r.ok) return { ok: false, error: refusal(`Baton refused the ${move.kind === 'advance' ? 'advance' : 'end'}`, r.json) };
    absorb(st, (r.json as { session?: SessionStateAnswer }).session);
    writeState(stateFile, st);
    staged.clear();
    return { ok: true, result };
  };
}

// ── helpers ─────────────────────────────────────────────────────────────────────────────────

interface SessionStateAnswer {
  claim_id: number; ticket_id: string; status: string; end_reason: string | null; station: string; leg: string | null;
  deadline_at: number | null; lease_timeout_s: number; lease_ends_at: number | null; messages?: { id: number; kind: string; payload: unknown }[];
}
interface ClaimAnswer extends SessionStateAnswer {
  lapsed_head?: string;
  brief: { ticket_id: string; title: string | null; path: string | null; course_id: string | null; leg: string; handoff_url: string | null;
    outputs: { name: string; schema: string | null }[]; branch_pattern: string; scope: unknown; snapshot_sha: string };
}
interface CallResult { ok: boolean; status: number; json: unknown }

async function call(io: SessionIo, url: string, key: string, method: 'GET' | 'POST', path: string, body?: unknown): Promise<CallResult> {
  const r = await send(url, { method, path, ...(method === 'POST' ? { body: body ?? {} } : {}) }, key, io.fetch ?? fetch);
  return { ok: r.status >= 200 && r.status < 300, status: r.status, json: r.json };
}

function absorb(st: ClaimState, s: SessionStateAnswer | undefined): void {
  if (!s) return;
  st.status = s.status;
  st.end_reason = s.end_reason;
  st.station = s.station;
  if (s.leg) st.leg = s.leg;
  st.deadline_at = s.deadline_at;
  st.lease_ends_at = s.lease_ends_at;
}

function refusal(what: string, json: unknown): string {
  const j = (json ?? {}) as { code?: string; message?: string; rule?: unknown };
  return `${what}: ${j.code ?? 'error'}${j.rule != null ? ` (rule ${String(j.rule)})` : ''} — ${j.message ?? JSON.stringify(json)}`;
}

function baseUrl(env: NodeJS.ProcessEnv, flag?: string, home?: string): string {
  if (flag) return flag;
  if (env.BATON_URL) return env.BATON_URL;
  return resolveHomes({ ...(home ? { flag: home } : {}), env }).inForce?.home.origin ?? DEFAULT_URL;
}

/** The checkout's session state: `<git dir>/baton-session/`, mode 0700. */
function stateDir(checkout: string, create = true): string {
  const dir = join(gitText(checkout, ['rev-parse', '--absolute-git-dir']).trim(), 'baton-session');
  if (create) mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/** The channel's socket (R-BTN-106): in the state directory, or the temporary directory when
 *  that path is longer than a Unix socket's address allows. */
function socketPath(dir: string, claimId: number): string {
  const p = join(dir, `claim-${claimId}.sock`);
  return Buffer.byteLength(p) <= 100 ? p : join(tmpdir(), `baton-session-${claimId}-${randomBytes(4).toString('hex')}.sock`);
}

function states(dir: string): { file: string; st: ClaimState }[] {
  return readdirSync(dir).filter((n) => /^claim-\d+\.json$/.test(n)).sort()
    .map((n) => ({ file: join(dir, n), st: JSON.parse(readFileSync(join(dir, n), 'utf8')) as ClaimState }));
}

function activeTicketHolders(checkout: string) {
  const dir = stateDir(checkout, false);
  return (existsSync(dir) ? states(dir) : []).filter(({ st }) => st.status === 'active');
}

export function hasActiveTicketHolder(checkout: string): boolean {
  return activeTicketHolders(checkout).length > 0;
}

const sameBaton = (a: string, b: string): boolean => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

/** Use a holder's key only to read the registry of the Baton it already speaks to. */
export function ticketRegistryKey(checkout: string, url: string): string | null {
  const keys = new Set(activeTicketHolders(checkout).filter(({ st }) => sameBaton(st.url, url)).map(({ st }) => st.key));
  return keys.size === 1 ? keys.values().next().value ?? null : null;
}

function writeState(file: string, st: ClaimState): void {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(st, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

const HOOK_MARK = '# baton session fence (R-BTN-26, R-BTN-372)';

/** The `pre-push` hook: the fence, after any hook that was there (kept, and run first). */
function installFence(io: SessionIo, checkout: string, dir: string, url: string, key: string): void {
  writeFileSync(join(dir, 'fence.json'), `${JSON.stringify({ url, key })}\n`, { mode: 0o600 });
  const hooks = gitText(checkout, ['rev-parse', '--git-path', 'hooks']).trim();
  const hooksDir = hooks.startsWith('/') ? hooks : join(checkout, hooks);
  mkdirSync(hooksDir, { recursive: true });
  const hook = join(hooksDir, 'pre-push');
  const chained = join(hooksDir, 'pre-push.baton-chained');
  if (existsSync(hook) && !readFileSync(hook, 'utf8').includes(HOOK_MARK)) renameSync(hook, chained);
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  writeFileSync(hook, [
    '#!/bin/sh',
    HOOK_MARK,
    'input=$(cat)',
    `if [ -x ${q(chained)} ]; then printf '%s\\n' "$input" | ${q(chained)} "$@" || exit $?; fi`,
    `printf '%s\\n' "$input" | ${q(process.execPath)} ${q(io.cli)} session fence${io.dev ? ' --dev' : ''} "$@"`,
    '',
  ].join('\n'));
  chmodSync(hook, 0o755);
}

function spawnHolder(io: SessionIo, stateFile: string, dir: string): void {
  const logFile = stateFile.replace(/\.json$/, '.log');
  const fd = openSync(logFile, 'a', 0o600);
  const child = spawn(process.execPath, [io.cli, 'session', 'hold', ...(io.dev ? ['--dev'] : []), '--state', stateFile],
    { cwd: dir, detached: true, stdio: ['ignore', fd, fd], env: io.env });
  child.unref();
  closeSync(fd);
}

function printBrief(io: SessionIo, st: ClaimState, a: ClaimAnswer, brief: ClaimAnswer['brief']): void {
  const instructions = `.baton/courses/${st.course_id}/legs/${st.leg}.md`;
  const text = gitTry(st.checkout, ['show', `${st.snapshot_sha}:${instructions}`]);
  io.out([
    `${st.ticket_id} — ${brief.title ?? ''}`.trim(),
    `claim ${st.claim_id}: ${st.leg} from ${st.station}, on ${st.branch}`,
    `lease ${st.lease_timeout_s}s, renewed by the holder; ends ${when(st.lease_ends_at)} if it stops${st.deadline_at ? ` · the leg's deadline ${when(st.deadline_at)}` : ''}`,
    brief.path ? `ticket: ${brief.path}` : '',
    brief.handoff_url ? `hand-off: ${brief.handoff_url}` : '',
    brief.outputs.length ? `outputs: ${brief.outputs.map((o) => `${o.name}${o.schema ? ` (${o.schema})` : ''}`).join(', ')}` : '',
    a.lapsed_head ? `the claim before yours lapsed at ${a.lapsed_head}; the branch continues from there` : '',
    `instructions: ${instructions}${text == null ? ' (none at the snapshot)' : ''}`,
    `export BATON_SOCKET=${st.socket}`,
    'end the leg with `baton leg done --reached <station> --next <leg>` (or suspend, release); `baton session release` gives it back',
  ].filter(Boolean).join('\n'));
  if (text != null) io.out(`\n${text}`);
}

function parseFlags(argv: string[], valued: string[], bare: string[]) {
  const values: Record<string, string> = {};
  const flags = new Set<string>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (valued.includes(a)) {
      const v = argv[++i];
      if (v === undefined || v.startsWith('-')) throw new Error(`${a} needs a value`);
      values[a] = v;
    } else if (bare.includes(a)) flags.add(a);
    else if (a.startsWith('-')) throw new Error(`${a}: not a flag of baton session\n${USAGE}`);
    else positional.push(a);
  }
  return { values, flags, positional };
}

function flagValue(argv: string[], name: string): string | undefined {
  const at = argv.indexOf(name);
  return at >= 0 ? argv[at + 1] : undefined;
}

function gitText(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
}
function gitTry(cwd: string, args: string[]): string | null {
  try { return gitText(cwd, args); } catch { return null; }
}
function tryGit(cwd: string, args: string[]): void { gitTry(cwd, args); }
function hasCommit(cwd: string, sha: string): boolean { return gitTry(cwd, ['cat-file', '-e', `${sha}^{commit}`]) != null; }
function localBranchExists(cwd: string, branch: string): boolean { return gitTry(cwd, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`]) != null; }

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}
function when(ms: number | null | undefined): string { return ms == null ? '—' : new Date(ms).toISOString(); }
async function waitFor(ok: () => boolean, ms: number): Promise<void> {
  for (let waited = 0; !ok() && waited < ms; waited += 100) await new Promise((r) => setTimeout(r, 100));
}
function fail(message: string): never { throw new Error(message); }

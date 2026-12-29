// parts.tsx — what the Board, the Tickets table and the ticket's page draw alike: a ticket's
// state as a shape and its word, the reason band under a row, requirement chips, the lease bar,
// links to a ticket and a runner, and the list read followed by its cursor. Every word that
// names a state, a station, a leg or a capability is the read's own, drawn as text (§12.3);
// the dashboard supplies explanations for the read's codes. No state and no order
// is computed here: both are the read's.
import { useEffect, useState, type ReactNode } from 'react';
import { Link, pathOrNull } from '../../app/router';
import { span } from '../../lib/format';
import { useRead, useReads, type Read } from '../../lib/reads';
import { TicketLink } from '../../lib/TicketLabel';
export { TicketLink } from '../../lib/TicketLabel';
import { Text } from '../../lib/Text';
import { RelTime, StatusMark, useClock, type Tone } from '../../lib/ui';
import { queueHealthPath } from '../queueHealth/filters';
import type { RunnerName, TicketRow, TicketShow, TicketsAnswer } from './types';

export function Expedite({ row }: { row: TicketRow }) {
  const from = row.inherited?.expedite;
  return row.expedite || from ? <span className="chip tk-flag">expedite{!row.expedite && from ? <> from <Text value={from} /></> : null}</span> : null;
}

export function Rank({ row }: { row: TicketRow }) {
  const inherited = row.inherited?.rank;
  if (inherited && (row.rank == null || inherited.rank < row.rank)) {
    return <><Text value={inherited.rank} /> from <Text value={inherited.from} />{row.rank != null && <> (own <Text value={row.rank} />)</>}</>;
  }
  return <Text value={row.rank ?? 'Unranked'} />;
}

export function offerViewLabel(view: TicketsAnswer['offer_view']): string | undefined {
  if (view === 'unavailable') return 'Selected runner unavailable; showing the repository queue.';
  if (view === 'fleet') return 'Positions in the selected runner’s full offer order (first 500 offers).';
  if (view === 'repository') return 'Positions in the selected runner’s offers within this repository (up to 500).';
}

export function OfferRunnerPicker({ base, value, onChange }: { base: string; value: string; onChange: (value: string) => void }) {
  const roster = useRead<{ runners: (RunnerName & { alive: boolean; kind: string })[] }>(`${base}/runners`);
  const runners = (roster.data?.runners ?? []).filter((r) => r.alive && r.kind !== 'legacy');
  return <label>Order for <select value={value} onChange={(e) => onChange(e.target.value)}>
    <option value="">Repository queue</option>
    {value && !runners.some((r) => String(r.runner_id) === value) ? <option value={value}>Selected runner (unavailable)</option> : null}
    {runners.map((r) => <option key={r.runner_id} value={r.runner_id}>{r.hostname} · {r.session_name}</option>)}
  </select>{roster.error ? ' Runner list unavailable.' : null}</label>;
}

/** Each state word's shape and tone: the state reads without its colour. A word this table
 *  does not hold is drawn as its text beside the plain mark. */
export const STATE_MARKS: Record<string, { glyph: string; tone: Tone }> = {
  unconfirmed: { glyph: '◆', tone: 'warn' },
  running: { glyph: '●', tone: 'ok' },
  'waiting-person': { glyph: '?', tone: 'warn' },
  held: { glyph: '‖', tone: 'mut' },
  blocked: { glyph: '▲', tone: 'warn' },
  'backing-off': { glyph: '↻', tone: 'mut' },
  'awaiting-sync': { glyph: '↻', tone: 'warn' },
  suspended: { glyph: '◇', tone: 'mut' },
  ready: { glyph: '○', tone: 'mut' },
  closed: { glyph: '✓', tone: 'ok' },
};

export function StateMark({ state }: { state: unknown }) {
  const word = typeof state === 'string' ? state : '';
  const mark = Object.hasOwn(STATE_MARKS, word) ? STATE_MARKS[word] : { glyph: '○', tone: 'mut' as Tone };
  return <StatusMark tone={mark.tone} glyph={mark.glyph} label={<Text value={word || '—'} />} />;
}

/** A runner by its names, linking its page (the runners slice's screen). */
export function RunnerLink({ runner, repository }: { runner: Partial<RunnerName> & { runner_id?: unknown }; repository: string }) {
  const to = typeof runner.runner_id === 'number' ? pathOrNull('repository/runners/{runner}', { repository, runner: String(runner.runner_id) }) : null;
  const label = (
    <>
      <Text value={runner.hostname ?? `runner ${String(runner.runner_id ?? '—')}`} />
      {runner.session_name && runner.session_name !== runner.hostname ? <span className="mut"> · <Text value={runner.session_name} /></span> : null}
    </>
  );
  return to ? <Link to={to}>{label}</Link> : <span>{label}</span>;
}

/** Capability names as chips, as the ticket and its course stated them (R-BTN-174); one no
 *  live runner declares is marked by a shape and a word, not by colour alone. */
export function Chips({ names, unmet, empty }: { names: readonly unknown[]; unmet?: readonly unknown[]; empty?: ReactNode }) {
  const list = names.filter((n): n is string => typeof n === 'string');
  if (list.length === 0) return <span className="mut">{empty ?? '—'}</span>;
  const missing = new Set(unmet ?? []);
  return (
    <span className="chips">
      {list.map((n) => missing.has(n)
        ? <span key={n} className="chip chip-unmet" title="No live runner granted on this repository declares it"><span aria-hidden="true">▲ </span><Text value={n} /><span className="chip-note"> · no live runner</span></span>
        : <span key={n} className="chip"><Text value={n} /></span>)}
    </span>
  );
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

// The ready list's gate and offer-filter codes (§6.6), in dashboard words.
export const READY_RULE_TEXT: Record<string, string> = {
  frozen: 'Baton has paused new claims',
  'not-cut-over': 'The arena has not switched to Baton for claims',
  'unsigned-control': 'The owner has not signed the control files',
  'no-runner': 'No live runner is available',
  'not-ready': 'The queued leg is not ready',
  blocked: 'A block must clear before the leg can start',
  claimed: 'Another claim still holds the ticket',
  held: 'An operator has put the ticket on hold',
  'not-granted': 'Runners lack a grant for this arena',
  'missing-capability': 'Runners lack a required capability',
  'runner-protocol': 'Runner CLI does not declare support for the queued leg kind or one of its output schemas',
  'barred-tag': 'Runner tags are barred from this leg',
  chain: 'The same runner key cannot take both legs',
  isolation: 'Runners do not meet the leg’s isolation requirement',
  person: 'This leg needs an answer from a person',
  'stale-skills': 'A runner lacks the course declaration or required version. Check all sessions for other constraints.',
  'backing-off': 'The retry delay has not elapsed',
  'capacity-full': 'All seats for a required capability are occupied',
  'max-claims': 'Waiting for a free slot',
  'awaiting-sync': 'Baton has not synced since the last claim ended',
  intake: 'Automatic offers paused',
  'station-pressure': 'Station paused',
  'leg-full': 'All leg slots in use',
  'floor-broken': 'A required policy guarantee is not met',
};

const readyTone = (rule: TicketRow['failed_rule']) => rule === 'max-claims' || rule === 'capacity-full' ? 'mut' : 'warn';
type ReadyDiagnosis = Pick<TicketShow, 'ticket_id' | 'position' | 'failed_rule' | 'capacity'> & { course?: string | null };

/** Explain the server's current offer result, not a record of attempted claims. */
export function readyRefusal(row: ReadyDiagnosis, repository: string, link = true): { label: ReactNode; tone: 'warn' | 'mut' } {
  const rule = row.failed_rule;
  const known = rule && Object.hasOwn(READY_RULE_TEXT, rule);
  const explanation = row.capacity && rule === 'max-claims' ? 'Claim limit reached'
    : known ? READY_RULE_TEXT[rule] : 'No eligible offer; reason unavailable';
  const tone = readyTone(rule);
  const gate = known && tone === 'warn' && rule !== 'intake' && rule !== 'no-runner';
  const text = gate ? `Claim gate: ${explanation}` : explanation;
  const report = link && queueHealthPath(repository, row.ticket_id, row.position?.next_leg);
  const recovery = link && (rule === 'intake' || rule === 'station-pressure' || rule === 'leg-full') &&
    (row.course ? pathOrNull('repository/courses/{course}', { repository, course: row.course }) : pathOrNull('repository/courses', { repository }));
  if (recovery && report) return { label: <><Link to={report} title={rule}>{text}</Link> · <Link to={recovery}>Review recovery plan</Link></>, tone };
  return { label: report ? <Link to={report} title={rule ?? undefined}>{text}</Link> : <span title={rule ?? undefined}>{text}</span>, tone };
}

/** A lease drawn as the mockup's runner cards draw it: a bar from `from` to `to`, now marked,
 *  and the time left in words. The clock is the browser's (display only). */
export function LeaseBar({ from, to, label = 'lease' }: { from: unknown; to: unknown; label?: string }) {
  const now = useClock();
  const a = num(from);
  const b = num(to);
  if (a === null || b === null || b <= a) return <span className="mut">no {label} end</span>;
  const at = Math.max(0, Math.min(1, (now - a) / (b - a)));
  const left = b - now;
  return (
    <span className="lease" role="img" aria-label={`${label}: ${left > 0 ? `${span(left)} left` : `ended ${span(-left)} ago`}`}>
      <span className="lease-track"><span className="lease-fill" style={{ width: `${(at * 100).toFixed(1)}%` }} /><span className="lease-now" style={{ left: `${(at * 100).toFixed(1)}%` }} /></span>
      <span className={`lease-left${left <= 0 ? ' tone-bad' : ''}`}>{left > 0 ? `${span(left)} left` : `ended ${span(-left)} ago`}</span>
    </span>
  );
}

/** Course labels are display text. A stage (`station`) or step (`leg`) keeps its literal ID. */
export function PositionName({ id, labels }: { id: string; labels?: Record<string, string> }) {
  const label = labels && Object.hasOwn(labels, id) ? labels[id] : null;
  return <><Text mono value={id} />{label && label !== id ? <> · <Text value={label} /></> : null}</>;
}

/** Why a ticket stands where it does, in one line under its row, from the state's `detail`
 *  alone. Null where the state says it all (a plain ready, a plain running). */
export function reasonOf(row: ReadyDiagnosis & Pick<TicketRow, 'state' | 'detail' | 'eligible_runners' | 'labels'>, repository: string, linkToQueueHealth = true): ReactNode | null {
  const d = row.detail ?? {};
  switch (row.state) {
    case 'held':
      return <>Held by <Text value={d.set_by ?? 'an operator'} />{str(d.reason) ? <>: <Text value={d.reason} /></> : null}{num(d.since) !== null ? <> · <RelTime at={d.since} /></> : null}</>;
    case 'blocked': {
      const ref = str(d.ref);
      if (d.kind === 'capability') {
        const report = linkToQueueHealth && queueHealthPath(repository, row.ticket_id, str(d.leg) ?? row.position?.next_leg);
        return <>{report ? <Link to={report}>No capable runner</Link> : 'No capable runner'} — needs <Text mono value={ref ?? '—'} /></>;
      }
      if (d.kind === 'ticket') return <>Waiting on <TicketLink id={ref} repository={repository} /></>;
      if (d.kind === 'decision') return <>Decision open: <Text mono value={ref ?? '—'} /></>;
      return <>Blocked on <Text value={d.kind ?? 'a block'} /> <Text mono value={ref ?? ''} /></>;
    }
    case 'backing-off':
      return <>Backing off — <Text value={d.attempt ?? '—'} /> of <Text value={d.max_runs ?? '—'} /> failed attempts{num(d.until) !== null ? <>; retry delay ends <RelTime at={d.until} /></> : null}</>;
    case 'awaiting-sync':
      return <>Waiting for a sync after the last claim ended.</>;
    case 'waiting-person':
      return <>Decision open — a person answers <Text mono value={d.leg ?? '—'} />{str(d.question_id) ? <> (question <Text mono value={d.question_id} />)</> : null}</>;
    case 'unconfirmed': {
      const reported = str(d.reported_leg);
      return <><Text value={d.hostname ?? 'A runner'} /> reported {reported
        ? <>finishing <PositionName id={reported} labels={row.labels?.legs} /></> : 'a finish'}
        {num(d.reported_at) !== null ? <> <RelTime at={d.reported_at} /></> : null}. Waiting for a sync to confirm the report.</>;
    }
    case 'suspended':
      if (str(d.reason)) return <><Text value={d.reason} />{str(d.station) ? <> at <Text mono value={d.station} /></> : null}</>;
      return str(d.waits_for) ? <>Resting at <Text mono value={d.station ?? '—'} /> — waits for <Text value={d.waits_for} /></> : <>Resting{str(d.station) ? <> at <Text mono value={d.station} /></> : null}: its queued leg is not posted ready</>;
    case 'closed':
      return <>Closed{str(d.end) ? <> as <Text mono value={d.end} /></> : null}{num(d.at) !== null ? <> <RelTime at={d.at} /></> : null}</>;
    case 'running': {
      const stalled = d.stalled === true;
      const wait = num(d.condition_wait);
      if (!stalled && wait === null) return null;
      const to = wait !== null ? pathOrNull('repository/conditions/{condition}', { repository, condition: String(wait) }) : null;
      return (
        <>
          {stalled ? <>Stalled — no activity since <RelTime at={d.last_activity_at ?? d.since} /></> : null}
          {stalled && wait !== null ? ' · ' : null}
          {wait !== null ? <>Waits on {to ? <Link to={to}>condition <Text mono value={wait} /></Link> : <>condition <Text mono value={wait} /></>}</> : null}
        </>
      );
    }
    case 'ready':
      if (Array.isArray(row.eligible_runners) && row.eligible_runners.length === 0) return readyRefusal(row, repository, linkToQueueHealth).label;
      return null;
    default:
      return null;
  }
}

/** Does the reason need a person's eye? The band's tone. */
export const reasonTone = (row: Pick<TicketRow, 'state' | 'detail' | 'failed_rule'>): 'warn' | 'mut' =>
  row.state === 'ready' ? readyTone(row.failed_rule)
    : ['unconfirmed', 'waiting-person', 'blocked'].includes(row.state) || (row.state === 'running' && row.detail?.stalled === true) ? 'warn' : 'mut';

// ── a list read followed by its cursor ───────────────────────────────────────────────────

export interface Pages {
  /** The first page's read: the gate for loading and refusals, and the `counts`. */
  first: Read<TicketsAnswer>;
  rows: TicketRow[];
  /** A further page stands behind the last one loaded. */
  more: boolean;
  loadMore: () => void;
  /** A later page has not answered yet. */
  loading: boolean;
  /** The first visible continuation with a failed refresh or a failed initial read. */
  laterError?: Read<TicketsAnswer>;
}

const withCursor = (base: string, cursor: string) => `${base}${base.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}`;
const nextCursor = (data?: TicketsAnswer) => typeof data?.next_cursor === 'string' && data.next_cursor !== '' ? data.next_cursor : null;

/** At most this many pages are followed without a click (the envelope's 5,000 tickets). */
const AUTO_PAGES = 50;

/** `base` (a `repo.tickets` path with its filters) page by page: each page's `next_cursor`
 *  names the next. With `auto` every page is followed to the end (the Board's live claims);
 *  without it `loadMore` takes one more. A changed path or view starts from page one;
 *  a changed cursor drops only the pages beyond that boundary. */
export function useTicketPages(base: string, auto = false): Pages {
  const first = useRead<TicketsAnswer>(base);
  const view = first.data?.offer_view;
  const [held, setHeld] = useState<{ base: string; view: typeof view; cursors: string[] }>({ base, view, cursors: [] });
  const sameOrder = held.base === base && held.view === view;
  let cursors = sameOrder ? held.cursors : [];
  // The URL stays the same on expiry, but a cursor from the offer order cannot page the queue.
  if (!sameOrder) setHeld({ base, view, cursors });
  const later = useReads(cursors.map((c) => withCursor(base, c))) as Read<TicketsAnswer>[];
  const reads = [first];
  let next = nextCursor(first.data);
  for (const [i, page] of later.entries()) {
    // Polls can finish out of order. Only an answered page in this view can
    // confirm (or invalidate) the cursor for the following page.
    if (!reads[i]?.data) break;
    if (next !== cursors[i]) {
      cursors = cursors.slice(0, i);
      setHeld({ base, view, cursors });
      break;
    }
    if (page.data && page.data.offer_view !== view) {
      next = null;
      break;
    }
    reads.push(page);
    next = nextCursor(page.data);
  }
  const loadMore = () => {
    if (next !== null && !cursors.includes(next)) setHeld({ base, view, cursors: [...cursors, next] });
  };
  useEffect(() => {
    if (auto && next !== null && cursors.length < AUTO_PAGES && !cursors.includes(next)) setHeld({ base, view, cursors: [...cursors, next] });
    // `cursors.join` stands for the list: a new array with the same cursors is the same.
  }, [auto, next, base, view, cursors.join('\n')]);
  const seen = new Set<string>();
  const rows: TicketRow[] = [];
  for (const r of reads) {
    if (r.error?.code === 'forbidden' || r.error?.code === 'not-found') break;
    for (const t of Array.isArray(r.data?.tickets) ? r.data.tickets : []) {
      if (!t || typeof t.ticket_id !== 'string' || seen.has(t.ticket_id)) continue;
      seen.add(t.ticket_id);
      rows.push(t);
    }
  }
  return { first, rows, more: next !== null, loadMore, loading: later.some((r) => r.data === undefined && !r.error), laterError: reads.slice(1).find((r) => r.error) };
}

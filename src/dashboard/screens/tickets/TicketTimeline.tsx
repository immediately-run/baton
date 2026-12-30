import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { span, toMs } from '../../lib/format';
import { ExtLink } from '../../lib/links';
import { useRead, useReads, type Read } from '../../lib/reads';
import { Text } from '../../lib/Text';
import { JsonText } from '../../lib/View';
import { Empty, ErrorNote, Loading, Section, UtcTime } from '../../lib/ui';
import { RunnerLink } from './parts';
import type { HistoryAnswer, HistoryRow, TicketShow } from './types';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A pointer to an input or an output (R-BTN-82): an `https://` URI is a link only where the
 *  client's link rule passes it; any other URI — `git:`, `s3://` — is text, with its digest. */
export function Pointer({ value }: { value: unknown }) {
  if (typeof value === 'string') return /^https:\/\//.test(value) ? <ExtLink href={value} showHost /> : <Text mono value={value} />;
  if (!isObj(value)) return <JsonText value={value} />;
  const uri = typeof value.uri === 'string' ? value.uri : null;
  return (
    <span className="tp-pointer">
      {typeof value.name === 'string' ? <><Text value={value.name} />: </> : null}
      {uri === null ? ('value' in value ? <JsonText value={value.value} /> : <span className="mut">—</span>) : /^https:\/\//.test(uri) ? <ExtLink href={uri} showHost /> : <Text mono value={uri} />}
      {typeof value.digest === 'string' ? <span className="mut"> · <Text mono value={value.digest} /></span> : null}
      {typeof value.from_leg === 'string' ? <span className="mut"> · from <Text mono value={value.from_leg} /></span> : null}
    </span>
  );
}

export function Pointers({ list }: { list: unknown }) {
  if (!Array.isArray(list) || list.length === 0) return null;
  return <ul className="tp-pointers">{list.map((p, i) => <li key={i}><Pointer value={p} /></li>)}</ul>;
}

const EVENTS: Record<string, string> = {
  claimed: 'Claim taken', 'leg-started': 'Leg started', 'leg-finished': 'Leg finished',
  'leg-abandoned': 'Leg ended without finishing', 'position-confirmed': 'Position confirmed',
  'git-moved': 'Position changed on sync', 're-routed': 'Route changed', blocked: 'Blocked',
  unblocked: 'Block cleared', 'decision-opened': 'Decision opened', 'decision-answered': 'Decision answered',
  inputs: 'Inputs recorded', outputs: 'Outputs recorded', discrepancy: 'Discrepancy recorded',
  spawned: 'Child ticket created', 'fact-arrival': 'Outside arrival recorded',
  'arrival-unapplied': 'Outside arrival not applied', 'question-posted': 'Question posted',
  'question-answered': 'Question answered', 'question-expired': 'Question expired', condition: 'Condition recorded',
  'reconcile-queued': 'Reconciliation queued',
};

function HistoryEvent({ row, repository }: { row: HistoryRow; repository: string }) {
  const d = isObj(row.detail) ? row.detail : null;
  const label = row.kind === 'override'
    ? d?.hold === 1 ? 'Hold set' : (d?.hold === 0 || d?.hold_lifted === true) ? 'Hold lifted'
      : d?.expedite === 1 ? 'Expedite set' : d?.expedite === 0 ? 'Expedite cleared'
        : d?.retry_after != null ? 'Retry delayed' : 'Override changed'
    : Object.hasOwn(EVENTS, row.kind) ? EVENTS[row.kind] : null;
  const actor = row.actor ?? d?.actor ?? d?.by;
  const reason = d?.end_reason ?? d?.hold_reason ?? d?.reason ?? d?.why;
  return <>
    <div><strong>{label ?? <>Unrecognized event: <Text value={row.kind} /></>}</strong>
      {row.leg ? <> · <Text mono value={row.leg} /></> : null}{row.run != null ? <> · run <Text value={row.run} /></> : null}
      {row.reached ? <> · reached <Text mono value={row.reached} /></> : null}
      {row.next_leg ? <> · next: <Text mono value={row.next_leg} /></> : null}
    </div>
    {actor != null || row.runner_id != null ? <div>By {actor != null ? <Text value={actor} /> : <RunnerLink runner={{ runner_id: row.runner_id }} repository={repository} />}</div> : null}
    {reason != null ? <div>Reason: <Text value={reason} /></div> : null}
    {d?.end_detail != null ? <div><Text value={d.end_detail} /></div> : null}
    {d?.omitted != null ? <div>Event details omitted: <Text value={d.omitted} /></div> : null}
    {d?.retry_after != null ? <div>Until <UtcTime at={d.retry_after} /></div> : null}
    <details><summary>Event details · <Text value={row.id} /></summary>
      <UtcTime at={row.at} exact />
      <Pointers list={row.inputs ?? d?.inputs} />
      <Pointers list={d?.outputs} />
      <JsonText value={row} />
    </details>
  </>;
}

export function useHistory(path: string) {
  const first = useRead<HistoryAnswer>(path);
  const [paging, setPaging] = useState<{ befores: number[]; head: HistoryAnswer; retained: HistoryRow[] } | null>(null);
  const befores = paging?.befores ?? [];
  const older = useReads(befores.map((b) => `${path}${path.includes('?') ? '&' : '?'}before=${b}`)) as Read<HistoryAnswer>[];
  const reads = [first, ...older];
  const rows = new Map(paging?.retained.map((row) => [row.id, row]));
  const head = first.data;
  // The head moves but older cursors do not. Keep displaced head rows; if the head jumped
  // past the whole previous page, restart at the new head rather than silently skip a range.
  if (paging && head && head !== paging.head) {
    if (head.rows.some((row) => rows.has(row.id))) {
      for (const row of head.rows) rows.set(row.id, row);
      setPaging({ ...paging, head, retained: [...rows.values()] });
    } else setPaging(null);
  }
  for (const read of reads) for (const row of read.data?.rows ?? []) rows.set(row.id, row);
  const last = reads[reads.length - 1];
  const next = last.data?.next_before;
  const lastOlder = older.findLast((r) => r.data)?.data;
  return {
    rows: [...rows.values()].sort((a, b) => b.id - a.id), error: reads.find((r) => r.error)?.error,
    loading: reads.some((r) => r.loading),
    cutoff: lastOlder ? lastOlder.next_before : (befores[0] ?? head?.next_before),
    more: typeof next === 'number' && !befores.includes(next) && head ? () => {
      setPaging(paging ? { ...paging, befores: [...befores, next] } : { befores: [next], head, retained: head.rows });
    } : null,
  };
}

export function duration(start: unknown, end: unknown) {
  const a = toMs(start);
  const b = toMs(end);
  return a != null && b != null && b >= a ? span(b - a) : 'Unavailable';
}

// S-BTN-465: the two streams and attempts have already been interleaved. An override,
// question, decision, unknown kind or missing cause is a boundary, even on a time tie.
function repetition(row: HistoryRow) {
  const d = isObj(row.detail) ? row.detail : null;
  if (row.kind !== 'arrival-unapplied' || !d?.why || d.omitted || toMs(row.at) == null) return null;
  return JSON.stringify([row.kind, row.leg, d.station, d.why]);
}

function RepeatDetails({ summary, children }: { summary: string | null; children: ReactNode }) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  useLayoutEffect(() => {
    if (summary === null && disclosure.current) disclosure.current.open = true;
  }, [summary]);
  return <details ref={disclosure}><summary hidden={summary === null}>{summary}</summary>
    <ol className="tp-timeline">{children}</ol>
  </details>;
}

export function TicketTimeline({ base, history, attempts, repository }: {
  base: string; history: ReturnType<typeof useHistory>; attempts: TicketShow['attempts']; repository: string;
}) {
  const overrides = useHistory(`${base}/history?stream=overrides`);
  const previous = useRef(new Map<string, number>());
  const nextId = useRef(0);
  const events = [
    ...[history, overrides].flatMap((stream, i) => stream.rows.map((row) => ({
      key: `${i}:${row.id}`, at: toMs(row.at), repeat: i === 0 ? repetition(row) : null, row,
      body: <HistoryEvent row={row} repository={repository} />,
      cutoff: row.id === stream.cutoff ? `Earlier ${i === 0 ? 'course' : 'override'} events are not shown yet.` : null,
    }))),
    ...(attempts ?? []).map((a) => ({
      key: `claim:${a.claim_id}`, at: toMs(a.ended_at ?? a.started_at), repeat: null, row: null, body: <>
        <div><strong>Claim attempt <Text value={a.run} /></strong> · <RunnerLink runner={a} repository={repository} /></div>
        <div>Started at <UtcTime at={a.started_at} />{a.ended_at != null ? <> · Ended at <UtcTime at={a.ended_at} /> · Duration: {duration(a.started_at, a.ended_at)}</> : null}</div>
        <div>{a.end_reason ? <>Outcome: <Text value={a.end_reason} /></> : 'No outcome recorded'}</div>
        {a.detail ? <div><Text value={a.detail} /></div> : null}
        <details><summary>Claim details · <Text value={a.claim_id} /></summary>
          <div>Started at <UtcTime at={a.started_at} exact /></div>
          {a.ended_at != null && <div>Ended at <UtcTime at={a.ended_at} exact /></div>}
        </details>
      </>, cutoff: null,
    })),
  ].sort((a, b) => (b.at ?? -Infinity) - (a.at ?? -Infinity));
  const groups: (typeof events)[] = [];
  for (const event of events) {
    const last = groups.at(-1);
    if (event.repeat && last?.[0].repeat === event.repeat && !last.at(-1)?.cutoff) last.push(event);
    else groups.push([event]);
  }
  // Carry a repeat group's identity through overlap, whichever end gained rows.
  // Keep the singleton in that same structure so its event and disclosure stay mounted.
  const identities = new Map<string, number>();
  const used = new Set<number>();
  let serial = nextId.current;
  const keyedGroups = groups.map(group => {
    if (!group[0].repeat) return { group, id: group[0].key };
    const id = group.map(event => previous.current.get(event.key))
      .find(key => key !== undefined && !used.has(key)) ?? serial++;
    used.add(id);
    for (const event of group) identities.set(event.key, id);
    return { group, id: `repeat:${id}` };
  });
  useLayoutEffect(() => {
    previous.current = identities;
    nextId.current = serial;
  });
  const entry = ({ key, at, body, cutoff }: typeof events[number], grouped = false) => <li key={key}>
    <div className="tp-event-time">{at == null ? 'Time not recorded' : <UtcTime at={at} />}</div>
    <div>{body}{cutoff && !grouped ? <div className="mut">{cutoff}</div> : null}</div>
  </li>;
  const loading = history.loading || overrides.loading;
  return <Section title="Timeline" hint="Newest first · recorded events only">
    {history.error ? <ErrorNote error={history.error} what="The course history" /> : null}
    {overrides.error ? <ErrorNote error={overrides.error} what="The override history" /> : null}
    {events.length ? <ol className="tp-timeline" aria-label="Ticket events">{keyedGroups.map(({ group, id }) => {
      const newest = group[0];
      const oldest = group[group.length - 1];
      if (!newest.repeat || !newest.row) return entry(newest);
      const row = newest.row;
      const d = isObj(row.detail) ? row.detail : null;
      const repeated = group.length > 1;
      return <li key={id} className={repeated ? undefined : 'tp-single-repeat'}>
        <div hidden={!repeated} className="tp-event-time"><UtcTime at={newest.at} /> back to <UtcTime at={oldest.at} /></div>
        <div>
          {repeated && <div><strong>{EVENTS[row.kind]} · {group.length} times</strong> <Text mono value={row.leg ?? ''} />
            <div><Text value={d?.why ?? ''} /></div>
          </div>}
          <RepeatDetails summary={repeated ? `Show ${group.length} events through #${row.id}` : null}>
            {group.map(event => entry(event, repeated))}
          </RepeatDetails>
          {repeated && oldest.cutoff && <div className="mut">{oldest.cutoff}</div>}
        </div>
      </li>;
    })}</ol> : !loading && !history.error && !overrides.error ? <Empty>No events recorded in the available history.</Empty> : null}
    {loading ? <Loading /> : null}
    {history.more || overrides.more ? <p className="tp-more">
      {history.more ? <button type="button" className="btn" onClick={history.more}>Earlier course events</button> : null}
      {overrides.more ? <button type="button" className="btn" onClick={overrides.more}>Earlier override events</button> : null}
    </p> : null}
  </Section>;
}

import { useState } from 'react';
import { toMs } from '../../lib/format';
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
  'decision-withdrawn': 'Decision withdrawn',
  inputs: 'Inputs recorded', outputs: 'Outputs recorded', discrepancy: 'Discrepancy recorded',
  spawned: 'Child ticket created', 'fact-arrival': 'Outside arrival recorded',
  'arrival-unapplied': 'Outside arrival not applied', 'question-posted': 'Question posted',
  'question-answered': 'Question answered', 'question-expired': 'Question expired', condition: 'Condition recorded',
  'reconcile-queued': 'Reconciliation queued',
};

function HistoryEvent({ row, repository }: { row: HistoryRow; repository: string }) {
  const d = isObj(row.detail) ? row.detail : null;
  const label = row.kind === 'override'
    ? d?.execution === 'external' ? 'Moved outside the factory' : d?.execution === 'factory' ? 'Returned to factory'
      : d?.hold === 1 ? 'Hold set' : (d?.hold === 0 || d?.hold_lifted === true) ? 'Hold lifted'
      : d?.expedite === 1 ? 'Expedite set' : d?.expedite === 0 ? 'Expedite cleared'
        : d?.retry_after != null ? 'Retry delayed' : 'Override changed'
    : Object.hasOwn(EVENTS, row.kind) ? EVENTS[row.kind] : null;
  const actor = row.actor ?? d?.actor ?? d?.by;
  const reason = d?.end_reason ?? d?.hold_reason ?? d?.reason;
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
    <details><summary>Event details</summary>
      <Pointers list={row.inputs ?? d?.inputs} />
      <Pointers list={d?.outputs} />
      <JsonText value={row} />
    </details>
  </>;
}

function useHistory(path: string) {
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

export function TicketTimeline({ base, attempts, repository }: { base: string; attempts: TicketShow['attempts']; repository: string }) {
  const history = useHistory(`${base}/history`);
  const overrides = useHistory(`${base}/history?stream=overrides`);
  const events = [
    ...[history, overrides].flatMap((stream, i) => stream.rows.map((row) => ({
      key: `${i}:${row.id}`, at: toMs(row.at), body: <HistoryEvent row={row} repository={repository} />,
      cutoff: row.id === stream.cutoff ? `Earlier ${i === 0 ? 'course' : 'override'} events are not shown yet.` : null,
    }))),
    ...(attempts ?? []).map((a) => ({
      key: `claim:${a.claim_id}`, at: toMs(a.ended_at ?? a.started_at), body: <>
        <div><strong>Claim attempt <Text value={a.run} /></strong> · <RunnerLink runner={a} repository={repository} /></div>
        <div>Started <UtcTime at={a.started_at} />{a.ended_at != null ? <> · ended <UtcTime at={a.ended_at} /></> : null}</div>
        <div>{a.end_reason ? <>Outcome: <Text value={a.end_reason} /></> : 'No outcome recorded'}</div>
        {a.detail ? <div><Text value={a.detail} /></div> : null}
        <details><summary>Claim details</summary>Claim ID: <Text mono value={a.claim_id} /></details>
      </>, cutoff: null,
    })),
  ].sort((a, b) => (b.at ?? -Infinity) - (a.at ?? -Infinity));
  const loading = history.loading || overrides.loading;
  return <Section title="Timeline" hint="Newest first · recorded events only">
    {history.error ? <ErrorNote error={history.error} what="The course history" /> : null}
    {overrides.error ? <ErrorNote error={overrides.error} what="The override history" /> : null}
    {events.length ? <ol className="tp-timeline" aria-label="Ticket events">{events.map(({ key, at, body, cutoff }) => <li key={key}>
      <div className="tp-event-time">{at == null ? 'Time not recorded' : <UtcTime at={at} />}</div>
      <div>{body}{cutoff ? <div className="mut">{cutoff}</div> : null}</div>
    </li>)}</ol> : !loading && !history.error && !overrides.error ? <Empty>No events recorded in the available history.</Empty> : null}
    {loading ? <Loading /> : null}
    {history.more || overrides.more ? <p className="tp-more">
      {history.more ? <button type="button" className="btn" onClick={history.more}>Earlier course events</button> : null}
      {overrides.more ? <button type="button" className="btn" onClick={overrides.more}>Earlier override events</button> : null}
    </p> : null}
  </Section>;
}

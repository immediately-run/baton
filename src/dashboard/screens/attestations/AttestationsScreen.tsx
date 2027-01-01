// AttestationsScreen.tsx — `/repositories/{r}/attestations` (B-213; BATON_SPEC §12.8 R-BTN-181,
// R-BTN-185): the repository's typed statements with their writers, from `attestation.list`.
// The read combines stored work attestations with legacy answer, arrival and evidence records.
// `?subject=`, `?type=` and `?live=1` are the URL's; the read's cursor pages it.
//
// Adding one is the registry's to offer and the read's to allow (`writable_types`): no entry
// lets a session write an attestation (an administrator is no owner, R-BTN-57; the owner's
// session is B-76), so the page names the CLI line and draws no write form. The exact value
// is always pretty-printed text, never a schema projection or markup (§12.3).
//
// Each row leads with what was reported, about what, by whom and until when (§11.4, S-BTN-477);
// the exact type, id, writer credential, domain, times and raw value are one disclosure away.
// An attestation is a report with provenance, not proof: the page says who reported it and
// never that it is true. The type filter offers the types this page can name plus the ones the
// read lists, beside the exact input; a type neither names stays selectable and is drawn verbatim.
import { Controls } from '../../app/controls/Controls';
import { ReadGate } from '../../app/Refusal';
import { navigate, useSearch } from '../../app/router';
import { useRead } from '../../lib/reads';
import { Definition } from '../../lib/Definition';
import { Text, textOf } from '../../lib/Text';
import { CliLine, KeyValues, NotBuiltNote, PageHeader, Pager, RelTime, Section, UtcTime, usePager } from '../../lib/ui';
import { JsonText } from '../../lib/View';
import type { ScreenProps } from '../contract';
import { CardTable, queryOf, TicketLink, withQuery } from '../conditions/kit';
import { Exact, own } from '../credentials/kit';

/** One attestation as `attestation.list` answers it (R-BTN-181's row shape). */
export interface Attestation {
  id: number | string;
  type: string;
  subject: { ticket?: string; head?: string; commit?: string } | string | null;
  value: unknown;
  writer: { credential: string | null; class: string } | null;
  domain: string | null;
  at: number;
  lapses_at: number | null;
  revoked_at: number | null;
  superseded_by?: number | null;
}

export interface AttestationList {
  attestations: Attestation[];
  next_cursor?: string;
  writable_types: string[];
  writable_why?: string | null;
  types?: string[];
  not_built?: Record<string, string>;
}

/** An in-force row passes all three validity checks used by the read's live filter. */
export function stateOf(a: Pick<Attestation, 'lapses_at' | 'revoked_at' | 'superseded_by'>, now: number): 'revoked' | 'superseded' | 'lapsed' | 'in force' {
  if (a.revoked_at != null) return 'revoked';
  if (a.superseded_by != null) return 'superseded';
  if (a.lapses_at != null && a.lapses_at <= now) return 'lapsed';
  return 'in force';
}

/** The attestation types this page can name: what a statement of the type reports. The key is
 *  the exact schema id (R-BTN-181); any other type is drawn by that id alone. */
export const KNOWN_TYPES: Record<string, readonly [label: string, reports: string]> = {
  'std:decision@1': ['Decision', 'The option chosen on a step that waits for a person.'],
  'std:arrival@1': ['Arrival', 'Where a leg reached and which leg comes next.'],
  'std:evidence@1': ['Evidence', 'A reference to possible outside work or to a refused arrival.'],
  'std:approval@1': ['Approval', 'A person’s approval of a ticket change.'],
  'std:review@1': ['Review', 'A review of a change at its exact head.'],
  'std:wrote@1': ['Writing run', 'A writing run’s observed start and reported end.'],
};

/** What each writer class of R-BTN-181 is, in a few words. An unknown class is drawn verbatim. */
const WRITER_CLASS: Record<string, string> = {
  human: 'a person', owner: 'an owner key', member: 'a member', baton: 'Baton itself', runner: 'a runner',
  sync: 'the repository’s sync', session: 'a person’s session', admin: 'an administrator', instrument: 'an instrument',
};

/** The filter's options: every type this page names and every type the read lists, then the
 *  type in the URL if neither has it, so an unfamiliar exact filter is never dropped. */
export function typeOptions(held: readonly unknown[], selected: string): string[] {
  const listed = held.filter((t): t is string => typeof t === 'string' && t !== '');
  return [...new Set([...Object.keys(KNOWN_TYPES).filter((t) => listed.includes(t) || t === selected), ...listed, ...(selected ? [selected] : [])])];
}

const optionLabel = (type: string) => {
  const known = own(KNOWN_TYPES, type);
  return known ? `${known[0]} — ${type}` : `${type} (no description)`;
};

function Subject({ subject, repository }: { subject: Attestation['subject']; repository: string }) {
  if (subject && typeof subject === 'object') {
    const ticket = typeof subject.ticket === 'string' ? subject.ticket : null;
    const head = typeof subject.head === 'string' ? subject.head : null;
    const commit = typeof subject.commit === 'string' ? subject.commit : null;
    if (ticket || head || commit) return <>
      {ticket ? <div>ticket <TicketLink id={ticket} repository={repository} /></div> : null}
      {head ? <div>head <Text mono value={head} /></div> : null}
      {commit ? <div>commit <Text mono value={commit} /></div> : null}
    </>;
  }
  return <Text mono value={subject} />;
}

const REPORT_FIELD: Record<string, readonly [key: string, label: string]> = {
  'std:decision@1': ['option', 'Option chosen'],
  'std:arrival@1': ['reached', 'Station reached'],
  'std:evidence@1': ['kind', 'Finding'],
  'std:review@1': ['run_id', 'Review run'],
  'std:approval@1': ['view', 'Approved view'],
  'std:wrote@1': ['head', 'Reported head'],
};

function Reported({ type, value }: Pick<Attestation, 'type' | 'value'>) {
  const known = own(KNOWN_TYPES, type);
  const field = own(REPORT_FIELD, type);
  const reported = field && value !== null && typeof value === 'object'
    ? own(value as Record<string, unknown>, field[0]) : undefined;
  return (
    <>
      {known ? <strong>{known[0]}</strong> : <strong>Unfamiliar type</strong>}
      {field && typeof reported === 'string' && reported !== '' ? <div>{field[1]}: <Text mono value={reported} /></div> : null}
      <div className="sub-line">{known ? known[1] : 'This page has no description of this type. Its exact id is below; read the raw value before relying on it.'}</div>
      <div className="sub-line">type <Text mono value={type} /></div>
    </>
  );
}

function Writer({ writer }: { writer: Attestation['writer'] }) {
  if (!writer || typeof writer !== 'object') return <span className="mut">not recorded</span>;
  const known = own(WRITER_CLASS, writer.class);
  return (
    <>
      {known ?? 'an unfamiliar writer class'}
      <div className="sub-line"><Text value={writer.class} />{writer.credential ? <> · <Text mono value={writer.credential} /></> : null}</div>
    </>
  );
}

function Validity({ a, now }: { a: Attestation; now: number }) {
  const state = stateOf(a, now);
  return (
    <>
      <Text value={state} />
      <div className="sub-line">
        {state === 'revoked' ? <>revoked <RelTime at={a.revoked_at} /></>
          : state === 'superseded' ? 'replaced by another attestation'
          : a.lapses_at != null ? <>{state === 'lapsed' ? 'lapsed' : 'lapses'} <RelTime at={a.lapses_at} /></>
            : 'no end recorded'}
      </div>
    </>
  );
}

export function AttestationsScreen({ params }: ScreenProps) {
  const repository = params.repository;
  const search = useSearch();
  const query = queryOf(search);
  const subject = query.get('subject') ?? '';
  const type = query.get('type') ?? '';
  const live = query.get('live') === '1';
  const pager = usePager();
  const set = (changes: Record<string, string | null>) => {
    pager.first();
    navigate(withQuery(search, changes), { replace: true });
  };
  const q = new URLSearchParams();
  if (subject) q.set('subject', subject);
  if (type) q.set('type', type);
  if (live) q.set('live', '1');
  if (pager.after) q.set('cursor', pager.after);
  const text = q.toString();
  const read = useRead<AttestationList>(`/v1/repositories/${encodeURIComponent(repository)}/attestations${text ? `?${text}` : ''}`);
  const now = Date.now();
  const options = typeOptions(Array.isArray(read.data?.types) ? read.data.types : [], type);
  return (
    <div className="repository-settings">
      <PageHeader title="Attestations" sub="What Baton was told about this repository’s tickets: what was reported, about what, by whom and until when." />
      <p className="page-note mut">
        An attestation is a report, not proof. It records that a writer made a statement; whether it counts depends on who the writer is and whether the statement is still in force.
      </p>
      <form className="filters" onSubmit={(e) => e.preventDefault()}>
        <label>Subject <input className="input" type="search" aria-label="Subject" placeholder="a ticket id" value={subject} onChange={(e) => set({ subject: e.target.value.trim() })} /></label>
        <label>Known type{' '}
          <select className="input" aria-label="Known attestation type" value={type} onChange={(e) => set({ type: e.target.value || null })}>
            <option value="">Any type</option>
            {options.map((t) => <option key={t} value={t}>{optionLabel(t)}</option>)}
          </select>
        </label>
        <label>Exact type <input className="input" type="search" aria-label="Attestation type" placeholder="std:decision@1" value={type} onChange={(e) => set({ type: e.target.value.trim() })} /></label>
        <label><input type="checkbox" checked={live} onChange={(e) => set({ live: e.target.checked ? '1' : null })} /> In force only</label>
      </form>
      <ReadGate read={read} entity="repository" id={repository}>
        {(data) => {
          const rows = Array.isArray(data.attestations) ? data.attestations : [];
          const writable = Array.isArray(data.writable_types) ? data.writable_types : [];
          const held = Array.isArray(data.types) ? data.types : [];
          return (
            <>
              <Section title="Attestations" count={rows.length} hint="Newest first.">
                <CardTable
                  label="Attestations of the repository"
                  empty="No attestation matches."
                  rows={rows}
                  rowKey={(a, i) => `${textOf(a.id)} ${i}`}
                  rowClass={(a) => (stateOf(a, now) === 'in force' ? undefined : 'row-lapsed')}
                  columns={[
                    { head: 'Reported', rowHeader: true, cell: (a) => <Reported type={a.type} value={a.value} /> },
                    { head: 'About', cell: (a) => <Subject subject={a.subject} repository={repository} /> },
                    { head: 'Reported by', cell: (a) => <Writer writer={a.writer} /> },
                    { head: 'When', cell: (a) => <RelTime at={a.at} /> },
                    { head: 'Validity', cell: (a) => <Validity a={a} now={now} /> },
                    { head: 'Details', cell: (a) => (
                      <div className="value-cell">
                        <Exact summary={<>Raw value and exact fields<span className="exact-of"> of attestation <Text value={a.id} /></span></>}>
                          <KeyValues rows={[
                            ['id', <Text mono value={a.id} />],
                            ['type', <Text mono value={a.type} />],
                            ['subject', <Text mono value={a.subject} />],
                            ['writer class', <Text mono value={a.writer?.class} />],
                            ['writer credential', <Text mono value={a.writer?.credential} />],
                            ['domain', a.domain ? <Text mono value={a.domain} /> : <span className="mut">none recorded</span>],
                            ['reported at', <UtcTime at={a.at} />],
                            ['lapses at', a.lapses_at != null ? <UtcTime at={a.lapses_at} /> : <span className="mut">none recorded</span>],
                            ['revoked at', a.revoked_at != null ? <UtcTime at={a.revoked_at} /> : <span className="mut">not revoked</span>],
                            ...(a.superseded_by != null ? [['superseded_by', <Text mono value={a.superseded_by} />] as const] : []),
                          ]} />
                          <p className="sub-line">Value, as reported:</p>
                          <JsonText value={a.value} />
                        </Exact>
                      </div>
                    ) },
                  ]}
                />
                <Pager pager={pager} next={data.next_cursor} />
                {held.length > 0 ? (
                  <p className="mut">
                    Types listed by the read: {held.map((t, i) => <span key={textOf(t)}>{i ? ', ' : ''}<Text mono value={t} /></span>)}.
                  </p>
                ) : null}
                <Definition term="Attestation" />
                {data.not_built?.store ? <NotBuiltNote what="The store of every other attestation type, with lapses and revocation" ticket={data.not_built.store} /> : null}
              </Section>
              <Section title="Add attestation">
                {/* Drawn from the registry, and only for a type the read says this caller may
                    write. No entry lists a session today, so none is drawn. */}
                <Controls view="repository/attestations" allowed={writable.length > 0 ? ['attestation.add'] : []} target={{ repository }} />
                {writable.length > 0
                  ? <p>Your key may write {writable.map((t, i) => <span key={textOf(t)}>{i ? ', ' : ''}<Text mono value={t} /></span>)}.</p>
                  : <p className="mut">This page writes no attestation{data.writable_why ? <> — <Text value={data.writable_why} /></> : null}.</p>}
                <Exact summary="Command that records a person’s answer">
                  <p>A person’s answer is written where an owner key or a human-only key is:</p>
                  <p className="needs-line"><CliLine>baton decision answer -i KEY <Text value={repository} />:&lt;ticket&gt; &lt;option&gt;</CliLine></p>
                </Exact>
              </Section>
            </>
          );
        }}
      </ReadGate>
    </div>
  );
}

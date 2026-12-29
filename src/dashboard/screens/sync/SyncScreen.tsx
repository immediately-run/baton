// SyncScreen.tsx — `/repositories/{r}/sync` (B-220; BATON_SPEC §4.3 R-BTN-11, R-BTN-62, §4.7
// R-BTN-85, §16.1 R-BTN-28): the sync view of one repository, from `repo.sync`, in this
// order — allocation, accepted update, pending request, dispatch failure, version advice,
// diagnostics, observations, last post, dispatches, held history and discrepancies. `?since=`
// (`1d`, `7d`, `30d`) is the URL's.
//
// Every control is a registry entry `ui.view` places here, drawn only where the read's
// `allowed` names it: Resync and Accept are one click; Cut over opens the confirm
// dialog, which sends `confirm: true` (§12.2). Confirm adoption lives on the Board.
// A forced resync onto a rewritten head is not built (R-BTN-11) and is no
// control: the page says so, and a rewritten history arrives as a held post to accept. The
// page holds no sync logic; every value is the read's text (§12.3), and the forge link is
// built from `web_base` alone (R-BTN-92).
import { FORGE_SHAPES, isForge } from '../../../core/forges';
import { useMemo } from 'react';
import { Controls } from '../../app/controls/Controls';
import { ReadGate } from '../../app/Refusal';
import { navigate, pathOrNull, useSearch, Link } from '../../app/router';
import { shortSha, span } from '../../lib/format';
import { ExtLink } from '../../lib/links';
import { useRead } from '../../lib/reads';
import { Text, textOf } from '../../lib/Text';
import type { RepoRow } from '../../lib/types';
import { Badge, Band, Empty, ErrorNote, KeyValues, Mono, PageHeader, RelTime, Section, StatusMark, Tabs, UtcTime, useClock } from '../../lib/ui';
import { Allocation, SyncClient, SyncSummary } from './SyncStatus';
import type { ScreenProps } from '../contract';
import { CardTable, queryOf, withQuery } from '../conditions/kit';

/** `repo.sync` (B-201). Every field is a read's value, untrusted beyond its shape. */
export interface SyncView {
  repository: string;
  diagnostics?: Record<string, Record<string, unknown>[]>;
  scope_findings?: { id: number; target: string; detail: { pusher?: string }; updated_at: number }[];
  sync_client?: { version: string | null; min?: string | null; recommended?: string | null; behind: boolean; missing_evidence: boolean };
  sync_wanted_at?: number | null;
  head: { sha: string; parent_sha: string | null; received_at: number | null; ticket_count: number | null; observation: number; source: { kind: string; versions: string | null } | null } | null;
  observation: { last: number; last_handed_out: number; outstanding: { number: number; handed_out_at: number; age_s: number; void: boolean } | null };
  last_post: { at: number; sha: string | null; accepted?: boolean; code?: string } | null;
  dispatch: {
    sync_workflow: string | null;
    adapter_configured?: boolean;
    last_sync_dispatch_at: number | null;
    window: { last_dispatch_at: number; trailing_at: number | null } | null;
    last_resync_request_at: number | null;
    last_refusal: { at: number; workflow: unknown; reason: unknown } | null;
  };
  held: { sha: string; parent_sha: string | null; head_sha: string | null; ticket_count: number; received_at: number; auto_accept_at: number; accepted_at?: number | null }[];
  mode?: { mode: string; cutover_at: number | null };
  adoptions?: Record<string, unknown>[];
  discrepancies: { since: number; by_kind: Record<string, number>; rows: Discrepancy[]; truncated: boolean };
  allowed: string[];
  not_built?: Record<string, string>;
}

export interface Discrepancy {
  id: number;
  ticket_id: string | null;
  claim_id: number | null;
  at: number;
  sub?: string;
  kind?: string;
  baton?: unknown;
  git?: unknown;
  observation?: number | null;
  reason?: unknown;
  workflow?: unknown;
}

/** R-BTN-62: an outstanding number is marked once it has waited this long — the sync that took
 *  it has not posted, and at ten minutes the number is void. */
export const OUTSTANDING_MARK_S = 600;

const WINDOWS: Record<string, number> = { '1d': 1, '7d': 7, '30d': 30 };
const HOUR = 3_600_000;

/** The read's `since` for a window: the hour's start, moved up — so the path is stable through
 *  an hour of polls and never reaches further back than the window. The default window is the
 *  read's own, and sends nothing. */
export function sinceOf(window: string, now: number): string | null {
  const days = WINDOWS[window];
  if (!days || window === '7d') return null;
  return new Date(Math.ceil((now - days * 86_400_000) / HOUR) * HOUR).toISOString();
}

/** A commit on the repository's forge, built from `web_base` (R-BTN-92); a plain `git`
 *  repository has no page for one. Drawn through `ExtLink`, which applies the link rule. */
export function commitHref(row: Pick<RepoRow, 'forge' | 'web_base'> | null, sha: unknown): string | null {
  if (!row || typeof row.web_base !== 'string' || typeof sha !== 'string' || !/^[0-9a-f]{7,64}$/.test(sha)) return null;
  const base = row.web_base.replace(/\/+$/, '');
  const commit = isForge(row.forge) ? FORGE_SHAPES[row.forge].commit : null;
  return commit ? `${base}${commit}${sha}` : null;
}

function Sha({ sha, row }: { sha: unknown; row: RepoRow | null }) {
  if (typeof sha !== 'string' || sha === '') return <span className="mut">—</span>;
  const href = commitHref(row, sha);
  return href ? <ExtLink href={href} showHost><Text mono value={shortSha(sha)} /></ExtLink> : <Text mono value={sha} />;
}

/** A value Baton held or git showed (R-BTN-85): a scalar as text, anything else as compact
 *  JSON — text either way. */
function Held({ value, struck }: { value: unknown; struck?: boolean }) {
  if (value === undefined || value === null) return <span className="mut">—</span>;
  return <span className={struck ? 'had' : undefined}><Text value={value} /></span>;
}

function ControlChanges({ changes }: { changes: unknown }) {
  if (!Array.isArray(changes) || !changes.length) return null;
  return <ul>{changes.map((entry: unknown, i) => {
    if (!entry || typeof entry !== 'object') return null;
    const change = entry as Record<string, unknown>;
    const commits: unknown[] = Array.isArray(change.commits) ? change.commits : [change.commit];
    return <li key={i}>
      <Text mono value={change.path} />
      {typeof change.pusher === 'string' ? <> · pusher: <Text mono value={change.pusher} /></> : null}
      {commits.filter((sha) => typeof sha === 'string').map((sha, j) =>
        <span key={j}> · commit: <Text mono value={sha} /></span>)}
    </li>;
  })}</ul>;
}

const only = (allowed: unknown, id: string): string[] => (Array.isArray(allowed) && allowed.includes(id) ? [id] : []);

function Body({ data, repository, row, window, onWindow }: { data: SyncView; repository: string; row: RepoRow | null; window: string; onWindow: (w: string) => void }) {
  const now = useClock();
  const shadow = data.mode?.mode === 'shadow';
  const out = data.observation?.outstanding ?? null;
  const late = out !== null && (out.void === true || out.age_s >= OUTSTANDING_MARK_S);
  const held = Array.isArray(data.held) ? data.held : [];
  // Use the entire commit when a short label would identify two different actions.
  const prefixes = new Set<string>();
  const ambiguous = new Set<string>();
  for (const { sha } of held) {
    const prefix = shortSha(sha);
    if (prefixes.has(prefix)) ambiguous.add(prefix);
    prefixes.add(prefix);
  }
  const heldName = (sha: string) => ambiguous.has(shortSha(sha)) ? sha : shortSha(sha);
  const disc = data.discrepancies ?? { since: null, by_kind: {}, rows: [], truncated: false };
  const rows = Array.isArray(disc.rows) ? disc.rows : [];
  const kinds = Object.entries(disc.by_kind ?? {});
  const d = data.dispatch ?? ({} as SyncView['dispatch']);
  const dispatchBlocked = data.diagnostics?.forge_secret_missing?.some(issue => issue.use === 'dispatch');
  const postAccepted = data.last_post?.accepted;
  const diagnostics = Object.entries(data.diagnostics ?? {}).filter(([kind, items]) =>
    kind !== 'sync_late' && Array.isArray(items) && items.length);
  return (
    <>
      <Band tone={shadow ? 'warn' : 'mut'}>
        <div className="sync-line">
          {shadow ? <Badge>SHADOW</Badge> : data.mode?.mode === 'cut-over' ? <Badge tone="ok">cut-over</Badge> : null}
          <span className="sync-grow">
            <Allocation mode={data.mode?.mode} />
            {shadow ? ' Cutting over permanently transfers assignment to Baton.'
              : data.mode?.mode === 'cut-over' && data.mode.cutover_at != null && <> Cut over <RelTime at={data.mode.cutover_at} />.</>}
          </span>
          <Controls view="repository/sync" allowed={only(data.allowed, 'repo.cutover')} target={{ repository }} label="Mode" />
        </div>
      </Band>

      <Section title="Sync status">
        <SyncSummary data={data} />
        {data.head && <>
          <p>Accepted commit <Sha sha={data.head.sha} row={row} /> · <Text value={data.head.ticket_count ?? 'Unknown number of'} /> tickets
            {data.head.source && <> · source <Text mono value={data.head.source.kind} />{data.head.source.versions && <> (<Text mono value={data.head.source.versions} />)</>}</>}</p>
          <details className="sync-details">
            <summary>Snapshot details</summary>
            <KeyValues rows={[
              ['Commit', <Text mono value={data.head.sha} />],
              ['Parent', <Text mono value={data.head.parent_sha} />],
              ['Received', <UtcTime at={data.head.received_at} />],
              ['Observation', <Text value={data.head.observation} />],
            ]} />
          </details>
        </>}
        <div className="sync-line">
          <p className="sync-grow">Resync records a request for a fresh update. Only an accepted snapshot updates the source shown here.{' '}
            {d.sync_workflow === undefined ? 'Sync workflow information unavailable.'
            : d.sync_workflow === null ? 'No sync workflow is registered for Baton to start.'
            : d.adapter_configured === false ? 'Baton has no dispatch adapter configured to start the workflow.'
            : dispatchBlocked ? 'Baton needs a forge credential to start the workflow.'
            : d.adapter_configured === true ? 'Baton also tries to start the workflow through the forge when dispatch is available.'
            : 'This read does not report whether Baton is configured to start the workflow.'}</p>
          <Controls view="repository/sync" allowed={only(data.allowed, 'repo.resync')} target={{ repository }} label="Resync" />
        </div>
      </Section>
      <SyncClient client={data.sync_client} />
      {data.sync_client?.missing_evidence ? <Band tone="warn">
        The sync CLI did not declare evidence support when Baton listed completions to verify. This warning did not block the post. Ask a repository owner to update the sync workflow’s CLI pin, then resync.
      </Band> : null}
      {diagnostics.length ? <Section title="Sync diagnostics">
        <ul>{diagnostics.map(([kind, rows]) => <li key={kind}>
          <Text value={kind.replace(/_/g, ' ')} />: {rows.length}
          {kind === 'forge_secret_missing' && <> · Baton lacks the credential for the listed operation. An administrator can configure it.</>}
          {kind === 'sync_lapses' && <> · A sync did not post before its observation number expired.</>}
          <ul>{rows.map((entry, i) => <li key={i}>
            {['use', 'issuer', 'lapses', 'sha', 'head_sha', 'from', 'unrecorded', 'waiting_tickets', 'failure'].map((field) => entry[field] == null ? null :
              <span key={field}> <Text value={field.replace(/_/g, ' ')} />: <Text mono value={entry[field]} /></span>)}
            {typeof (entry.at ?? entry.wanted_at ?? entry.last_sync_at) === 'number' ? <> · <RelTime at={entry.at ?? entry.wanted_at ?? entry.last_sync_at} /></> : null}
            {kind === 'unsigned_control' || kind === 'sync_control_changes' ? <ControlChanges changes={entry.changes} /> : null}
          </li>)}</ul>
        </li>)}</ul>
      </Section> : null}
      {data.scope_findings?.length ? <Section title="Unclaimed writes" hint="Pushes by a configured runner account that no open claim covered.">
        <ul>{data.scope_findings.map((finding) => <li key={finding.id}>
          <Text mono value={finding.target} /> · pusher: <Text mono value={finding.detail.pusher} /> · <RelTime at={finding.updated_at} />
          <Controls view="repository/sync" target={{ repository, finding: finding.id }} allowed={['scope.resolve']} label={`Scope finding ${finding.id}`} />
        </li>)}</ul>
      </Section> : null}
      <Section title="Observations" hint="Each sync takes a number before reading the source. It has ten minutes to post.">
        <KeyValues rows={[
          ['last accepted', <Text mono value={data.observation?.last} />],
          ['last handed out', <Text mono value={data.observation?.last_handed_out} />],
          ['outstanding', out === null
            ? <span className="mut">{data.observation?.outstanding === null ? 'No observation outstanding.' : 'Unknown'}</span>
            : (
              <StatusMark
                tone={late ? 'warn' : 'run'}
                label={<>number <Text mono value={out.number} />, handed out {span(out.age_s * 1000)} ago{out.void ? ' — void: the next sync takes a new one' : late ? ' — late' : ''}</>}
              />
            )],
        ]} />
      </Section>

      <Section title="Last post" hint="The most recent snapshot submission Baton judged.">
        {data.last_post ? (
          <div className="sync-line">
            <StatusMark tone={postAccepted === true ? 'ok' : postAccepted === false ? 'warn' : 'mut'}
              label={postAccepted === true ? 'accepted' : postAccepted === false ? 'refused and held' : 'Post status unknown'} />
            <Sha sha={data.last_post.sha} row={row} />
            {data.last_post.sha && <details className="sync-details">
              <summary>Full post commit</summary><Text mono value={data.last_post.sha} />
            </details>}
            <RelTime at={data.last_post.at} />
            {data.last_post.code ? <span><Text mono value={data.last_post.code} />
              {postAccepted === false && data.last_post.code === 'snapshot-rejected' ? ' — a rewritten history is held until it is accepted, or for 24 hours' : null}
            </span> : null}
          </div>
        ) : <Empty>{data.last_post === null ? 'No post is recorded.' : 'Last post unavailable.'}</Empty>}
        <p className="mut">A post refused before it was judged — a lost race, a stale observation — leaves no record here.</p>
      </Section>

      <Section title="Dispatches" hint="What Baton asked the forge to run.">
        <KeyValues rows={[
          ['sync workflow', d.sync_workflow ? <Text mono value={d.sync_workflow} /> : <span className="mut">{d.sync_workflow === null ? 'none' : 'unknown'}</span>],
          ['last sync dispatch', <RelTime at={d.last_sync_dispatch_at} />],
          ['window', d.window ? <>opened <RelTime at={d.window.last_dispatch_at} />{d.window.trailing_at != null ? <> · a trailing dispatch <RelTime at={d.window.trailing_at} /></> : null}</> : <span className="mut">—</span>],
          ['last resync asked here', <RelTime at={d.last_resync_request_at} />],
          ['last recorded refusal', d.last_refusal ? <><RelTime at={d.last_refusal.at} /> · <Text mono value={d.last_refusal.workflow} /> — <Text value={d.last_refusal.reason} /></> : <span className="mut">No refusal details available</span>],
        ]} />
      </Section>

      <Section title="Held posts" count={Array.isArray(data.held) ? held.length : undefined} tone={held.some(h => h.accepted_at === null) ? 'warn' : 'mut'} hint="Baton keeps the current snapshot while rewritten history awaits acceptance.">
        <p>Resync cannot force a history change (<Mono>{data.not_built?.force_resync ?? 'R-BTN-11'}</Mono>). Accepting a held post lets the next sync use that history.</p>
        {held.length === 0 ? <Empty>{Array.isArray(data.held) ? 'No post is held.' : 'Held posts unavailable.'}</Empty> : (
          <ul className="needs-list">
            {held.map((h) => (
              <li className="needs-row" key={textOf(h.sha)}>
                <span className={`needs-kind ${h.accepted_at === undefined ? 'tone-mut' : 'tone-warn'}`}>
                  <span className="needs-glyph" aria-hidden="true">{h.accepted_at === undefined ? '?' : '‖'}</span>
                  <span>{h.accepted_at === undefined ? 'Acceptance unknown' : h.accepted_at === null ? 'Held' : 'Accepted'}</span>
                </span>
                <div className="needs-main">
                  <div className="needs-title"><Sha sha={h.sha} row={row} /> over <Sha sha={h.head_sha} row={row} /> · <Text value={h.ticket_count} /> tickets</div>
                  <details className="sync-details"><summary>Commits for <Text mono value={heldName(h.sha)} /></summary>
                    <KeyValues rows={[['Submitted', <Text mono value={h.sha} />], ['Parent', <Text mono value={h.parent_sha} />], ['Previous head', <Text mono value={h.head_sha} />]]} />
                  </details>
                  <div className="needs-detail">
                    <span>received <RelTime at={h.received_at} /></span>
                    {h.accepted_at === null
                      ? <span>automatic acceptance <RelTime at={h.auto_accept_at} /> (<UtcTime at={h.auto_accept_at} />)</span>
                      : h.accepted_at !== undefined ? <span>accepted <RelTime at={h.accepted_at} /> — the sync’s next post of it becomes the head</span> : null}
                  </div>
                </div>
                <div className="needs-act sync-accept">
                  {h.accepted_at === null && h.sha ? <Controls view="repository/sync" allowed={only(data.allowed, 'repo.accept-post')} target={{ repository, sha: h.sha }} label="Held post"
                    buttonLabel={`Accept held post · ${heldName(h.sha)}`} /> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>


      <Section title="Discrepancies" count={Array.isArray(data.discrepancies?.rows) ? rows.length : undefined} tone={rows.length ? 'warn' : 'mut'}
        hint="Differences between Git and Baton, and refused dispatches. Older events may lack comparison details.">
        <Tabs
          label="Window"
          value={window}
          onChange={onWindow}
          tabs={[{ id: '1d', label: '24 hours' }, { id: '7d', label: '7 days' }, { id: '30d', label: '30 days' }]}
        />
        {kinds.length > 0 ? (
          <p className="mut">{kinds.map(([k, n], i) => <span key={k}>{i ? ' · ' : ''}<Text mono value={k} /> <Text value={n} /></span>)} since <UtcTime at={disc.since} /></p>
        ) : null}
        <CardTable
          label="Discrepancies"
          empty={disc.since == null || !Array.isArray(disc.rows) ? 'Discrepancies unavailable.' : `No discrepancies recorded in the last ${span(Math.max(0, now - disc.since))}.`}
          rows={rows}
          rowKey={(r, i) => `${textOf(r.id)} ${i}`}
          columns={[
            { head: 'Kind', rowHeader: true, cell: (r) => <>
              <Text mono value={r.sub || r.kind || 'Unknown discrepancy'} />
              {r.baton == null && r.git == null && r.workflow == null && r.reason == null &&
                <div>Event <Text value={r.id} /> · comparison unavailable</div>}
            </> },
            { head: 'Ticket', cell: (r) => {
              if (typeof r.ticket_id !== 'string') return <span className="mut">—</span>;
              const at = r.ticket_id.indexOf(':');
              const to = pathOrNull('repository/tickets/{ticket}', { repository, ticket: at > 0 ? r.ticket_id.slice(at + 1) : r.ticket_id });
              // The ticket page's history section holds the row this came from.
              return to ? <Link to={`${to}#history`}><Text mono value={r.ticket_id} /></Link> : <Text mono value={r.ticket_id} />;
            } },
            { head: 'Baton had', cell: (r) => r.workflow != null ? <>Workflow: <Held value={r.workflow} /></> : <Held value={r.baton} struck /> },
            { head: 'Git showed', cell: (r) => r.reason != null ? <>Reason: <Held value={r.reason} /></> : <Held value={r.git} /> },
            { head: 'Observation', cell: (r) => (r.observation != null ? <Text mono value={r.observation} /> : <span className="mut">—</span>) },
            { head: 'Age', cell: (r) => <RelTime at={r.at} /> },
          ]}
        />
        {disc.truncated ? <p className="mut">Only the newest rows of the window are drawn.</p> : null}
      </Section>
    </>
  );
}

export function SyncScreen({ params, repository: row }: ScreenProps) {
  const repository = params.repository;
  const search = useSearch();
  const raw = queryOf(search).get('since') ?? '7d';
  const window = Object.hasOwn(WINDOWS, raw) ? raw : '7d';
  const hour = Math.floor(useClock() / HOUR);
  const since = useMemo(() => sinceOf(window, (hour + 1) * HOUR - 1), [window, hour]);
  const read = useRead<SyncView>(`/v1/repositories/${encodeURIComponent(repository)}/sync${since ? `?since=${encodeURIComponent(since)}` : ''}`);
  const onWindow = (w: string) => navigate(withQuery(search, { since: w === '7d' ? null : w }), { replace: true });
  return (
    <>
      <PageHeader title="Sync" sub="What Baton received from the ticket source and what is still waiting." />
      <ReadGate read={read} entity="repository" id={repository}>
        {(data) => data.repository === repository
          ? <>
            {read.error && <ErrorNote error={read.error} what="Sync could not be refreshed (last successful read)" />}
            <Body data={data} repository={repository} row={row} window={window} onWindow={onWindow} />
          </>
          : <p role="alert">Sync status unavailable for this repository.</p>}
      </ReadGate>
    </>
  );
}

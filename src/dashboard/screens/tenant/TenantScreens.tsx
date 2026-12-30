// TenantScreens.tsx — the tenant screens, an administrator's (B-214, B-215; BATON_SPEC §11.4):
//   /repositories  the registry          GET /v1/admin/repositories?retired=1
//   /instances     the instance view     GET /v1/admin/instances
//   /resources     resources and probes  GET /v1/admin/resources
//   /capacities    seats                 GET /v1/admin/capacities
//   /settings      the instance settings GET /v1/admin/settings
//   /state         the capacity envelope GET /v1/admin/tenant
//   /sessions      dashboard sessions    GET /v1/admin/sessions
// Read-only, every one (B-191's Decision 1a): each names the command that changes it and draws
// no control — and no export link: the tenant's whole state is never behind a cookie. Nothing
// is computed here that a read decides: an instance's state, a reading's `stale`, a figure's
// share of its envelope and whether it is over are the reads' own. Every value is a read's
// text (§12.3); a reading's detail and a resource's schema are pretty-printed blobs.
// Public names and their mappings live in §11.4: Instances are resource_instances,
// Instance settings is admin.settings.show, and Sessions is admin.session.list, not runner sessions.
import type { ReactNode } from 'react';
import { ReadGate } from '../../app/Refusal';
import { Link, pathOrNull } from '../../app/router';
import { shortSha } from '../../lib/format';
import { ExtLink, forgeHref } from '../../lib/links';
import { useRead, type Read } from '../../lib/reads';
import { Text } from '../../lib/Text';
import { JsonText } from '../../lib/View';
import { Badge, Band, Card, Cards, KeyValues, PageHeader, RelTime, Section, StatusMark, Table, UtcTime, type Tone } from '../../lib/ui';
import type { ScreenProps } from '../contract';
import type { CommandId } from '../credentials/commands';
import { Actor, Chips, Fingerprint, HowToChange, NotBuiltBand, YesNo, listOf } from '../credentials/kit';
import type { CapacitiesAnswer, InstanceRow, InstanceSettingsAnswer, InstancesAnswer, ReadingRow, RegistryAnswer, RegistryRow, ResourcesAnswer, SessionsAnswer, TenantAnswer } from '../credentials/types';

/** A tenant read's gate. `forbidden` here is not a repository's refusal: the screens are an
 *  administrator's, and anyone else is told so. */
function TenantGate<T>({ read, children }: { read: Read<T>; children: (data: T) => ReactNode }) {
  if (read.error?.code === 'forbidden' && read.data === undefined) {
    return <div className="refusal" role="alert"><h1>This page is an administrator’s</h1><p><Link to="/">Your repositories</Link></p></div>;
  }
  return <ReadGate read={read} entity="page">{children}</ReadGate>;
}

function TenantCommands({ ids, children }: { ids: readonly CommandId[]; children?: ReactNode }) {
  return <details className="tenant-details">
    <summary>Terminal commands and details</summary>
    <HowToChange ids={ids}>{children}</HowToChange>
  </details>;
}

function TenantLink({ page, children }: { page: string; children: ReactNode }) {
  const to = pathOrNull(`tenant/${page}`);
  return to ? <Link to={to}>{children}</Link> : <>{children}</>;
}

// ── /repositories — the registry ─────────────────────────────────────────────────────────

export function RegistryScreen(_props: ScreenProps) {
  const read = useRead<RegistryAnswer>('/v1/admin/repositories?retired=1');
  return (
    <>
      <PageHeader title="Registry" sub="The administrator’s inventory for this Baton, not the repository picker. Baton neither offers nor accepts work for retired repositories. Their IDs stay reserved until the retired records are purged." />
      <TenantGate read={read}>
        {(data) => {
          const rows = listOf<RegistryRow>(data.repositories);
          const seeded = new Set(listOf<string>(data.seed_owners));
          const live = rows.filter((r) => r.retired_at == null).length;
          return (
            <>
              {seeded.size > 0 ? (
                <Band tone="warn">
                  <p>Marked <Badge tone="warn">SEED OWNERS</Badge>: a repository owned only by the keys the deployment seeded — it leans on the deploy for its owners. Give each an owner key of its own with <span className="mono">--add-owner-key</span>.</p>
                </Band>
              ) : null}
              <Section title="Repositories" count={rows.length} hint={`${live} active, ${rows.length - live} retired.`}>
                <Table<RegistryRow>
                  keyboardScroll
                  label="The registry"
                  rows={rows}
                  rowKey={(r, i) => `${r.id}-${i}`}
                  empty="No repository is registered."
                  columns={[
                    { head: 'Id', rowHeader: true, cell: (r) => <RegistryId row={r} seeded={seeded.has(r.id)} /> },
                    { head: 'Forge path', cell: (r) => <ForgePath row={r} /> },
                    { head: 'Forge', cell: (r) => <Text mono value={r.forge} /> },
                    { head: 'Branch', cell: (r) => <Text mono value={r.default_branch} /> },
                    { head: 'Weight', cell: (r) => <Text value={r.weight} /> },
                    { head: 'Head', cell: (r) => (r.head?.sha ? <><Text mono value={shortSha(r.head.sha)} /> · <RelTime at={r.head.received_at} /></> : <span className="mut nw">no board yet</span>) },
                    { head: 'Mode', cell: (r) => <Text mono value={modeOf(r.mode)} /> },
                    { head: 'Workflows', cell: (r) => <Chips values={listOf<{ id: string }>(r.courses).map((c) => c.id)} /> },
                    { head: 'Sync keys', cell: (r) => <SyncKeys keys={listOf<{ fingerprint: string; role?: string }>(r.sync_keys)} /> },
                    { head: 'CI identity', cell: (r) => (r.ci_identity == null ? <span className="mut">none</span> : <Text mono value={(r.ci_identity as { kind?: unknown }).kind ?? r.ci_identity} />) },
                  ]}
                />
              </Section>
              <TenantCommands ids={['repoAdd', 'repoSet', 'repoRetire']} />
            </>
          );
        }}
      </TenantGate>
    </>
  );
}

/** A row's mode: the registry read carries it as `{mode}` (R-BTN-28), `repo.list` as the word. */
const modeOf = (mode: unknown): unknown => (mode !== null && typeof mode === 'object' && 'mode' in mode ? (mode as { mode: unknown }).mode : mode);

function RegistryId({ row, seeded }: { row: RegistryRow; seeded: boolean }) {
  const retired = row.retired_at != null;
  const board = retired ? null : pathOrNull('repository/board', { repository: row.id });
  return (
    <>
      <div>{board ? <Link to={board}><Text mono value={row.id} /></Link> : <Text mono value={row.id} />}</div>
      {retired ? <div className="sub-line nw"><Badge tone="bad">RETIRED</Badge> <RelTime at={row.retired_at} /></div> : null}
      {seeded ? <div className="sub-line nw"><Badge tone="warn" title="Owned only by the keys the deployment seeded.">SEED OWNERS</Badge></div> : null}
    </>
  );
}

function ForgePath({ row }: { row: RegistryRow }) {
  // A retired row's path is the registry's tombstone, not a forge page: text.
  const href = row.retired_at == null ? forgeHref(row.web_base) : null;
  return href ? <ExtLink href={href} showHost><Text mono value={row.github} /></ExtLink> : <Text mono value={row.github} />;
}

function SyncKeys({ keys }: { keys: { fingerprint: string; role?: string }[] }) {
  if (keys.length === 0) return <span className="mut">none</span>;
  return <>{keys.map((k, i) => <div key={i}><Text mono value={k.role} />: <Fingerprint value={k.fingerprint} /></div>)}</>;
}

// ── /instances — the instance view ───────────────────────────────────────────────────────

const STATE_TONE: Record<string, Tone> = { available: 'ok', unavailable: 'warn', unknown: 'mut' };

function InstanceState({ row }: { row: InstanceRow }) {
  return (
    <>
      <StatusMark tone={STATE_TONE[row.state] ?? 'mut'} label={<Text value={row.state} />} />
      {row.state === 'unavailable' && row.until != null ? <> <span className="mut">until</span> <UtcTime at={row.until} /></> : null}
    </>
  );
}

function ReadingWord({ reading }: { reading: ReadingRow }) {
  if (reading.kind !== 'state') return <Text mono value={reading.kind} />;
  return <>{reading.available ? 'available' : 'unavailable'}{!reading.available && reading.until != null ? <> until <UtcTime at={reading.until} /></> : null}</>;
}

/** The newest reading in one line: what it says, from whom, how long ago — `stale` marked. */
function NewestReading({ row }: { row: InstanceRow }) {
  const newest = listOf<ReadingRow>(row.readings)[0];
  if (!newest) return <span className="mut">no reading in force</span>;
  return (
    <>
      <ReadingWord reading={newest} /> · <Text mono value={newest.source?.split(':')[0]} /> · <RelTime at={newest.observed_at} />
      {newest.stale ? <> <Badge tone="warn">STALE</Badge></> : null}
    </>
  );
}

function Readings({ row }: { row: InstanceRow }) {
  const readings = listOf<ReadingRow>(row.readings);
  if (readings.length === 0) return null;
  return (
    <details className="readings">
      <summary>{readings.length === 1 ? 'The reading' : `All ${readings.length} readings`}, by instrument</summary>
      {readings.map((r, i) => (
        <div className="reading" key={i}>
          <div><Actor value={r.source} /> <span className="mut">({r.writer ?? 'instrument'})</span> — <ReadingWord reading={r} />{r.stale ? <> <Badge tone="warn">STALE</Badge></> : null}</div>
          <div className="mut">observed <UtcTime at={r.observed_at} /> · in force until <UtcTime at={r.lapses_at} /></div>
          {r.detail == null ? null : <JsonText value={r.detail} />}
        </div>
      ))}
    </details>
  );
}

export function InstancesScreen(_props: ScreenProps) {
  const read = useRead<InstancesAnswer>('/v1/admin/instances');
  return (
    <>
      <PageHeader title="Instances" sub="Specific accounts or endpoints that provide a resource. For example, a build service could have a shared account whose availability a probe reports." />
      <TenantGate read={read}>
        {(data) => {
          const rows = listOf<InstanceRow>(data.instances);
          return (
            <>
              <p>The newest availability report (<code>state</code>) still in force sets availability. Measurements can appear as the newest reading but do not change availability. Without an availability report in force, the state is unknown. Reports can come from an administrator, a probe or a runner. See <TenantLink page="resources">Resources</TenantLink> for service definitions and probe keys, or <TenantLink page="capacities">Capacities</TenantLink> for seat limits.</p>
              <Section title="Resource instances" count={rows.length}>
                <Table<InstanceRow>
                  keyboardScroll
                  label="Instances"
                  rows={rows}
                  rowKey={(r, i) => `${r.name}-${i}`}
                  empty="No resource instance is registered. You only need one to track a specific account or endpoint."
                  columns={[
                    { head: 'Instance', rowHeader: true, cell: (r) => <Text mono value={r.name} /> },
                    { head: 'Serves', cell: (r) => <Chips values={r.serves} /> },
                    { head: 'Repositories', cell: (r) => <Chips values={r.repositories} none="every repository" /> },
                    { head: 'State', cell: (r) => <InstanceState row={r} /> },
                    { head: 'Newest reading', cell: (r) => <><NewestReading row={r} /><Readings row={r} /></> },
                  ]}
                />
              </Section>
              <TenantCommands ids={['readingSet', 'instanceAdd']} />
            </>
          );
        }}
      </TenantGate>
    </>
  );
}

// ── /resources ───────────────────────────────────────────────────────────────────────────

type Resource = NonNullable<ResourcesAnswer['resources']>[number];
type Probe = NonNullable<ResourcesAnswer['probes']>[number];

export function ResourcesScreen(_props: ScreenProps) {
  const read = useRead<ResourcesAnswer>('/v1/admin/resources');
  const instances = pathOrNull('tenant/instances');
  return (
    <>
      <PageHeader title="Resources" sub="Optional definitions for outside services that work depends on, such as a shared build service." />
      <TenantGate read={read}>
        {(data) => {
          const resources = listOf<Resource>(data.resources);
          const probes = listOf<Probe>(data.probes);
          return (
            <>
              <p>For a build service, a specific account goes under <TenantLink page="instances">Instances</TenantLink>, where you can see availability reports. If only two builds can run at once, <TenantLink page="capacities">Capacities</TenantLink> can separately enforce two seats on a capability required by those builds.</p>
              <Section title="Resources" count={resources.length}>
                {resources.length === 0 ? <p className="empty">No resource is registered. Leave this empty if no work needs tracked service availability.</p> : (
                  <Cards>
                    {resources.map((r, i) => (
                      <Card key={`${r.name}-${i}`} title={<Text mono value={r.name} />} aside={<Badge><Text value={r.scope} /></Badge>}>
                        <KeyValues rows={[
                          ['instances', listOf<string>(r.instances).length === 0 ? <span className="mut">none</span>
                            : <>{listOf<string>(r.instances).map((name, n) => <span key={n}>{n ? ', ' : ''}{instances ? <Link to={instances}><Text mono value={name} /></Link> : <Text mono value={name} />}</span>)}</>],
                        ]} />
                        <details className="tenant-details">
                          <summary>Reading detail schema</summary>
                          <div className="doc-box" tabIndex={0} aria-label={`The detail schema of ${r.name}`}><JsonText value={r.detail_schema} /></div>
                        </details>
                      </Card>
                    ))}
                  </Cards>
                )}
              </Section>
              <TenantCommands ids={['resourceAdd', 'instanceAdd', 'probeAdd', 'keyRevoke']} />
              <Section title="Probe keys" count={probes.length} hint="Instrument keys: each signs the readings its probe posts.">
                <Table<Probe>
                  keyboardScroll
                  label="Probe keys"
                  rows={probes}
                  rowKey={(p, i) => `${p.fingerprint}-${i}`}
                  empty="No probe key is registered."
                  columns={[
                    { head: 'Key', rowHeader: true, cell: (p) => <Fingerprint value={p.fingerprint} /> },
                    { head: 'Label', cell: (p) => <Text value={p.label} /> },
                    { head: 'Listed instances', cell: (p) => <Chips values={p.instances} none="none listed" /> },
                    { head: 'Added by', cell: (p) => <Actor value={p.added_by} /> },
                  ]}
                />
              </Section>
            </>
          );
        }}
      </TenantGate>
    </>
  );
}

// ── /capacities ──────────────────────────────────────────────────────────────────────────

type Capacity = NonNullable<CapacitiesAnswer['capacities']>[number];
type Holder = NonNullable<Capacity['holders']>[number];

/** A holding claim: its ticket and its runner, each linking its page where the ids fit one. */
function HolderLinks({ holder }: { holder: Holder }) {
  const id = typeof holder.ticket_id === 'string' ? holder.ticket_id : '';
  const at = id.indexOf(':');
  const repository = at > 0 ? id.slice(0, at) : '';
  const ticket = pathOrNull('repository/tickets/{ticket}', { repository, ticket: id.slice(at + 1) });
  const runner = pathOrNull('repository/runners/{runner}', { repository, runner: String(holder.runner_id) });
  return (
    <div>
      {ticket ? <Link to={ticket}><Text mono value={id} /></Link> : <Text mono value={holder.ticket_id} />}
      <span className="mut"> · runner </span>
      {runner ? <Link to={runner}><Text mono value={holder.runner_id} /></Link> : <Text mono value={holder.runner_id} />}
      <span className="mut"> · claim </span><Text mono value={holder.claim_id} />
    </div>
  );
}

export function CapacitiesScreen(_props: ScreenProps) {
  const read = useRead<CapacitiesAnswer>('/v1/admin/capacities');
  return (
    <>
      <PageHeader title="Capacities" sub="Enforced concurrency limits shared across repositories. Each claim running a step that requires a capped capability holds one seat. Baton refuses a new claim or advance that needs a seat when none is free." />
      <TenantGate read={read}>
        {(data) => {
          const rows = listOf<Capacity>(data.capacities);
          return (
            <>
              <p>For example, two seats on a build capability let two claims use a shared build service at once. Lowering its capacity does not take back held seats. A runner’s own concurrency and its key’s claim ceiling are separate limits.</p>
              <p>See <TenantLink page="resources">Resources</TenantLink> and <TenantLink page="instances">Instances</TenantLink> for service availability, and <TenantLink page="state">State</TenantLink> for system targets that only warn.</p>
              <Section title="Capacities" count={rows.length}>
                <Table<Capacity>
                  keyboardScroll
                  label="Capacities"
                  rows={rows}
                  rowKey={(c, i) => `${c.capability}-${i}`}
                  empty="No capability has a capacity: every capability’s seats are unlimited."
                  columns={[
                    { head: 'Capability', rowHeader: true, cell: (c) => <Text mono value={c.capability} /> },
                    { head: 'Seats held', cell: (c) => <><Text value={c.held} /> of <Text value={c.capacity} /></> },
                    { head: 'Held by', cell: (c) => (listOf<Holder>(c.holders).length === 0 ? <span className="mut">no claim</span> : <>{listOf<Holder>(c.holders).map((h, i) => <HolderLinks key={i} holder={h} />)}</>) },
                    { head: 'Set by', cell: (c) => <Actor value={c.set_by} /> },
                    { head: 'Set', cell: (c) => <RelTime at={c.set_at} /> },
                  ]}
                />
              </Section>
              <TenantCommands ids={['capacitySet', 'capacityClear']} />
            </>
          );
        }}
      </TenantGate>
    </>
  );
}

// ── /settings — the instance settings ────────────────────────────────────────────────────

export function InstanceSettingsScreen(_props: ScreenProps) {
  const read = useRead<InstanceSettingsAnswer>('/v1/admin/settings');
  return (
    <>
      <PageHeader title="Instance settings" sub="Effective system-wide settings for this Baton, across all repositories. These do not configure resource instances." />
      <TenantGate read={read}>
        {(data) => (
          <>
            <Section title="Effective settings">
              <Table<[string, ReactNode, string]>
                keyboardScroll
                label="Instance settings"
                rows={[
                  ['Dashboard link hosts', Array.isArray(data.link_hosts) ? <Chips values={data.link_hosts} none="No additional hosts" /> : 'Not reported', 'Additional hosts allowed in dashboard links. Links to the same origin or the repository’s configured forge base have their own checks.'],
                  ['Runner session link hosts', Array.isArray(data.session_hosts) ? <Chips values={data.session_hosts} none="No allowed runner session hosts" /> : 'Not reported', 'A runner’s reported session link is dropped and logged if its host is not allowed. This does not control dashboard sign-ins.'],
                  ['Recommended client version', <Text mono value={data.recommended_client ?? 'Not reported'} />, 'Older runner clients are reported on State. A recommendation alone does not refuse a request.'],
                  ['Recommended Dibber version', <Text mono value={data.recommended_dibber ?? 'Not reported'} />, 'The recommended Dibber version for ticket stores using Baton’s coordinator. The minimum supported version is a separate limit.'],
                ]}
                rowKey={(r) => r[0]}
                columns={[
                  { head: 'Setting', rowHeader: true, width: '20%', cell: (r) => <Text mono value={r[0]} /> },
                  { head: 'Value', cell: (r) => r[1] },
                  { head: 'What it decides', cell: (r) => <span className="setting-meaning">{r[2]}</span> },
                ]}
              />
            </Section>
            <TenantCommands ids={['instanceSettingsSet']}>
              <p>Read fields: <code>link_hosts</code>, <code>session_hosts</code>, <code>recommended_client</code>, <code>recommended_dibber</code>. Each list flag replaces its whole list; <code>none</code> clears its override.</p>
            </TenantCommands>
          </>
        )}
      </TenantGate>
    </>
  );
}

// ── /state — the capacity envelope ───────────────────────────────────────────────────────

/** Baton's own words for the envelope's figures. A figure the read names and this table does
 *  not is drawn under its own name. */
const FIGURE_LABEL: Record<string, { label: string; unit?: string }> = {
  live_runners: { label: 'Live runners', unit: 'Runner sessions now' },
  repositories: { label: 'Repositories', unit: 'Active repositories now' },
  live_tickets: { label: 'Live tickets', unit: 'Tickets now' },
  history_rows: { label: 'History rows', unit: 'Stored rows now' },
  requests_per_second: { label: 'Requests a second', unit: 'Requests per second · 5-minute mean' },
  burst_in_5s: { label: 'Largest burst', unit: 'Requests in the busiest 5 seconds of the last 5 minutes' },
};

const count = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const num = (v: unknown): string => count(v) ? v.toLocaleString('en-US') : 'Not reported';
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 3 });
const ratioOf = (value: unknown, limit: unknown): number | undefined =>
  count(value) && count(limit) && limit > 0 ? value / limit : undefined;

/** Use the read's ratio for envelope figures. Only the decorative bar is capped. */
function comparison(value: unknown, limit: unknown, ratio: unknown, kind: 'target' | 'plan limit') {
  if (!count(limit)) return `No ${kind} reported.`;
  if (limit === 0) return `Reported ${kind} is zero; percentage unavailable.`;
  if (!count(value) || !count(ratio)) return 'Percentage unavailable.';
  const share = `${percent.format(ratio)} of ${kind}`;
  if (value > limit) return `${share} · ${num(value - limit)} over ${kind}`;
  return value === limit ? `${share} · At ${kind}` : share;
}

function MeterCard({ label, value, limit, ratio, warning, kind, note }: { label: ReactNode; value: unknown; limit?: unknown; ratio?: unknown; warning?: boolean; kind?: 'target' | 'plan limit'; note?: ReactNode }) {
  const has = count(limit);
  const share = has && limit > 0 && count(value) && count(ratio) ? Math.min(1, ratio) : null;
  return (
    <Card className={`meter-card${warning ? ' meter-over' : ''}`} title={label} aside={warning ? <StatusMark tone="warn" label="Warning" /> : undefined}>
      <p className="meter-figure">{num(value)}{has ? <span className="meter-of"> / {num(limit)} {kind}</span> : null}</p>
      {kind ? <p className="meter-comparison">{comparison(value, limit, ratio, kind)}</p> : null}
      {share !== null ? (
        <div className="meter" aria-hidden="true"><div className="meter-fill" style={{ width: `${share * 100}%` }} /></div>
      ) : null}
      {note ? <p className="meter-note">{note}</p> : null}
    </Card>
  );
}

export function StateScreen(_props: ScreenProps) {
  const read = useRead<TenantAnswer>('/v1/admin/tenant');
  return (
    <>
      <PageHeader title="State" sub="System-wide usage, capacity warnings and migration state for this Baton." />
      <TenantGate read={read}>
        {(data) => {
          const figures = listOf<NonNullable<TenantAnswer['figures']>[number]>(data.figures);
          const keys = data.diagnostics?.keys ?? null;
          const over = listOf<{ figure: string; value?: number; envelope?: number }>(data.diagnostics?.capacity);
          const oldClients = listOf<NonNullable<NonNullable<TenantAnswer['diagnostics']>['stale_clients']>[number]>(data.diagnostics?.stale_clients);
          const noCourse = listOf<NonNullable<NonNullable<TenantAnswer['diagnostics']>['stale_skills_no_course']>[number]>(data.diagnostics?.stale_skills_no_course);
          const needs = (keys ? 1 : 0) + over.length + oldClients.length + noCourse.length;
          const day = data.day;
          return (
            <>
              {data.sealed_at != null ? (
                <Band tone="bad"><p><strong>Sealed</strong> <UtcTime at={data.sealed_at} /> for migration. Only administrator reads are served; writes and runner traffic, including heartbeats, are refused.</p></Band>
              ) : data.frozen_at != null ? (
                <Band tone="warn"><p><strong>Frozen</strong> <UtcTime at={data.frozen_at} /> for migration. New claims and owner writes are refused; runners can keep and finish existing claims.</p></Band>
              ) : null}
              <Section title="Needs an administrator" count={needs} tone={needs ? 'warn' : 'mut'}>
                {needs === 0 ? <p className="empty">No administrator diagnostics reported.</p> : (
                  <>
                    {keys ? (
                      <Band tone="warn">
                        <p><strong>The runner key list (BATON_KEYS)</strong></p>
                        {keys.refused ? <p>The list was refused and the keys in force stay: <Text value={keys.refused} /></p> : null}
                        {listOf<string>(keys.revoked_listed).length ? <p>It names keys an administrator revoked, which stay revoked: <Chips values={keys.revoked_listed} /></p> : null}
                      </Band>
                    ) : null}
                    {over.map((f, i) => (
                      <Band tone="warn" key={i}>
                        <p><strong>{FIGURE_LABEL[f.figure]?.label ?? <Text mono value={f.figure} />}</strong>: {num(f.value)} / {num(f.envelope)} target. {comparison(f.value, f.envelope, ratioOf(f.value, f.envelope), 'target')}</p>
                      </Band>
                    ))}
                    {oldClients.map((w, i) => (
                      <Band tone="warn" key={`client-${i}`}>
                        <p><strong>Runner <Text mono value={w.hostname} /> / <Text mono value={w.session_name} /></strong> runs client <Text mono value={w.client_version} />, below the recommended <Text mono value={w.recommended} />. Update it at your own pace: nothing updates itself.</p>
                      </Band>
                    ))}
                    {noCourse.map((w, i) => (
                      <Band tone="warn" key={`course-${i}`}>
                        <p><strong>Runner <Text mono value={w.hostname} /> / <Text mono value={w.session_name} /></strong> declares no workflow: restart it from a pulled checkout.</p>
                      </Band>
                    ))}
                  </>
                )}
              </Section>
              <Section title="System capacity targets" hint="The capacity envelope warns at 80% of target or higher. Passing a target does not refuse work.">
                <Cards>
                  {figures.map((f, i) => (
                    <MeterCard key={`${f.figure}-${i}`} label={FIGURE_LABEL[f.figure]?.label ?? <Text mono value={f.figure} />} value={f.value} limit={f.envelope} ratio={f.ratio} warning={f.over === true} kind="target" note={FIGURE_LABEL[f.figure]?.unit} />
                  ))}
                  <MeterCard label="Live claims" value={data.live_claims} note="No envelope figure names claims." />
                </Cards>
                <p className="hint">A restart clears the request samples. For enforced capability seats, see <TenantLink page="capacities">Capacities</TenantLink>. Separate safety limits, such as the size of a source update, can still refuse requests.</p>
              </Section>
              <Section title="Today’s usage" hint="Baton’s counts against the hosting plan’s daily limits. These comparisons do not enforce the hosting provider’s limits.">
                <p>Window: <Text mono value={day?.day ?? 'date not reported'} /> (UTC day).</p>
                <Cards>
                  <MeterCard label="Requests handled" value={day?.requests} limit={day?.limits?.requests} ratio={ratioOf(day?.requests, day?.limits?.requests)} kind="plan limit" />
                  <MeterCard label="Rows written" value={day?.rows_written} limit={day?.limits?.rows_written} ratio={ratioOf(day?.rows_written, day?.limits?.rows_written)} kind="plan limit" />
                </Cards>
              </Section>
              <Section title="Moving this Baton">
                <KeyValues rows={[
                  ['frozen', data.frozen_at == null ? <YesNo value={false} /> : <UtcTime at={data.frozen_at} />],
                  ['sealed', data.sealed_at == null ? <YesNo value={false} /> : <UtcTime at={data.sealed_at} />],
                ]} />
                <TenantCommands ids={['freeze', 'unfreeze', 'seal', 'exportState', 'importState']}>
                  <p>The export is the terminal’s alone: this page offers no download.</p>
                </TenantCommands>
              </Section>
              {data.not_built?.storage_bytes ? (
                <NotBuiltBand lead="The store’s size is not reported yet" by={data.not_built.storage_bytes}>
                  <p>Neither host tells Baton how many bytes its store holds, so no storage figure is drawn.</p>
                </NotBuiltBand>
              ) : null}
            </>
          );
        }}
      </TenantGate>
    </>
  );
}

// ── /sessions ────────────────────────────────────────────────────────────────────────────

type Session = NonNullable<SessionsAnswer['sessions']>[number];

export function SessionsScreen(_props: ScreenProps) {
  const read = useRead<SessionsAnswer>('/v1/admin/sessions');
  return (
    <>
      <PageHeader title="Sessions" sub="Active dashboard sign-ins, not runner sessions or links to a running step. A sign-in carries the role of the key it was opened for and lasts at most 12 hours." />
      <TenantGate read={read}>
        {(data) => {
          const rows = listOf<Session>(data.sessions);
          return (
            <>
              <Section title="Dashboard sign-ins" count={rows.length} hint="Sign-ins end on logout, expiry or removal of the administrator key.">
                <Table<Session>
                  keyboardScroll
                  label="Dashboard sign-ins"
                  rows={rows}
                  rowKey={(_, i) => i}
                  empty="No active dashboard sign-ins reported."
                  columns={[
                    { head: 'Sign-in key fingerprint', rowHeader: true, cell: (s) => <><Fingerprint value={s.key_fingerprint} />{s.current ? <> <Badge tone="ok">THIS SESSION</Badge></> : null}</> },
                    { head: 'Role', cell: (s) => <Text mono value={s.role} /> },
                    { head: 'Signed in', cell: (s) => <RelTime at={s.created_at} /> },
                    { head: 'Expires', cell: (s) => <UtcTime at={s.expires_at} /> },
                  ]}
                />
              </Section>
              <TenantCommands ids={['open']}>
                <p>The command mints a one-time sign-in link; there is no command that revokes one session.</p>
              </TenantCommands>
              {data.not_built?.last_seen_at ? (
                <NotBuiltBand lead="A session’s last use and its client’s address are not recorded yet" by={data.not_built.last_seen_at}>
                  <p>Baton keeps a session’s key and its two times, nothing more: there is no “last seen” and no address to show.</p>
                </NotBuiltBand>
              ) : null}
            </>
          );
        }}
      </TenantGate>
    </>
  );
}

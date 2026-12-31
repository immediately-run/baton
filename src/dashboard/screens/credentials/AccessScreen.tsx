// Access draws the arena's owners, runner grants and sync keys from one grants read: who may
// act and within what scope first, each key's fingerprint and the signed commands after
// (§11.4, S-BTN-477). Display only: nothing here is a control.
import { ReadGate } from '../../app/Refusal';
import { Link, pathOrNull } from '../../app/router';
import { Definition } from '../../lib/Definition';
import { count } from '../../lib/format';
import { Text } from '../../lib/Text';
import { Band, CliLine, PageHeader, RelTime, Section, Table } from '../../lib/ui';
import { CardTable } from '../conditions/kit';
import type { ScreenProps } from '../contract';
import { COMMANDS } from './commands';
import { Actor, Chips, Fingerprint, HowToChange, NotBuiltBand, Unset, YesNo, listOf, useGrants } from './kit';
import type { GrantRow, GrantsAnswer, OwnerRow, SyncKeyRow } from './types';

export function AccessScreen({ params, repos, role }: ScreenProps) {
  const read = useGrants(params.repository);
  const seeded = (repos.seed_owners ?? []).includes(params.repository);
  return (
    <div className="repository-settings">
      <PageHeader title="Access" sub="Who and what may act on this repository, and within what limits." />
      <ReadGate read={read} entity="repository" id={params.repository}>
        {(data) => (
          <>
            <WhoMayAct data={data} repository={params.repository} />
            <Grants data={data} />
            <Owners owners={listOf<OwnerRow>(data.owners)} seeded={seeded} role={role} />
            <SyncKeys keys={listOf<SyncKeyRow>(data.sync_keys)} />
          </>
        )}
      </ReadGate>
    </div>
  );
}

const keys = (n: number) => count(n, 'key');

/** The three kinds of credential this read lists, each with what it may do and where: the
 *  actor and its scope before any fingerprint (§11.4). The counts are the read's lists. */
function WhoMayAct({ data, repository }: { data: GrantsAnswer; repository: string }) {
  const owners = listOf<OwnerRow>(data.owners);
  const humanOnly = owners.filter((o) => o.human_only === true).length;
  const grants = listOf<GrantRow>(data.grants);
  const sync = listOf<SyncKeyRow>(data.sync_keys);
  const policy = pathOrNull('repository/policy', { repository });
  const rules = pathOrNull('repository/rules', { repository });
  return (
    <Section title="Who may act" hint="Three kinds of key, each limited to its own work on this repository.">
      <dl className="who">
        <div>
          <dt>Owners — {keys(owners.length)}</dt>
          <dd>An owner key administers this repository only. It can grant or revoke runner keys only if it meets the policy’s membership approval rules (<code>approvers.members</code>).
            Loosening rules or changing policy requires a key that meets the policy approval rules (<code>approvers.policy</code>). {owners.length === 0
            ? 'No owner key is listed.'
            : `Marked human-only: ${humanOnly} of ${owners.length}. Baton counts an act signed with a human-only key as a person’s.`}</dd>
        </div>
        <div>
          <dt>Runners — {keys(grants.length)} granted</dt>
          <dd>A runner key takes work here only within its grant: the capabilities listed, up to its number of claims at once. A claim is a lease on a ticket. A runner key cannot change access, rules or policy.</dd>
        </div>
        <div>
          <dt>Sync — {keys(sync.length)}</dt>
          <dd>A sync key reports this repository’s ticket snapshot to Baton. It takes no work and changes no access.</dd>
        </div>
      </dl>
      <p className="mut">
        A key is shown by its fingerprint, a short identifier that is safe to compare. What an approval must satisfy is on{' '}
        {policy ? <Link to={policy}>Policy</Link> : 'Policy'}; operating settings and restrictions on runners are on{' '}
        {rules ? <Link to={rules}>Rules</Link> : 'Rules'}.
      </p>
      <Definition term="Grant" />
    </Section>
  );
}

function Grants({ data }: { data: GrantsAnswer }) {
  const grants = listOf<GrantRow>(data.grants);
  const by = data.not_built?.grant_acceptance;
  return (
    <>
      <Section title="Grants in force" count={grants.length} hint="Each row is one runner key and the work it may take on this repository.">
        <CardTable<GrantRow>
          label="Grants in force"
          rows={grants}
          rowKey={(g, i) => `${g.credential_id}-${i}`}
          empty="No runner key is granted on this repository."
          columns={[
            { head: 'Runner', rowHeader: true, cell: (g) => <><Text mono value={g.hostname} /><div className="sub-line">label <Text value={g.label} className="label-cell" /></div></> },
            { head: 'May take work needing', cell: (g) => <Chips values={parsedList(g.capabilities)} none="no capability" /> },
            { head: 'Claims at once', cell: (g) => (g.max_claims == null ? <Unset why="The read reports no limit for this grant." /> : <Text value={g.max_claims} />) },
            { head: 'Granted', cell: (g) => <><RelTime at={g.granted_at} /><div className="sub-line">by <Actor value={g.granted_by} /></div></> },
            { head: 'Also granted on', cell: (g) => <OtherRepositories ids={listOf<string>(g.other_repositories)} /> },
            { head: 'Key fingerprint', cell: (g) => <Fingerprint value={g.credential_id} /> },
          ]}
        />
        <HowToChange ids={['grantAdd', 'grantRevoke']} summary="Commands that grant or revoke a runner key" />
      </Section>
      <NotBuiltBand lead="A grant’s acceptance by its holder is not built yet" by={typeof by === 'string' && by ? by : 'R-BTN-146'}>
        <p>Every grant listed is in force from the moment it is made: none is pending.</p>
      </NotBuiltBand>
    </>
  );
}

/** A grant's capabilities arrive as the stored JSON text or as a list: either is a list here. */
function parsedList(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (typeof v !== 'string') return [];
  try {
    const parsed: unknown = JSON.parse(v);
    return Array.isArray(parsed) ? parsed : [v];
  } catch {
    return [v];
  }
}

function OtherRepositories({ ids }: { ids: string[] }) {
  if (ids.length === 0) return <span className="mut">no other</span>;
  return (
    <>
      {ids.map((id, i) => {
        const to = pathOrNull('repository/access', { repository: id });
        return <span key={i}>{i ? ', ' : ''}{to ? <Link to={to}><Text mono value={id} /></Link> : <Text mono value={id} />}</span>;
      })}
    </>
  );
}

function Owners({ owners, seeded, role }: { owners: OwnerRow[]; seeded: boolean; role: ScreenProps['role'] }) {
  return (
    <>
      {seeded ? (
        <Band tone="warn">
          <p>This repository is owned only by the keys the deployment seeded{owners.length === 0 ? ' (it has no owner key of its own)' : ''}. Give it an owner of its own{role === 'administrator' ? ':' : ' — an administrator runs:'}</p>
          <p><CliLine>{COMMANDS.seedOwnerAdd.line}</CliLine></p>
        </Band>
      ) : null}
      <Section title="Owner keys" count={owners.length} hint="Who may administer this repository.">
        <CardTable<OwnerRow>
          label="Owner keys"
          rows={owners}
          rowKey={(o, i) => `${o.fingerprint}-${i}`}
          empty="This repository has no owner key."
          columns={[
            { head: 'Counts as', rowHeader: true, cell: (o) => <YesNo value={o.human_only} yes="a person (human-only)" no="an owner, not marked human-only" /> },
            { head: 'Kind of key', cell: (o) => <Text mono value={o.kind} /> },
            { head: 'Added by', cell: (o) => <Actor value={o.added_by} /> },
            { head: 'Added', cell: (o) => <RelTime at={o.added_at} /> },
            { head: 'Key fingerprint', cell: (o) => <Fingerprint value={o.fingerprint} /> },
          ]}
        />
        <HowToChange ids={['ownerAdd', 'ownerRemove']} summary="Commands that add or remove an owner key" />
      </Section>
    </>
  );
}

function SyncKeys({ keys: rows }: { keys: SyncKeyRow[] }) {
  return (
    <Section title="Sync keys" count={rows.length} hint="What may report this repository’s snapshot.">
      <CardTable<SyncKeyRow>
        label="Sync keys"
        rows={rows}
        rowKey={(k, i) => `${k.fingerprint}-${i}`}
        empty="This repository has no sync key: its sync proves itself by its CI identity, or does not run."
        columns={[
          { head: 'Role', rowHeader: true, cell: (k) => <Text mono value={k.role} /> },
          { head: 'Added by', cell: (k) => <Actor value={k.added_by} /> },
          { head: 'Added', cell: (k) => <RelTime at={k.added_at} /> },
          { head: 'Key fingerprint', cell: (k) => <Fingerprint value={k.fingerprint} /> },
        ]}
      />
      <HowToChange ids={['syncKeyAdd', 'syncKeyRemove']} summary="Commands that add or remove a sync key" />
    </Section>
  );
}

// Access draws the arena's owners, runner grants and sync keys from one grants read.
import { ReadGate } from '../../app/Refusal';
import { Link, pathOrNull } from '../../app/router';
import { Text } from '../../lib/Text';
import { Band, CliLine, PageHeader, RelTime, Section, Table } from '../../lib/ui';
import type { ScreenProps } from '../contract';
import { COMMANDS } from './commands';
import { Actor, Chips, Fingerprint, HowToChange, NotBuiltBand, YesNo, listOf, useGrants } from './kit';
import type { GrantRow, GrantsAnswer, OwnerRow, SyncKeyRow } from './types';

export function AccessScreen({ params, repos, role }: ScreenProps) {
  const read = useGrants(params.repository);
  const seeded = (repos.seed_owners ?? []).includes(params.repository);
  return (
    <>
      <PageHeader title="Access" sub="Who and what may act on this repository." />
      <ReadGate read={read} entity="repository" id={params.repository}>
        {(data) => (
          <>
            <Grants data={data} />
            <Owners owners={listOf<OwnerRow>(data.owners)} seeded={seeded} role={role} />
            <SyncKeys keys={listOf<SyncKeyRow>(data.sync_keys)} />
          </>
        )}
      </ReadGate>
    </>
  );
}

function Grants({ data }: { data: GrantsAnswer }) {
  const grants = listOf<GrantRow>(data.grants);
  const by = data.not_built?.grant_acceptance;
  return (
    <>
      <HowToChange ids={['grantAdd', 'grantRevoke']} />
      <Section title="Grants in force" count={grants.length}>
        <Table<GrantRow>
          label="Grants in force"
          rows={grants}
          rowKey={(g, i) => `${g.credential_id}-${i}`}
          empty="No runner key is granted on this repository."
          columns={[
            { head: 'Key', rowHeader: true, cell: (g) => <Fingerprint value={g.credential_id} /> },
            { head: 'Hostname', cell: (g) => <Text mono value={g.hostname} /> },
            { head: 'Label', cell: (g) => <Text value={g.label} className="label-cell" /> },
            { head: 'Capabilities', cell: (g) => <Chips values={parsedList(g.capabilities)} /> },
            { head: 'Claims at once', cell: (g) => <Text value={g.max_claims} /> },
            { head: 'Role', cell: (g) => <GrantRole grant={g} /> },
            { head: 'Granted', cell: (g) => <><RelTime at={g.granted_at} /><div className="sub-line">by <Actor value={g.granted_by} /></div></> },
            { head: 'Also granted on', cell: (g) => <OtherRepositories ids={listOf<string>(g.other_repositories)} /> },
          ]}
        />
      </Section>
      <NotBuiltBand lead="A grant’s acceptance by its holder, and its sync and checker marks, are not built yet" by={typeof by === 'string' && by ? by : 'R-BTN-146'}>
        <p>Every grant listed is in force from the moment it is made: none is pending.</p>
      </NotBuiltBand>
    </>
  );
}

/** A grant's role and domain (R-BTN-180), and who set them. A grant with no role is a runner's. */
function GrantRole({ grant }: { grant: GrantRow }) {
  return (
    <>
      {grant.role == null ? <span className="mut">runner</span> : <Text mono value={grant.role} />}
      {grant.domain == null ? null : <> · domain <Text mono value={grant.domain} /></>}
      {grant.set_by == null ? null : <div className="sub-line">set by <Actor value={grant.set_by} /></div>}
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
      <HowToChange ids={['ownerAdd', 'ownerRemove']} />
      {seeded ? (
        <Band tone="warn">
          <p>This repository is owned only by the keys the deployment seeded{owners.length === 0 ? ' (it has no owner key of its own)' : ''}. Give it an owner of its own{role === 'administrator' ? ':' : ' — an administrator runs:'}</p>
          <p><CliLine>{COMMANDS.seedOwnerAdd.line}</CliLine></p>
        </Band>
      ) : null}
      <Section title="Owner keys" count={owners.length}>
        <Table<OwnerRow>
          label="Owner keys"
          rows={owners}
          rowKey={(o, i) => `${o.fingerprint}-${i}`}
          empty="This repository has no owner key."
          columns={[
            { head: 'Key', rowHeader: true, cell: (o) => <Fingerprint value={o.fingerprint} /> },
            { head: 'Kind', cell: (o) => <Text mono value={o.kind} /> },
            { head: 'Human-only', cell: (o) => <YesNo value={o.human_only} yes="human-only" no="no" /> },
            { head: 'Added by', cell: (o) => <Actor value={o.added_by} /> },
            { head: 'Added', cell: (o) => <RelTime at={o.added_at} /> },
          ]}
        />
      </Section>
    </>
  );
}

function SyncKeys({ keys }: { keys: SyncKeyRow[] }) {
  return (
    <>
      <HowToChange ids={['syncKeyAdd', 'mirrorKeyAdd', 'syncKeyRemove']} />
      <Section title="Sync keys" count={keys.length}>
        <Table<SyncKeyRow>
          label="Sync keys"
          rows={keys}
          rowKey={(k, i) => `${k.fingerprint}-${i}`}
          empty="This repository has no sync key: its sync proves itself by its CI identity, or does not run."
          columns={[
            { head: 'Key', rowHeader: true, cell: (k) => <Fingerprint value={k.fingerprint} /> },
            { head: 'Role', cell: (k) => <Text mono value={k.role} /> },
            { head: 'Added by', cell: (k) => <Actor value={k.added_by} /> },
            { head: 'Added', cell: (k) => <RelTime at={k.added_at} /> },
          ]}
        />
      </Section>
    </>
  );
}

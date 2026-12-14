// Policy draws the versioned policy and its log, independently of the grants read.
import { ReadGate } from '../../app/Refusal';
import { useRead } from '../../lib/reads';
import { Text } from '../../lib/Text';
import { JsonText } from '../../lib/View';
import { Badge, ErrorNote, KeyValues, Loading, PageHeader, RelTime, Section, StatusMark, Table, UtcTime } from '../../lib/ui';
import type { ScreenProps } from '../contract';
import { Actor, Chips, Fingerprint, HowToChange, listOf } from '../credentials/kit';
import type { PolicyAnswer, PolicyLogAnswer } from '../credentials/types';

// ── /policy ──────────────────────────────────────────────────────────────────────────────

type Version = NonNullable<PolicyLogAnswer['versions']>[number];

export function PolicyScreen({ params }: ScreenProps) {
  const repository = encodeURIComponent(params.repository);
  const policy = useRead<PolicyAnswer>(`/v1/repositories/${repository}/policy`);
  const log = useRead<PolicyLogAnswer>(`/v1/owner/${repository}/policy/log`);
  return (
    <>
      <PageHeader title="Policy" sub="The one versioned document of this repository’s rules about authority and trust — held in Baton, never in git." />
      <ReadGate read={policy} entity="policy" id={params.repository}>
        {(p) => {
          const versions = [...listOf<Version>(log.data?.versions)].sort((a, b) => b.version - a.version);
          const current = versions.find((v) => v.version === p.version);
          const floors = listOf<NonNullable<PolicyAnswer['floors']>[number]>(p.floors);
          const floored = new Map<string, string[]>();
          for (const f of floors) for (const g of listOf<string>(f.guarantees)) floored.set(g, [...(floored.get(g) ?? []), f.name]);
          const guarantees = Object.entries(p.guarantees && typeof p.guarantees === 'object' ? p.guarantees : {});
          return (
            <>
              <HowToChange ids={['policySet', 'policyApply', 'policyFloorAdd']}>
                <p>A change names the version it builds on; one that would break a floor is refused.</p>
              </HowToChange>
              <Section title="In force">
                <KeyValues rows={[
                  ['version', <Text mono value={p.version} />],
                  ['hash', <Fingerprint value={p.hash} />],
                  ['preset applied', current ? (current.preset == null ? <span className="mut">none — set knob by knob</span> : <Text mono value={current.preset} />) : <span className="mut">—</span>],
                  ['changed by', current ? <Actor value={current.changed_by} /> : <span className="mut">—</span>],
                  ['changed', current ? <UtcTime at={current.at} /> : <span className="mut">—</span>],
                ]} />
              </Section>
              <Section title="Guarantees" count={guarantees.length} hint="Each is a condition over the policy, met or not as Baton computes it. A floor is a guarantee Baton refuses to let a change break.">
                {guarantees.length === 0 ? <p className="empty">The read names no guarantee.</p> : (
                  <ul className="guarantees">
                    {guarantees.map(([name, met]) => (
                      <li key={name}>
                        <StatusMark tone={met ? 'ok' : 'mut'} label={<><Text mono value={name} /> — {met ? 'met' : 'not met'}</>} />
                        {floored.has(name) ? <> <Badge tone={met ? 'ok' : 'bad'} title={`A floor: ${floored.get(name)!.join(', ')}`}>FLOOR</Badge></> : null}
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
              <Section title="Floors" count={floors.length}>
                <Table
                  label="Floors"
                  rows={floors}
                  rowKey={(f, i) => `${f.name}-${i}`}
                  empty="No floor is registered: Baton refuses no policy change for a guarantee’s sake."
                  columns={[
                    { head: 'Floor', rowHeader: true, cell: (f) => <Text mono value={f.name} /> },
                    { head: 'Guarantees it holds', cell: (f) => <Chips values={f.guarantees} /> },
                    { head: 'Removed by', cell: (f) => <Text mono value={f.remove_by} /> },
                    { head: 'Added by', cell: (f) => <Actor value={f.added_by} /> },
                    { head: 'Added', cell: (f) => <RelTime at={f.added_at} /> },
                  ]}
                />
              </Section>
              <Section title="The document" hint="As Baton holds it, pretty-printed.">
                <div className="doc-box" tabIndex={0} aria-label="The policy document"><JsonText value={p.policy} /></div>
              </Section>
              <Section title="Versions" count={log.data ? versions.length : undefined} hint="Newest first.">
                {log.data === undefined ? (log.error ? <ErrorNote error={log.error} what="The policy log" /> : <Loading what="the versions" />) : (
                  <Table<Version>
                    label="Policy versions"
                    rows={versions}
                    rowKey={(v) => v.version}
                    empty="No version is recorded."
                    columns={[
                      { head: 'Version', rowHeader: true, cell: (v) => <><Text mono value={v.version} />{v.version === p.version ? <> <Badge tone="ok">IN FORCE</Badge></> : null}</> },
                      { head: 'Hash', cell: (v) => <Fingerprint value={v.hash} /> },
                      { head: 'Previous hash', cell: (v) => (v.previous_hash == null ? <span className="mut">—</span> : <Fingerprint value={v.previous_hash} />) },
                      { head: 'Changed by', cell: (v) => <Actor value={v.changed_by} /> },
                      { head: 'Approver', cell: (v) => <Actor value={v.approver} /> },
                      { head: 'Preset', cell: (v) => (v.preset == null ? <span className="mut">—</span> : <Text mono value={v.preset} />) },
                      { head: 'At', cell: (v) => <UtcTime at={v.at} /> },
                      { head: 'Changed knobs', cell: (v) => <Chips values={v.changed} none="none" /> },
                    ]}
                  />
                )}
              </Section>
            </>
          );
        }}
      </ReadGate>
    </>
  );
}

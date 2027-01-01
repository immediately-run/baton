// Policy draws the versioned policy and its log, independently of the grants read. It leads
// with what the policy requires (§11.4, S-BTN-477): a floor is a required guarantee, and any
// other guarantee is optional, so one the policy does not provide is a choice and not a failure.
// Status comes from `guarantees` and the requirements in `floors` and `legacy_floors`
// (R-BTN-189); a preset's name is history and decides nothing here. Implementation names
// stay as the exact keys beside each explanation.
import { ReadGate } from '../../app/Refusal';
import { Link, pathOrNull } from '../../app/router';
import { Definition } from '../../lib/Definition';
import { useRead } from '../../lib/reads';
import { Text } from '../../lib/Text';
import { JsonText } from '../../lib/View';
import { Badge, Band, ErrorNote, KeyValues, Loading, PageHeader, Section, StatusMark, UtcTime, type Tone } from '../../lib/ui';
import { CardTable } from '../conditions/kit';
import type { ScreenProps } from '../contract';
import { Actor, Chips, Exact, Fingerprint, HowToChange, Unset, listOf, own } from '../credentials/kit';
import type { PolicyAnswer, PolicyLogAnswer } from '../credentials/types';

// ── /policy ──────────────────────────────────────────────────────────────────────────────

type Version = NonNullable<PolicyLogAnswer['versions']>[number];
type LegacyFloor = NonNullable<PolicyAnswer['legacy_floors']>[number];
type NamedFloor = LegacyFloor & { broken: string[]; unreported: string[] };

/** What each of R-BTN-189's guarantees promises, in one sentence. A name the read carries and
 *  this table does not is still drawn, by its exact name, with no promise invented for it. */
const GUARANTEE_PROMISE: Record<string, string> = {
  'control-paths-human': 'Files that control Baton and its runners change only when a person lands the change.',
  'tickets-approved': 'No ticket changes, and no ticket a runner creates is filed, without a person’s approval.',
  'independent-review': 'A change the merge leg lands has at least two independent reviews of its exact head.',
  'human-gates': 'Only a person, never an agent session or a delegated key, changes owners, members, grants or this policy.',
  'human-gates-hardware': 'As human-gates, and each approval carries the touch of a hardware key Baton has verified.',
  'board-from-trusted': 'Nothing a trusted leg acts on comes from a board post’s word or from git verdicts.',
};

export type GuaranteeState = 'floor-holds' | 'floor-broken' | 'floor-unreported' | 'provided' | 'not-provided';

export interface GuaranteeRow { name: string; state: GuaranteeState }

/** Every guarantee the read names, including those required by either source of floors. */
export function guaranteeRows(guarantees: unknown, floors: unknown): GuaranteeRow[] {
  const computed = guarantees !== null && typeof guarantees === 'object' && !Array.isArray(guarantees) ? guarantees as Record<string, unknown> : {};
  const required = listOf<unknown>(floors).filter((f): f is string => typeof f === 'string');
  const floored = new Set(required);
  const names = [...new Set([...Object.keys(computed), ...required])];
  return names.map((name) => {
    const met = Object.hasOwn(computed, name) ? computed[name] : undefined;
    if (floored.has(name)) return { name, state: met === true ? 'floor-holds' : met === false ? 'floor-broken' : 'floor-unreported' };
    return { name, state: met === true ? 'provided' : 'not-provided' };
  });
}

const STATE_WORDS: Record<GuaranteeState, { tone: Tone; badge: string; text: string }> = {
  'floor-broken': { tone: 'bad', badge: 'REQUIRED — BROKEN', text: 'A required floor that the policy and facts in force do not meet.' },
  'floor-unreported': { tone: 'warn', badge: 'REQUIRED — NOT REPORTED', text: 'A required floor whose state this read does not report.' },
  'floor-holds': { tone: 'ok', badge: 'REQUIRED — HOLDS', text: 'A required floor: Baton refuses a policy change that would break it.' },
  provided: { tone: 'ok', badge: 'OPTIONAL — PROVIDED', text: 'Not required here. The current policy happens to provide it; a later change may drop it.' },
  'not-provided': { tone: 'mut', badge: 'OPTIONAL — NOT PROVIDED', text: 'The current policy does not provide it. This does not block work.' },
};
const ORDER: GuaranteeState[] = ['floor-broken', 'floor-unreported', 'floor-holds', 'provided', 'not-provided'];

function Requires({ rows, documentFloors, legacy, repository }: { rows: GuaranteeRow[]; documentFloors: string[]; legacy: NamedFloor[]; repository: string }) {
  const of = (state: GuaranteeState) => rows.filter((r) => r.state === state);
  const floors = rows.filter((r) => r.state.startsWith('floor-'));
  const documentRows = floors.filter((r) => documentFloors.includes(r.name));
  const broken = documentRows.filter((r) => r.state === 'floor-broken');
  const unreported = documentRows.filter((r) => r.state === 'floor-unreported');
  const brokenLegacy = legacy.filter((f) => f.broken.length > 0);
  const unreportedLegacy = legacy.filter((f) => f.broken.length === 0 && f.unreported.length > 0);
  const optional = rows.length - floors.length;
  const rules = pathOrNull('repository/rules', { repository });
  return (
    <Section title="What this policy requires" hint="Computed by Baton from the policy and facts in force now, not from a preset’s name.">
      {broken.length + brokenLegacy.length > 0 ? (
        <Band tone="bad">
          {broken.length > 0 ? (
            <p><strong>Broken document floors:</strong> <Chips values={broken.map((r) => r.name)} /></p>
          ) : null}
          {brokenLegacy.map((f) => <p key={f.name}><strong>Broken legacy floor:</strong> <Text mono value={f.name} /> — <Chips values={f.broken} /></p>)}
          <p>While a floor is broken, Baton refuses claims and advances on tickets that reach this repository and releases the claims already held there. Restore the guarantee’s conditions to resume work.</p>
        </Band>
      ) : null}
      <ul className="requires">
        <li>
          <strong>Document floors: {documentRows.length}.</strong>{' '}
          {documentRows.length === 0 ? 'The policy document requires no guarantee.'
            : broken.length + unreported.length === 0 ? 'Each one holds.'
              : `${broken.length} broken, ${unreported.length} not reported, ${documentRows.length - broken.length - unreported.length} holding.`}
        </li>
        {legacy.length > 0 ? <li><strong>Legacy named floors: {legacy.length}.</strong>{' '}
          {brokenLegacy.length} broken, {unreportedLegacy.length} not reported, {legacy.length - brokenLegacy.length - unreportedLegacy.length} holding.</li> : null}
        <li>
          <strong>Optional guarantees: {optional}.</strong>{' '}
          {optional === 0 ? 'Every guarantee the read names is required.'
            : `${of('provided').length} provided and ${of('not-provided').length} not provided by the current policy. An optional guarantee that is not provided is a choice of this policy, not a failure.`}
        </li>
      </ul>
      <p className="mut">
        Policy is the versioned document about authority and trust: who approves a change, what a merge needs and whose statements count.{' '}
        {rules ? <Link to={rules}>Rules</Link> : 'Rules'} holds the operating settings beside it: retries, reminders, restrictions on runners and dependency consents.
        A guarantee is a condition over the policy, not proof of how the deployment is run.
      </p>
      <Definition term="Floor" />
      <Definition term="Guarantee" />
    </Section>
  );
}

function Guarantees({ rows }: { rows: GuaranteeRow[] }) {
  const sorted = [...rows].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  return (
    <Section title="Guarantees" count={rows.length} hint="Required floors first.">
      {rows.length === 0 ? <p className="empty">The read names no guarantee.</p> : (
        <ul className="guarantees">
          {sorted.map(({ name, state }) => {
            const words = STATE_WORDS[state];
            return (
              <li key={name} className={`guarantee guarantee-${state}`}>
                <div className="guarantee-head">
                  <StatusMark tone={words.tone} label={<Text mono value={name} />} /> <Badge tone={words.tone}>{words.badge}</Badge>
                </div>
                <p className="guarantee-promise">{own(GUARANTEE_PROMISE, name) ?? 'This page has no description of this guarantee: its exact name is shown as the read gave it.'}</p>
                <p className="sub-line">{words.text}</p>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

/** The knobs this page explains, by their exact dotted key (R-BTN-188's table). */
const KNOBS: readonly [key: string, label: string, meaning: string][] = [
  ['approvers.policy', 'Who approves a policy change', 'Every change to this policy needs one of these approvers.'],
  ['approvers.members', 'Who approves a change to people and grants', 'Adding or removing owners, members and runner grants needs one of these approvers.'],
  ['human_key', 'Minimum for a human-only key', '“hardware” asks for a verified hardware key; “any” accepts any human-only key.'],
  ['merge.trusted', 'Merges go through a trusted merge leg', 'When true, no workflow commits to the default branch except through the merge leg.'],
  ['merge.reviews', 'Reviews a merge needs', 'The count of reviews of the exact head, each from its own run of a review leg.'],
  ['paths.control', 'Who lands a control file', '“any”, “approval” (the merge leg with a person’s approval) or “human”.'],
  ['paths.tickets', 'Ticket changes', '“approval” means a ticket change needs a person’s approval; “any” means it does not.'],
  ['tickets.created', 'A ticket a runner creates', '“filed” lands directly; “proposed” waits for a person.'],
  ['repos.unlisted', 'Repositories not listed as code repositories', '“by-name” lets a ticket reach them by name; “none” does not.'],
];

function knobOf(document: unknown, key: string): unknown {
  let at: unknown = document;
  for (const part of key.split('.')) {
    if (at === null || typeof at !== 'object' || Array.isArray(at) || !Object.hasOwn(at, part)) return undefined;
    at = (at as Record<string, unknown>)[part];
  }
  return at;
}

function KnobValue({ value }: { value: unknown }) {
  if (value === undefined || value === null) return <Unset why="The document holds no value for this key, and this read reports no default." />;
  if (Array.isArray(value)) return <Chips values={value} none="none listed" />;
  if (typeof value === 'object') return <JsonText value={value} />;
  return <Text mono value={value} />;
}

function Permits({ document }: { document: unknown }) {
  return (
    <Section title="What the current policy permits" hint="The values in force, read from the document below.">
      <CardTable<(typeof KNOBS)[number]>
        label="Policy settings in force"
        rows={KNOBS}
        empty="No policy settings to display."
        rowKey={([key]) => key}
        columns={[
          { head: 'Setting', rowHeader: true, cell: ([key, label]) => <>{label}<div className="sub-line">key <Text mono value={key} /></div></> },
          { head: 'In force', cell: ([key]) => <KnobValue value={knobOf(document, key)} /> },
          { head: 'What it means', cell: ([, , meaning]) => <span className="setting-meaning">{meaning}</span> },
        ]}
      />
    </Section>
  );
}

export function PolicyScreen({ params }: ScreenProps) {
  const repository = encodeURIComponent(params.repository);
  const policy = useRead<PolicyAnswer>(`/v1/repositories/${repository}/policy`);
  const log = useRead<PolicyLogAnswer>(`/v1/owner/${repository}/policy/log`);
  return (
    <div className="repository-settings">
      <PageHeader title="Policy" sub="What this repository requires before authority or trust changes, and what the current version permits. Held in Baton, never in git." />
      <ReadGate read={policy} entity="policy" id={params.repository}>
        {(p) => {
          const versions = [...listOf<Version>(log.data?.versions)].sort((a, b) => b.version - a.version);
          const current = versions.find((v) => v.version === p.version);
          const floors = listOf<string>(p.floors);
          const legacyFloors: NamedFloor[] = listOf<LegacyFloor>(p.legacy_floors).map((floor) => {
            // Both floor sources use the same live map, not the unreliable legacy broken_guarantees field.
            const states = guaranteeRows(p.guarantees, floor.guarantees);
            return { ...floor, broken: states.filter((r) => r.state === 'floor-broken').map((r) => r.name),
              unreported: states.filter((r) => r.state === 'floor-unreported').map((r) => r.name) };
          });
          const rows = guaranteeRows(p.guarantees, [...floors, ...legacyFloors.flatMap((f) => listOf<string>(f.guarantees))]);
          return (
            <>
              <Requires rows={rows} documentFloors={floors} legacy={legacyFloors} repository={params.repository} />
              <Guarantees rows={rows} />
              <Permits document={p.policy} />
              <Section title="Stored but not yet enforced">
                <KeyValues rows={[[<>Merge checks (<code>merge.checks</code>)</>, <KnobValue value={knobOf(p.policy, 'merge.checks')} />]]} />
                <p className="mut">This setting is not enforced by Baton yet, even if it is set to “required” (B-140).</p>
              </Section>
              <Section title="In force">
                <KeyValues rows={[
                  ['version', <Text mono value={p.version} />],
                  ['changed by', current ? <Actor value={current.changed_by} /> : <span className="mut">—</span>],
                  ['changed', current ? <UtcTime at={current.at} /> : <span className="mut">—</span>],
                  ['last preset applied', current ? (current.preset == null ? <span className="mut">none — set knob by knob</span> : <Text mono value={current.preset} />) : <span className="mut">—</span>],
                  ['hash', <Fingerprint value={p.hash} />],
                ]} />
                <p className="mut">A preset writes a set of values once. The guarantees above are computed from the policy and facts in force now, never from the preset’s name.</p>
                <HowToChange ids={['policySet', 'policyApply', 'policyFloorAdd']} summary="Commands that change the policy or add a floor">
                  <p>A change names the version it builds on; one that would break a floor is refused.</p>
                </HowToChange>
              </Section>
              <Section title="Floors" count={floors.length} hint="The exact names in the policy’s floors list.">
                <CardTable
                  label="Floors"
                  rows={floors}
                  rowKey={(name) => name}
                  empty="No floor is set in the policy document."
                  columns={[{ head: 'Guarantee', rowHeader: true, cell: (name) => <Text mono value={name} /> }]}
                />
              </Section>
              {legacyFloors.length > 0 && (
                <Section title="Legacy named floors" count={legacyFloors.length} hint="These rows are still enforced under the legacy rules. To remove a row by name, use a policy approver key that also meets its removal requirement.">
                  <CardTable
                    label="Legacy named floors"
                    rows={legacyFloors}
                    empty="No legacy named floors."
                    rowKey={(floor) => floor.name}
                    columns={[
                      { head: 'Name', rowHeader: true, cell: (floor) => <Text mono value={floor.name} /> },
                      { head: 'Guarantees', cell: (floor) => <Chips values={floor.guarantees} /> },
                      { head: 'Removal requires', cell: (floor) => floor.remove_by === 'human' ? 'Human-only key' : 'Owner key' },
                      { head: 'Status', cell: (floor) => <>
                        {floor.broken.length > 0 ? <><Badge tone="bad">Blocking work</Badge> <Chips values={floor.broken} /></> : null}
                        {floor.unreported.length > 0 ? <><Badge tone="warn">Not reported</Badge> <Chips values={floor.unreported} /></> : null}
                        {floor.broken.length + floor.unreported.length === 0 ? <Badge tone="ok">Met</Badge> : null}
                      </> },
                    ]}
                  />
                  <HowToChange ids={['policyFloorLegacyRemove']} />
                </Section>
              )}
              <Section title="The document" hint="Every exact key and value, as Baton holds it.">
                <Exact summary="Show the policy document">
                  <div className="doc-box" tabIndex={0} aria-label="The policy document"><JsonText value={p.policy} /></div>
                </Exact>
              </Section>
              <Section title="Versions" count={log.data ? versions.length : undefined} hint="Newest first.">
                {log.data === undefined ? (log.error ? <ErrorNote error={log.error} what="The policy log" /> : <Loading what="the versions" />) : (
                  <CardTable<Version>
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
    </div>
  );
}

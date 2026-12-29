// Rules draws owner settings, bars and consents from the same grants read as Access. Each
// setting leads with a plain name, its value in force with readable units and what it decides;
// the exact key, the stored value and the signed commands are one disclosure away (§11.4,
// S-BTN-477). An unset value does not imply a default; retry is known to use a built-in default
// (R-BTN-122). Implementation names (`remind_after_s`, `required_bars`) stay as keys.
import { ReadGate } from '../../app/Refusal';
import { Link, pathOrNull } from '../../app/router';
import { Definition } from '../../lib/Definition';
import { Text } from '../../lib/Text';
import { JsonText } from '../../lib/View';
import { KeyValues, PageHeader, RelTime, Section, StatusMark, UtcTime } from '../../lib/ui';
import { CardTable } from '../conditions/kit';
import type { ScreenProps } from '../contract';
import { Actor, Chips, Exact, HowToChange, NotBuiltBand, Seconds, Unset, YesNo, listOf, own, secondsInUnits, useGrants } from '../credentials/kit';
import type { BarRow, DependencyConsentRow, GrantsAnswer } from '../credentials/types';

export function RulesScreen({ params, repository }: ScreenProps) {
  const read = useGrants(params.repository);
  const policy = pathOrNull('repository/policy', { repository: params.repository });
  return (
    <div className="repository-settings">
      <PageHeader title="Rules" sub="How this repository operates: its settings in force, the restrictions on its runners and the dependencies it has consented to." />
      <p className="page-note mut">
        Rules are operating settings an owner changes one at a time. {policy ? <Link to={policy}>Policy</Link> : 'Policy'} is the separate versioned document
        that decides who must approve a change and which guarantees are required.
      </p>
      <ReadGate read={read} entity="repository" id={params.repository}>
        {(data) => (
          <>
            <Settings settings={data.settings && typeof data.settings === 'object' ? data.settings : {}} repository={repository} />
            <Bars data={data} />
            <Consents data={data} />
          </>
        )}
      </ReadGate>
    </div>
  );
}

/** Each owner setting's plain name and one line on what it decides. A setting the read carries
 *  and this table does not is still drawn, by its exact key, with no line invented for it. */
const SETTINGS: Record<string, readonly [label: string, meaning: string]> = {
  retry: ['Retries after a failed leg', 'The waits between attempts and the number of failed attempts after which Baton pauses the ticket.'],
  transcript_repos: ['Transcript repositories', 'The repositories a transcript pointer under one of this repository’s claims may name.'],
  unblocked_trigger: ['Trigger when a ticket unblocks', 'What Baton dispatches when a blocked ticket of this repository becomes unblocked.'],
  remind_after_s: ['Reminder interval', 'How long a sent notice waits for its decision before it is queued again.'],
  scope_policy: ['Work outside a ticket’s scope', '“report” records the finding; “hold” also pauses the ticket.'],
  runner_pushers: ['Identities runners push as', 'The forge identities this repository’s runners push as.'],
  pushers: ['Extra authors whose words count', 'Forge authors whose verdict or approval counts, beside those the forge reports can push.'],
  require_signed_control: ['Signed control inputs', 'Whether control inputs count only at commits an owner signed.'],
  code_repos: ['Code repositories', 'The forge repositories this repository’s tickets’ work may change.'],
};
/** The registry's own columns that ride in the read's `settings` row, drawn under The registry. */
const REGISTRY_KEYS = new Set(['repository_id', 'forge', 'web_base', 'required_bars']);

/** The settings Baton stores as a flag (0 or 1): drawn as the word. */
const FLAG_SETTINGS = new Set(['require_signed_control']);

/** JSON text as its value; the text itself where it is not JSON. */
function parsedOr(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/** A setting as Baton holds it: a list or an object stored as JSON text is that list or object. */
const heldOf = (value: unknown): unknown => (typeof value === 'string' && /^\s*[[{]/.test(value) ? parsedOr(value) : value);

/** The retry setting in words, where it has the shape R-BTN-122 stores; null for any other shape. */
export function retryInWords(held: unknown): string | null {
  if (held === null || typeof held !== 'object' || Array.isArray(held)) return null;
  const { backoff, max_failed: max } = held as { backoff?: unknown; max_failed?: unknown };
  if (backoff === null || typeof backoff !== 'object') return null;
  const { first_s: first, factor, cap_s: cap } = backoff as Record<string, unknown>;
  const [firstText, capText] = [secondsInUnits(first), secondsInUnits(cap)];
  if (firstText === null || capText === null || typeof factor !== 'number' || typeof max !== 'number') return null;
  return `Wait ${firstText} before the first retry, multiply the wait by ${factor} each time up to ${capText}, and pause the ticket after ${max} failed attempts.`;
}

function SettingValue({ name, value }: { name: string; value: unknown }) {
  if (value === null || value === undefined) return <Unset why={name === 'retry' ? 'Baton uses its built-in retry default; this read does not report its value.' : undefined} />;
  if (typeof value === 'boolean' || (FLAG_SETTINGS.has(name) && (value === 0 || value === 1))) return <YesNo value={value} />;
  if (name.endsWith('_s') && typeof value === 'number') return <Seconds value={value} />;
  const held = heldOf(value);
  const retry = name === 'retry' ? retryInWords(held) : null;
  if (retry !== null) return <>{retry}</>;
  if (Array.isArray(held)) {
    if (held.length === 0) return <span className="mut">none listed</span>;
    return held.every((v) => typeof v === 'string' || typeof v === 'number') ? <Chips values={held} /> : <JsonText value={held} />;
  }
  if (held !== null && typeof held === 'object') return <JsonText value={held} />;
  return <Text mono value={held} />;
}

/** The stored value, exactly: the text a terminal would send back. */
function StoredValue({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <Text mono value="null" />;
  const held = heldOf(value);
  return held !== null && typeof held === 'object' ? <JsonText value={held} /> : <Text mono value={held} />;
}

function Settings({ settings, repository }: { settings: Record<string, unknown>; repository: ScreenProps['repository'] }) {
  const rows = Object.entries(settings).filter(([k]) => !REGISTRY_KEYS.has(k));
  return (
    <>
      <Section title="Owner settings" count={rows.length} hint="The value in force for each setting an owner controls.">
        <CardTable<[string, unknown]>
          label="Owner settings"
          rows={rows}
          rowKey={([k]) => k}
          empty="The read carries no owner setting."
          columns={[
            { head: 'Setting', rowHeader: true, cell: ([k]) => {
              const known = own(SETTINGS, k);
              return known ? <>{known[0]}<div className="sub-line">key <Text mono value={k} /></div></> : <Text mono value={k} />;
            } },
            { head: 'In force', cell: ([k, v]) => <SettingValue name={k} value={v} /> },
            { head: 'What it decides', cell: ([k]) => <span className="setting-meaning">{own(SETTINGS, k)?.[1] ?? 'This page has no description of this setting.'}</span> },
            { head: 'Stored value', cell: ([k, v]) => <Exact summary={<>Exact value<span className="exact-of"> of <Text value={k} /></span></>}><StoredValue value={v} /></Exact> },
          ]}
        />
        <HowToChange ids={['settingsSet']} summary="Command that changes an owner setting" />
      </Section>
      <Section title="The registry’s" hint="An administrator’s, shown here so an owner need not ask.">
        <KeyValues rows={[
          ['weight', <Text mono value={repository?.weight} />],
          ['forge', <Text mono value={repository?.forge ?? settings.forge} />],
          ['default branch', <Text mono value={repository?.default_branch} />],
        ]} />
        <HowToChange ids={['registrySet']} summary="Command an administrator uses to change the registry’s values" />
      </Section>
    </>
  );
}

interface RequiredBarRow { course?: string; leg?: string; except?: string[]; tag_prefix?: string }

/** `settings.required_bars` arrives as the stored JSON text or as a list. */
function requiredBarsOf(settings: Record<string, unknown> | null | undefined): RequiredBarRow[] {
  const v = settings?.required_bars;
  if (Array.isArray(v)) return v as RequiredBarRow[];
  if (typeof v !== 'string') return [];
  try {
    const parsed: unknown = JSON.parse(v);
    return Array.isArray(parsed) ? (parsed as RequiredBarRow[]) : [];
  } catch {
    return [];
  }
}

/** What each `applies` value of R-BTN-67 means. */
const APPLIES: Record<string, string> = {
  claim: 'when a runner takes the ticket',
  'claim+advance': 'when a runner takes the ticket and at each later leg',
};

function Bars({ data }: { data: GrantsAnswer }) {
  const bars = listOf<BarRow>(data.bars);
  const required = requiredBarsOf(data.settings);
  const now = typeof data.server_time === 'number' ? data.server_time : null;
  return (
    <>
      <Section title="Restrictions on runners (owner bars)" count={bars.length} hint="A bar keeps runners that carry its tag off the work it covers, in force or scheduled.">
        <CardTable<BarRow>
          label="Owner bars"
          rows={bars}
          rowKey={(b, i) => `${b.id}-${i}`}
          empty="No owner bar is in force or scheduled."
          columns={[
            { head: 'Id', rowHeader: true, cell: (b) => <Text mono value={b.id} /> },
            { head: 'State', cell: (b) => (now !== null && typeof b.starts_at === 'number' && b.starts_at > now
              ? <StatusMark tone="mut" label="scheduled" /> : <StatusMark tone="warn" label="in force" />) },
            { head: 'Course', cell: (b) => (b.course === '*' ? <span className="mut">every course</span> : <Text mono value={b.course} />) },
            { head: 'Tag', cell: (b) => <Text mono value={b.tag} /> },
            { head: 'Legs', cell: (b) => <Chips values={b.legs} none="every leg" /> },
            { head: 'Applies when', cell: (b) => <><Text mono value={b.applies} /><div className="sub-line">{own(APPLIES, b.applies) ?? 'This page has no description of this value.'}</div></> },
            { head: 'Starts', cell: (b) => <UtcTime at={b.starts_at} /> },
            { head: 'Ends', cell: (b) => (b.ends_at == null ? <span className="mut">until lifted</span> : <UtcTime at={b.ends_at} />) },
            { head: 'Releases holders', cell: (b) => <YesNo value={b.release_holders} /> },
            { head: 'Reason', cell: (b) => <Text value={b.reason} /> },
            { head: 'Set by', cell: (b) => <Actor value={b.set_by} /> },
          ]}
        />
        <Definition term="Bar" />
      </Section>
      <Section title="Required bars" count={required.length} hint="A leg they cover must bar a tag with the prefix.">
        <CardTable<RequiredBarRow>
          label="Required bars"
          rows={required}
          rowKey={(_, i) => i}
          empty="No bar is required of this repository’s legs."
          columns={[
            { head: 'Course', rowHeader: true, cell: (b) => <Text mono value={b.course} /> },
            { head: 'Leg', cell: (b) => <Text mono value={b.leg} /> },
            { head: 'Except legs', cell: (b) => <Chips values={b.except} none="none" /> },
            { head: 'Tag prefix', cell: (b) => <Text mono value={b.tag_prefix} /> },
          ]}
        />
        <HowToChange ids={['barAdd', 'barLift', 'requiredBarsSet', 'requiredBarsClear']} summary="Commands that set or lift a bar">
          <p>Lifting a bar loosens: it is an approver’s, by key — never a session’s.</p>
        </HowToChange>
      </Section>
    </>
  );
}

interface CodeRepoRow { path?: string; forge?: string; host?: string; web_base?: string }

function Consents({ data }: { data: GrantsAnswer }) {
  const consents = listOf<DependencyConsentRow>(data.dependency_consents);
  const code = listOf<CodeRepoRow>(data.settings?.code_repos);
  const by = data.not_built?.code_repo_consents;
  return (
    <>
      <Section title="Dependency consents" count={consents.length} hint="Repositories whose tickets may depend on this repository’s, though they see less of it.">
        <CardTable<DependencyConsentRow>
          label="Dependency consents"
          rows={consents}
          rowKey={(c, i) => `${c.repository}-${i}`}
          empty="This repository’s owners have consented to no other repository’s dependencies."
          columns={[
            { head: 'Dependent repository', rowHeader: true, cell: (c) => <Text mono value={c.repository} /> },
            { head: 'Consented', cell: () => <YesNo value yes="consented" /> },
            { head: 'Given by', cell: (c) => <Actor value={c.granted_by} /> },
            { head: 'Given', cell: (c) => <RelTime at={c.granted_at} /> },
          ]}
        />
        <p className="mut">A repository listed here may make its tickets wait on this repository’s. One that is not listed has no consent recorded: a withdrawn consent is removed, not kept as a refusal.</p>
        <Exact summary="Request that gives or withdraws a consent">
          <p>Read-only here, and no <span className="mono">baton</span> command gives or withdraws this consent yet. It is one request signed with an owner’s key:</p>
          <p><code className="cli">POST /v1/owner/&lt;repository&gt;/dependency-consents {'{"repository": "<dependent>", "confirm": true}'}</code></p>
          <p>A withdrawal sends <span className="mono">{'"withdraw": true'}</span> in place of <span className="mono">{'"confirm": true'}</span>, and removes the row: a withdrawn consent is not listed.</p>
        </Exact>
      </Section>
      <Section title="Code repositories" count={code.length} hint="The forge repositories this repository’s owners list for its tickets’ work.">
        <CardTable<CodeRepoRow>
          label="Code repositories"
          rows={code}
          rowKey={(c, i) => `${c.path}-${i}`}
          empty="The owners list no code repository."
          columns={[
            { head: 'Path', rowHeader: true, cell: (c) => <Text mono value={c.path} /> },
            { head: 'Forge', cell: (c) => <Text mono value={c.forge} /> },
            { head: 'Host', cell: (c) => <Text mono value={c.host} /> },
          ]}
        />
      </Section>
      <NotBuiltBand lead="A listed repository’s own consent to being a code repository is not built yet" by={typeof by === 'string' && by ? by : 'R-BTN-140'}>
        <p>Baton records which repositories a home lists, never whether each agreed: there is no such consent to show, give or withdraw.</p>
      </NotBuiltBand>
    </>
  );
}

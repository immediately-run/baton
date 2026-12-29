// Rules draws owner settings, bars and consents from the same grants read as Access.
import { ReadGate } from '../../app/Refusal';
import { Text } from '../../lib/Text';
import { JsonText } from '../../lib/View';
import { Band, KeyValues, PageHeader, RelTime, Section, StatusMark, Table, UtcTime } from '../../lib/ui';
import type { ScreenProps } from '../contract';
import { Actor, Chips, Fingerprint, HowToChange, NotBuiltBand, YesNo, listOf, useGrants } from '../credentials/kit';
import type { BarRow, DependencyConsentRow, GrantsAnswer } from '../credentials/types';

export function RulesScreen({ params, repository }: ScreenProps) {
  const read = useGrants(params.repository);
  return (
    <>
      <PageHeader title="Rules" sub="The settings, bars and consents this repository enforces." />
      <ReadGate read={read} entity="repository" id={params.repository}>
        {(data) => (
          <>
            <Settings settings={data.settings && typeof data.settings === 'object' ? data.settings : {}} repository={repository} />
            <Bars data={data} />
            <Consents data={data} />
          </>
        )}
      </ReadGate>
    </>
  );
}

/** Each owner setting's one line, in Baton's own words. A setting the read carries and this
 *  table does not is still drawn, with no line. */
const SETTING_MEANING: Record<string, string> = {
  retry: 'How a failed step is retried: the waits between attempts and the failures after which the ticket stops. Baton’s default when unset.',
  transcript_repos: 'The repositories a transcript pointer under one of this repository’s claims may name.',
  unblocked_trigger: 'What Baton dispatches when a blocked ticket of this repository becomes unblocked.',
  remind_after_s: 'Seconds a sent notice waits for its decision before it is queued again.',
  scope_policy: 'What happens when a step reports work outside its ticket’s scope: report it, or hold the ticket.',
  runner_pushers: 'The forge identities this repository’s runners push as.',
  pushers: 'Forge authors whose words count — a verdict, an approval — beside those the forge reports can push.',
  require_signed_control: 'Whether control inputs count only at commits an owner signed.',
  code_repos: 'The forge repositories this repository’s tickets’ work may change.',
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

function SettingValue({ name, value }: { name: string; value: unknown }) {
  if (value === null || value === undefined) return <span className="mut">not set</span>;
  if (typeof value === 'boolean' || (FLAG_SETTINGS.has(name) && (value === 0 || value === 1))) return <YesNo value={value} />;
  // Baton stores a list or an object setting as JSON text: drawn as the list or the blob it is.
  const held = typeof value === 'string' && /^\s*[[{]/.test(value) ? parsedOr(value) : value;
  if (Array.isArray(held)) {
    if (held.length === 0) return <span className="mut">none</span>;
    return held.every((v) => typeof v === 'string' || typeof v === 'number') ? <Chips values={held} /> : <JsonText value={held} />;
  }
  if (held !== null && typeof held === 'object') return <JsonText value={held} />;
  return <Text mono value={held} />;
}

function Settings({ settings, repository }: { settings: Record<string, unknown>; repository: ScreenProps['repository'] }) {
  const rows = Object.entries(settings).filter(([k]) => !REGISTRY_KEYS.has(k));
  return (
    <>
      <HowToChange ids={['settingsSet']} />
      <Section title="Owner settings" count={rows.length}>
        <Table<[string, unknown]>
          label="Owner settings"
          rows={rows}
          rowKey={([k]) => k}
          empty="The read carries no owner setting."
          columns={[
            { head: 'Setting', rowHeader: true, width: '22%', cell: ([k]) => <Text mono value={k} /> },
            { head: 'Value', cell: ([k, v]) => <SettingValue name={k} value={v} /> },
            { head: 'What it decides', cell: ([k]) => <span className="setting-meaning">{SETTING_MEANING[k] ?? '—'}</span> },
          ]}
        />
      </Section>
      <Section title="The registry’s" hint="An administrator’s, shown here so an owner need not ask.">
        <KeyValues rows={[
          ['weight', <Text mono value={repository?.weight} />],
          ['forge', <Text mono value={repository?.forge ?? settings.forge} />],
          ['default branch', <Text mono value={repository?.default_branch} />],
        ]} />
        <HowToChange ids={['registrySet']} />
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

function Bars({ data }: { data: GrantsAnswer }) {
  const bars = listOf<BarRow>(data.bars);
  const required = requiredBarsOf(data.settings);
  const now = typeof data.server_time === 'number' ? data.server_time : null;
  return (
    <>
      <HowToChange ids={['barAdd', 'barLift', 'requiredBarsSet', 'requiredBarsClear']}>
        <p>Lifting a bar loosens: it is an approver’s, by key — never a session’s.</p>
      </HowToChange>
      <Section title="Owner bars" count={bars.length} hint="In force and scheduled.">
        <Table<BarRow>
          label="Owner bars"
          rows={bars}
          rowKey={(b, i) => `${b.id}-${i}`}
          empty="No owner bar is in force or scheduled."
          columns={[
            { head: 'Id', rowHeader: true, cell: (b) => <Text mono value={b.id} /> },
            { head: 'State', cell: (b) => (now !== null && typeof b.starts_at === 'number' && b.starts_at > now
              ? <StatusMark tone="mut" label="scheduled" /> : <StatusMark tone="warn" label="in force" />) },
            { head: 'Workflow', cell: (b) => (b.course === '*' ? <span className="mut">every workflow</span> : <Text mono value={b.course} />) },
            { head: 'Tag', cell: (b) => <Text mono value={b.tag} /> },
            { head: 'Steps', cell: (b) => <Chips values={b.legs} none="every step" /> },
            { head: 'Applies at', cell: (b) => <Text mono value={b.applies} /> },
            { head: 'Starts', cell: (b) => <UtcTime at={b.starts_at} /> },
            { head: 'Ends', cell: (b) => (b.ends_at == null ? <span className="mut">until lifted</span> : <UtcTime at={b.ends_at} />) },
            { head: 'Releases holders', cell: (b) => <YesNo value={b.release_holders} /> },
            { head: 'Reason', cell: (b) => <Text value={b.reason} /> },
            { head: 'Set by', cell: (b) => <Actor value={b.set_by} /> },
          ]}
        />
      </Section>
      <Section title="Required bars" count={required.length} hint="A step they cover must bar a tag with the prefix.">
        <Table<RequiredBarRow>
          label="Required bars"
          rows={required}
          rowKey={(_, i) => i}
          empty="No bar is required of this repository’s steps."
          columns={[
            { head: 'Workflow', rowHeader: true, cell: (b) => <Text mono value={b.course} /> },
            { head: 'Step', cell: (b) => <Text mono value={b.leg} /> },
            { head: 'Except steps', cell: (b) => <Chips values={b.except} none="none" /> },
            { head: 'Tag prefix', cell: (b) => <Text mono value={b.tag_prefix} /> },
          ]}
        />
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
        <Table<DependencyConsentRow>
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
        <Band>
          <p>Read-only here, and no <span className="mono">baton</span> command gives or withdraws this consent yet. It is one request signed with an owner’s key:</p>
          <p><code className="cli">POST /v1/owner/&lt;repository&gt;/dependency-consents {'{"repository": "<dependent>", "confirm": true}'}</code></p>
          <p>A withdrawal sends <span className="mono">{'"withdraw": true'}</span> in place of <span className="mono">{'"confirm": true'}</span>, and removes the row: a withdrawn consent is not listed.</p>
        </Band>
      </Section>
      <Section title="Code repositories" count={code.length} hint="The forge repositories this repository’s owners list for its tickets’ work.">
        <Table<CodeRepoRow>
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

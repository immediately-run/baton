import { compareVersions, parseVersion } from '../../../shared/versions.mjs';
import { toMs } from '../../lib/format';
import { Text } from '../../lib/Text';
import type { RepoRow } from '../../lib/types';
import { KeyValues, RelTime, Section } from '../../lib/ui';
import type { SyncView } from './SyncScreen';

// Both repo.list and repo.sync carry head.received_at. This dates the accepted
// snapshot, not an outstanding request, a dispatch or a later failed post.
export function AcceptedUpdate({ head }: Pick<RepoRow, 'head'>) {
  if (head === null) return <>No source update accepted yet.</>;
  if (!head) return <>Accepted update unavailable.</>;
  return toMs(head.received_at) === null ? <>Acceptance time unknown</> : <>Accepted <RelTime at={head.received_at} /></>;
}

export function Allocation({ mode }: Pick<RepoRow, 'mode'>) {
  if (mode === 'shadow') return <>Git assigns work. Baton records assignments.</>;
  if (mode === 'cut-over') return <>Baton assigns work.</>;
  return <>Assignment mode unknown{mode ? <>: <Text mono value={mode} /></> : '.'}</>;
}

// R-BTN-94: an older read may only disclose the request after the late threshold.
function PendingRequest({ data }: { data: SyncView }) {
  const late = data.diagnostics?.sync_late?.[0];
  const since = data.sync_wanted_at === undefined ? late?.wanted_at : data.sync_wanted_at;
  if (since === null) return <>No outstanding request.</>;
  if (toMs(since) === null) return <>Request status unavailable.</>;
  return <>
    <strong>{late ? 'Delayed' : 'Pending'}</strong> · first requested <RelTime at={since} />.
    {' '}Baton keeps the first request time. A sync already underway when a new request arrives can update the snapshot and leave the request pending.
  </>;
}

export function SyncSummary({ data }: { data: SyncView }) {
  // dispatch.last_refusal includes the forge's separate unblocked workflow.
  const refusal = data.dispatch?.last_refusal;
  return <KeyValues rows={[
    ['Source update', <AcceptedUpdate head={data.head} />],
    ['Sync request', <PendingRequest data={data} />],
    ['Last dispatch failure', refusal ? <>
      The forge refused to start {refusal.workflow === 'sync' ? 'a sync' : refusal.workflow
        ? <>the <Text mono value={refusal.workflow} /> workflow</> : 'a workflow (name unknown)'}{' '}
      {toMs(refusal.at) === null ? '(time unknown)' : <RelTime at={refusal.at} />} · <Text value={refusal.reason ?? 'Reason unknown'} />
    </> : refusal === null && data.discrepancies?.truncated === false ? 'None recorded in this window.' : 'Unknown for this window.'],
  ]} />;
}

// Compare the sync's reported version, never a version inferred from the
// browser or a checkout. R-BTN-197 ignores build metadata in both comparisons.
function compare(version: string | null | undefined, target: string | null | undefined) {
  return version && target && parseVersion(version) && parseVersion(target) ? compareVersions(version, target) : null;
}

export function SyncClient({ client }: { client: SyncView['sync_client'] }) {
  const version = client?.version;
  const floor = compare(version, client?.min);
  const advice = compare(version, client?.recommended);
  return <Section title="Sync CLI" hint="Version reported by the repository’s sync.">
    <KeyValues rows={[
      ['Observed', <Text mono value={version || 'Not reported'} />],
      ['Minimum', <><Text mono value={client?.min || 'Unknown'} /> · {floor === null
        ? 'Cannot verify support.' : floor < 0 ? 'Below minimum. Baton refuses requests from this version.' : 'Meets the minimum.'}</>],
      ['Recommended', <><Text mono value={client?.recommended || 'Unknown'} /> · {advice === null
        ? 'Cannot compare versions.' : advice < 0 ? 'Below recommendation. This is advisory.'
          : advice > 0 ? 'Newer than recommended. No downgrade needed.' : 'Matches the recommendation.'}</>],
    ]} />
  </Section>;
}

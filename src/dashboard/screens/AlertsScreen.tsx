import { ReadGate } from '../app/Refusal';
import { useRead } from '../lib/reads';
import { Text } from '../lib/Text';
import { RelTime } from '../lib/ui';
import type { ScreenProps } from './contract';

type Variant = {
  variant: string;
  count: number;
  rates: { minute: number };
  pointer: { record: { host: string; path: string; durable: boolean } } | null;
};
type Issue = {
  fingerprint: string;
  fields: { key: string; source: string; course: string; leg: string };
  count: number;
  first_seen: number;
  last_seen: number;
  hourly: { bucket: number; count: number }[];
  variants: Variant[];
};

const HOUR = 60 * 60_000;

function Hourly({ issue }: { issue: Issue }) {
  const end = Math.floor(issue.last_seen / HOUR) * HOUR;
  const buckets = new Map(issue.hourly.map(({ bucket, count }) => [bucket, count]));
  const values = Array.from({ length: 24 }, (_, i) => buckets.get(end - (23 - i) * HOUR) ?? 0);
  const max = Math.max(1, ...values);
  return <svg viewBox="0 0 96 24" width="96" height="24" role="img" aria-label={`Hourly failures through the latest failure: ${values.join(', ')}`}>
    {values.map((count, i) => <rect key={i} x={i * 4} y={24 - count * 24 / max} width="3" height={count * 24 / max} fill="currentColor" />)}
  </svg>;
}

export function AlertsScreen({ params }: ScreenProps) {
  const read = useRead<{ issues: Issue[] }>(`/v1/repositories/${encodeURIComponent(params.repository)}/issues`);
  return <section>
    <h1>Alerts</h1>
    <p>Issues group failures by operation. Full records stay on the hosts that wrote them.</p>
    <ReadGate read={read} entity="issues">{({ issues }) => issues.length ? <ul>{issues.map((issue) => <li key={issue.fingerprint}>
      <h2><Text value={issue.fields.key} /></h2>
      <p><Text value={issue.count} /> failures · <Text value={issue.variants.reduce((count, item) => count + item.rates.minute, 0)} /> this minute · first <RelTime at={issue.first_seen} /> · latest <RelTime at={issue.last_seen} /></p>
      <p>Source <Text value={issue.fields.source} /> · course <Text value={issue.fields.course || 'none'} /> · leg <Text value={issue.fields.leg || 'none'} /></p>
      <Hourly issue={issue} />
      <details><summary><Text value={issue.variants.length} /> variants</summary>
        <ul>{issue.variants.map(({ variant, count, pointer }) => <li key={variant}>
          <Text mono value={variant === 'other' ? 'Other variants' : variant} /> · <Text value={count} /> failures
          {pointer ? <p>Host <Text value={pointer.record.host} /> · record <Text mono value={pointer.record.path} />{pointer.record.durable ? '' : ' (not durable)'}</p> : <p>No record pointer kept.</p>}
        </li>)}</ul>
      </details>
    </li>)}</ul> : <p>No failures reported.</p>}</ReadGate>
  </section>;
}

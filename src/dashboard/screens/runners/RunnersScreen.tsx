// RunnersScreen.tsx — `/repositories/{r}/runners` (B-211 item 1): the fleet granted on the
// repository, from `repo.runners` alone — one card per runner, grouped by hostname as R-BTN-3
// says (Decision 9a), each host's cards in state order: working, silent, idle, dead.
import { ReadGate } from '../../app/Refusal';
import { useRead } from '../../lib/reads';
import { Text } from '../../lib/Text';
import { Band, Empty, PageHeader, Section } from '../../lib/ui';
import type { ScreenProps } from '../contract';
import { RunnerCard, STATE_ORDER, stateOf } from './RunnerCard';
import type { RunnerRow, RunnersAnswer } from './types';
import './runners.css';

/** The rows by hostname, hosts in the read's order, each host's rows by state then name. */
export function groupByHost(rows: readonly RunnerRow[], now: number): { hostname: string; rows: RunnerRow[] }[] {
  const hosts = new Map<string, RunnerRow[]>();
  for (const r of rows) hosts.set(r.hostname, [...(hosts.get(r.hostname) ?? []), r]);
  const rank = (r: RunnerRow) => STATE_ORDER.indexOf(stateOf(r, now));
  return [...hosts].map(([hostname, list]) => ({ hostname, rows: [...list].sort((a, b) => rank(a) - rank(b)) }));
}

export function RunnersScreen({ params }: ScreenProps) {
  const repository = params.repository;
  const read = useRead<RunnersAnswer>(`/v1/repositories/${encodeURIComponent(repository)}/runners`);
  return (
    <>
      <PageHeader title="Runners" sub="The runners granted on this repository: alive or not, the claim each holds here and what it is doing." />
      <ReadGate read={read} entity="repository" id={repository}>
        {(data) => {
          const rows = Array.isArray(data.runners) ? data.runners : [];
          const now = typeof data.server_time === 'number' ? data.server_time : Date.now();
          const alive = rows.filter((r) => r.alive).length;
          return (
            <>
              {data.keys_notice ? <Band tone="warn">
                <p><strong>The runner key list (BATON_KEYS)</strong></p>
                {data.keys_notice.refused ? <p>The list was refused and the keys in force stay: <Text value={data.keys_notice.refused} /></p> : null}
                {data.keys_notice.revoked_listed?.length ? <p>These keys stay revoked: <Text value={data.keys_notice.revoked_listed.join(', ')} /></p> : null}
              </Band> : null}
              {data.restart_needed?.length ? <Section title="Needs a restart">
                <ul>{data.restart_needed.map((r) => <li key={`${r.id}:${r.course_id}`}>
                  <Text value={r.hostname} /> · <Text value={r.session_name} />: {r.course_id ? <>below the minimum version for <Text value={r.course_id} /></> : 'declares no course'}.
                </li>)}</ul>
              </Section> : null}
              {rows.length ? <p className="runners-sum">{alive} alive of {rows.length}</p> : <Empty>No runner is granted on this repository. A runner appears here once its key holds a grant and it has sent a heartbeat.</Empty>}
              {groupByHost(rows, now).map((host) => (
                <Section key={host.hostname} title={<Text mono value={host.hostname} />} count={host.rows.length}>
                  <div className="runner-cards">
                    {host.rows.map((row) => <RunnerCard key={row.runner_id} repository={repository} row={row} now={now} notBuilt={data.not_built} />)}
                  </div>
                </Section>
              ))}
            </>
          );
        }}
      </ReadGate>
    </>
  );
}

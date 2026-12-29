// RunnersScreen.tsx — `/repositories/{r}/runners` (B-211 item 1): the fleet granted on the
// repository, from `repo.runners` alone. S-BTN-466: active work across all hosts before idle,
// with inactive sessions under a disclosure.
import { Component, createRef, Fragment, type ReactNode } from 'react';
import { ReadGate } from '../../app/Refusal';
import { useRead } from '../../lib/reads';
import { Definition } from '../../lib/Definition';
import { Text } from '../../lib/Text';
import { Band, Empty, PageHeader, Section } from '../../lib/ui';
import type { ScreenProps } from '../contract';
import { RunnerCard, STATE_ORDER, stateOf } from './RunnerCard';
import type { RunnerRow, RunnersAnswer } from './types';
import './runners.css';

/** The rows by hostname and state, retaining the read's order within each state. */
export function groupByHost(rows: readonly RunnerRow[], now: number): { hostname: string; rows: RunnerRow[] }[] {
  const hosts = new Map<string, RunnerRow[]>();
  for (const r of rows) {
    const host = hosts.get(r.hostname);
    if (host) host.push(r);
    else hosts.set(r.hostname, [r]);
  }
  const rank = (r: RunnerRow) => STATE_ORDER.indexOf(stateOf(r, now));
  return [...hosts].map(([hostname, list]) => ({ hostname, rows: list.sort((a, b) => rank(a) - rank(b)) }));
}

type FleetProps = { repository: string; data: RunnersAnswer; notices: ReactNode };
type RunnerFocus = { row: HTMLElement; target: HTMLElement };

class Fleet extends Component<FleetProps, { showInactive: boolean }, RunnerFocus | null> {
  state = { showInactive: false };
  private readonly list = createRef<HTMLDivElement>();
  private readonly inactiveToggle = createRef<HTMLButtonElement>();

  getSnapshotBeforeUpdate(): RunnerFocus | null {
    const target = document.activeElement;
    if (!(target instanceof HTMLElement) || !this.list.current?.contains(target)) return null;
    const row = target.closest<HTMLElement>('.runner-entry');
    return row ? { row, target } : null;
  }

  componentDidUpdate(_props: FleetProps, _state: typeof this.state, focus: RunnerFocus | null) {
    if (!focus) return;
    const { row, target } = focus;
    if (!row.isConnected || row.hidden) this.inactiveToggle.current?.focus();
    // Reordering a keyed DOM node can blur it; a finished claim can also remove its control.
    else if (document.activeElement === document.body) {
      (row.contains(target) ? target : row.querySelector<HTMLAnchorElement>('.card-head a'))?.focus({ preventScroll: true });
    }
  }

  render() {
    const { repository, data, notices } = this.props;
    if (!Array.isArray(data.runners)) return <><Empty>Runner availability is unknown: the read did not include a runner list.</Empty>{notices}</>;
    const { runners: rows, not_built: notBuilt, server_time: now } = data;
    const online = rows.filter((r) => r.alive);
    const idle = online.filter((r) => stateOf(r, now) === 'idle');
    const busy = online.filter((r) => stateOf(r, now) !== 'idle');
    const inactive = rows.filter((r) => !r.alive);
    const granted = online.filter((r) => r.credential.granted).length;
    const { showInactive } = this.state;
    // Keep entries as keyed siblings even when their host group or liveness changes. This
    // preserves their native disclosures without retaining state for runners no longer visible.
    const entries = (group: string, runners: RunnerRow[], hidden = false) => groupByHost(runners, now).flatMap(({ hostname, rows }) => [
      <p className="runner-host mono" key={`host:${group}:${hostname}`} hidden={hidden}><Text value={hostname} /></p>,
      ...rows.map((row) => <div className="runner-entry" key={row.runner_id} hidden={hidden}>
        <RunnerCard repository={repository} row={row} now={now} notBuilt={notBuilt} compact />
      </div>),
    ]);
    return (
      <div className="runner-fleet" ref={this.list}>
        <h2>{online.length} online</h2>
        <p className="runners-sum">{granted} with a grant on this repository (sidebar count) · {rows.length} visible sessions in total</p>
        {rows.length === 0 ? <Empty>No runner sessions are visible on this repository. A runner appears after it sends a heartbeat and is visible here through a grant or workflow.</Empty> : null}
        {rows.length > 0 && online.length === 0 ? <Empty>No visible runner sessions are online.</Empty> : null}
        {[
          busy.length ? <h3 key="busy">Active work · {busy.length}</h3> : null,
          ...entries('busy', busy),
          idle.length ? <h3 key="idle">Idle · {idle.length}</h3> : null,
          ...entries('idle', idle),
          <Fragment key="notices">{notices}</Fragment>,
          <h2 key="inactive"><button className="btn" type="button" aria-expanded={showInactive}
            ref={this.inactiveToggle} onClick={() => this.setState(({ showInactive }) => ({ showInactive: !showInactive }))}>
            <span aria-hidden="true">{showInactive ? '▾' : '▸'}</span> Inactive sessions · {inactive.length}
          </button></h2>,
          showInactive && inactive.length === 0 ? <Empty key="empty-inactive">No inactive sessions.</Empty> : null,
          ...entries('inactive', inactive, !showInactive),
        ]}
      </div>
    );
  }
}

export function RunnersScreen({ params }: ScreenProps) {
  const repository = params.repository;
  const read = useRead<RunnersAnswer>(`/v1/repositories/${encodeURIComponent(repository)}/runners`);
  return (
    <>
      <PageHeader title="Runners" sub="Sessions visible on this repository and the work they are doing now." />
      <Definition term="Runners" />
      <ReadGate read={read} entity="repository" id={repository}>
        {(data) => {
          return (
            <Fleet repository={repository} data={data} notices={<>
              {data.keys_notice ? <Band tone="warn">
                <p><strong>The runner key list (BATON_KEYS)</strong></p>
                {data.keys_notice.refused ? <p>The list was refused and the keys in force stay: <Text value={data.keys_notice.refused} /></p> : null}
                {data.keys_notice.revoked_listed?.length ? <p>These keys stay revoked: <Text value={data.keys_notice.revoked_listed.join(', ')} /></p> : null}
              </Band> : null}
              {data.restart_needed?.length ? <Section title="Needs a restart">
                <ul>{data.restart_needed.map((r) => <li key={`${r.id}:${r.course_id}`}>
                  <Text value={r.hostname} /> · <Text value={r.session_name} />: {r.course_id ? <>below the minimum version for <Text value={r.course_id} /></> : 'declares no workflow'}.
                </li>)}</ul>
              </Section> : null}
            </>} />
          );
        }}
      </ReadGate>
    </>
  );
}

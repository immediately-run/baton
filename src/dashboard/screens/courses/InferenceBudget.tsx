import { inferenceBudget } from '../../../shared/inferenceBudget';
import { useRead } from '../../lib/reads';
import { useClock } from '../../lib/ui';

// Round up so an operator following a displayed time never retries early.
function ReleaseTime({ at }: { at: number }) {
  const iso = new Date(Math.ceil(at / 1000) * 1000).toISOString();
  return <time className="mono" dateTime={iso}>{iso.slice(0, 10)} <span>{iso.slice(11, 19)} UTC</span></time>;
}

// S-BTN-289. One arena-wide read, independent of evidence, alarms and ticket pages.
export function InferenceBudget({ repository }: { repository: string }) {
  const read = useRead<{ budget: unknown }>(`/v1/repositories/${encodeURIComponent(repository)}/inference-budget`);
  const clock = useClock();
  const budget = inferenceBudget(read.data?.budget);
  const age = Math.max(0, clock - (read.okAt ?? clock));
  if (read.loading && !read.data) return <p className="mut">Checking inference budget…</p>;
  if (read.error || !budget || age > 60_000) {
    return <p className="mut">Inference budget unavailable. Check the private observer if this persists.</p>;
  }
  if (budget.state === 'disabled') return <p className="mut">Inference disabled. Check private observer enrollment.</p>;

  const { used_today, daily_limit, automatic_limit, rolling, resets_at, as_of } = budget;
  const now = as_of + age;
  const next = rolling?.releases[0];
  if (now >= resets_at || (next != null && now >= next)) return <p className="mut">Refreshing inference budget…</p>;
  const minutes = Math.ceil((resets_at - now) / 60_000);
  const countdown = minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  const remaining = rolling ? rolling.limit - rolling.used : Infinity;
  const automatic = Math.max(0, Math.min(automatic_limit - used_today, remaining));
  const manual = Math.max(0, Math.min(daily_limit - used_today, remaining));
  const second = rolling?.releases[1];
  const together = next != null && second != null && Math.ceil(next / 1000) === Math.ceil(second / 1000);

  return <section className="inference-budget" aria-label="Inference budget">
    <div>
      <h3>Inference budget</h3>
      <table aria-label="Investigations remaining">
        <thead><tr><th scope="col">Investigations left</th><th scope="col">Automatic</th><th scope="col">Manual</th></tr></thead>
        <tbody>
          <tr><th scope="row">Held groups <span className="mut">· 2 calls</span></th>
            <td>{Math.floor(automatic / 2)}</td><td>{Math.floor(manual / 2)}</td></tr>
          <tr><th scope="row">No held groups <span className="mut">· 1 call</span></th>
            <td>{automatic}</td><td>{manual}</td></tr>
        </tbody>
      </table>
    </div>
    <div className="inference-limits">
      <div className="inference-used"><span><strong>{used_today} of {daily_limit}</strong> calls used today</span>
        {daily_limit > 0 && <meter aria-label="Daily calls used" value={used_today} max={daily_limit} />}</div>
      <div>Resets at 00:00 UTC · in {countdown}</div>
      {rolling && <>
        <div className="inference-used"><span><strong>{rolling.used} of {rolling.limit}</strong> · {rolling.days}-day rolling limit</span>
          {rolling.limit > 0 && <meter aria-label="Rolling calls used" value={rolling.used} max={rolling.limit} />}</div>
        {next != null && <div>{together ? 'Two slots return by' : 'Next slot returns'} <ReleaseTime at={next} /></div>}
        {remaining === 0 && second != null && !together && <div>Second slot returns <ReleaseTime at={second} /></div>}
      </>}
    </div>
    <div className="inference-note mut">Shared across courses. Counts overlap. Automatic checks can use the first {automatic_limit} calls each day.
      {' '}One manual request per warning per minute.</div>
  </section>;
}

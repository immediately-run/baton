// S-BTN-457: the table and inspector use the same pair classification as the map.
import { placeLegs, stationRanks } from '../../lib/courseMapLayout';
import { courseParts } from '../../lib/courseParts';
import { Text } from '../../lib/Text';
import { KeyValues } from '../../lib/ui';
import { legMarks, legWords, type Picked } from './CourseGraph';
import { fileLeg, seconds, type CourseAnswer, type CourseLeg } from './types';

export function routes(file: unknown) {
  const parts = courseParts(file);
  const { forward, tags, unplaced } = placeLegs(parts.legs, stationRanks(parts));
  const links = new Map(forward.map(l => [l.leg, l]));
  const all = [...tags.values()].flat();
  return (l: CourseLeg) => {
    const link = links.get(l.leg);
    const back = all.filter(t => t.leg === l.leg && t.kind === 'rework');
    const other = unplaced.includes(l.leg) || !parts.legs.some(p => p.leg === l.leg);
    const check = !other && !link && !back.length;
    const from = (link?.from.length ? link.from : l.from).join(', ');
    const to = (link?.to.length ? link.to : l.to).join(', ');
    const returns = [...new Set(back.map(t => t.station))].join(', ');
    const role = other ? 'Other step' : check ? 'Check step ↻' : !link ? 'Rework step ↩' : returns ? 'Forward step, also rework ↩' : 'Forward step';
    const stays = check && l.from.length === 1 && l.to.length === 1 && l.from[0] === l.to[0];
    const summary = stays ? `${from} → stays` : `${from} → ${to}${link && returns ? ` (↩ from ${returns})` : ''}`;
    const sentence = stays ? `Runs at ${from}; the ticket stays where it is.` :
      !link && !other ? `Runs at ${from}. Possible destinations: ${to}.` :
      (from && to ? `Takes tickets from ${from} to ${to}.` : '') +
      back.map(t => t.kind === 'rework' ? ` Sends tickets back from ${t.station} to ${t.target}.` : '').join('');
    return { role, summary, sentence, check, other, back, link };
  };
}

export function selection(course: CourseAnswer, raw: string | null) {
  const leg = course.legs.find(l => `leg:${l.leg}` === raw);
  const station = course.stations.find(s => `station:${s.station}` === raw);
  const picked: Picked | null = leg ? { kind: 'leg', id: leg.leg } : station ? { kind: 'station', id: station.station } : null;
  const nearby = leg ? [leg] : station ? course.legs.filter(l => [...l.from, ...l.to].includes(station.station)) : [];
  const legs = new Set(nearby.map(l => l.leg));
  const stations = new Set(nearby.flatMap(l => [...l.from, ...l.to]));
  if (station) stations.add(station.station);
  return { leg, station, picked, nearby,
    faded: (kind: Picked['kind'], id: string) => !!picked && !(kind === 'leg' ? legs : stations).has(id) };
}

export function CourseFocus({ course, focus, choose }: {
  course: CourseAnswer; focus: ReturnType<typeof selection>; choose: (pick: Picked | null) => void;
}) {
  const { leg, station, nearby } = focus;
  const route = routes(course.course.file);
  const names = (legs: CourseLeg[]) => <Text value={legs.map(l => l.leg).join(', ') || '—'} />;
  const local = (l: CourseLeg, id: string) => legWords(l, id).join(', ') || 'idle';
  const facts = leg && fileLeg(course.course.file, leg.leg);
  const id = station?.station ?? '';
  const checks = nearby.filter(l => route(l).check && l.from.includes(id));
  const groups = [
    { title: 'Forward steps', legs: course.legs.filter(l => route(l).link) },
    { title: 'Checks', legs: course.legs.filter(l => route(l).check) },
    { title: 'Rework', legs: course.legs.filter(l => !route(l).link && route(l).back.length) },
    { title: 'Other steps', legs: course.legs.filter(l => route(l).other) },
  ];
  return <aside className="course-focus" aria-label="Map details">
    {focus.picked && <button className="btn" type="button" onClick={() => choose(null)}>Show all</button>}
    {leg && facts ? <>
      <h3>{route(leg).role} · <Text mono value={leg.leg} /></h3>
      <p><Text value={route(leg).sentence} /></p>
      <KeyValues rows={[
        ['Queue', `${leg.queue.depth} / ${leg.queue.max_queue ?? 'unbounded'}`],
        ['Queued at', leg.from.map(s => <div key={s}><Text mono value={s} />: {local(leg, s)}</div>)],
        ['Output', <Text value={facts.outputs.join(', ') || '—'} />],
        ['Requires', <Text value={facts.requires.join(', ') || '—'} />],
        ['Timeout', seconds(facts.timeoutS)], ['Max runs', facts.maxRuns ?? 'no bound'],
        ['p50 wait · run', `${seconds(leg.window?.wait_p50_s)} · ${seconds(leg.window?.run_p50_s)}`],
      ]} />
    </> : station ? <>
      <h3>Stage{station.end && ' · end of workflow'} · <Text mono value={id} /></h3>
      <p>{station.resting} tickets {station.end ? 'finished' : 'resting'} here.</p>
      <KeyValues rows={[
        ['Waiting for', nearby.filter(l => l.from.includes(id)).map(l => <div key={l.leg}><Text mono value={l.leg} />: {local(l, id)}</div>)],
        ['Arrives by', names(nearby.filter(l => route(l).link?.to.includes(id)))],
        ['Leaves by', names(nearby.filter(l => route(l).link?.from.includes(id)))],
        ['Checks here', names(checks)],
        ['Sent back by', names(nearby.filter(l => route(l).back.some(t => t.kind === 'rework' && t.target === id)))],
      ]} />
    </> : <>
      <p>Pick a step or a stage, here or on the map, to follow it through the workflow. Everything else fades.</p>
      {groups.filter(g => g.legs.length).map(g => <div key={g.title}>
        <h3>{g.title}</h3>
        {g.legs.map(l => {
          const r = route(l);
          return <button key={l.leg} type="button" className="btn btn-quiet" onClick={() => choose({ kind: 'leg', id: l.leg })}>
            <span>{r.other ? '·' : r.check ? '↻' : !r.link ? '↩' : r.back.length ? '↓↩' : '↓'} <Text mono value={l.leg} /></span>
            <span>{legMarks(l)}</span>
          </button>;
        })}
      </div>)}
    </>}
  </aside>;
}

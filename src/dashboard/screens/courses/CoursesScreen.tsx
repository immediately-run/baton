// CoursesScreen.tsx — `/repositories/{r}/courses` (B-212 item 3): one card per course of the
// repository — `repo.courses` names them, `course.show?summary=1` (no tickets, no runs) fills
// each: id and version, the runners declaring it and alive,
// and each leg's state, the legs' table with the window's figures, an end station's arrivals,
// and a refused newer file as a notice. Read-only: a course changes by a commit (§5.7).
import { ReadGate } from '../../app/Refusal';
import { Link, pathOrNull } from '../../app/router';
import { useRead, useReads, type Read } from '../../lib/reads';
import { Text } from '../../lib/Text';
import { Band, CliLine, Empty, ErrorNote, Loading, PageHeader } from '../../lib/ui';
import { stationRanks } from '../../lib/courseMapLayout';
import { courseParts } from '../../lib/courseParts';
import type { ScreenProps } from '../contract';
import type { CourseAnswer, CoursesAnswer } from './types';
import './courses.css';

/** The list's window: the mockup's "over 7 days". */
export const LIST_WINDOW = '7d';

export function RefusedNotice({ course }: { course: CourseAnswer }) {
  if (!course.refused) return null;
  return (
    <Band tone="warn">
      <p>
        ▲ A newer file, version <Text mono value={course.refused.version} />, was refused: <Text value={course.refused.reason} />.{' '}
        {course.course.version != null ? <>Version <Text mono value={course.course.version} /> stays in force.</> : <>No version is in force.</>}
      </p>
    </Band>
  );
}

function Progress({ course: c }: { course: CourseAnswer }) {
  const parts = courseParts(c.course.file);
  const ranks = stationRanks(parts);
  const line = [...parts.stations].sort((a, b) => ranks.get(a)! - ranks.get(b)!);
  const ends = c.stations.filter(s => s.end);
  const end = line.find(s => parts.end.has(s));
  const paused = c.stations.filter(s => s.paused);
  const over = c.legs.filter(l => l.queue?.max_queue != null && l.queue.depth > l.queue.max_queue);
  const first = over[0];
  return <>
    <p className="course-line">{line.length > 5 && end
      ? <><Text value={line[0]} /> → … → <Text value={end} /> · {line.length} stages · {c.legs.length} steps</>
      : <Text value={line.join(' → ')} />}</p>
    <p>{c.counts.tickets} tickets on it{ends.map(s => <span key={s.station}> · {s.arrived_today} <Text mono value={s.station} /> / 24 h</span>)}</p>
    {c.intake === 'closed' && <strong className="tone-warn">Intake closed{!first && !paused.length && ' · cause unavailable'}</strong>}
    {paused.length > 0 && <span className="tone-warn">Stage pause: <Text value={paused.map(s => s.station).join(', ')} /></span>}
    {first && <span className="tone-warn">Queue warning: <Text mono value={first.leg} /> · {first.queue.depth} queued, limit {first.queue.max_queue}
      {over.length > 1 && <> · {over.length - 1} more over limit</>}</span>}
    {!!c.deadlocks?.length && <span className="tone-warn">{c.deadlocks.length} closed wait group(s)</span>}
  </>;
}

function CourseCard({ repository, id, read }: { repository: string; id: string; read: Read<CourseAnswer> }) {
  const to = pathOrNull('repository/courses/{course}', { repository, course: id });
  const c = read.error ? undefined : read.data;
  const body = <>
    <strong><Text mono value={id} /> {c?.course.version != null && <span className="mut">v{c.course.version}</span>}</strong>
    {c ? <>
      {c.course.file != null ? <Progress course={c} /> : <p>No file of this workflow was ever accepted.</p>}
      <RefusedNotice course={c} />
    </> : read.error ? <ErrorNote error={read.error} /> : <Loading />}
  </>;
  return <li>{to ? <Link className="course-card" to={to}>{body}</Link> : body}</li>;
}

export function CoursesScreen({ params }: ScreenProps) {
  const repository = params.repository;
  const base = `/v1/repositories/${encodeURIComponent(repository)}/courses`;
  const list = useRead<CoursesAnswer>(base);
  const ids = (list.data?.courses ?? []).map((c) => c.id).filter((id): id is string => typeof id === 'string');
  const summaries = useReads(ids.map((id) => `${base}/${encodeURIComponent(id)}?summary=1&since=${LIST_WINDOW}`)) as Read<CourseAnswer>[];
  return (
    <>
      <PageHeader title="Workflows" sub="Check which queues are slowing new work and what will reopen them." />
      <ReadGate read={list} entity="repository" id={repository}>
        {() => (ids.length === 0
          ? <Empty>This repository has no workflow. Its sync posts them from <CliLine>.baton/</CliLine>.</Empty>
          : <ul className="course-cards" aria-label="Workflows">{ids.map((id, i) => ({ id, read: summaries[i] }))
            .sort((a, b) => Number(b.read.data?.intake === 'closed') - Number(a.read.data?.intake === 'closed'))
            .map(({ id, read }) => <CourseCard key={id} repository={repository} id={id} read={read} />)}</ul>)}
      </ReadGate>
      <p className="mut course-foot">Open a workflow for its recovery plan, map and step statistics.</p>
    </>
  );
}

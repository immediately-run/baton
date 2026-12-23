// S-BTN-289: `repo.courses` names the cards and `course.show?summary=1` fills them.
// The linked course page holds the detailed graph, statistics and recovery controls.
import { ReadGate } from '../../app/Refusal';
import { Link, pathOrNull } from '../../app/router';
import { courseParts, stationRanks } from '../../lib/courseParts';
import { useRead, useReads, type Read } from '../../lib/reads';
import { Text } from '../../lib/Text';
import { Band, CliLine, Empty, ErrorNote, Loading, PageHeader } from '../../lib/ui';
import type { ScreenProps } from '../contract';
import type { CourseAnswer, CoursesAnswer } from './types';
import './courses.css';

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

function stationLine(file: unknown) {
  const parts = courseParts(file);
  const ranks = stationRanks(parts);
  const stations = parts.stations.sort((a, b) => ranks.get(a)! - ranks.get(b)!);
  const end = stations.find((id) => parts.end.has(id));
  return stations.length > 5 && end !== undefined
    ? `${parts.start} → … → ${end} · ${stations.length} stations · ${parts.legs.length} legs`
    : stations.join(' → ');
}

function CourseCard({ repository, id, read }: { repository: string; id: string; read: Read<CourseAnswer> }) {
  const to = pathOrNull('repository/courses/{course}', { repository, course: id });
  const c = read.data;
  const version = c?.course.version;
  const ends = c?.stations.filter((s) => s.end) ?? [];
  const content = <>
    <p className="course-card-title mono"><Text value={id} />{version != null ? <> v<Text value={version} /></> : c ? ' · no version in force' : null}</p>
    {c && <>
      {c.course.file != null
        ? <p className="mono mut"><Text value={stationLine(c.course.file)} /></p>
        : <p className="mut">No file of this course was ever accepted.</p>}
      <p className="mut">
        {c.counts.tickets} {c.counts.tickets === 1 ? 'ticket' : 'tickets'} on it
        {ends.map((s) => <span key={s.station}> · {s.arrived_today} <Text value={s.station} /> / 24 h</span>)}
      </p>
      {c.intake === 'closed' && <p className="tone-warn">▲ Intake closed</p>}
      <RefusedNotice course={c} />
    </>}
    {read.error ? <ErrorNote error={read.error} /> : !c && <Loading />}
  </>;
  return (
    <li>{to ? <Link to={to} className="course-card">{content}</Link> : <div className="course-card">{content}</div>}</li>
  );
}

export function CoursesScreen({ params }: ScreenProps) {
  const repository = params.repository;
  const base = `/v1/repositories/${encodeURIComponent(repository)}/courses`;
  const list = useRead<CoursesAnswer>(base);
  const ids = (list.data?.courses ?? []).map((c) => c.id).filter((id): id is string => typeof id === 'string');
  const summaries = useReads(ids.map((id) => `${base}/${encodeURIComponent(id)}?summary=1`)) as Read<CourseAnswer>[];
  return (
    <>
      <PageHeader title="Courses" sub="See the tickets and 24-hour arrivals for each course. Open a course for its queues and recovery plan." />
      <ReadGate read={list} entity="repository" id={repository}>
        {() => (ids.length === 0
          ? <Empty>This repository has no course. Its sync posts them from <CliLine>.baton/</CliLine>.</Empty>
          : <ul className="course-cards" role="list" aria-label="Courses">{ids.map((id, i) => ({ id, read: summaries[i] }))
            .sort((a, b) => Number(b.read.data?.intake === 'closed') - Number(a.read.data?.intake === 'closed'))
            .map(({ id, read }) => <CourseCard key={id} repository={repository} id={id} read={read} />)}</ul>)}
      </ReadGate>
      <p className="mut course-foot">Read-only: a course changes by a commit to its file.</p>
    </>
  );
}

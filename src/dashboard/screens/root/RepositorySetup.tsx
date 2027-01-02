import { Link, pathOrNull } from '../../app/router';
import { forgeHref, ExtLink } from '../../lib/links';
import { Text } from '../../lib/Text';
import type { RepoRow } from '../../lib/types';
import { RelTime } from '../../lib/ui';

/** Use observed counts and retained claims only. Runner liveness cannot prove eligibility. */
export function repositoryWork(row: RepoRow | null): 'empty' | 'idle' | null {
  const setup = row?.setup;
  if (!setup || typeof setup.tickets !== 'number') return null;
  if (setup.tickets === 0) return setup.recorded_claim === true ? 'idle' : setup.recorded_claim === false ? 'empty' : null;
  return setup.tickets === setup.closed ? 'idle' : null;
}

export function RepositorySetup({ row }: { row: RepoRow }) {
  const params = { repository: row.id };
  const sync = pathOrNull('repository/sync', params);
  const courses = pathOrNull('repository/courses', params);
  const runners = pathOrNull('repository/runners', params);
  const forge = forgeHref(row.web_base);
  const source = row.setup?.source_kind;
  return <details className="nav-disclosure setup-guide" open>
    <summary>Repository setup and next steps</summary>
    <ul>
      <li><strong>Accepted sync:</strong> {row.head ? (row.head.received_at != null ? <RelTime at={row.head.received_at} /> : 'Acceptance time not available.')
        : row.head === null ? 'No snapshot accepted yet. A repository owner should check the sync configuration.' : 'Not available.'} {sync && <Link to={sync}>Open Sync</Link>}</li>
      <li><strong>Courses:</strong> {Array.isArray(row.courses) ? row.courses.length ? `${row.courses.length} configured.` : 'None reported. A repository owner should configure a course for the work.' : 'Configuration not available.'} {courses && <Link to={courses}>Open Courses</Link>}</li>
      <li><strong>Runners:</strong> {typeof row.runners_alive === 'number' ? `${row.runners_alive} online with a grant. ` : 'Online count not available. '}
        Eligibility cannot be confirmed without a queued runner leg. The repository owner and runner operator should check grants and required capabilities. {runners && <Link to={runners}>Open Runners</Link>}</li>
      <li><strong>Ticket source:</strong> {source ? <Text value={source} /> : 'Not reported'}. Ask the repository owner how to submit work to this source.
        {forge && <> <ExtLink href={forge} showHost>Open the configuration repository</ExtLink> for local instructions.</>}
        {source === 'markdown' && <> Follow that repository's instructions for its Markdown ticket store.</>}
        {source === 'custom' && <> Follow the source's own filing instructions, not a local ticket command.</>}</li>
      <li><strong>Recorded work:</strong> {row.setup?.recorded_claim === true ? 'Baton has a retained claim; this does not prove a successful run.'
        : row.setup?.recorded_claim === false ? 'No retained claim. Once a ticket appears, follow its next leg from Tickets to see whether it runs.' : 'Claim history not available.'}</li>
    </ul>
  </details>;
}

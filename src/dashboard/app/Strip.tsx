// Strip.tsx — the overview strip (B-208 item 2), drawn by the shell on every repository screen
// from the screen's `repo.list` row and from nothing else: "running now n · ready n · needs you
// n", each a link to Board, Tickets and Conditions; the head's short sha and its age; a SHADOW
// mark where the repository is not cut over. No control, no second read.
import { shortSha } from '../lib/format';
import { Text } from '../lib/Text';
import type { RepoRow } from '../lib/types';
import { Badge, RelTime } from '../lib/ui';
import { Link, pathOrNull } from './router';
import { RUNNING_SECTION } from './nav';

/** Open conditions and queued person questions (B-57). */
export const NEEDS_LABEL = 'needs you';

const num = (n: unknown): number | null => (typeof n === 'number' && Number.isFinite(n) ? n : null);

/** A count as text; an em dash where the read carries none — never a made-up zero. */
export function CountText({ n }: { n: unknown }) {
  const v = num(n);
  return <span className="mono strip-n">{v === null ? '—' : String(v)}</span>;
}

/** Is the repository's mode anything but cut over? (R-BTN-28: `shadow` until the cut-over.) */
export const isShadow = (row: RepoRow) => row.mode !== undefined && row.mode !== 'cut-over';

export function overviewLinks(repository: string) {
  const board = pathOrNull('repository/board', { repository });
  const tickets = pathOrNull('repository/tickets', { repository });
  return {
    running: board ? `${board}#${RUNNING_SECTION}` : '/',
    ready: tickets ? `${tickets}?state=ready` : '/',
    inbox: pathOrNull('repository/conditions', { repository }) ?? '/',
  };
}

export function Strip({ row, showCounts = true }: { row: RepoRow; showCounts?: boolean }) {
  const to = overviewLinks(row.id);
  const needs = num(row.needs_you);
  return (
    <nav className="strip" aria-label="Repository overview">
      {showCounts ? <span className="strip-counts">
        <Link to={to.running} className="strip-item">running now <CountText n={row.running} /></Link>
        <span aria-hidden="true" className="strip-dot">·</span>
        <Link to={to.ready} className="strip-item">ready <CountText n={row.ready} /></Link>
        <span aria-hidden="true" className="strip-dot">·</span>
        <Link to={to.inbox} className={`strip-item${needs ? ' strip-needs' : ''}`}>{NEEDS_LABEL} <CountText n={row.needs_you} /></Link>
      </span> : null}
      <span className="strip-meta">
        <span className="strip-head">head <Text mono value={row.head ? shortSha(row.head.sha) : '—'} />{row.head?.received_at != null ? <> · received <RelTime at={row.head.received_at} /></> : null}</span>
        {isShadow(row) ? <Badge title="Git holds this repository’s claims; Baton records them.">SHADOW</Badge> : null}
      </span>
    </nav>
  );
}

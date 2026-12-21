import type { ReactNode } from 'react';
import { Link, pathOrNull } from '../app/router';
import { Text } from './Text';

export const localOf = (id: string) => id.slice(id.indexOf(':') + 1);

/** Display only: search and routes still use the original fields. */
export function TicketLabel({ id, title }: { id: string; title?: unknown }) {
  const raw = typeof title === 'string' ? title.trim() : '';
  const separator = /^\s*(?:—|–|[:-](?=\s|$))\s*/;
  const prefix = [id, localOf(id)].find((key) => key && raw.startsWith(key) && separator.test(raw.slice(key.length)));
  const label = prefix ? raw.slice(prefix.length).replace(separator, '') : raw;
  return <><Text mono value={id} />{label ? <span className="tk-title"> <Text value={label} /></span> : null}</>;
}

export function TicketLink({ id, repository, title, children }: { id: unknown; repository: string; title?: unknown; children?: ReactNode }) {
  if (typeof id !== 'string' || id === '') return <span className="mut">—</span>;
  const at = id.indexOf(':');
  const to = pathOrNull('repository/tickets/{ticket}', { repository: at < 0 ? repository : id.slice(0, at), ticket: localOf(id) });
  const label = children ?? <TicketLabel id={id} title={title} />;
  return to ? <Link to={to}>{label}</Link> : <>{label}</>;
}

import { COURSE_ID } from '../../../core/course';
import { localOf, repositoryOf, TICKET_ID } from '../../../core/validate';
import { pathOrNull } from '../../app/router';

export type QueueFocus = { ticket: string; leg?: string };

export function queueFocus(repository: string, search: string): QueueFocus | null {
  const query = new URLSearchParams(search);
  const tickets = query.getAll('ticket');
  const legs = query.getAll('leg');
  const [ticket] = tickets;
  const [leg] = legs;
  if (!ticket || !TICKET_ID.test(ticket) || repositoryOf(ticket) !== repository
      || tickets.length !== 1 || legs.length > 1
      || (leg !== undefined && !COURSE_ID.test(leg))) return null;
  return { ticket, leg };
}

export function queueHealthPath(repository: string, ticket: string, leg?: string | null): string | null {
  const path = pathOrNull('repository/queue-health', { repository });
  if (!path || !TICKET_ID.test(ticket) || repositoryOf(ticket) !== repository) return null;
  const query = new URLSearchParams({ ticket });
  if (leg && COURSE_ID.test(leg)) query.set('leg', leg);
  return `${path}?${query}`;
}

export function focusedTicketRead(repository: string, focus: QueueFocus): string {
  return `/v1/repositories/${encodeURIComponent(repository)}/tickets/${encodeURIComponent(localOf(focus.ticket))}`;
}

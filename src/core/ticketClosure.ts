import type { Store } from './ports';
import { repositoryOf } from './validate';

export function terminalPosition(store: Store, id: string, station: string): string | null {
  return store.exec<{ position: string }>(`SELECT json_object('parent', t.parent,
      'path', s.path, 'course', t.course_id) AS position
    FROM tickets t JOIN board_head h ON h.repository_id = t.repository_id
    JOIN ticket_stations s ON s.ticket_id = t.id
    WHERE t.id = ? AND h.baton_closure = 1 AND s.station = ? AND s.next_source = 'baton' AND s.next_leg IS NULL`, id, station).toArray()[0]?.position ?? null;
}

/** S-BTN-426: a confirmed Baton end takes precedence over a source closure, even in the same post. */
export function recordTicketClosure(store: Store, id: string, station: string, at: number, position = terminalPosition(store, id, station)) {
  if (!position) return;
  store.exec(`INSERT INTO closed_tickets
      (ticket_id, closed_as, observation, closed_at, parent, final_station, final_path, course_id, baton_owned)
    SELECT ?, 'done', COALESCE(observation, 0), ?, json_extract(?, '$.parent'), ?,
      json_extract(?, '$.path'), json_extract(?, '$.course'), 1
    FROM board_head WHERE repository_id = ?
    ON CONFLICT (ticket_id) DO UPDATE SET closed_as = excluded.closed_as,
      observation = excluded.observation, closed_at = excluded.closed_at, parent = excluded.parent,
      final_station = excluded.final_station, final_path = excluded.final_path, course_id = excluded.course_id,
      baton_owned = excluded.baton_owned
    WHERE closed_tickets.baton_owned = 0`, id, at, position, station, position, position, repositoryOf(id));
}

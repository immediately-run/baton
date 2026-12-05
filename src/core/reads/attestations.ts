// reads/attestations.ts — `attestation.list` (BATON_SPEC §12.8 R-BTN-181, R-BTN-185; §6.4
// R-BTN-116; B-213): a repository's typed statements with their writers, and the types this
// caller may write.
//
// Work records and the legacy answer/arrival/evidence projections share one timeline.
import { ARRIVAL_TYPE, EVIDENCE_TYPE } from '../outsideWork';
import { WORK_REVOKED } from '../attestations';
import { BatonError } from '../http';
import { DECISION_TYPE_NAME, TICKET_ID } from '../validate';
import { answerWord } from './conditions';
import { cursorOf, pageOf, queryOf, type ReadRoute } from './kit';

/** R-BTN-181's writer classes, as far as a stored answer names one. */
function writerOf(by: string): { credential: string | null; class: string } {
  const i = by.indexOf(':');
  if (i < 0) return { credential: null, class: by };
  return { credential: by.slice(i + 1), class: by.slice(0, i) };
}

export const ATTESTATION_READS: ReadRoute[] = [
  {
    action: 'attestation.list',
    clock: true,
    etag: false,
    run(cx, call) {
      const q = queryOf(call);
      const repository = call.repository!;
      if (q.live !== undefined && q.live !== '1') throw new BatonError('invalid-params', 'live: 1, or nothing');
      const word = answerWord(cx, call.principal, repository);
      const tail = {
        writable_types: word.answerable ? [DECISION_TYPE_NAME] : [],
        writable_why: word.why,
        types: [...new Set([DECISION_TYPE_NAME, ARRIVAL_TYPE, EVIDENCE_TYPE, ...cx.sql<{ type: string }>(
          'SELECT DISTINCT type FROM attestations WHERE repository_id = ? ORDER BY type', repository).map((r) => r.type)])],
        not_built: { session_write: 'B-76' },
      };
      if (q.type !== undefined && !/^[a-z][a-z0-9.-]*:[a-z][a-z0-9.-]*@[0-9]+$/.test(q.type)) throw new BatonError('invalid-params', 'type: a schema id, <library>:<name>@<version>');
      let subject: string | null = null;
      if (q.subject !== undefined) {
        subject = q.subject.includes(':') ? q.subject : `${repository}:${q.subject}`;
        if (!TICKET_ID.test(subject)) throw new BatonError('invalid-params', 'subject: a ticket id');
        // Another repository's ticket holds nothing here.
        if (!subject.startsWith(`${repository}:`)) return { attestations: [], ...tail };
      }
      const after = cursorOf<[number, number]>(cx, call);
      if (after !== null && !(Array.isArray(after) && after.length === 2 && after.every((n) => Number.isSafeInteger(n)))) throw new BatonError('invalid-params', 'cursor: the previous page’s');
      const where: string[] = ['1 = 1'];
      const params: unknown[] = [repository, repository, repository, repository];
      if (q.live === '1') {
        where.push('revoked_at IS NULL AND superseded_by IS NULL AND (lapses_at IS NULL OR lapses_at > ?)');
        params.push(cx.now());
      }
      if (q.type !== undefined) { where.push('type = ?'); params.push(q.type); }
      if (subject !== null) {
        where.push('ticket_id = ?');
        params.push(subject);
      }
      if (after !== null) {
        where.push('(at < ? OR (at = ? AND seq < ?))');
        params.push(after[0], after[0], after[1]);
      }
      const limit = 100;
      const rows = cx.sql<{ seq: number; at: number; ticket_id: string; actor: string; detail_json: string | null; type: string; work_id: number | null; subject_json: string | null; lapses_at: number | null; revoked_at: number | null; superseded_by: number | null }>(
        `SELECT * FROM (
          SELECT seq * 4 AS seq, at, ticket_id, actor, detail_json, '${DECISION_TYPE_NAME}' AS type,
            NULL AS work_id, NULL AS subject_json, NULL AS lapses_at, NULL AS revoked_at, NULL AS superseded_by
            FROM events WHERE repository_id = ? AND kind = 'question-answered'
          UNION ALL
          SELECT h.id * 4 + 1, h.at, h.ticket_id, 'sync',
            json_object('ref', json_extract(h.detail_json, '$.ref'), 'leg', h.leg, 'reached', h.reached, 'next', h.next_leg), '${ARRIVAL_TYPE}', NULL, NULL, NULL, NULL, NULL
            FROM tickets t JOIN ticket_history h ON h.ticket_id = t.id
            WHERE t.repository_id = ? AND h.kind = 'fact-arrival' AND json_extract(h.detail_json, '$.outside') = 1
          UNION ALL
          SELECT e.insertion_order * 4 + 2, e.found_at, e.ticket_id, 'sync', json_object('ref', e.ref, 'kind', e.kind, 'leg', e.leg), '${EVIDENCE_TYPE}', NULL, NULL, NULL, NULL, NULL
            FROM tickets t JOIN ticket_evidence e ON e.ticket_id = t.id WHERE t.repository_id = ?
          UNION ALL
          SELECT id * 4 + 3, at, ticket_id, writer_class || ':' || writer_key, value_json, type,
            id, subject_json, lapses_at, revoked_at, superseded_by FROM attestations a WHERE repository_id = ?${q.live === '1' ? ` AND NOT ${WORK_REVOKED}` : ''}
        ) WHERE ${where.join(' AND ')} ORDER BY at DESC, seq DESC LIMIT ?`, ...params, limit + 1);
      const p = pageOf(cx, call, rows, (last) => [last.at, last.seq], limit);
      return {
        attestations: p.items.map((e) => {
          let d: Record<string, unknown> = {};
          try {
            d = JSON.parse(e.detail_json ?? '{}') as Record<string, unknown>;
          } catch { /* stored by the core: never malformed */ }
          return {
            id: e.work_id ?? `legacy:${e.seq}`,
            type: e.type,
            subject: e.subject_json ? JSON.parse(e.subject_json) as unknown : { ticket: e.ticket_id },
            value: e.work_id === null && e.type === DECISION_TYPE_NAME ? { leg: d.leg ?? null, option: d.option ?? null } : d,
            writer: writerOf(e.work_id === null && typeof d.answered_by === 'string' ? d.answered_by : e.actor),
            domain: null,
            at: e.at,
            lapses_at: e.lapses_at,
            revoked_at: e.revoked_at,
            ...(e.work_id === null ? {} : { superseded_by: e.superseded_by }),
          };
        }),
        ...(p.next_cursor ? { next_cursor: p.next_cursor } : {}),
        ...tail,
      };
    },
  },
];

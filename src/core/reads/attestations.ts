// reads/attestations.ts — `attestation.list` (BATON_SPEC §12.8 R-BTN-181, R-BTN-185; §6.4
// R-BTN-116; B-213): a repository's typed statements with their writers, and the types this
// caller may write.
//
// Work records and the legacy answer/arrival/evidence projections share one timeline.
import { ARRIVAL_TYPE, EVIDENCE_TYPE } from '../outsideWork';
import { BatonError } from '../http';
import { DECISION_TYPE_NAME, TICKET_ID } from '../validate';
import { currentCoverage, mayWriteWork } from '../attestations';
import { COVERAGE_TYPE } from '../../shared/coverage';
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
    async run(cx, call) {
      const q = queryOf(call);
      const repository = call.repository!;
      if (q.live !== undefined && q.live !== '1') throw new BatonError('invalid-params', 'live: 1, or nothing');
      if (q.type === COVERAGE_TYPE && q.live === '1') {
        const ticket = q.subject?.includes(':') ? q.subject : `${repository}:${q.subject ?? ''}`;
        if (!TICKET_ID.test(ticket) || !ticket.startsWith(`${repository}:`) || !/^[a-f0-9]{64}$/.test(q.mapping_revision ?? '')) {
          throw new BatonError('invalid-params', 'live coverage requires a ticket in this arena and its mapping revision');
        }
        const [admins, breakGlass] = await Promise.all([cx.core.admin.adminFingerprints(), cx.core.humanBreakGlass()]);
        const policy = cx.core.policies.current(repository)?.policy.attestations;
        const observation = currentCoverage(cx.store, repository, ticket, cx.now(), (key) =>
          mayWriteWork(COVERAGE_TYPE, policy, { kind: 'service', key }) && !!cx.core.runners.publicKey(key)
          && !admins.has(key) && !breakGlass.has(key) && !cx.core.admin.humanKeyLine(key) && !cx.core.policies.serviceWriterConflict(key));
        return { coverage: observation?.mapping_revision === q.mapping_revision ? observation : null };
      }
      if (q.mapping_revision !== undefined) throw new BatonError('invalid-params', 'mapping_revision is only for live coverage');
      const word = await answerWord(cx, call, repository);
      const { principal, req } = call;
      const policy = cx.core.policies.current(repository)?.policy.attestations;
      const writable: string[] = word.answerable ? [DECISION_TYPE_NAME] : [];
      // The read already verified repository ownership or a runner grant. Bearer-only
      // runners can read but cannot authenticate to the work-write route.
      if (principal.kind === 'key' && (principal.role === 'owner' || principal.role === 'runner') &&
          (req.headers.has('X-Baton-Signed') || req.headers.has('X-Baton-Api-Key')) &&
          cx.core.ownerState.frozenAt() == null && cx.core.ownerState.sealedAt() == null) {
        const writer = { kind: principal.role, key: principal.cred };
        writable.push(...Object.keys(policy ?? {}).sort().filter((type) => mayWriteWork(type, policy, writer) && cx.core.courses.schema(repository, type)));
      }
      const tail = {
        writable_types: writable,
        writable_why: writable.length ? null : word.why,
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
      const liveAt = q.live === '1' ? cx.now() : null;
      const type = q.type ?? null;
      const [afterAt, afterSeq] = after ?? [null, null];
      const limit = 100;
      const rows = cx.sql<{ seq: number; at: number; ticket_id: string; actor: string; detail_json: string | null; type: string; work_id: number | null; subject_json: string | null; lapses_at: number | null; revoked_at: number | null; superseded_by: number | null }>(
        `SELECT * FROM (
          SELECT seq * 4 AS seq, at, ticket_id, actor, detail_json, ? AS type,
            NULL AS work_id, NULL AS subject_json, NULL AS lapses_at, NULL AS revoked_at, NULL AS superseded_by, 0 AS revoked
            FROM events WHERE repository_id = ? AND kind = 'question-answered'
          UNION ALL
          SELECT h.id * 4 + 1, h.at, h.ticket_id, 'sync',
            json_object('ref', json_extract(h.detail_json, '$.ref'), 'leg', h.leg, 'reached', h.reached, 'next', h.next_leg), ?, NULL, NULL, NULL, NULL, NULL, 0
            FROM tickets t JOIN ticket_history h ON h.ticket_id = t.id
            WHERE t.repository_id = ? AND h.kind = 'fact-arrival' AND json_extract(h.detail_json, '$.outside') = 1
              AND json_extract(h.detail_json, '$.attestation_id') IS NULL
          UNION ALL
          SELECT e.insertion_order * 4 + 2, e.found_at, e.ticket_id, 'sync', json_object('ref', e.ref, 'kind', e.kind, 'leg', e.leg), ?, NULL, NULL, NULL, NULL, NULL, 0
            FROM tickets t JOIN ticket_evidence e ON e.ticket_id = t.id WHERE t.repository_id = ?
          UNION ALL
          SELECT id * 4 + 3, at, ticket_id, writer_class || ':' || writer_key, value_json, type,
            id, subject_json, lapses_at, revoked_at, superseded_by, revoked FROM work_attestation_status WHERE repository_id = ?
        ) WHERE (? IS NULL OR (type <> ? AND NOT revoked AND superseded_by IS NULL AND (lapses_at IS NULL OR lapses_at > ?)))
          AND (? IS NULL OR type = ?) AND (? IS NULL OR ticket_id = ?)
          AND (? IS NULL OR at < ? OR (at = ? AND seq < ?)) ORDER BY at DESC, seq DESC LIMIT ?`,
        DECISION_TYPE_NAME, repository, ARRIVAL_TYPE, repository, EVIDENCE_TYPE, repository, repository,
        liveAt, COVERAGE_TYPE, liveAt, type, type, subject, subject, afterAt, afterAt, afterAt, afterSeq, limit + 1);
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

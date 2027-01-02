import { refreshDependencyNotices } from './dependencyNotices';
import { WorkAttestations, writerAllowed } from './attestations';
import { validate } from '../shared/schema.mjs';
// sync.ts — accepting a repository's board post and reading its sync record.
import type { BatonCore } from './baton';
import type { Dispatch, DispatchTarget, ForgeDispatch, Workflow } from './ports';
import { DEFAULT_COURSE, matchesPreTierDropHash, resolveParents, rowFor, rowForTicket, rowHash, stationOf, type BoardPayload, type PostedStation, type TicketRow } from './board';
import { BatonError, servedDibberVersions } from './http';
import { dibberSource, settleDibberNotice } from './dibber';
import type { CourseRefusal } from './courses';
import { nonScheduling, schedulingVersion } from './stateVersion';
import { checkConfirmations, type OutsideNeed } from './validate';
import { checkCrossBoardCycle, checkCrossRepository, wholeTicketDoneWaits } from './dependencies';
import { arenaCapabilityTypes } from './executorCaps';
import { qualify, type Repository } from './registry';
import { DEFAULT_FORGE, FORGE_SHAPES } from './forges';
import { canonicalJson, sha256HexSync } from './policy';
import { logEvent } from './db';
import { DispatchTransportError } from './dispatch';
import { adjustCounts } from './capacity';
import type { ClosingPosition, Seen } from './stations';
import { arrivalRef, isOutsideWork } from './outsideWork';
import { resolveLeg, type Step } from './graph';
import { countedRuns } from './runRestarts';
import { SYNC_EVIDENCE, SYNC_UNRANKED } from '../shared/syncProtocol';
import { observeRepoReleases, releaseTarget } from './repoReleaseNeeds';
import { keepRoster, type RosterWriter } from './roster';

const HELD_AUTO_ACCEPT_MS = 24 * 3_600_000; // R-BTN-11: measured from the first post of the held history.

type BoardPostCore = Pick<BatonCore, 'store' | 'sql' | 'now' | 'observations' | 'claims' | 'ownerState' | 'stations' | 'blocks' | 'courses' | 'policies' | 'questions' | 'history' | 'provenance' | 'queues' | 'admin' | 'registry' | 'conditions' | 'outsideWork' | 'syncWants' | 'noProgress' | 'outside' | 'readRelease' | 'instance' | 'config'>;

/** A repository's head snapshot (R-BTN-11, per repository), or null before its first. */
export function headOf(core: Pick<BatonCore, 'sql'>, repo: string): string | null {
  return core.sql<{ sha: string | null }>('SELECT sha FROM board_head WHERE repository_id = ?', repo)[0]?.sha ?? null;
}

/** `GET /v1/sync/head`: the repository's head snapshot and its completions waiting for
 *  confirmation. */
export function head(core: Pick<BatonCore, 'sql'>, repo: string) {
  const unconfirmed = core.sql(
    `SELECT c.id AS claim_id, c.ticket_id, c.end_reason, c.ended_at_sha FROM claims c
     WHERE c.status = 'completed' AND c.confirmed_at IS NULL AND substr(c.ticket_id, 1, length(?) + 1) = ? || ':' ORDER BY c.id`, repo, repo);
  return { sha: headOf(core, repo), unconfirmed };
}

/**
 * `POST /v1/sync/board` (R-BTN-11): accepted only when `parent_sha` is the current head (or
 * null while there is none); a lost race is `head-moved`. `force` — a rewritten `main` — is
 * held for the owner as a `snapshot-rejected` event and moves nothing else; accepting it
 * is the alarm's and the dashboard's job (R3-1212). A repeat of the head is a no-op.
 *
 * `held_snapshots` holds one row per hold, against the current head (R3-1223): rows held
 * against a head are deleted when the head moves, so a later force post of the same sha —
 * a rewind to a once-accepted history included — is a fresh hold with a fresh row. The 0001
 * schema's "written once" and "the first force post" describe that one hold.
 */
export async function board(core: BoardPostCore, repo: Repository, p: BoardPayload, hashRows: typeof rowsFor, issuer: string | null = null, workAuthority = true, rosterWriter?: RosterWriter) {
  // Course graphs are read per post: a registry applied, or a post refused after applying one,
  // must not leave another request reading a graph that is not in force.
  core.stations.reset();
  try {
    return await boardPost(core, repo, p, hashRows, issuer, workAuthority, rosterWriter);
  } finally {
    core.stations.reset();
  }
}

async function boardPost(core: BoardPostCore, repo: Repository, p: BoardPayload, hashRows: typeof rowsFor, issuer: string | null, workAuthority: boolean, rosterWriter?: RosterWriter) {
  const r = repo.id;
  // R-BTN-62: the post's number is used first, whatever becomes of the post; an older reading
  // than the last accepted one, or a void or used number, is refused whole here.
  const n = p.observation;
  const { expectsEvidence } = core.observations.use(r, n, issuer);
  const acceptObservation = (failure: 'snapshot-rejected' | null = null) => {
    if (p.roster_attestation) {
      if (!rosterWriter) throw new BatonError('forbidden', 'no authenticated roster writer (R-BTN-181)');
      keepRoster(core, repo, p.roster_attestation, rosterWriter, !failure);
    }
    core.observations.accept(r, n, {
      version: p.source?.cli || null,
      missingEvidence: expectsEvidence && !p.sync_features?.includes(SYNC_EVIDENCE),
    }, failure);
  };
  // B-183 (§4.4, R-BTN-184): the `tickets-approved` guarantee is defined over a ticket file's
  // approval — a source that reads only as it is now has no file to approve, so its post to a
  // repository whose policy's floors include the guarantee is refused, naming it. What approval
  // means for a tracker source is a later ticket's.
  refuseCurrentUnderApprovalFloor(core, repo, p);
  const head = headOf(core, r);
  const at = core.now();
  const normative = p.tickets !== undefined;
  const ticketCount = normative ? p.tickets!.length : p.state!.items.length;
  // B-113 (§4.4): the post's live tickets' cross-repository `depends_on`, as the checks below
  // take them — the normative post's live ones (closed by the post is not live), the interim
  // post's items, all live. Judged inside each path's transaction, before anything is written.
  const liveDeps = normative
    ? (() => { const live = new Set(p.tickets!.map((t) => t.id)); for (const c of p.closed ?? []) live.delete(c.id); return p.tickets!.filter((t) => live.has(t.id)); })()
    : p.state!.items.map((it) => ({ id: it.id, depends_on: it.dependsOn ?? [] }));
  // Keep accepting the legacy field, but only evidence attestations can show an end's pointer.
  if (!normative) checkConfirmations(p.confirmations);
  // A held history the owner (or the 24-hour clock) accepted becomes the head on its next post.
  const accepted = !!p.force && core.claims.acceptedLine(r, head);
  if (p.force && !accepted) {
    // R-BTN-62: a held post's stations, paths, next legs and closures — which no commit orders —
    // are a refresh against the current head, so active-claim staleness does not stall. A held
    // post does not confirm or release a completed end (R-BTN-10).
    const deadline = core.store.transaction(() => {
      requireBranchRegistryInForce(core, r, p);
      acceptObservation('snapshot-rejected');
      core.syncWants.posted(r, n, p.sha);
      const seen = normative ? refreshStations(core, r, p, n, at, null, true) : new Map<string, Seen>();
      core.claims.judge(r, n, seen, new Map(), { held: true });
      // Reposts update the observation and poster, but never extend the first hold's deadline.
      const known = core.sql<{ auto_accept_at: number }>('SELECT auto_accept_at FROM held_snapshots WHERE repository_id = ? AND sha = ?', r, p.sha)[0];
      const until = known?.auto_accept_at ?? at + HELD_AUTO_ACCEPT_MS;
      core.store.exec(`INSERT INTO held_snapshots (repository_id, sha, parent_sha, head_sha, ticket_count, received_at, auto_accept_at, observation, posted_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (repository_id, sha) DO UPDATE SET observation = excluded.observation, posted_by = excluded.posted_by`,
        r, p.sha, p.parent_sha, head, ticketCount, at, until, n, issuer);
      if (!known) event(core, r, 'snapshot-rejected', { sha: p.sha, parent_sha: p.parent_sha, head, ticket_count: ticketCount, auto_accept_at: until, posted_by: issuer }, at);
      return until;
    });
    throw new BatonError('snapshot-rejected', `a rewritten history is held for the owner until ${new Date(deadline).toISOString()}; claims continue on the current head`);
  }
  const recordRefresh = () => {
    core.store.exec('UPDATE board_snapshots SET posted_by = ? WHERE repository_id = ? AND sha = ? AND posted_by IS NOT ?', issuer, r, p.sha, issuer);
    event(core, r, 'snapshot-accepted', { sha: p.sha, posted_by: issuer, refresh: true }, at);
  };
  const closed = new Set(p.closed?.map((t) => t.id));
  const legRepoReleases = normative && p.read_sha === p.sha ? core.sql<{ id: string; text: string }>(`
    SELECT t.local_id AS id, n.value ->> '$.text' AS text FROM tickets t, json_each(t.outside_needs) n
    WHERE t.repository_id = ? AND t.leg_needs_from != '{}' AND n.value ->> '$.kind' = 'release'
    AND n.value ->> '$.met' = 0 AND n.value ->> '$.text' LIKE 'repo:%'
    AND t.leg_needs_from -> ('$."' || (CAST(n.key AS INTEGER) + 1) || '"') IS NOT NULL`, r) : [];
  const retain = legRepoReleases.length ? new Set(p.tickets!.filter((t) => t.outside_needs === undefined).map((t) => t.id)) : null;
  const legReleaseReads = legRepoReleases.filter(({ id }) => retain?.has(id)).map(({ id, text }) => ({
    id, outside_needs: [{ kind: 'release' as const, text, met: false }],
  }));
  if (legReleaseReads.length || p.tickets?.some((t) => t.outside_needs?.some((need) => need.kind === 'release' && need.text.startsWith('repo:')))) {
    await observeRepoReleases([...(p.tickets ?? []), ...legReleaseReads], closed,
      (target) => releaseTarget((q, ...args) => core.sql(q, ...args), r, target), core.readRelease, core.outside);
    if (!core.observations.newest(r, n)) throw new BatonError('stale-observation', `a newer reading than ${n} was accepted while observing releases; take a new number and retry (R-BTN-62)`);
  }
  const metLegReleases = [...new Set([...(p.met_leg_releases ?? []), ...legReleaseReads.flatMap(({ outside_needs: [need] }) => need.met ? [need.text] : [])])].sort();
  // B-287: hash the validated reading, not its observation number. A tracker can change at
  // the same Git head. The scheduling version also invalidates this shortcut after any
  // server-side matching/position change. No incoming digest is trusted.
  const { observation: _observation, sync_features: _features, roster_attestation: _roster, ...snapshotInputs } = { ...p, met_leg_releases: metLegReleases.length ? metLegReleases : undefined };
  const fingerprint = sha256HexSync(JSON.stringify(p.source?.kind === 'custom' && _features?.includes(SYNC_UNRANKED)
    ? { ...snapshotInputs, reportUnranked: true } : snapshotInputs));
  const remember = () => core.store.exec(`INSERT INTO sync_fingerprints (repository_id, digest, scheduling_v)
    VALUES (?, ?, ?) ON CONFLICT(repository_id) DO UPDATE SET digest = excluded.digest, scheduling_v = excluded.scheduling_v
    WHERE sync_fingerprints.digest IS NOT excluded.digest OR sync_fingerprints.scheduling_v IS NOT excluded.scheduling_v`,
    r, fingerprint, schedulingVersion(core.store));
  if (p.sha === head && normative && !p.force) {
    const prior = core.sql<{ digest: string; scheduling_v: number }>('SELECT digest, scheduling_v FROM sync_fingerprints WHERE repository_id = ?', r)[0];
    if (prior?.digest === fingerprint && prior.scheduling_v === schedulingVersion(core.store)) {
      return core.store.transaction(() => {
        acceptObservation();
        core.syncWants.posted(r, n, p.sha);
        rememberDibber(core, r, p);
        // The snapshot is identical but a later observation may now confirm a completion
        // or judge a run whose observation equalled the previous snapshot's. Read only those
        // claims' placements, preserving a Baton-owned position instead of replaying git.
        const relevant = core.sql<{ ticket_id: string }>(`SELECT ticket_id FROM claims INDEXED BY claims_holding
          WHERE (status = 'active' OR (status = 'completed' AND confirmed_at IS NULL) OR (status = 'reaped' AND fence_pending = 1))
            AND ticket_id >= ? || ':' AND ticket_id < ? || ';'
          UNION SELECT c.ticket_id FROM claim_legs l INDEXED BY claim_legs_unjudged CROSS JOIN claims c ON c.id = l.claim_id
            WHERE l.bars != '[]' AND l.bars_judged = 0 AND c.ticket_id >= ? || ':' AND c.ticket_id < ? || ';'`, r, r, r, r);
        const ids = JSON.stringify(relevant.map((x) => x.ticket_id));
        const seen = new Map<string, Seen>();
        if (relevant.length) for (const st of core.sql<{ ticket_id: string; station: string; path: string }>(
          'SELECT ticket_id, station, path FROM ticket_stations WHERE ticket_id IN (SELECT value FROM json_each(?))', ids)) {
          const posted = p.stations?.[st.ticket_id.slice(r.length + 1)];
          if (posted) seen.set(st.ticket_id, { station: st.station, path: JSON.parse(st.path), bars: posted.bars });
        }
        nonScheduling(core.store, () => core.store.exec('UPDATE board_head SET stations_observation = ? WHERE repository_id = ?', n, r));
        settleSpawned(core, r, p, n, at);
        const judged = core.claims.judge(r, n, seen, core.claims.evidenceOf(r, p.attestations), { readTickets: p.read_sha === p.sha });
        if (p.read_sha === p.sha) core.claims.settleClosedHolds(r, p);
        remember();
        recordRefresh();
        return { ok: true, unchanged: true, ...(p.read_sha === p.sha ? { tickets_upserted: 0, tickets_deleted: 0 } : {}),
          confirmed: judged.confirmed, stale_released: judged.stale_released };
      });
    }
  }
  if (p.sha === head) {
    // §4.3 step 4 (R-BTN-11): a refresh — the head's own reading again under a newer number,
    // its stations, paths, next legs and closures replaced; its registry is not applied: the
    // sync builds that body at the commit it fetched, which may be an ancestor of the head, and
    // an older registry would roll a course back. A refresh is a reading like any other: it
    // confirms ends and judges claims made before its number (R-BTN-62, R-BTN-35), not only the
    // post that moved the head.
    // B-183: a source may change a ticket with no commit, so a refresh may now add, close or
    // change any ticket whose `version` differs from the row Baton holds — materialization
    // upserts by `row_hash`, `version` among its inputs. But only a body read at the head it
    // refreshes (`read_sha`, §4.4): a confirm-only re-post from a checkout behind the head
    // (§7.1) is labelled with the head's sha while its tickets were read at the ancestor, and
    // writing them would roll Baton's ticket rows back — so a refresh naming another commit's read, or
    // none (an older CLI's), changes no ticket row, exactly as before B-183. The markdown
    // source's versions are blob ids, so no version changes without a new commit and its
    // refreshes still write no ticket row.
    const readAtHead = normative && p.read_sha === p.sha;
    const refreshed = readAtHead ? await hashRows(p) : null;
    return core.store.transaction(() => {
      // The row hashes were awaited after the number was used, so another run may have posted
      // meanwhile (round 1, finding 2): this reading must still be the newest, over the head it
      // was judged against — the same two re-checks the new-head path performs after its
      // identical await. `accept` would no-op on a newer accepted number, but `rememberSource`
      // would regress the stored declaration and `materialize` would overwrite the newer post's
      // rows with this older reading's and drop every ticket it added.
      if (!core.observations.newest(r, n)) throw new BatonError('stale-observation', `a newer reading than ${n} was accepted while this post was judged; take a new number and retry (R-BTN-62)`);
      if (headOf(core, r) !== head) throw new BatonError('head-moved', `the head moved to ${headOf(core, r) ?? 'unset'} while this post was judged; re-read it and retry`);
      requireBranchRegistryInForce(core, r, p);
      acceptObservation();
      core.syncWants.posted(r, n, p.sha);
      rememberDibber(core, r, p);
      if (readAtHead) {
        rememberClosureMode(core, r, p);
        rememberSource(core, repo, p, at);
        if (p.course_sources) core.store.exec(`UPDATE board_snapshots SET course_sources_json = ?
          WHERE repository_id = ? AND sha = ? AND course_sources_json IS NOT ?`,
          JSON.stringify(p.course_sources), r, p.sha, JSON.stringify(p.course_sources));
      }
      // B-127: the record rides a refresh too (the latest post's word stands); the head has not
      // moved, so no `unsigned-control` event is raised for it again.
      applyControl(core, r, p, at, head);
      let wrote: { upserted: string[]; deleted: number; renumbered: { from: string; to: string; key: string }[]; closingPositions: Map<string, ClosingPosition> } | null = null;
      if (refreshed) {
        // B-113: a refresh that writes rows may change `depends_on` too (a source whose store
        // moves with no commit, B-183), so its cross-repository edges are judged as a new
        // head's are — resolved, consented, no cycle across boards — before anything is written.
        checkQualifiedDependencies(core, r, liveDeps);
        // Every ticket a refresh writes must name a course in force (R-BTN-48, R-BTN-69, round
        // 1 finding 3) — the same per-ticket check the new-head path runs, without applying the
        // registry the body carries (an older one would roll a course back, above).
        requireCoursesInForce(core, r, refreshed.map(({ row }) => row.course_id));
        checkPrerequisiteLegs(core, r, p);
        if (workAuthority) settleClosingWrites(core, r, p);
        wrote = materialize(core, r, refreshed, p.sha, at, closed, metLegReleases);
        // A live ticket is not closed (stations.ts, R-BTN-12): a refresh that re-adds a
        // withdrawn ticket clears its closure row, as a new head does (round 1, finding 4) —
        // withdraw-and-reopen with no commit is the tracker flow this ticket builds for.
        core.stations.reopened(r, refreshed.map(({ row }) => row.id));
      }
      const terminalArrivals = new Map<string, string>();
      const seen = normative ? refreshStations(core, r, p, n, at, wrote, false, terminalArrivals) : new Map<string, Seen>();
      if (normative) keepWorkFacts(core, r, workAuthority ? p.attestations : undefined, n, issuer, p.tickets);
      const judged = core.claims.judge(r, n, seen, core.claims.evidenceOf(r, p.attestations), { readTickets: readAtHead });
      if (readAtHead) core.claims.settleClosedHolds(r, p, terminalArrivals);
      if (wrote) refreshDependencyNotices(core.store, at, { dependent: r });
      remember();
      recordRefresh();
      return {
        ok: true, unchanged: true,
        ...(wrote ? { tickets_upserted: wrote.upserted.length, tickets_deleted: wrote.deleted, ...(wrote.renumbered.length ? { renumbered: wrote.renumbered } : {}) } : {}),
        confirmed: judged.confirmed, stale_released: judged.stale_released,
      };
    });
  }
  if (!accepted && p.parent_sha !== head) throw new BatonError('head-moved', `the head is ${head ?? 'unset'}; re-read it and retry`);

  // Hash every row before the transaction: the digest is async, the transaction is not.
  const rows = await hashRows(p);
  const changed: { upserted: number; deleted: number; renumbered?: { from: string; to: string; key: string }[]; confirmed?: number; stale_released?: number; courses_refused?: string[]; dropped?: string[] } = { upserted: 0, deleted: 0 };
  let refusals: CourseRefusal[] = [];
  const apply = () => {
    // The row hashes were awaited after the number was used, so another run may have posted
    // meanwhile: this reading must still be the newest, over the head it was judged against.
    if (!core.observations.newest(r, n)) throw new BatonError('stale-observation', `a newer reading than ${n} was accepted while this post was judged; take a new number and retry (R-BTN-62)`);
    if (headOf(core, r) !== head) throw new BatonError('head-moved', `the head moved to ${headOf(core, r) ?? 'unset'} while this post was judged; re-read it and retry`);
    // B-113 (§4.4): every cross-repository `depends_on` resolves — a live-registered target,
    // a ticket live or closed there, a target at least as visible as this repository or its
    // owners' consent — and no cycle runs through two boards. Before anything is written, so
    // a refused post leaves the head and every row as they were.
    checkQualifiedDependencies(core, r, liveDeps);
    // The course registry first (R-BTN-48, R-BTN-69): every ticket must name a course in
    // force, and a refused file with none to keep refuses the whole post.
    const refused = applyRegistry(core, r, p, rows.map(({ row }) => row.course_id), at, (found) => { refusals = found; });
    if (refused.some((id) => Object.hasOwn(p.course_sources ?? {}, id))) {
      throw new BatonError('conflict', 'a branch course registry was refused; the snapshot must use one exact source');
    }
    checkPrerequisiteLegs(core, r, p);
    rememberClosureMode(core, r, p);
    if (refused.length) changed.courses_refused = refused;
    const legsBefore = queuedLegs(core, r);
    if (normative && workAuthority) settleClosingWrites(core, r, p);
    // The repository's own tickets, keyed by their local ids (R-BTN-47) — upserts by
    // `row_hash`, drops by what the post no longer names, renumberings by `key` (B-183).
    const wrote = materialize(core, r, rows, p.sha, at, closed, normative ? metLegReleases : undefined);
    changed.upserted = wrote.upserted.length;
    changed.deleted = wrote.deleted;
    if (wrote.renumbered.length) changed.renumbered = wrote.renumbered;
    const upserted = wrote.upserted;
    // Where each ticket is (R-BTN-70): the normative post's stations, or the interim post's
    // placement at each course's start; and the closures it reports (R-BTN-10).
    const stations = normative
      ? new Map(Object.entries(p.stations ?? {}).map(([id, st]) => [id, stationOf(st)] as [string, PostedStation]))
      : core.stations.interim(r, p.state!.items.map((it) => ({ id: it.id, course: it.course ?? DEFAULT_COURSE, node: it.node })));
    core.stations.reopened(r, rows.map(({ row }) => row.id));
    // R-BTN-86 (§4.6): the children a `spawned` end reported, judged by this reading — each
    // one it does not post is dropped with discrepancy `spawned-unposted` (R-BTN-85); and the
    // import's pending ticket-scoped rows, applied to the tickets this post creates.
    settleSpawned(core, r, p, n, at);
    restorePendingPositions(core, r, new Set(rows.map(({ row }) => row.id)), stations, n, at, true);
    core.claims.confirmOutputs(r, p.attestations ?? []);
    const seen = core.stations.apply(r, p.sha, n, stations, p.closed ?? [], at, wrote.closingPositions);
    // R-BTN-116: the questions the post carries for its queued person legs (§4.4), then the
    // sync's attestations (R-BTN-191) — a person leg's answer, read from the ticket's
    // `answer:` — applied as the leg's arrival (R-BTN-39), which may move the ticket before
    // the blocks are re-evaluated below.
    core.questions.posted(r, p.tickets ?? [], new Set(stations.keys()));
    const terminalArrivals = new Map<string, string>();
    applyBoardAttestations(core, r, p.attestations ?? [], terminalArrivals);
    keepWorkFacts(core, r, workAuthority ? p.attestations : undefined, n, issuer, p.tickets);
    core.conditions.contractWaits(r, at);
    // R-BTN-75–78: the snapshot's causes — `blocked_by`, `requires`, `needs`, `decisions` and
    // where each ticket is queued — rewrite the changed tickets' blocks in this transaction.
    const dropped = applyBlocks(core, r, stations, upserted, legsBefore, changed.deleted > 0, !!p.registry);
    core.conditions.missingNext(r, core.stations.missingNext(r), at);
    if (dropped.length) changed.dropped = dropped.slice(0, 100);
    core.store.exec(`INSERT INTO board_snapshots (repository_id, sha, parent_sha, received_at, ticket_count, course_sources_json, posted_by) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (repository_id, sha) DO UPDATE SET course_sources_json = excluded.course_sources_json, posted_by = excluded.posted_by
      WHERE board_snapshots.course_sources_json IS NOT excluded.course_sources_json OR board_snapshots.posted_by IS NOT excluded.posted_by`,
      r, p.sha, p.parent_sha, at, ticketCount, p.course_sources ? JSON.stringify(p.course_sources) : null, issuer);
    core.store.exec('INSERT INTO board_head (repository_id, sha) VALUES (?, ?) ON CONFLICT (repository_id) DO UPDATE SET sha = excluded.sha', r, p.sha);
    // B-127: the post's signed-control record stands for the repository (the latest post's
    // word on what counts), and a post that moved the head onto unsigned control inputs —
    // while the repository requires them signed — raises one `unsigned-control` event under
    // Needs you, naming the paths and the commits. A refresh carries the record again and
    // raises nothing new: the head it would name has not moved.
    applyControl(core, r, p, at, head);
    rememberSource(core, repo, p, at);
    rememberDibber(core, r, p);
    // A hold is against one head (R3-1223): when the head moves — an accepted rewrite or a
    // plain fast-forward — every row held against the head it leaves is retired, answered or
    // not. Left in place, an accepted row would accept a NEW rewrite silently whenever the
    // head came back to that sha; an unanswered one is moot (main moved on), and a re-post of
    // its sha is held afresh. So every row left is a hold against the current head. Their
    // history stays in the events.
    core.store.exec('DELETE FROM held_snapshots WHERE repository_id = ? AND (head_sha = ? OR (head_sha IS NULL AND ? IS NULL))', r, head, head);
    event(core, r, 'snapshot-accepted', { sha: p.sha, parent_sha: p.parent_sha, ticket_count: ticketCount, posted_by: issuer, ...changed, ...(accepted ? { held: true } : {}) }, at);
    // R-BTN-194 and R-BTN-187: ticket provenance and control notices share the server's
    // push chain. Neither gates the post or relies on what the sync says changed.
    const control = core.policies.current(r)?.policy.paths.control;
    core.provenance.advance(repo, head, p.sha, at, rows.map(({ row }) => row), new Set(upserted.map((id) => id.slice(r.length + 1))), control != null && control !== 'any');
    acceptObservation();
    core.syncWants.posted(r, n, p.sha);
    // R-BTN-10, R-BTN-35, §2e: the snapshot confirms ends, ends stale claims and goes backwards.
    const judged = core.claims.judge(r, n, seen, core.claims.evidenceOf(r, p.attestations), { readTickets: true });
    changed.confirmed = judged.confirmed;
    changed.stale_released = judged.stale_released;
    core.claims.settleClosedHolds(r, p, terminalArrivals);
    refreshDependencyNotices(core.store, at, { dependent: r });
    remember();
  };
  try {
    core.store.transaction(apply);
  } catch (error) {
    // The rejected board (including any provisionally accepted courses) was rolled back.
    // Only the validated refusal diagnostics survive; no async work separates the writes.
    if (error instanceof BatonError && refusals.length) {
      core.store.transaction(() => core.courses.recordRefusals(r, p.sha, at, refusals));
    }
    throw error;
  }
  return { ok: true, ...changed };
}

/** B-127 (R-BTN-66 as amended, §7.1): the post's signed-control record — what the sync found
 *  about owner-signed control inputs at this commit — stands for the repository, and a post
 *  that moved the head (`from` is the head it left) onto unsigned control inputs raises one
 *  `unsigned-control` event under Needs you while the repository requires them signed, naming
 *  the paths and the commits. Round 1 (re-firing): only entries the owner has not already
 *  been told raise it — a newly listed path, or the same path under a new unsigned commit —
 *  so one standing unsigned change does not re-notice on every later head move, and opting
 *  the setting on still notices what stands. Round 2: the witness is every notice the
 *  window holds, not the last one — the last event names only what was fresh at its own
 *  head, and once two notices have named different sets (event k naming A, event k+1 naming
 *  B) a last-only dedupe alternated A, B, A, B on every later head move, forever; the union
 *  also carries entries a single event's 50-line display slice left out, so they do not
 *  rotate back in as news. The record is the sync's computation: the paths and signatures
 *  are B-137's to move server-side over the raw commits; the groups a runner loads from are
 *  verified by each runner before it loads them, never only by the sync that posts
 *  them. */
function applyControl(core: Pick<BatonCore, 'store' | 'sql'>, r: string, p: BoardPayload, at: number, from: string | null): void {
  if (p.control !== undefined) {
    core.store.exec(`INSERT INTO signed_control (repository_id, sha, control_json, updated_at) VALUES (?, ?, ?, ?)
                     ON CONFLICT (repository_id) DO UPDATE SET sha = excluded.sha, control_json = excluded.control_json, updated_at = excluded.updated_at`,
      r, p.sha, JSON.stringify(p.control), at);
  }
  if (from == null || from === p.sha || p.control === undefined) return;
  if (!p.control.unsigned.length) return;
  const required = !!core.sql<{ flag: number }>('SELECT require_signed_control AS flag FROM repositories WHERE id = ?', r)[0]?.flag;
  if (!required) return;
  // Round 2: every prior notice in the view's window (7 days, the same 100 the Needs-you
  // view reads) is the witness — see the comment above. The previous control record is NOT
  // the witness: while the setting was off nothing was raised, and opting in must still
  // notice what stands; an unreadable event says nothing — the event fires.
  const seen = new Set<string>();
  for (const prior of core.sql<{ detail_json: string }>(`SELECT detail_json FROM events WHERE kind = 'unsigned-control' AND repository_id = ? AND at > ? ORDER BY at DESC, seq DESC LIMIT 100`, r, at - 7 * 86_400_000)) {
    try {
      for (const u of (JSON.parse(prior.detail_json) as { changes?: { path: string; commits: string[] }[] }).changes ?? []) seen.add(`${u.path}\u0000${u.commits.join(',')}`);
    } catch {
      // Unreadable: nothing from this event is known to have been noticed.
    }
  }
  const fresh = p.control.unsigned.filter((u) => !seen.has(`${u.path}\u0000${u.commits.join(',')}`));
  const changes = fresh.slice(0, 50);
  if (!changes.length) return;
  logEvent(core.store, at, 'unsigned-control', 'sync', { sha: p.sha, parent_sha: from, keys: p.control.keys, changes, ...(fresh.length > changes.length ? { omitted: fresh.length - changes.length } : {}) }, null, null, r);
}

/** A post's tickets as hashed rows (§4, R-BTN-33): hashed before any transaction, the digest
 *  being async. `version` and `key` are inputs of the hash, so a ticket whose version changed
 *  rewrites its row (B-183). The interim post's items (docs until R3-1233) become rows the
 *  same way; only a refresh skips materialization for them (§4.3: the interim post carries no
 *  versions, and its refreshes change no ticket). */
export async function rowsFor(p: BoardPayload): Promise<{ row: TicketRow; hash: string }[]> {
  const rankOf = new Map((p.ready ?? []).map((id, i) => [id, i]));
  const posted = p.tickets !== undefined
    ? p.tickets.map(rowForTicket)
    : p.state!.items.map((it) => rowFor(it, rankOf));
  return await Promise.all(posted.map(async (row) => {
    return { row, hash: await rowHash(row) };
  }));
}

/** Write a post's ticket rows (§4.3, R-BTN-11, R-BTN-35): the repository's own tickets, keyed
 *  by their local ids (R-BTN-47) — rows whose `row_hash` changed are upserted, tickets the post
 *  no longer names lose their board rows (their claims and events stay), and — B-183 (R-BTN-147) — a
 *  dropped ticket replaced by a **new** id at the same `key` is `renumbered`: the new id takes
 *  the old one's hold and backoff, and an event says the move. Returns what it wrote, beside
 *  the parents of the tickets it dropped that the post reports closing (`stations.apply` keeps
 *  the relation past the close, R-BTN-86). */
function materialize(core: Pick<BatonCore, 'store' | 'sql' | 'claims' | 'history' | 'stations' | 'blocks' | 'queues' | 'conditions'>, r: string, rows: { row: TicketRow; hash: string }[], sha: string, at: number, closing: ReadonlySet<string>, metLegReleases?: string[]): { upserted: string[]; deleted: number; renumbered: { from: string; to: string; key: string }[]; closingPositions: Map<string, ClosingPosition> } {
  const upserted = new Set<string>();
  const renumbered: { from: string; to: string; key: string }[] = [];
  const closingPositions = new Map<string, ClosingPosition>();
  const have = new Map(core.sql<{ local_id: string; row_hash: string; key: string | null; path: string; parent: string | null; course_id: string; baton_owned: number | null; leg_needs: number }>(
    `SELECT t.local_id, t.row_hash, t.key, t.path, t.parent, t.course_id, c.baton_owned, t.leg_needs_from != '{}' AS leg_needs FROM tickets t
     LEFT JOIN closed_tickets c ON c.ticket_id = t.id WHERE t.repository_id = ?`, r).map((x) => [x.local_id, x]));
  // R-BTN-86 (§4.6): each posted parent becomes a stored qualified id — or none, logged
  // `parent-invalid` — judged here, inside the transaction, against the board it holds: this
  // post's parents beside the stored ones (the closed tickets count as known, leaves of the
  // walk). Never a refused post.
  const existingParents = new Map([...have].map(([id, x]) => [id, x.parent]));
  // R-BTN-86: the closed parents count as known leaves of the walk — read only when a posted
  // ticket names a parent at all, so a board of parentless tickets (the ordinary kind) pays
  // nothing for the relation (B-241's statement budget).
  const anyParent = rows.some(({ row }) => row.parent != null) || [...existingParents.values()].some((p) => p != null);
  const closedKnown = anyParent
    ? new Set(core.sql<{ local_id: string }>('SELECT substr(ticket_id, length(?) + 2) AS local_id FROM closed_tickets WHERE ticket_id >= ? || \':\' AND ticket_id < ? || \';\'', r, r, r).map((x) => x.local_id))
    : new Set<string>();
  const parents = resolveParents(r, rows.map(({ row }) => ({ id: row.id, parent: row.parent ?? null })), existingParents, closedKnown);
  for (const bad of parents.invalid.slice(0, 100)) {
    logEvent(core.store, at, 'parent-invalid', 'sync', { ticket: qualify(r, bad.ticket), parent: bad.parent, reason: bad.reason }, qualify(r, bad.ticket), null, r);
  }
  if (parents.invalid.length > 100) {
    logEvent(core.store, at, 'parent-invalid', 'sync', { omitted: parents.invalid.length - 100 }, null, null, r);
  }
  // A new ticket's key → its id, for the renumbering read of the dropped rows. Only ids the
  // board did not already hold (review round 1): the post ADDS a ticket at the key of one it
  // drops (R-BTN-147) — an existing ticket that moves onto a dropped key keeps its own hold
  // and backoff, it is not "renumbered onto".
  const held = new Set(have.keys());
  const byKey = new Map(rows.filter(({ row }) => !held.has(row.id)).map(({ row }) => [row.key ?? row.path ?? row.id, row.id]));
  const wasHeld = new Set(have.keys());
  let newTickets = 0;
  for (const { row, hash } of rows) {
    const before = have.get(row.id);
    have.delete(row.id);
    const parent = parents.parentOf.get(row.id)?.qualified ?? null;
    const id = qualify(r, row.id);
    const replaceNeeds = !!before?.leg_needs && row.outside_needs !== undefined;
    const retainNeeds = !!before?.leg_needs && !replaceNeeds;
    if (before?.row_hash === hash && !replaceNeeds) {
      // The row is unchanged as posted; its stored parent may still move — the same raw value
      // resolves differently against a board that changed around it (an orphan's parent
      // posted, a cycle closed by other tickets).
      if (before.parent !== parent) core.store.exec('UPDATE tickets SET parent = ? WHERE id = ?', parent, id);
      continue;
    }
    // B-322 / S-BTN-220: an unchanged posted row only needs its hash upgraded and its
    // derived parent refreshed. Neither is a new source edit or changes attribution.
    if (before && !replaceNeeds && matchesPreTierDropHash(before.row_hash, row)) {
      core.store.exec('UPDATE tickets SET row_hash = ?, parent = ? WHERE id = ?', hash, parent, id);
      continue;
    }
    core.store.exec(
      `INSERT INTO tickets (id, repository_id, local_id, path, title, project, status, node, queue, tags, requires_clause, operator_only,
         depends_on, blocked_by, repos, ord, rank, snapshot_sha, row_hash, since, holder, course_id, expedite, display, version, key, brief, parent, course_fields_json, depends_at, outside_needs)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET path = excluded.path, title = excluded.title, project = excluded.project,
         status = excluded.status, node = excluded.node, queue = excluded.queue, tags = excluded.tags,
         requires_clause = excluded.requires_clause, operator_only = excluded.operator_only,
         depends_on = excluded.depends_on, blocked_by = excluded.blocked_by, repos = excluded.repos,
         ord = excluded.ord, rank = excluded.rank, snapshot_sha = excluded.snapshot_sha, row_hash = excluded.row_hash,
         since = excluded.since, holder = excluded.holder, course_id = excluded.course_id,
         expedite = excluded.expedite, display = excluded.display, version = excluded.version, key = excluded.key, brief = excluded.brief,
         parent = excluded.parent, course_fields_json = excluded.course_fields_json, depends_at = excluded.depends_at,
         outside_needs = CASE WHEN ? THEN tickets.outside_needs ELSE excluded.outside_needs END,
         leg_needs_from = CASE WHEN ? THEN '{}' ELSE tickets.leg_needs_from END`,
      id, r, row.id, row.path, row.title, row.project, row.status, row.node, row.queue, row.tags,
      row.requires_clause, row.operator_only, row.depends_on, row.blocked_by, row.repos, row.ord, row.rank, sha, hash, row.since, row.holder, row.course_id,
      row.expedite, row.display, row.version, row.key, row.brief ?? null, parent, row.course_fields ?? null, row.depends_at ?? '[]', row.outside_needs ?? '[]', +retainNeeds, +replaceNeeds);
    if (replaceNeeds) core.conditions.closePersonNeeds(id);
    if (before && !retainNeeds) core.store.exec(`DELETE FROM person_needs_met AS m WHERE m.ticket_id = ? AND NOT EXISTS (
      SELECT 1 FROM json_each(?) n WHERE CAST(n.key AS INTEGER) + 1 = m.idx
        AND json_extract(n.value, '$.kind') = 'person' AND json_extract(n.value, '$.text') = m.text)`, id, row.outside_needs ?? '[]');
    core.store.exec('DELETE FROM ticket_requires WHERE ticket_id = ?', id);
    for (const name of row.requires) core.store.exec('INSERT INTO ticket_requires (ticket_id, name) VALUES (?, ?)', id, name);
    upserted.add(id);
    if (!wasHeld.has(row.id)) newTickets++;
    // R-BTN-86: a child first appearing on the board — its `spawned` history row on the parent
    // it names, when the board knows that parent (an orphan's is held for the parent that may
    // still land; a history row for an unknown ticket is nobody's record).
    const resolved = parents.parentOf.get(row.id);
    if (!wasHeld.has(row.id) && resolved?.qualified != null && resolved.known) {
      core.history.record(resolved.qualified, { kind: 'spawned', detail: { child: id } });
    }
  }
  let deleted = 0;
  // Tickets no longer live lose their board rows (R-BTN-35); their claims and events stay.
  for (const [gone, had] of have) {
    const id = qualify(r, gone);
    if (closing.has(gone)) {
      const position = core.sql<ClosingPosition>(`SELECT t.parent, t.course_id, s.station, s.path FROM tickets t LEFT JOIN ticket_stations s ON s.ticket_id = t.id WHERE t.id = ?`, id)[0];
      if (position) closingPositions.set(gone, position);
    }
    // B-183 (R-BTN-147): the post drops one id and adds another at the same `key` — the source
    // renumbered its ticket. The new id takes the old one's hold and backoff (`ticket_overrides`),
    // and the move is logged as an event `renumbered`.
    const key = had.key ?? had.path;
    const to = key != null ? byKey.get(key) : undefined;
    if (!had.baton_owned && key != null && to != null && to !== gone) {
      if (core.sql(`SELECT 1 FROM external_tickets WHERE ticket_id = ? AND (
        NOT EXISTS (SELECT 1 FROM external_tickets WHERE ticket_id = ?) OR
        EXISTS (SELECT 1 FROM claims WHERE ticket_id = ? AND (status = 'active' OR (status = 'reaped' AND fence_pending = 1))))`,
      id, qualify(r, to), id).length) throw new BatonError('conflict', `finish handover and reserve the new id before renumbering ${id}`);
      core.store.exec(
        `INSERT INTO ticket_overrides (ticket_id, expedite, hold, hold_reason, retry_after, set_by, set_at, runs_json, exhausted_retry_position, hold_since)
         SELECT ?, expedite, hold, hold_reason, retry_after, set_by, set_at, runs_json, exhausted_retry_position,
           CASE WHEN hold = 1 THEN COALESCE(hold_since, set_at) END FROM ticket_overrides WHERE ticket_id = ?
         ON CONFLICT (ticket_id) DO UPDATE SET hold = excluded.hold, hold_reason = excluded.hold_reason,
           retry_after = excluded.retry_after, runs_json = excluded.runs_json, exhausted_retry_position = excluded.exhausted_retry_position, hold_since = excluded.hold_since`,
        qualify(r, to), id);
      core.claims.carryRetryDecision(id, qualify(r, to));
      core.store.exec('DELETE FROM ticket_overrides WHERE ticket_id = ?', id);
      event(core, r, 'renumbered', { from: gone, to, key }, at);
      renumbered.push({ from: gone, to, key });
    }
    core.blocks.forget(id);
    if (had.leg_needs) core.conditions.closePersonNeeds(id);
    core.store.exec('DELETE FROM ticket_requires WHERE ticket_id = ?', id);
    // Keep the course identity for graph renames while the ticket is off the board.
    core.store.exec('UPDATE ticket_stations SET detached_course_id = ? WHERE ticket_id = ? AND detached_course_id IS NOT ?', had.course_id, id, had.course_id);
    core.store.exec('DELETE FROM tickets WHERE id = ?', id);
    core.queues.touch(id);
    deleted++;
  }
  // R3-1258: the maintained tickets count (R-BTN-87's figure) moves with what this post wrote
  // and dropped — never COUNTed, a growing table being what B-236 refuses to scan.
  if (newTickets || deleted) adjustCounts(core.store, { tickets: newTickets - deleted });
  // Apply registry facts after source replacement, and only to retained leg entries.
  if (metLegReleases?.length) {
    const matches = `n.value ->> '$.kind' = 'release' AND n.value ->> '$.met' = 0
      AND n.value ->> '$.text' IN (SELECT value FROM json_each(?))
      AND t.leg_needs_from -> ('$."' || (CAST(n.key AS INTEGER) + 1) || '"') IS NOT NULL`;
    const releases = JSON.stringify(metLegReleases);
    for (const { id } of core.sql<{ id: string }>(`UPDATE tickets AS t SET outside_needs = (
      SELECT json_group_array(json(CASE WHEN ${matches} THEN json_set(n.value, '$.met', json('true')) ELSE n.value END))
      FROM json_each(t.outside_needs) n)
      WHERE t.repository_id = ? AND t.leg_needs_from != '{}'
      AND EXISTS (SELECT 1 FROM json_each(t.outside_needs) n WHERE ${matches}) RETURNING id`, releases, r, releases)) upserted.add(id);
  }
  return { upserted: [...upserted], deleted, renumbered, closingPositions };
}

/** B-183 (§4.4, R-BTN-184): a `custom` source that reads only as it is now has no ticket file
 *  to approve, so its post to a repository whose policy's floors include the `tickets-approved`
 *  guarantee is refused, naming the guarantee. */
function refuseCurrentUnderApprovalFloor(core: Pick<BatonCore, 'policies'>, repo: Repository, p: BoardPayload): void {
  if (p.source?.kind !== 'custom' || p.source.versions !== 'current') return;
  if (!core.policies.floorNames(repo.id).includes('tickets-approved')) return;
  throw new BatonError('invalid-params',
    `this repository's policy floors include the tickets-approved guarantee, which is defined over a ticket file's approval (R-BTN-184) — a custom ticket source with versions: "current" cannot post it (B-183)`);
}

/** Refreshes can apply placements but cannot change the registry that interprets them. */
function requireBranchRegistryInForce(core: BoardPostCore, r: string, p: BoardPayload): void {
  if (Object.keys(p.course_sources ?? {}).length && p.capability_types !== undefined &&
      canonicalJson(arenaCapabilityTypes(core.store, r) ?? {}) !== canonicalJson(p.capability_types)) {
    throw new BatonError('conflict', 'arena capability_types differ from those in force — advance the home commit before syncing');
  }
  for (const id of Object.keys(p.course_sources ?? {})) {
    const entry = p.registry?.find((e) => e.id === id);
    const current = core.sql<{ course_json: string; facts: string; version: number; min_runner_version: number; branch_pattern: string | null; previous_branch_pattern: string | null }>(
      `SELECT course_json, facts, version, min_runner_version, branch_pattern, previous_branch_pattern FROM courses WHERE repository_id = ? AND id = ?`, r, id)[0];
    if (!entry || !current || current.version !== entry.version ||
        current.min_runner_version !== entry.min_runner_version || current.branch_pattern !== entry.branch_pattern ||
        current.previous_branch_pattern !== entry.previous_branch_pattern ||
        canonicalJson(JSON.parse(current.course_json)) !== canonicalJson(entry.course) || current.facts !== JSON.stringify(entry.facts)) {
      throw new BatonError('conflict', `course ${id}'s branch registry differs from the one in force — advance the home commit before syncing`);
    }
  }
}

/** B-183: the last accepted post's ticket-source declaration, kept on the head for the claim
 *  answer (§4.5: the runner re-verifies by the source's own way of reading). A post that
 *  declares none keeps what stood — an older CLI's post undeclares nothing. */
function rememberSource(core: Pick<BatonCore, 'store' | 'sql' | 'conditions' | 'policies'>, repo: Repository, p: BoardPayload, at: number): void {
  const r = repo.id;
  // Only a reading that replaces the ticket rows can change this notice.
  if (p.source && p.tickets) {
    const closed = new Set(p.closed?.map((c) => c.id));
    core.conditions.unranked(r, p.source.kind === 'markdown' || p.sync_features?.includes(SYNC_UNRANKED)
      ? p.tickets.filter((t) => t.rank == null && !closed.has(t.id)).map((t) => t.id) : [], at);
  }
  if (p.course_data !== undefined) core.store.exec('UPDATE board_head SET course_data = ? WHERE repository_id = ?', JSON.stringify(p.course_data), r);
  if (!p.source) return;
  if (p.source.kind === 'custom') {
    const source = core.policies.current(r)?.policy.outbox.source;
    if (source && !source.deliverers.length) throw new BatonError('snapshot-rejected', 'outbox.source admits no deliverer for an ejected ticket source');
  }
  const prior = core.sql<{ source_kind: string | null }>('SELECT source_kind FROM board_head WHERE repository_id = ?', r)[0]?.source_kind;
  core.store.exec('UPDATE board_head SET source_kind = ?, source_versions = ? WHERE repository_id = ?', p.source.kind, p.source.versions ?? null, r);
  if (prior !== p.source.kind) core.policies.migrateLegacyPolicy(r, repo.forge);
  if (p.source.kind !== 'markdown') core.policies.enforceArenaFloors(r);
}

function rememberDibber(core: Pick<BatonCore, 'store' | 'conditions' | 'instance' | 'config'>, repo: string, p: BoardPayload) {
  const declared = p.source?.dibber;
  const source = declared ?? dibberSource(core.store, repo);
  if (!source) return;
  if (declared) {
    const raw = JSON.stringify(declared);
    core.store.exec('UPDATE board_head SET source_dibber = ? WHERE repository_id = ? AND source_dibber IS NOT ?', raw, repo, raw);
  }
  settleDibberNotice(core.conditions, repo, source, servedDibberVersions(core.config, core.instance.recommendedDibber()));
}

function rememberClosureMode(core: Pick<BatonCore, 'store'>, repo: string, p: BoardPayload) {
  // Older sync clients omit the field; only an explicit declaration changes the mode.
  if (p.source?.baton_closure === undefined) return;
  const mode = +p.source.baton_closure;
  core.store.exec('UPDATE board_head SET baton_closure = ? WHERE repository_id = ? AND baton_closure <> ?', mode, repo, mode);
}

/** B-183 (§4.3): each live ticket's last accepted version, keyed by local id, for the
 *  observation's answer — Baton's own record, returned to the posting credential only, as
 *  `positions` is. A ticket posted with no version holds `''`. */
export function ticketObservation(core: Pick<BatonCore, 'sql'>, r: string) {
  // The sync already reads every live ticket's version. Reuse that pass for pending releases.
  const pending = new Set<string>();
  const versions = Object.fromEntries(core.sql<{ local_id: string; version: string; leg_needs_from: string; needs: string | null }>(
    `SELECT local_id, version, leg_needs_from, CASE WHEN leg_needs_from != '{}' THEN outside_needs END AS needs
     FROM tickets WHERE repository_id = ?`, r).map((t) => {
    if (t.needs !== null) {
      const from = JSON.parse(t.leg_needs_from) as Record<number, unknown>;
      (JSON.parse(t.needs) as OutsideNeed[]).forEach((need, i) => {
        if (need.kind === 'release' && !need.met && !need.text.startsWith('repo:') && Object.hasOwn(from, i + 1)) pending.add(need.text);
      });
    }
    return [t.local_id, t.version];
  }));
  return { versions, ...(pending.size ? { leg_releases: [...pending].sort() } : {}) };
}

/** R-BTN-86 / R-BTN-85 (R3-1258): judge the children a `spawned` end reported, in the
 *  transaction that accepts the reading — the first snapshot observed after the end (its
 *  number strictly greater, R-BTN-62's rule). Each reported child the post does not name,
 *  live or closed, is dropped with discrepancy `spawned-unposted` on the parent; the posted
 *  ones stay recorded as the run's (a call's completion range, R-BTN-165 — B-62 reads it).
 *  A refresh judges as a new head does: it is a reading too. */
function settleSpawned(core: Pick<BatonCore, 'sql' | 'history' | 'store'>, r: string, p: BoardPayload, n: number, at: number): void {
  const due = core.sql<{ ticket_id: string; claim_id: number; children_json: string }>(
    'SELECT ticket_id, claim_id, children_json FROM spawned_children WHERE repository_id = ? AND observation < ?', r, n);
  if (!due.length) return;
  const posted = new Set<string>([
    ...((p.tickets ?? []).map((t) => t.id)),
    ...((p.state?.items ?? []).map((t) => t.id)),
    ...(p.closed ?? []).map((c) => c.id),
  ]);
  for (const row of due) {
    const reported = JSON.parse(row.children_json) as string[];
    const kept = reported.filter((id) => posted.has(id));
    if (kept.length < reported.length) {
      core.history.discrepancy(row.ticket_id, 'spawned-unposted', { children: reported, source: 'the spawned end' }, { posted: kept }, n, row.claim_id);
    }
    if (kept.length) {
      core.store.exec('UPDATE spawned_children SET children_json = ? WHERE repository_id = ? AND ticket_id = ? AND claim_id = ?',
        JSON.stringify(kept), r, row.ticket_id, row.claim_id);
    } else {
      core.store.exec('DELETE FROM spawned_children WHERE repository_id = ? AND ticket_id = ? AND claim_id = ?', r, row.ticket_id, row.claim_id);
    }
  }
  void at;
}

/** Close-only facts must settle before materialization deletes the pending rows with their ticket. */
function settleClosingWrites(core: BoardPostCore, repo: string, p: BoardPayload) {
  if (!p.closed?.length) return;
  const closed = new Set(p.closed.map((c) => c.id));
  for (const fact of p.attestations ?? []) {
    if (fact.type !== 'std:work-head@1' || !closed.has(fact.ticket)) continue;
    // Board validation requires exact close ids here; the base tip is not evidence.
    const { closes } = fact.value as { closes: string[] };
    core.claims.confirmWorkWrites(qualify(repo, fact.ticket), new Set(closes));
  }
}

function keepWorkFacts(core: BoardPostCore, repo: string, facts: BoardPayload['attestations'], observation: number, issuer: string | null, tickets: BoardPayload['tickets']) {
  const readings = new Map(tickets?.map(t => [qualify(repo, t.id), t.recovery]));
  const old = core.sql<{ ticket_id: string }>('SELECT w.ticket_id FROM ticket_work_heads w JOIN tickets t ON t.id = w.ticket_id WHERE t.repository_id = ?', repo);
  for (const { ticket_id } of old) core.store.exec('DELETE FROM ticket_work_heads WHERE ticket_id = ?', ticket_id);
  const ids = new Set(old.map((r) => r.ticket_id));
  const heads = new Map<string, { head: string; base?: boolean; closes?: string[] }>();
  const policy = core.policies.current(repo)?.policy.attestations ?? {};
  const records = new WorkAttestations(core.store, () => core.now());
  const writer = { kind: 'sync', key: issuer ?? `ci:${repo}` };
  for (const fact of facts ?? []) {
    // A person answer is the questions' (R-BTN-191), even where its writers admit the sync.
    if (['std:wrote@1', 'std:review@1', 'std:approval@1', 'std:decision@1'].includes(fact.type)) continue;
    const value = isOutsideWork(fact) && fact.ref && !Object.hasOwn(fact.value as object, 'ref')
      ? { ...(fact.value as object), ref: fact.ref } : fact.value;
    if (new TextEncoder().encode(JSON.stringify(value)).length > 4096) continue;
    if (validate(value, fact.type, (id) => core.courses.schema(repo, id)).length) continue;
    const ticket = qualify(repo, fact.ticket);
    if (!core.sql('SELECT 1 FROM tickets WHERE id = ?', ticket).length) continue;
    if (fact.type === 'std:work-head@1') {
      heads.set(ticket, fact.value as { head: string; base?: boolean; closes?: string[] });
    }
    if (!writerAllowed(policy[fact.type] ?? (fact.type === 'std:evidence@1' ? ['sync'] : []), writer)) continue;
    const ref = fact.ref ?? undefined;
    records.add(repo, { type: fact.type, subject: { ticket, ref }, value,
      nonce: `${observation}:${sha256HexSync(JSON.stringify(fact))}` }, writer);
    ids.add(ticket);
  }
  for (const [ticket, { head, base, closes }] of heads) {
    const reading = readings.get(ticket);
    core.store.exec('INSERT INTO ticket_work_heads (ticket_id, head, observation, is_base, recovery) VALUES (?, ?, ?, ?, ?)',
      ticket, head, observation, Number(!!base), !base && reading?.head === head ? JSON.stringify(reading) : null);
    core.claims.confirmWorkWrites(ticket, new Set([...(base ? [] : [head]), ...(closes ?? [])]));
    ids.add(ticket);
  }
  core.blocks.write(ids, ['attestation']);
}

/** B-311 (R-BTN-203): a post's outside-work attestations go to their own module; the rest to
 *  the questions, as before. Fact arrivals a hold deferred are retried after either. */
function applyBoardAttestations(core: Pick<BatonCore, 'questions' | 'outsideWork'>, repo: string, attestations: NonNullable<BoardPayload['attestations']>, terminalArrivals?: Map<string, string>) {
  core.questions.attestations(repo, attestations.filter((a) => !isOutsideWork(a)));
  core.outsideWork.posted(repo, attestations.filter(isOutsideWork), terminalArrivals);
  core.outsideWork.pending(repo);
}

/** B-311: Baton's own record the outside-work reading judges git against — positions, and
 *  the refs its claims reported, grouped by kind. */
export function outsideWorkRecord(core: Pick<BatonCore, 'sql' | 'now' | 'store' | 'stations'>, repo: string, sha: string | null) {
  const positions = core.sql<{ ticket: string; station: string; path: string; path_len: number; next_leg: string | null; changed_at: number }>(`
    SELECT t.local_id AS ticket, s.station, s.path, s.path_len, s.next_leg, s.changed_at
      FROM ticket_stations s JOIN tickets t ON t.id = s.ticket_id
      WHERE t.repository_id = ? AND NOT EXISTS (SELECT 1 FROM closed_tickets x WHERE x.ticket_id = t.id)`, repo);
  const parsed = new Map(positions.map(({ ticket, path, ...p }) => {
    const steps = JSON.parse(path) as Step[];
    const hand = steps.filter((s) => s.leg === 'reviewed-by-hand');
    const ref = hand.length && p.station === 'reviewed' ? arrivalRef(core.store, `${repo}:${ticket}`, 'reviewed-by-hand', hand.length) : undefined;
    return [ticket, { ...p, path: steps, ...(ref ? { hand_review_ref: ref } : {}), run_counts: undefined as Record<string, number> | undefined }];
  }));
  // S-BTN-389: expose the same restarted count as the advance gate, independent of the
  // truncated evidence journal. Older placements still use the journal for legacy rounds.
  for (const r of core.sql<{ id: string; local_id: string; course_id: string; leg: string }>(`
    SELECT t.id, t.local_id, t.course_id, r.leg FROM tickets t JOIN run_restarts r ON r.ticket_id = t.id
      WHERE t.repository_id = ?`, repo)) {
    const position = parsed.get(r.local_id);
    if (!position) continue;
    const graph = core.stations.graph(repo, r.course_id);
    const leg = graph && resolveLeg(graph, r.leg);
    if (!graph || !leg || Object.hasOwn(position.run_counts ?? {}, leg)) continue;
    position.run_counts = { ...position.run_counts, [leg]: countedRuns(core.store, graph, r.id, leg, position.path) };
  }
  const refs = core.sql<{ ticket: string; leg: string; ref: string }>(`
    SELECT t.local_id AS ticket, l.leg, l.evidence AS ref FROM claim_legs l JOIN claims c ON c.id = l.claim_id JOIN tickets t ON t.id = c.ticket_id
      WHERE t.repository_id = ? AND l.evidence IS NOT NULL
    UNION
    SELECT t.local_id, COALESCE((SELECT leg FROM claim_legs WHERE claim_id = c.id ORDER BY seq DESC LIMIT 1), c.offered_leg), c.ended_at_sha
      FROM claims c JOIN tickets t ON t.id = c.ticket_id WHERE t.repository_id = ? AND c.ended_at_sha != ''
    UNION
    SELECT t.local_id, 'reported-pr', p.value
      FROM claims c JOIN tickets t ON t.id = c.ticket_id, json_each(c.resume_json, '$.prs') p
      WHERE t.repository_id = ? AND p.type = 'text'`, repo, repo, repo);
  const group = (matches: (r: typeof refs[number]) => boolean) => {
    const result = new Map<string, Set<string>>();
    for (const r of refs) if (matches(r)) {
      const have = result.get(r.ticket) ?? new Set();
      have.add(r.ref);
      result.set(r.ticket, have);
    }
    return Object.fromEntries([...result].map(([ticket, values]) => [ticket, [...values]]));
  };
  return {
    outside_work: true,
    observed_at: core.now(),
    head_accepted_at: sha == null ? null : core.sql<{ received_at: number }>('SELECT received_at FROM board_snapshots WHERE repository_id = ? AND sha = ?', repo, sha)[0]?.received_at ?? null,
    runner_pushers: JSON.parse(core.sql<{ runner_pushers: string | null }>('SELECT runner_pushers FROM repositories WHERE id = ?', repo)[0]?.runner_pushers ?? 'null'),
    positions: Object.fromEntries(parsed),
    verdict_refs: group((r) => /#(?:issuecomment|pullrequestreview)-\d+$/.test(r.ref)),
    claim_prs: group((r) => /\/pull\/\d+$/.test(r.ref) && r.leg !== 'merge'),
    claim_shas: group((r) => /^[a-f0-9]{40}$/i.test(r.ref)),
    merge_refs: group((r) => r.leg === 'merge'),
  };
}

/** Restore imported positions before judging valid placements. An invalid first placement
 *  leaves the ticket unplaced and the import pending; only a materializing post drops absences. */
function restorePendingPositions(core: Pick<BoardPostCore, 'ownerState' | 'stations'>, r: string, live: ReadonlySet<string>, stations: Map<string, PostedStation>, observation: number, at: number, dropAbsent: boolean): void {
  core.ownerState.applyPending(r, live, (id) => {
    const st = stations.get(id);
    if (!st || !core.stations.canRestorePlacement(r, id, st, observation)) return false;
    // Older held posts could leave a station and its queue beside the pending import.
    core.stations.clearLegacyPlacement(qualify(r, id));
    return true;
  }, at, dropAbsent);
}

/** A refresh's stations (§4.3, R-BTN-62): the head's tickets as the refresh materialized them,
 *  where each is replaced. `wrote` is the refresh's own materialization (B-183) — null on a
 *  held history's refresh, which changes no ticket. */
function refreshStations(core: BoardPostCore, r: string, p: BoardPayload, n: number, at: number, wrote: { upserted: string[]; deleted: number; closingPositions: Map<string, ClosingPosition> } | null, held = false, terminalArrivals?: Map<string, string>): Map<string, Seen> {
  const live = new Set(core.sql<{ local_id: string }>('SELECT local_id FROM tickets WHERE repository_id = ?', r).map((t) => t.local_id));
  const stations = new Map(Object.entries(p.stations ?? {}).filter(([id]) => live.has(id)).map(([id, st]) => [id, stationOf(st)] as [string, PostedStation]));
  const legsBefore = queuedLegs(core, r);
  // A held history cannot consume an imported position (R-BTN-88, S-BTN-50).
  if (!held) restorePendingPositions(core, r, live, stations, n, at, wrote != null);
  // A held history's closures stand even for tickets the current head still has: the holder's
  // archive may be in the rewritten history alone, and its done end must not wait the hold's
  // 24 hours (R-BTN-62; round 2, 2-A-0). A plain refresh's own closures are applied as they
  // arrive (B-183): validation already refuses a post closing a ticket it also posts, and its
  // materialization dropped what it no longer names.
  core.claims.confirmOutputs(r, p.attestations ?? []);
  const seen = core.stations.apply(r, p.sha, n, stations, (p.closed ?? []).filter((c) => held || !live.has(c.id)), at, wrote?.closingPositions);
  // R-BTN-86: a refresh judges a `spawned` end's children as a new head does — it is a
  // reading too, numbered above the end's.
  settleSpawned(core, r, p, n, at);
  // R-BTN-116: a refresh carries the tickets' questions and the run's attestations like a new
  // head (§4.4) — each is idempotent, so a re-post of the same question or answer moves nothing.
  core.questions.posted(r, (p.tickets ?? []).filter((t) => live.has(t.id)), new Set(stations.keys()));
  applyBoardAttestations(core, r, held ? (p.attestations ?? []).filter((a) => !isOutsideWork(a)) : p.attestations ?? [], terminalArrivals);
  core.conditions.contractWaits(r, at);
  // A refresh's stations carry `needs` and `decisions` too (R-BTN-76); a refresh that
  // materialized (B-183) recounts for what its rows moved, as a new head does.
  applyBlocks(core, r, stations, wrote?.upserted ?? [], legsBefore, !!wrote && wrote.deleted > 0);
  core.conditions.missingNext(r, core.stations.missingNext(r), at);
  return seen;
}

/** Each of the repository's tickets' queued leg (R-BTN-83), by qualified id. */
function queuedLegs(core: Pick<BatonCore, 'sql'>, r: string): Map<string, string | null> {
  return new Map(core.sql<{ id: string; next_leg: string | null }>(
    'SELECT t.id, s.next_leg FROM tickets t LEFT JOIN ticket_stations s ON s.ticket_id = t.id WHERE t.repository_id = ?', r).map((x) => [x.id, x.next_leg]));
}

/** A snapshot's share of the blocks (R-BTN-75): its `needs` and `decisions` stored, the fleet
 *  counts brought to what is needed now, and the rows of every ticket whose causes changed —
 *  its row, its needs or decisions, or its queued leg — rewritten. Returns what it reports: a
 *  need failing the resource rule or naming an unregistered resource, a decision with a reserved
 *  id or a url outside the ticket's repositories (R-BTN-76). */
function applyBlocks(core: Pick<BatonCore, 'sql' | 'blocks' | 'noProgress' | 'conditions'>, r: string, stations: Map<string, PostedStation>, upserted: string[], legsBefore: Map<string, string | null>, removed = false, registryPosted = false): string[] {
  const live = core.sql<{ local_id: string }>('SELECT local_id FROM tickets WHERE repository_id = ?', r).map((x) => x.local_id);
  const { changed, dropped } = core.blocks.posted(r, stations, live);
  // A closed `baton:stalled`, the recount and the post's own rows are evaluated once, after all
  // three (R-BTN-75; B-49).
  core.blocks.batch(() => {
    // A `baton:stalled` whose queued leg the snapshot posts other than waiting closes.
    core.conditions.settleStalled(r);
    core.conditions.courseChanged(r);
    core.conditions.settleDependencies(r);
    core.noProgress.settleRepository(r, true);
    // The counts follow what is needed: a post that changed a ticket — its row (where `requires`
    // lives), its needs or its decisions — or dropped one recounts; a post that changed nothing
    // does not (R-BTN-75, R-BTN-76). Coarser than "what is needed changed", by design: a row's
    // hash does not say which field moved, and a recount that finds no crossing writes no row.
    if (upserted.length || changed.length || removed) core.blocks.recount();
    if (registryPosted) {
      core.blocks.courseCapabilitiesChanged(r);
      core.blocks.refreshAttestations(r);
    }
    const moved = [...queuedLegs(core, r)].filter(([id, leg]) => legsBefore.get(id) !== leg).map(([id]) => id);
    core.blocks.postPrerequisites(r);
    core.blocks.write([...upserted, ...changed, ...moved]);
  });
  return dropped;
}

/** Every course a post's tickets name must be in force (R-BTN-48, R-BTN-69) — checked wherever
 *  rows are materialized: on a new head (inside `applyRegistry`, after the registry applies)
 *  and on a refresh that writes rows (round 1, finding 3), so no course-less ticket can sit in
 *  the cache that no course resolves. */
function requireCoursesInForce(core: Pick<BatonCore, 'courses'>, r: string, ticketCourses: string[]): void {
  for (const c of new Set(ticketCourses)) {
    if (!core.courses.get(r, c)) throw new BatonError('invalid-params', `a ticket's course ${c} is not in ${r}'s registry`);
  }
}

function checkPrerequisiteLegs(core: Pick<BatonCore, 'sql'>, repo: string, p: BoardPayload): void {
  const legs = new Map<string, Set<string>>();
  for (const t of p.tickets ?? []) {
    if (!t.depends_at?.some((d) => d.leg)) continue;
    if (!legs.has(t.course_id)) legs.set(t.course_id, new Set(core.sql<{ leg: string }>(
      'SELECT leg FROM course_legs WHERE repository_id = ? AND course_id = ?', repo, t.course_id).map((r) => r.leg)));
    for (const d of t.depends_at) if (d.leg && !legs.get(t.course_id)!.has(d.leg)) {
      throw new BatonError('invalid-params', `${t.id}.depends_at: ${d.leg} is not a leg of ${t.course_id}`);
    }
  }
}

/** B-113 (§4.4): a post's cross-repository `depends_on`, judged inside its transaction — every
 *  qualified id resolves against its target's board (a live-registered repository, a ticket
 *  live or closed there), the target is at least as visible as the posting repository or its
 *  owners consented, and no dependency cycle runs through two boards (dependencies.ts holds
 *  both checks, pure over the store this transaction holds). */
function checkQualifiedDependencies(core: Pick<BatonCore, 'sql'>, r: string, live: readonly Pick<NonNullable<BoardPayload['tickets']>[number], 'id' | 'depends_on' | 'depends_at'>[]): void {
  const sql = <T>(q: string, ...a: unknown[]): T[] => core.sql<T>(q, ...a);
  // Markdown waits_for is posted as an unbound done prerequisite. Recheck it even
  // if the sync already resolved it; custom course predicates retain R-BTN-120's gates.
  checkCrossRepository(sql, r, live.map((t) => ({ id: t.id, depends_on: [
    ...t.depends_on, ...wholeTicketDoneWaits(t.depends_at ?? []),
  ] })));
  checkCrossBoardCycle(sql, r, live);
}

/** The registry of a post (R-BTN-48, R-BTN-69), inside its transaction: applied whole, then
 *  every course the post's tickets name must be in force — a refused file with none to keep,
 *  or a course the registry dropped while a ticket still names it, refuses the post. */
function applyRegistry(core: Pick<BatonCore, 'courses' | 'stations' | 'claims' | 'queues'>, r: string, p: BoardPayload, ticketCourses: string[], at: number, onRefusals: (refusals: CourseRefusal[]) => void): string[] {
  const previous = new Map((p.registry ?? []).map((e) => [e.id, core.stations.graph(r, e.id)]));
  const refused = p.registry ? core.courses.apply(r, p.registry, p.sha, at, onRefusals, p.capability_types) : [];
  core.stations.reset();
  requireCoursesInForce(core, r, ticketCourses);
  // R-BTN-64: a course file accepted with renames carries its active claims over.
  for (const e of p.registry ?? []) {
    if (refused.includes(e.id)) continue;
    core.claims.renameActive(r, e.id);
    // R-BTN-83: a ticket queued for a leg the accepted file no longer has there waits on course-changed.
    core.stations.recheckCourse(r, e.id, previous.get(e.id) ?? null);
  }
  // R-BTN-79: every course in force — accepted now or kept over a refused file — has its renamed
  // legs' tickets moved and each leg's bound judged against the row's, so a bound never waits on
  // a file being fixed (round 2, 2-r2-0); a course the registry dropped takes its queues and
  // their notices with it (round 1, 1-A-3).
  const inForce = core.courses.all().filter((c) => c.repository_id === r).map((c) => c.id);
  for (const c of inForce) core.queues.coursed(r, c);
  core.queues.retain(r, inForce);
  return refused;
}

function event(core: Pick<BatonCore, 'store'>, repo: string, kind: string, detail: unknown, at: number) {
  logEvent(core.store, at, kind, 'sync', detail, null, null, repo);
}

/** Dispatch a live repository's sync or unblocked workflow; log forge refusals (R-BTN-94). */
export async function sendDispatch(core: Pick<BatonCore, 'registry' | 'sql' | 'store' | 'now' | 'syncWants'>, dispatch: Dispatch, wf: Workflow): Promise<unknown> {
  const repo = core.registry.live(wf.repository);
  if (!repo) return false;
  if (wf.kind === 'sync' && !core.syncWants.wanted(repo.id).wanted) return false;
  const settings = core.sql<{ dispatch: string | null; unblocked_trigger: string | null }>(
    'SELECT dispatch, unblocked_trigger FROM repositories WHERE id = ?', wf.repository)[0];
  if (!settings.dispatch || !repo.web_base) return false;
  const adapter: ForgeDispatch = JSON.parse(settings.dispatch);
  const trigger: (ForgeDispatch & { workflow?: string }) | null = wf.kind === 'unblocked' && settings.unblocked_trigger
    ? JSON.parse(settings.unblocked_trigger) : null;
  if (wf.kind === 'unblocked' && (!trigger || trigger.kind !== adapter.kind)) return false;
  if (trigger?.kind === 'gitlab-trigger' && (adapter.kind !== 'gitlab-trigger' || trigger.project_id !== adapter.project_id || trigger.ref !== adapter.ref)) return false;
  const origin = new URL(repo.web_base).origin;
  if (adapter.kind === FORGE_SHAPES[DEFAULT_FORGE].dispatch && (repo.forge !== DEFAULT_FORGE || origin !== FORGE_SHAPES[DEFAULT_FORGE].defaultOrigin)) return false;
  const path = trigger?.workflow
    ?? (adapter.kind === 'gitea' ? adapter.workflow : repo.sync_workflow);
  if (!path && adapter.kind !== 'gitlab-trigger') return false;
  const target: DispatchTarget = {
    adapter, origin, path: repo.github, repository: repo.id,
    workflow: path?.split('/').at(-1) ?? '', ref: repo.default_branch,
    ...(trigger ? { inputs: { tickets: JSON.stringify(wf.tickets ?? []) } } : {}),
  };
  let reason: string | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const sent = await dispatch.send(target);
      if (sent === null) return false; // not configured
      if (sent !== false) return true;
    } catch (e) {
      // Network failures are retried, but do not count as forge refusals.
      if (!(e instanceof DispatchTransportError)) {
        reason = e instanceof Error ? e.message.slice(0, 500) : 'dispatch failed';
      }
    }
  }
  // R-BTN-94: identifiers and the adapter's short text reason, never the response payload.
  if (reason !== null) core.store.transaction(() => logEvent(core.store, core.now(), 'discrepancy', 'baton',
    { kind: 'dispatch-refused', repository: wf.repository, workflow: wf.kind, reason }, null, null, wf.repository));
  return false;
}

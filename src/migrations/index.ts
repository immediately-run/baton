import dependencyUnconsented from './0214_dependency_unconsented.sql';
import { DEPENDENCY_NOTICE_BACKFILL, refreshDependencyNotices } from '../core/dependencyNotices';
import { DROP_PROTECTION_MIGRATION } from '../core/deprecated';
import { SERVICE_ARRIVAL_MIGRATION } from '../core/attestations';
import retireRunnerDistrustSql from './0208_retire_runner_distrust.sql';
import serviceFactArrivals from './0215_service_fact_arrivals.sql';
import roster from './0212_roster.sql';
import { CLEAR_HELD_POSITIONS_MIGRATION } from '../core/heldPosition';
import clearHeldPositions from './0219_clear_held_positions.sql';
import dibberVersions from './0220_dibber_versions.sql';
import runnerReceipts from './0213_runner_receipts.sql';
import courseMetrics from './0218_course_metrics.sql';
import recovery from './0221_recovery.sql';
import pendingAnswerId from './0222_pending_answer_id.sql';
import publicationOperations from './0223_publication_operations.sql';
import stationWaits from './0224_station_waits.sql';
import externalExecution from './0225_external_execution.sql';
import runnerOccupancy from './0227_runner_occupancy.sql';
import publicationAdmission from './0229_publication_admission.sql';
import { PUBLICATION_ADMISSION_MIGRATION } from '../core/publicationOperations';
import { OCCUPANCY_MIGRATION, seedOccupancy } from '../core/runnerOccupancy';
import { settleStationWaits, STATION_WAITS_MIGRATION } from '../core/stationWaits';
import { PENDING_ANSWER_ID_MIGRATION } from '../core/questions';
import courseFlow from './0217_course_flow.sql';
import { ROSTER_MIGRATION } from '../core/roster';
import { DIBBER_VERSIONS_MIGRATION } from '../core/instanceSettings';
import runnerCredentialCutover from './0209_runner_credential_cutover.sql';
import { RUNNER_CUTOVER_MIGRATION } from '../core/runnerKeyPolicy';
import { retireRunnerDistrust } from '../core/policy';
import questionSources from './0176_question_sources.sql';
import ownerConditions from './0178_owner_conditions.sql';
import runRestarts from './0179_run_restarts.sql';
import { DROP_TIERS_MIGRATION } from '../core/deprecated';
import dropTiers from './0142_drop_tiers.sql';
// The numbered schema migrations, applied in order before the object serves (BATON_SPEC §3).
// A migration is never edited once merged: a change is a new file and a new entry here.
import backfillPostedHead from './0084_backfill_posted_head.sql';
import postedHead from './0083_posted_head.sql';
import init from './0001_init.sql';
import workers from './0002_workers.sql';
import claims from './0003_claims.sql';
import cutover from './0004_cutover.sql';
import tickets from './0005_tickets.sql';
import repositories from './0006_repositories.sql';
import courses from './0007_courses.sql';
import observations from './0008_observations.sql';
import tiers from './0009_tiers.sql';
import keys from './0010_keys.sql';
import webhooks from './0011_webhooks.sql';
import forges from './0012_forges.sql';
import stations from './0013_stations.sql';
import admin from './0014_admin.sql';
import claimReady from './0015_claim_ready.sql';
import blocks from './0016_blocks.sql';
import notices from './0017_notices.sql';
import history from './0018_history.sql';
import independence from './0019_independence.sql';
import schemas from './0020_schemas.sql';
import legQueues from './0021_leg_queues.sql';
import legCapabilities from './0022_leg_capabilities.sql';
import webhookSyncs from './0023_webhook_syncs.sql';
import windDown from './0024_wind_down.sql';
import ontology from './0025_ontology.sql';
import stationWrites from './0026_station_writes.sql';
import routeChoices from './0027_route_choices.sql';
import repositoryPolicies from './0029_repository_policies.sql';
import capacitySeats from './0030_capacity_seats.sql';
import personLegs from './0031_person_legs.sql';
import answerDeferred from './0032_answer_deferred.sql';
import ownerRuns from './0033_owner_runs.sql';
import scopeAudit from './0034_scope_audit.sql';
import scopeEvents from './0035_scope_events.sql';
import retireModelTables from './0036_retire_model_tables.sql';
import ticketVersions from './0037_ticket_versions.sql';
import runIds from './0038_run_ids.sql';
import crossHostCodeRepos from './0039_cross_host_code_repos.sql';
import signedControl from './0040_signed_control.sql';
import claimControl from './0041_claim_control.sql';
import retireOntology from './0042_retire_ontology.sql';
import part4Resources from './0043_part4_resources.sql';
import part4Settings from './0044_part4_settings.sql';
import checkConclusions from './0045_check_conclusions.sql';
import ticketProvenance from './0046_ticket_provenance.sql';
import legRunInputs from './0047_leg_run_inputs.sql';
import conditions from './0048_conditions.sql';
import coreConditions from './0075_core_conditions.sql';
import retireReviewerSettings from './0076_retire_reviewer_settings.sql';
import legTimeoutFence from './0082_leg_timeout_fence.sql';
import courseSourceResolutions from './0143_course_source_resolutions.sql';
import forgeScopeDeadline from './0144_forge_scope_deadline.sql';
import syncProtocol from './0145_sync_protocol.sql';
import exhaustedRetry from './0146_exhausted_retry.sql';
import unranked from './0147_unranked.sql';
import soak from './0148_soak.sql';
import soakPositions from './0155_soak_positions.sql';
import runnerFaults from './0157_runner_faults.sql';
import outsideNeeds from './0156_outside_needs.sql';
import executorProvides from './0158_executor_provides.sql';
import queueHealth from './0159_queue_health.sql';
import queueObservationFacts from './0160_queue_observation_facts.sql';
import queueChainFacts from './0161_queue_chain_facts.sql';
import queueOfferFacts from './0162_queue_offer_facts.sql';
import usableInstances from './0163_usable_instances.sql';
import noProgress from './0164_no_progress.sql';
import reviewQuestions from './0165_review_questions.sql';
import syncBackstop from './0166_sync_backstop.sql';
import retireRegression from './0167_retire_regression.sql';
import queueCandidateFacts from './0168_queue_candidate_facts.sql';
import snapshotPosters from './0169_snapshot_posters.sql';
import executorReady from './0171_executor_ready.sql';
import retireCheckSettings from './0174_retire_check_settings.sql';
import retireResourceBlocks from './0170_retire_resource_blocks.sql';
import attestationBlocks from './0172_attestation_blocks.sql';
import pendingWorkWrites from './0173_pending_work_writes.sql';
import retryConditions from './0175_retry_conditions.sql';
import syncAttestationParts from './0177_sync_attestation_parts.sql';
import sessionJoin from './0182_session_join.sql';
import hardwareEnrollment from './0183_hardware_enrollment.sql';
import capabilityWithdrawals from './0185_capability_withdrawals.sql';
import dropCourseMetadata from './0191_drop_course_metadata.sql';
import queueHealthReport from './0186_queue_health_report.sql';
import dropPolicyPins from './0188_drop_policy_pins.sql';
import runnerProtocol from './0189_runner_protocol.sql';
import arenaCapabilityTypes from './0190_arena_capability_types.sql';
import batonPositions from './0194_baton_positions.sql';
import listingConditions from './0198_listing_conditions.sql';
import pendingAnswerRef from './0203_pending_answer_ref.sql';
import dropLegacyRunnerNames from './0205_drop_legacy_runner_names.sql';
import coordinatedClosure from './0192_coordinated_closure.sql';
import retiredPolicyPurge from './0193_retired_policy_purge.sql';
import retryBackoff from './0195_retry_backoff.sql';
import legNeeds from './0196_leg_needs.sql';
import policyProjection from './0199_policy_projection.sql';
import sessionClaims from './0200_session_claims.sql';
import operatorLegs from './0201_operator_legs.sql';
import { graphOf } from '../core/graph';
import inheritedUrgency from './0204_inherited_urgency.sql';
import heldPositions from './0206_held_positions.sql';
import forgeNotifications from './0181_forge_notifications.sql';
import eventLookups from './0049_event_lookups.sql';
import alarmIndexes from './0052_alarm_indexes.sql';
import retention from './0053_retention.sql';
import retirement from './0050_retirement.sql';
import instanceSettings from './0051_instance_settings.sql';
import stateVersion from './0054_state_version.sql';
import dashboardLookups from './0055_dashboard_lookups.sql';
import workerProfile from './0056_worker_profile.sql';
import severalClaims from './0057_several_claims.sql';
import clientVersions from './0058_client_versions.sql';
import sequences from './0059_sequences.sql';
import runners from './0061_runners.sql';
import dependencyConsents from './0062_dependency_consents.sql';
import runnersViewReads from './0063_runners_view_reads.sql';
import childrenOwnerState from './0064_children_owner_state.sql';
import readEfficiency from './0065_read_efficiency.sql';
import legContracts from './0100_leg_contracts.sql';
import pinnedContracts from './0101_pinned_contracts.sql';
import runnerViews from './0066_runner_views.sql';
import leaseRecovery from './0123_lease_recovery.sql';
import retirePolicyPins from './0070_retire_policy_pins.sql';
import accessSignIn from './0071_access_sign_in.sql';
import registrationTokens from './0086_registration_tokens.sql';
import sessionLinkSecrets from './0079_session_link_secrets.sql';
import interactionDeliveryGrant from './0080_interaction_delivery_grant.sql';
import sessionLinkIncarnation from './0081_session_link_incarnation.sql';
import outsideWork from './0120_outside_work.sql';
import harnessNames from './0141_harness_names.sql';
import conditionRecords from './0085_condition_records.sql';
import syncLimits from './0104_sync_limits.sql';
import ticketPrerequisites from './0102_ticket_prerequisites.sql';
import prerequisiteIdentityAndReady from './0103_prerequisite_identity_and_ready.sql';
import runnerIdle from './0121_runner_idle.sql';
import runnerIdleRepositories from './0122_runner_idle_repositories.sql';
import insertionOrder from './0140_insertion_order.sql';
import eligibilityInputs from './0124_eligibility_inputs.sql';
import readyRequirements from './0125_ready_requirements.sql';
import readyLegBlocks from './0126_ready_leg_blocks.sql';
import { isUniqueViolation, logEvent, mintRunId, type Random } from '../core/db';
import type { Store } from '../core/ports';
import { DAY_MS } from '../core/validate';

/** A migration: its SQL, and — when a step needs what SQL lacks, as a ULID needs the core's
 *  random source — a `backfill` run in the same transaction: after the SQL, or before it when
 *  the SQL drops the rows it reads (`first`). */
export interface Migration {
  id: number;
  sql: string;
  backfill?: (store: Store, random: Random, now: () => number) => void;
  first?: boolean;
}

/** 0038 (B-185, R-BTN-63): runs recorded before run ids get one, minted from each run's
 *  `started_at` as an advance mints one; a collision is refused by the unique index and retried. */
function backfillRunIds(store: Store, random: Random) {
  const rows = store.exec<{ id: number; started_at: number }>('SELECT id, started_at FROM claim_legs WHERE run_id IS NULL ORDER BY id').toArray();
  for (const r of rows) {
    for (let tries = 0; ; tries++) {
      try {
        store.exec('UPDATE claim_legs SET run_id = ? WHERE id = ?', mintRunId(r.started_at, random), r.id);
        break;
      } catch (e) {
        if (!isUniqueViolation(e) || tries >= 8) throw e;
      }
    }
  }
}

/** 0043 (B-168, R-BTN-76): each `worker`-scope resource and each implicit instance the migration
 *  drops is logged as an `admin` event naming what it was — the same act an administrator's own
 *  registration logs — read before its SQL drops them (`first`). */
function backfillPart4Resources(store: Store, _random: Random, now: () => number) {
  const rows = store.exec<{ name: string; kind: 'resource' | 'instance' }>(
    `SELECT name, 'resource' AS kind FROM external_resources WHERE scope = 'worker'
     UNION
     SELECT DISTINCT instance, 'instance' FROM instance_serves WHERE instance LIKE '%@worker:%'
     UNION
     SELECT DISTINCT instance, 'instance' FROM instance_readings WHERE instance LIKE '%@worker:%'
     UNION
     SELECT DISTINCT instance, 'instance' FROM instance_states WHERE instance LIKE '%@worker:%'
     ORDER BY kind, name`).toArray();
  for (const r of rows) logEvent(store, now(), 'admin', 'migration:0043', { act: 'resource-dropped', kind: r.kind, name: r.name }, null, null, null);
}

export const MIGRATIONS: Migration[] = [
  { id: 1, sql: init },
  { id: 2, sql: workers },
  { id: 3, sql: claims },
  { id: 4, sql: cutover },
  { id: 5, sql: tickets },
  { id: 6, sql: repositories },
  { id: 7, sql: courses },
  { id: 8, sql: observations },
  { id: 9, sql: tiers },
  { id: 10, sql: keys },
  { id: 11, sql: webhooks },
  { id: 12, sql: forges },
  { id: 13, sql: stations },
  { id: 14, sql: admin },
  { id: 15, sql: claimReady },
  { id: 16, sql: blocks },
  { id: 17, sql: notices },
  { id: 18, sql: history },
  { id: 19, sql: independence },
  { id: 20, sql: schemas },
  { id: 21, sql: legQueues },
  { id: 22, sql: legCapabilities },
  { id: 23, sql: webhookSyncs },
  { id: 24, sql: windDown },
  { id: 25, sql: ontology },
  { id: 26, sql: stationWrites },
  { id: 27, sql: routeChoices },
  { id: 29, sql: repositoryPolicies },
  { id: 30, sql: capacitySeats },
  { id: 31, sql: personLegs },
  { id: 32, sql: answerDeferred },
  // 0033 is B-110's (owner runs), renumbered at the merge behind B-7's 0031/0032; 0028 was reserved for B-107 (#149), closed as superseded — it stays unused.
  { id: 33, sql: ownerRuns },
  { id: 34, sql: scopeAudit },
  { id: 35, sql: scopeEvents },
  { id: 36, sql: retireModelTables },
  { id: 37, sql: ticketVersions },
  { id: 38, sql: runIds, backfill: backfillRunIds },
  // 0039 (B-182): code repositories name their own forge and host, and pushers are host-qualified.
  { id: 39, sql: crossHostCodeRepos },
  // 0040 is B-127's (owner-signed control inputs), renumbered at the merge behind main's 0034–0039.
  { id: 40, sql: signedControl },
  // 0041 is B-127's review round 2 (the claim's own control record).
  { id: 41, sql: claimControl },
  // 0042 is B-167's (the ontology and route choices leave core), renumbered at the merge behind main's 0039–0041.
  { id: 42, sql: retireOntology },
  // 0043 and 0044 are B-168's (the restructure's part 4: resources, readings, owner settings),
  // renumbered at the merge behind main's 0039–0042.
  { id: 43, sql: part4Resources, backfill: backfillPart4Resources, first: true },
  { id: 44, sql: part4Settings },
  // 0045 is B-169's (the owners' `checks` map), renumbered at the merge behind B-168's 0043–0044.
  { id: 45, sql: checkConclusions },
  // 0046 is B-126's (ticket provenance), numbered behind B-169's 0045.
  { id: 46, sql: ticketProvenance },
  // 0047 is B-190's (replay: each run's inputs, the ticket's version among them).
  { id: 47, sql: legRunInputs },
  // 0048 is B-234's (R-BTN-195: raised conditions, and R-BTN-90's armed claim deadline).
  { id: 48, sql: conditions },
  // 0049 is B-235's (the dashboard's event lookups by kind and time; 0040's lost `events_unsigned_control`).
  { id: 49, sql: eventLookups },
  // 0050 is B-173's (a repository's retirement: the tombstone's `former_paths`), renumbered at
  // the merge behind main's 0043–0049.
  { id: 50, sql: retirement },
  // 0051 is B-4's (R-BTN-113, §13.1: the administrators' instance settings), renumbered at the merge behind 0049–0050.
  { id: 51, sql: instanceSettings },
  // 0052 is B-236's (the alarm's and the runner calls' indexes), 0053 B-238's (R-BTN-149's
  // retention); their queries also search 0055's claim and transcript indexes.
  { id: 52, sql: alarmIndexes },
  { id: 53, sql: retention },
  // 0054 is B-237's (the state version, R-BTN-196); 0052–0053 are reserved for other branches.
  { id: 54, sql: stateVersion },
  // 0055 is B-240's (the dashboard's claim, transcript and waiting-leg lookups; 0049–0054 are other branches').
  { id: 55, sql: dashboardLookups },
  // 0056 is B-253's (the runner's opaque profile, §13.3's `profile_json`; R-BTN-72's `cli` key).
  { id: 56, sql: workerProfile },
  // 0057 is B-188's (0056 is B-253's) (R-BTN-4: several claims per runner; `concurrency` and the grant's `max_claims`).
  { id: 57, sql: severalClaims },
  // 0058 is B-254's (R-BTN-197: the recommended client an administrator may raise, and each
  // runner's own statement of its version), renumbered at the merge behind B-188's 0057.
  { id: 58, sql: clientVersions },
  // 0059 is B-176's (the per-repository, per-kind sequences, and the `sequence` event kind),
  // renumbered at the merge behind main's 0048–0058, its events CHECK the union with B-234's.
  { id: 59, sql: sequences },
  // 0061 is B-68's implementation-wide worker → runner migration; 0060 belongs to B-259.
  { id: 61, sql: runners },
  // 0062 is B-113's (R-BTN-47's relations rule relaxed for `depends_on`: the target repository's
  // owners' consent to a less visible dependent, and the `dependency-consent` event), renumbered
  // at the merge behind main's 0061.
  { id: 62, sql: dependencyConsents },
  // 0063 is B-250's (the Runners view's own order and its status-report read), written as 0060
  // over the `workers` names and renumbered at the merge behind 0061's rename and B-113's 0062.
  { id: 63, sql: runnersViewReads },
  // 0064 is R3-1258's (§4.6 children, §4.8 owner state: `tickets.parent`, `pending_owner_state`,
  // the `spawned_children` a `spawned` end reports, and the `capacity`, `parent-invalid`,
  // `frozen`, `unfrozen`, `sealed`, `imported` event kinds).
  { id: 64, sql: childrenOwnerState },
  { id: 65, sql: readEfficiency },
  { id: 66, sql: runnerViews },
  { id: 70, sql: retirePolicyPins },
  { id: 71, sql: accessSignIn },
  { id: 75, sql: coreConditions },
  { id: 76, sql: retireReviewerSettings },
  { id: 79, sql: sessionLinkSecrets },
  { id: 80, sql: interactionDeliveryGrant },
  { id: 81, sql: sessionLinkIncarnation },
  { id: 82, sql: legTimeoutFence },
  { id: 83, sql: postedHead },
  { id: 84, sql: backfillPostedHead },
  { id: 120, sql: outsideWork },
  { id: 85, sql: conditionRecords },
  { id: 100, sql: legContracts },
  { id: 101, sql: pinnedContracts },
  { id: 141, sql: harnessNames },
  { id: 104, sql: syncLimits },
  { id: 102, sql: ticketPrerequisites },
  { id: 103, sql: prerequisiteIdentityAndReady },
  { id: 121, sql: runnerIdle },
  { id: 122, sql: runnerIdleRepositories },
  { id: 140, sql: insertionOrder },
  { id: 124, sql: eligibilityInputs },
  { id: 125, sql: readyRequirements },
  { id: 126, sql: readyLegBlocks },
  { id: 123, sql: leaseRecovery },
  { id: DROP_TIERS_MIGRATION, sql: dropTiers },
  { id: 143, sql: courseSourceResolutions },
  { id: 144, sql: forgeScopeDeadline },
  { id: 145, sql: syncProtocol },
  { id: 146, sql: exhaustedRetry },
  { id: 147, sql: unranked },
  { id: 148, sql: soak },
  { id: 155, sql: soakPositions },
  { id: 156, sql: outsideNeeds },
  { id: 157, sql: runnerFaults },
  { id: 158, sql: executorProvides },
  // Install the queue triggers after 0156 rebuilds ticket_blocks.
  { id: 159, sql: queueHealth },
  { id: 160, sql: queueObservationFacts },
  { id: 161, sql: queueChainFacts },
  { id: 162, sql: queueOfferFacts },
  { id: 163, sql: usableInstances },
  { id: 164, sql: noProgress },
  { id: 165, sql: reviewQuestions },
  { id: 166, sql: syncBackstop },
  { id: 167, sql: retireRegression },
  { id: 168, sql: queueCandidateFacts },
  { id: 169, sql: snapshotPosters },
  { id: 170, sql: retireResourceBlocks, backfill: (store, _random, now) => {
    // Close resource-only notices at the migration clock; keep mixed notices open with
    // their remaining codes. Do not rewrite the detail of closed history.
    store.exec(`WITH live(id, codes) AS MATERIALIZED (
      SELECT c.id, (SELECT json_group_array(json(d.value)) FROM json_each(c.detail_json, '$.codes') AS d
        WHERE d.value->>'code' <> 'resource')
      FROM conditions c WHERE c.outcome = 'open' AND c.type IN ('baton.unclaimable', 'baton.runner-starved')
        AND EXISTS (SELECT 1 FROM json_each(c.detail_json, '$.codes') AS d WHERE d.value->>'code' = 'resource')
    )
    UPDATE conditions AS c SET
      detail_json = CASE WHEN live.codes = '[]' THEN c.detail_json ELSE json_set(c.detail_json, '$.codes', json(live.codes)) END,
      outcome = CASE WHEN live.codes = '[]' THEN 'closed' ELSE c.outcome END,
      closed_at = CASE WHEN live.codes = '[]' THEN ? ELSE c.closed_at END,
      closed_how = CASE WHEN live.codes = '[]' THEN 'cause-ended' ELSE c.closed_how END
    FROM live WHERE c.id = live.id`, now());
  } },
  { id: 171, sql: executorReady },
  { id: 175, sql: retryConditions },
  { id: 178, sql: ownerConditions },
  { id: 86, sql: registrationTokens, backfill: (store, _random, now) => {
    const at = now();
    store.exec(`UPDATE credentials SET expires_at = ?, last_used_at = ?
      WHERE kind = 'runner' AND revoked_at IS NULL AND public_key GLOB 'bak_* sha256:*'`, at + 90 * DAY_MS, at);
  } },
  { id: 174, sql: retireCheckSettings },
  { id: 176, sql: questionSources },
  { id: 177, sql: syncAttestationParts },
  { id: 179, sql: runRestarts },
  { id: 181, sql: forgeNotifications },
  { id: 182, sql: sessionJoin },
  // B-452 extends the condition-aware ticket_blocks installed by 0178.
  { id: 172, sql: attestationBlocks },
  { id: 173, sql: pendingWorkWrites },
  { id: 183, sql: hardwareEnrollment },
  { id: 185, sql: capabilityWithdrawals },
  { id: 186, sql: queueHealthReport, backfill: (store, _random, now) => {
    store.exec(`UPDATE conditions SET outcome = 'closed', closed_at = ?, closed_how = 'cause-ended'
      WHERE outcome = 'open' AND type IN ('baton.' || 'unclaimable', 'baton.' || 'runner-starved', 'baton.' || 'no-runner', 'baton.' || 'capability-missing')`, now());
  } },
  { id: 188, sql: dropPolicyPins },
  { id: 189, sql: runnerProtocol },
  { id: 190, sql: arenaCapabilityTypes },
  { id: 191, sql: dropCourseMetadata },
  { id: 192, sql: coordinatedClosure },
  { id: 193, sql: retiredPolicyPurge },
  { id: 194, sql: batonPositions, backfill: (store) => {
    for (const { repository_id, id, course_json } of store.exec<{ repository_id: string; id: string; course_json: string }>(
      'SELECT repository_id, id, course_json FROM courses').toArray()) {
      const g = graphOf(JSON.parse(course_json));
      for (const [station, distance] of g.toEnd) {
        store.exec(`UPDATE ticket_stations SET to_end = ? WHERE repository_id = ? AND station = ? AND to_end <> ?
          AND ticket_id IN (SELECT id FROM tickets WHERE repository_id = ? AND course_id = ?)`,
        distance, repository_id, station, distance, repository_id, id);
      }
    }
  } },
  // Owner-state import compares MAX(id); the retry JSON format needs its own schema version.
  { id: 195, sql: retryBackoff },
  { id: 196, sql: legNeeds },
  { id: 198, sql: listingConditions },
  { id: 199, sql: policyProjection },
  // R-BTN-372, R-BTN-188: the moment writer `session` began. A policy version stored before it
  // admits `session` for `std:arrival@1` where it admits `sync` (as one stored before
  // `std:evidence@1` admits `sync` for it); one stored after says so itself.
  { id: 200, sql: sessionClaims, backfill: (store, _random, now) => {
    store.exec(`INSERT INTO baton_settings (key, value) VALUES ('session_writer_at', ?) ON CONFLICT (key) DO NOTHING`, String(now()));
  } },
  { id: 201, sql: operatorLegs },
  { id: 203, sql: pendingAnswerRef },
  { id: 204, sql: inheritedUrgency },
  { id: 205, sql: dropLegacyRunnerNames },
  { id: 206, sql: heldPositions },
  { id: DROP_PROTECTION_MIGRATION, sql: retireRunnerDistrustSql, backfill: (store, _random, now) => retireRunnerDistrust(store, now()) },
  { id: RUNNER_CUTOVER_MIGRATION, sql: runnerCredentialCutover, backfill: (store, _random, now) => {
    store.exec('INSERT INTO runner_cutover (singleton, collect_at) VALUES (1, ?)', now());
  } },
  { id: ROSTER_MIGRATION, sql: roster },
  { id: 213, sql: runnerReceipts },
  { id: DEPENDENCY_NOTICE_BACKFILL, sql: dependencyUnconsented, backfill: (store, _random, now) => {
    refreshDependencyNotices(store, now());
  } },
  { id: SERVICE_ARRIVAL_MIGRATION, sql: serviceFactArrivals },
  { id: 217, sql: courseFlow },
  { id: 218, sql: courseMetrics },
  { id: CLEAR_HELD_POSITIONS_MIGRATION, sql: clearHeldPositions },
  { id: DIBBER_VERSIONS_MIGRATION, sql: dibberVersions },
  { id: 221, sql: recovery },
  { id: PENDING_ANSWER_ID_MIGRATION, sql: pendingAnswerId },
  { id: 223, sql: publicationOperations },
  { id: STATION_WAITS_MIGRATION, sql: stationWaits, backfill: (store, _random, now) => settleStationWaits(store, now(), true) },
  { id: 225, sql: externalExecution },
  { id: OCCUPANCY_MIGRATION, sql: runnerOccupancy, backfill: (store, _random, now) => seedOccupancy(store, now()) },
  { id: PUBLICATION_ADMISSION_MIGRATION, sql: publicationAdmission },
];

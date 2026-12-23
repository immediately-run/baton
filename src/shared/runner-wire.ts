// Successful replies on the runner wire (§11). Opaque or extensible data still needs
// validation where it is consumed; these types do not validate JSON.
import type { RefusalEnvelope } from './refusals';
import type { Forge } from '../core/forges';
import type { CodeRepo } from '../core/codeRepos';
import type { LastWrittenBy } from '../core/provenance';

import type { ResolvedInput } from '../core/contracts';
import type { PointerReach } from '../core/contractPointers';

export type NextLegs = { leg: string; state: string; waiting_on?: string }[];

export interface CourseResolution { branch: string; sha: string }

export interface ClaimAnswer {
  course_source?: CourseResolution;
  /** R-BTN-372: after a session claim's lapse, the head its last move reported. */
  lapsed_head?: string;
  claim_id: number;
  ticket_id: string;
  course_id?: string | null;
  course_version?: number | null;
  station: string;
  legs: string[];
  requires?: string[];
  next?: NextLegs;
  path?: string | null;
  nonce: string;
  snapshot_sha: string;
  version?: string;
  ticket_source?: { kind: string; versions: string | null } | null;
  leg_state?: 'forge' | 'branch';
  forge_home?: { forge: Forge; path: string; webBase: string | null };
  forge_repositories?: CodeRepo[];
  forge_pushers?: { host: string; id: string }[];
  scope?: string[];
  /** Legacy input from servers predating the check settings removal. */
  check?: boolean;
  /** B-39: where the leg's declared pointers may reach (R-BTN-109). */
  pointer_reach?: PointerReach;
  brief?: { signed: boolean; signer?: string; commit: string };
  /** B-311: a reconcile leg's displaced leg and the evidence Baton captured for it. */
  displaced?: string;
  evidence?: { ref: string; kind: string }[];
  last_written_by?: LastWrittenBy;
  default_branch?: string;
  handoff_url?: string;
  control?: { required: boolean; keys: string[]; register_moved?: boolean; [group: string]: unknown };
  advice?: unknown;
  person_answer?: { leg: string; option: string; answered_at: number; answered_by: string };
  decision_answers?: PostedDecisionAnswer[];
  met_person_needs?: { text: string; posted_by?: { leg: string; run_id: string | null } }[];
  previous_attempts?: {
    claim_id: number;
    status: string;
    end_reason: string | null;
    detail: string | null;
    ended_at: number | null;
    ended_at_sha?: string;
    resume: unknown;
    legs: { leg: string; run_id?: string; from: string; reached: string | null; outcome: string; evidence?: string }[];
  }[];
}

export interface BeatClaim {
  operation_receipts?: boolean;
  id: number;
  request_id?: string;
  run_id?: string;
  seq?: number;
  ticket_id: string;
  nonce: string;
  claimed_at: number;
  station?: string;
  leg?: string;
  deadline_at?: number;
  git?: unknown;
  activity?: { id: string; kind: string; label: string | null; started_at: number; claim_id: number | null } | null;
}

export interface BeatMessage {
  id: number;
  kind: string;
  payload?: {
    reason?: string;
    ticket_id?: string;
    claim_id?: number;
    tickets?: { ticket_id: string; cleared: { kind: string; ref: string; leg?: string }[] }[];
  } | null;
  sent_at: number;
}

export interface BeatAnswer {
  runner_id: number;
  incarnation: number;
  lease_timeout_s?: number;
  grant?: { capabilities: string[] };
  /** R-BTN-107: registered forge paths of the declared arenas, null for plain git. */
  home_paths?: Record<string, string | null>;
  claims?: BeatClaim[]; // Older servers return only `claim`.
  claim?: BeatClaim | null;
  messages: BeatMessage[];
  bars: unknown[];
  stale_courses: ({ repository: string; course: string; version: number | null; min_runner_version: number | null } & Partial<RefusalEnvelope>)[];
  server_time: number;
  reports_refused?: number[];
  report_refusals?: ({ index: number } & RefusalEnvelope)[];
  tier_ceilings_unregistered?: string[];
  courses_retired?: string[];
  protection_refused?: ({ repository: string; code: string } & Partial<RefusalEnvelope>)[];
  session_url_dropped?: string;
  session_url_refusal?: RefusalEnvelope;
  /** R-BTN-113 (B-459): a `session_join` the beat carried was malformed or named no claim. */
  session_join_dropped?: string;
  session_join_refusal?: RefusalEnvelope;
  transcripts_refused?: ({ index: number; code: string; message: string } & Partial<RefusalEnvelope>)[];
  transcripts_unlinked?: number[];
  refused_couriers?: ({ repository: string; code: string } & Partial<RefusalEnvelope>)[];
}

export interface AdvanceAnswer {
  ok: true;
  station?: string;
  next?: NextLegs;
  run_id?: string;
  seq?: number;
  /** B-335 (R-BTN-63): the run's number of its leg, this one included. */
  run?: number;
  /** B-39: the leg's resolved inputs (R-BTN-109). */
  inputs?: ResolvedInput[];
  session_url_dropped?: string;
  advice?: unknown;
}

export interface PostedDecisionAnswer {
  decision: string;
  answer: string;
  label?: string;
  answered_by?: string;
  answered_at?: number;
}

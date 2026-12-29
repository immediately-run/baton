// types.ts — the shapes the Conditions screens read (B-195's reads, `src/core/reads/
// conditions.ts`). Every field is still untrusted data: drawn through `Text`, `ExtLink` or
// `View`, never trusted for more than its shape.

export interface Waiting {
  count: number;
  ids: string[];
  truncated?: true;
}

/** One condition, as `repo.needs-you`, `condition.list` and `condition.show` answer it. */
export interface Condition {
  condition_id: number;
  ticket_id: string | null;
  leg: string | null;
  run_id?: string;
  type: string;
  disposition: string;
  severity: string;
  raised_at: number;
  url: string | null;
  restarts: Record<string, string> | null;
  default: string | null;
  outcome?: string | null;
  closed_at?: number | null;
  closed_how?: string | null;
  resolve_url?: string;
  allowed?: string[];
  unblocks?: string[];
  waiting?: Waiting;
  retry_context?: {
    next_leg: string | null;
    held: boolean;
    reason: string | null;
    eligible_at?: number;
    automatic_retry_used?: boolean;
    end_detail?: string;
    message?: string;
  };
  runner_id?: number;
  detail?: { target?: string; course?: string; leg?: string; version?: number; capability?: string; depth?: number; max_queue?: number; claim?: number; unsupported?: string; client_version?: string | null; reason?: string; count?: number; ids?: string[]; codes?: { code: string; count: number }[]; runner?: string; runners?: number; reasons?: { end_reason: string; error_type: string | null; count: number }[]; index?: number; text?: string };
}

/** `condition.show`: the condition with its ticket's position and what waits on its ticket. */
export interface ConditionShown extends Condition {
  repository: string;
  claim_id?: number;
  ticket: { ticket_id: string; title?: string; course_id?: string; station?: string | null; next_leg?: string | null } | null;
  unblocks: string[];
  not_built?: Record<string, string>;
}

/** A queued person leg with its question (R-BTN-116) and whether the caller may answer it. */
export interface Question {
  ticket_id: string;
  leg: string;
  asks: string | null;
  title?: string;
  question_id: string | null;
  url: string | null;
  severity: string | null;
  waiting_since?: number;
  text?: { question: string; finding?: string };
  options: { id: string; reached: string; action?: string; label?: string; recommended?: boolean }[];
  expires_at?: number;
  answerable: boolean;
  why: string | null;
  human_only: boolean;
  waiting?: Waiting;
}

/** An open decision the ticket's sync posted (`needs-you`, `ticket.show`): the options with what
 *  each one does, and whether this caller may take it. */
export interface PostedDecision {
  ticket_id: string;
  waiting?: Waiting;
  title?: string;
  decision_id: string;
  leg: string | null;
  asks: string;
  question: string | null;
  url: string | null;
  since: number | null;
  options: { id: string; label?: string; recommended?: boolean; action: string; answerable: boolean }[];
}

/** `repo.needs-you`. */
export interface NeedsYou {
  repository: string;
  partial?: boolean;
  truncated?: boolean;
  cursor?: string | null;
  conditions: Condition[];
  questions: Question[];
  decisions?: PostedDecision[];
  diagnostics?: {
    sync_late: { kind: string; wanted_at: number }[];
    forge_secret_missing: { kind: string; use: string }[];
  };
  retry_decisions?: { ticket_id: string; station: string | null; opened_at: number | null }[];
  held_posts: number;
  not_built?: Record<string, string>;
  server_time?: number;
}

/** `condition.list`: the list, open and closed, by id. */
export interface ConditionsPage {
  conditions: Condition[];
  cursor: string | null;
}

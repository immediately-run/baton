// S-BTN-289. A diagnostic describes automatic offers in one arena at read time.
export interface OfferCheck {
  runner_id: number;
  version: number | null;
  busy_elsewhere: boolean;
  full: boolean;
  key_full: boolean;
  code: string;
  missing?: string[];
  gaps?: ('execution' | 'protocol' | 'permission')[];
}
export interface CapacityGroup {
  leg: string;
  tickets: string[];
  sessions: OfferCheck[];
}
export interface FlowPoint {
  hour: number;
  depth: number | null;
  arrivals: number | null;
  departures: number | null;
  returns: number | null;
  finished: number;
  moved: number;
}
export interface Intervention {
  at: number;
  answer: string;
  tickets: {
    ticket_id: string;
    state: string;
    leg: string | null;
    claimed: boolean;
    started: boolean;
    moved: boolean;
    reconciled: boolean;
    held_again: boolean;
  }[];
  comparison: { duration: number; before: number; after: number } | null;
}
export interface CourseMetrics {
  capacity: { live: number; sampled: number; groups: CapacityGroup[] };
  flows: { leg: string; points: FlowPoint[]; routes: { leg: string; runs: number }[]; estimate_ms: number | null }[];
  interventions: Intervention[];
  truncated: boolean;
  stalled: number;
  decisions: { id: number; ticket_id: string; type: string; severity: string }[];
  decision_count: number;
  questions: { ticket_id: string; leg: string; severity: string | null }[];
  question_count: number;
}

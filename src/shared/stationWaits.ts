export type WaitState = 'ready' | 'held' | 'blocked' | 'backing_off' | 'person' | 'waiting';
export interface StationRoute {
  station: string;
  leg: string;
  queued: Record<WaitState, number>;
  ticket_ms: Record<WaitState, number>;
  /** Ready ticket time in the first and second halves of observed coverage. */
  ready_halves_ms: [number, number];
  arrivals: number;
  departures: number;
  oldest_ms: number | null;
  peak_age_ms: number | null;
  completed_waits: number;
  median_ms: number | null;
  p90_ms: number | null;
  starts: number;
  running: number;
  repeat_starts: number;
  run_ms: number;
  abandoned: number;
}

export interface StationWaitReport {
  /** Queue intervals only exist after installation. Runs cover the requested window. */
  observed_since: number | null;
  deliveries: number;
  routes: StationRoute[];
}

export const ATTEMPT_HOST_REPORT = 'attempt-host.v1';

/** Host observations are not reservations. All dates are absolute epoch milliseconds. */
export interface AttemptHostReport {
  version: 1;
  profile: string;
  observed_at: number;
  slots: number;
  work_ms: number;
  sandbox_until: number;
  credential_until: number;
}

export type QueueRunner = { runner_id: number; hostname: string; session_name: string; alive: boolean };
export type QueueRefusalCount = { code: string; count: number };
export type QueueReport = {
  repository: string;
  legs: { ticket_id: string; leg: string; queued_since: number; queued_ms: number; codes: QueueRefusalCount[]; protocol_blocks?: string[] }[];
  live_runners: QueueRunner[];
  by_runner: { runner: QueueRunner | null; refusals: (QueueRefusalCount & { ticket_id: string; leg: string })[] }[];
};

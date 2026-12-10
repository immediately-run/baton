// S-BTN-44: check the wire contract on the real responses of the existing scenarios,
// including rare branches that would otherwise need a duplicate state-machine fixture.
import { expect } from 'vitest';
import { REFUSAL_CLASSES } from '../../src/shared/refusals';

type Entry = Record<string, unknown>;

function envelope(entry: Entry, expected?: unknown) {
  expect(typeof entry.reason).toBe('string');
  const kind = Object.entries(REFUSAL_CLASSES).find(([, reasons]) => (reasons as readonly unknown[]).includes(entry.reason))?.[0];
  expect(kind, `unknown refusal reason ${entry.reason}`).toBeDefined();
  expect(entry.class).toBe(kind);
  if (expected !== undefined) expect(entry.reason).toBe(expected);
  if (typeof entry.until === 'number') expect(entry.retry_at).toBe(entry.until);
  else if (['backing-off', 'runner-backing-off', 'rate-limited'].includes(String(entry.reason))) expect(Number.isSafeInteger(entry.retry_at)).toBe(true);
  else expect(entry).not.toHaveProperty('retry_at');
}

export async function assertRefusalResponse(req: Request, response: Response, parsed?: unknown): Promise<Response> {
  const { pathname } = new URL(req.url);
  if (req.method === 'HEAD' || !/^\/v1\/runner\/(?:claim|next|heartbeat|claims\/\d+\/(?:advance|end))$/.test(pathname)) return response;
  if (response.status < 400 && pathname !== '/v1/runner/heartbeat') return response;
  const answer = (parsed ?? await response.clone().json()) as Entry;
  if (response.status >= 400) {
    expect(answer).toMatchObject({ ok: false, code: expect.any(String), message: expect.any(String) });
    const legacy = answer.rule_code ?? (answer.code === 'not-eligible' ? answer.rule : answer.code);
    if (legacy === 'not-granted') envelope(answer, 'arena-not-granted');
    else if (legacy === 'missing-capability') {
      expect(['missing-capability', 'capability-not-granted']).toContain(answer.reason);
      envelope(answer);
    } else if (legacy === 'output-invalid' && answer.unsupported) envelope(answer, 'missing-capability');
    else envelope(answer, legacy === 'invalid-prerequisite' ? 'invalid-params' : legacy);
    for (const entry of (answer.refusals ?? []) as Entry[]) {
      expect(entry).toMatchObject({ ticket_id: expect.any(String), code: expect.any(String) });
      envelope(entry, entry.code === 'not-eligible' ? undefined : entry.code);
    }
  } else {
    for (const entry of answer.stale_courses as Entry[]) envelope(entry, 'stale-skills');
    for (const entry of (answer.protection_refused ?? []) as Entry[]) envelope(entry, entry.code === 'not-granted' ? 'arena-not-granted' : 'not-checker');
    for (const entry of (answer.transcripts_refused ?? []) as Entry[]) envelope(entry, entry.code);
    for (const entry of (answer.refused_couriers ?? []) as Entry[]) envelope(entry, entry.code === 'forbidden' ? 'arena-not-granted' : 'invalid-params');
    if (answer.reports_refused) {
      const entries = answer.report_refusals as Entry[];
      expect(entries.map((entry) => entry.index)).toEqual(answer.reports_refused);
      for (const entry of entries) envelope(entry);
    }
    if (answer.session_url_dropped) envelope(answer.session_url_refusal as Entry, 'invalid-params');
    if (answer.session_join_dropped) envelope(answer.session_join_refusal as Entry, 'invalid-params');
  }
  return response;
}

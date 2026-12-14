// decisions.mjs — `baton decision list` (BATON_SPEC §2g R-BTN-80, R-BTN-127): the CLI courier.
// It claims the notices queued for the user's courier key, prints each as text — the ticket's
// title, the decision's question (its id and who it asks) and its link — and marks each `sent`
// once printed; `--all` lists every open decision the key delivers, whatever its notices' state.
// Nothing here signs or fetches: `request(method, path, body)` does, so the integration scenario
// drives this same code against a Baton on either host.

/** How often `--watch` asks: once a minute (R-BTN-80). */
export const WATCH_EVERY_MS = 60_000;

/**
 * Text a terminal shows as text: control characters — an escape sequence that would recolour,
 * retitle or rewrite the terminal — become U+FFFD. Titles and links passed Baton's §10.4 checks,
 * and are still printed as data, never as instructions to the terminal.
 */
/** @param {unknown} v */
export const plain = (v) => String(v).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '\uFFFD');

/** One decision as lines of text: `<ticket> — <title>`, its question, and its link. B-133: each
 *  option prints its COMPUTED action — what the answer does — beside the packet's question, so
 *  the owner reads what runs, never only the agent's summary of it. */
/** @param {Decision} d */
export function formatDecision(d) {
  const lines = [`${plain(d.ticket)} — ${plain(d.title)}`, `  decision ${plain(d.decision.id)} (asks ${plain(d.decision.asks)})`];
  if (d.decision.question) lines.push(`  ${plain(d.decision.question)}`);
  if (d.decision.url) lines.push(`  ${plain(d.decision.url)}`);
  // B-110: a decision a ticket's sync posted names its options; B-133: each with its action.
  if (Array.isArray(d.decision.options) && d.decision.options.length) {
    for (const o of d.decision.options) {
      lines.push(`  (${plain(o.id)}) ${o.label ? `${plain(o.label)}${o.recommended ? ' (recommended)' : ''} — ` : ''}${o.action ? plain(o.action) : ''}`.trimEnd());
    }
    lines.push(`  answer: baton owner resolve ${plain(d.repository)} ${plain(d.ticket)} ${plain(d.decision.id)} ${d.decision.options.map((o) => plain(o.id)).join('|')}`);
  }
  if (d.notice_state !== undefined) lines.push(`  notice: ${d.notice_state == null ? 'none' : plain(d.notice_state)}`);
  return lines.join('\n');
}

/** A refusal, as Baton said it. */
function refused(what, res) {
  return new Error(`${what}: ${res.status} ${res.json?.code ?? ''} ${res.json?.message ?? ''}`.trim());
}

/**
 * One pass: with `all`, every open decision the key delivers; otherwise the queued notices,
 * claimed, each written by `write` and then marked `sent` with channel `cli`. A notice whose
 * decision was answered meanwhile is answered `closed` — already done, not an error. Returns how
 * many it wrote.
 */
/** @typedef {{ticket: string, title: string, repository?: string, unblocks?: string[], notice_state?: string | null,
 * decision: {id: string, asks: string, question?: string, url?: string, options?: {id: string, label?: string, recommended?: boolean, action?: string}[]}}} Decision
 */
/** @typedef {(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>) => Promise<{
 * status: number, json: {decisions?: Decision[], notices?: (Decision & {notice_id: string})[], code?: string, message?: string} | null
 * }>} CourierRequest
 */
/** @param {CourierRequest} request @param {(text: string) => void} write */
export async function listOnce(request, write, { all = false } = {}) {
  if (all) {
    const res = await request('GET', '/v1/courier/decisions');
    if (res.status !== 200) throw refused('GET /v1/courier/decisions', res);
    for (const d of res.json.decisions) write(formatDecision(d));
    if (!res.json.decisions.length) write('no open decisions');
    return res.json.decisions.length;
  }
  const res = await request('POST', '/v1/courier/notices/claim', {});
  if (res.status !== 200) throw refused('POST /v1/courier/notices/claim', res);
  for (const n of res.json.notices) {
    write(formatDecision(n));
    const mark = await request('POST', `/v1/courier/notices/${encodeURIComponent(n.notice_id)}`, { state: 'sent', channel: 'cli' });
    if (mark.status !== 200 && mark.json?.code !== 'closed') throw refused(`marking ${n.notice_id} sent`, mark);
  }
  return res.json.notices.length;
}

/** `--watch`: a pass now and then once a minute, until `signal` aborts. A pass that fails — Baton
 *  unreachable, a refusal — is reported through `warn` and the next minute's pass tries again. */
/** @param {CourierRequest} request
 * @param {(text: string) => void} write
 * @param {{signal?: AbortSignal, sleep?: (ms: number) => Promise<unknown>, warn?: (text: string) => void}} [options]
 */
export async function watch(request, write, { signal, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), warn = (text) => write(text), pass = () => listOnce(request, write) } = {}) {
  while (!signal?.aborted) {
    try {
      await pass();
    } catch (e) {
      warn(`baton decision list: ${e instanceof Error ? e.message : String(e)}; trying again in a minute`);
    }
    if (signal?.aborted) return;
    await sleep(WATCH_EVERY_MS);
  }
}

/** R-BTN-163: a read-only pass over the person floor, following condition pages. */
export async function listFloor(request, write, repository) {
  const path = `/v1/repositories/${encodeURIComponent(repository)}/conditions?open=1&person=1`;
  let count = 0;
  let cursor = null;
  do {
    const res = await request(cursor === null ? path : `${path}&cursor=${encodeURIComponent(cursor)}`);
    if (res.status !== 200) throw refused(`GET ${path}`, res);
    const { conditions, questions = [] } = res.json;
    cursor = res.json.cursor;
    for (const c of conditions) {
      write([`${plain(c.ticket_id ?? repository)} — ${plain(c.type)}`, ...Object.entries(c.restarts ?? {}).map(([id, label]) => `  (${plain(id)}) ${plain(label)}`),
        `  ${plain(c.url ?? c.resolve_url)}`].join('\n'));
      count++;
    }
    for (const q of questions) {
      write([`${plain(q.ticket_id)} — ${plain(q.title)}`, `  ${plain(q.question_id ?? q.leg)} (asks ${plain(q.asks ?? 'owner')})`,
        ...(q.course && Number.isFinite(q.waiting_since) ? [`  course ${plain(q.course)}, leg ${plain(q.leg)}, waiting since ${new Date(q.waiting_since).toISOString()}`] : []),
        ...(q.text?.finding ? [`  ${plain(q.text.finding)}`] : []), ...(q.text?.question ? [`  ${plain(q.text.question)}`] : []),
        ...q.options.map((o) => `  (${plain(o.id)}) ${o.label ? `${plain(o.label)}${o.recommended ? ' [recommended]' : ''} — ` : ''}${plain(o.action)}`), ...(q.url ? [`  ${plain(q.url)}`] : [])].join('\n'));
      count++;
    }
  } while (cursor != null);
  if (!count) write('nothing waiting on a person');
  return count;
}

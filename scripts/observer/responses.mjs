// S-BTN-289. The service binding and the API project belong to different hosts.
import { probeErrorHeaders } from './probe-error.mjs';
import { manualRefusal } from '../lib/recoveryRefusal.mjs';
import { analyst } from '../lib/recoveryAnalyst.mjs';

const model = 'gpt-6.2-sol';
const month = 31 * 86_400_000;
// Standard short-context rates: $2/M input, $10/M output. Reserve 8 cents
// even on failure. 16 KiB of input + 2,000 output leaves ample framing room.
const calls = Math.floor(2000 / 8);

async function json(stream, limit) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  for await (const chunk of stream) {
    limit -= chunk.byteLength;
    if (limit < 0) throw new Error('size');
    text += decoder.decode(chunk, { stream: true });
  }
  return JSON.parse(text + decoder.decode());
}

function enrolled(env, now) {
  const start = Number(env.CREDIT_START_MS);
  const end = Number(env.CREDIT_END_MS);
  return env.CREDITS_ONLY_CONFIRMED === 'yes' && env.OPENAI_API_KEY?.trim() &&
    /^proj_[a-zA-Z0-9_-]+$/.test(env.OPENAI_PROJECT ?? '') &&
    Number.isSafeInteger(start) && start > 0 && Number.isSafeInteger(end) &&
    end - start <= month && start <= now && now + 15_000 < end;
}

// A probe accepts no incident input. One fixed example per enrollment window
// uses the same reservation, provider and answer validation as normal requests.
function sample(start) {
  return { course: 'observer-probe', leg: 'review', depth: 22, limit: 15,
    occurrence: start, raised: start, reraised: 0, stalled: 1, stalled_hosts: 1, groups: [] };
}

// Keep data out of the schema. rankChecks still validates every id against the current evidence.
const format = {
  type: 'json_schema', name: 'recovery_check', strict: true,
  schema: {
    type: 'object', additionalProperties: false, required: ['choice', 'sources'],
    properties: { choice: { type: 'string' }, sources: { type: 'array', items: { type: 'string' } } },
  },
};

async function choose(messages, env, send) {
  const { queue, options, sources } = JSON.parse(messages[1].content);
  // Keep the repository, course, leg, timestamps, occurrence and provenance local.
  const { depth, limit, stalled, stalled_hosts, signals } = queue;
  const groups = queue.groups.map(({ reason, count, sampled, decisions, other_leg, distinct_details }) =>
    ({ reason, count, sampled, decisions, other_leg, distinct_details }));
  const input = JSON.stringify({ queue: { depth, limit, stalled, stalled_hosts, groups, signals }, options, sources });
  const body = JSON.stringify({
    model, instructions: messages[0].content, input, store: false, tools: [],
    service_tier: 'default', max_output_tokens: 2000, text: { format },
  });
  if (new TextEncoder().encode(body).length > 16_384) return null;
  const response = await send('https://api.openai.com/v1/responses', {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.OPENAI_API_KEY}`,
      'OpenAI-Project': env.OPENAI_PROJECT }, body,
  });
  if (!response.ok) {
    if (env.OBSERVER_MODE === 'probe') {
      const failure = await json(response.body, 8192).catch(() => null);
      throw new ProviderError(response.status, failure?.error);
    }
    await response.body?.cancel();
    throw new ProviderError(response.status);
  }
  const reply = await json(response.body, 32_768);
  if (reply.status !== 'completed' || !Array.isArray(reply.output)) return null;
  const parts = reply.output.filter(item => item.type !== 'reasoning');
  const [message] = parts;
  if (parts.length !== 1 || message.type !== 'message' || message.role !== 'assistant' ||
      message.content?.length !== 1 || message.content[0].type !== 'output_text') return null;
  return JSON.parse(message.content[0].text);
}

class ProviderError extends Error {
  constructor(status, error) {
    super('Provider refused the test');
    this.status = status;
    this.headers = probeErrorHeaders(status, error);
  }
}

export function service(db, env, send = fetch, clock = Date.now) {
  const repository = env.RECOVERY_REPOSITORY;
  const config = { repository, model, dailyLimit: 16, automaticLimit: 8, lessons: JSON.parse(env.REVIEWED_LESSONS ?? '[]'),
    // Keep the rolling cap across changes of credit period or project.
    get budgetWindow() { return { start: clock() - month, duration: month, limit: calls }; } };
  const run = analyst(db, config, (_, messages) => enrolled(env, clock()) ? choose(messages, env, send) : null, clock);
  return async request => {
    const empty = status => new Response(null, { status });
    if (request.url !== 'https://observer.internal/diagnose' || request.method !== 'POST' ||
        request.headers.has('origin') || request.headers.get('content-type') !== 'application/json') return empty(403);
    try {
      const data = await json(request.body, 65_536);
      if (data.repository !== repository) return empty(403);
      if ('budget' in data) {
        if (data.budget !== true || Object.keys(data).length !== 2) return empty(422);
        const live = env.OBSERVER_MODE === 'live' && enrolled(env, clock());
        return Response.json(live ? await run(data) : { state: 'disabled' }, { headers: { 'Cache-Control': 'no-store' } });
      }
      if (env.OBSERVER_MODE === 'probe') {
        const start = Number(env.CREDIT_START_MS);
        if (!enrolled(env, clock()) || clock() >= start + 600000 || data.probe !== start ||
            Object.keys(data).length !== 2) return empty(403);
        const result = await run({ repository, incident: sample(start) });
        return empty(result && enrolled(env, clock()) ? 204 : 422);
      }
      if (data.probe !== undefined) return empty(403);
      if (data.capabilities === true && Object.keys(data).length === 2) {
        return new Response(null, { status: 204, headers: { 'Baton-Recovery-Signals': '1' } });
      }
      if (Array.isArray(data.packets)) return (await run(data))?.recorded ? empty(204) : empty(422);
      if (env.OBSERVER_MODE !== 'live' || !enrolled(env, clock())) {
        return data.focus === undefined ? empty(503) : new Response(null, manualRefusal('disabled'));
      }
      let failure;
      const result = await run(data, (reason, amount) => { failure = manualRefusal(reason, amount); });
      if (failure) return new Response(null, failure);
      if (!result || !enrolled(env, clock())) return empty(422);
      return Response.json({ ...result, expires: Math.min(result.expires ?? Infinity, Number(env.CREDIT_END_MS)) },
        { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      if (env.OBSERVER_MODE === 'probe' && error instanceof ProviderError && [400, 401, 403, 404, 429].includes(error.status)) {
        return new Response(null, { status: 502, headers: error.headers });
      }
      return empty(503);
    }
  };
}

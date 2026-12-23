// S-BTN-289. The service binding and the API project belong to different hosts.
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

async function choose(messages, env, send) {
  const { queue, options, sources } = JSON.parse(messages[1].content);
  // Keep the repository, course, leg, timestamps, occurrence and provenance local.
  const { depth, limit, stalled, stalled_hosts } = queue;
  const groups = queue.groups.map(({ reason, count, sampled, decisions, other_leg, distinct_details }) =>
    ({ reason, count, sampled, decisions, other_leg, distinct_details }));
  const input = JSON.stringify({ queue: { depth, limit, stalled, stalled_hosts, groups }, options, sources });
  const body = JSON.stringify({
    model, instructions: messages[0].content, input, store: false, tools: [], tool_choice: 'none',
    service_tier: 'default', max_output_tokens: 2000, text: { format: { type: 'json_object' } },
  });
  if (new TextEncoder().encode(body).length > 16_384) return null;
  const response = await send('https://api.openai.com/v1/responses', {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.OPENAI_API_KEY}`,
      'OpenAI-Project': env.OPENAI_PROJECT }, body,
  });
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  const reply = await json(response.body, 32_768);
  if (reply.status !== 'completed' || !Array.isArray(reply.output)) return null;
  const parts = reply.output.filter(item => item.type !== 'reasoning');
  const [message] = parts;
  if (parts.length !== 1 || message.type !== 'message' || message.role !== 'assistant' ||
      message.content?.length !== 1 || message.content[0].type !== 'output_text') return null;
  return JSON.parse(message.content[0].text);
}

export function service(db, env, send = fetch, clock = Date.now) {
  const repository = env.RECOVERY_REPOSITORY;
  const config = { repository, model, dailyLimit: 8, lessons: JSON.parse(env.REVIEWED_LESSONS ?? '[]'),
    // Keep the rolling cap across changes of credit period or project.
    get budgetWindow() { return { start: clock() - month, limit: calls }; } };
  const run = analyst(db, config, (_, messages) => choose(messages, env, send), clock);
  return async request => {
    const empty = status => new Response(null, { status });
    if (request.url !== 'https://observer.internal/diagnose' || request.method !== 'POST' ||
        request.headers.has('origin') || request.headers.get('content-type') !== 'application/json') return empty(403);
    try {
      const data = await json(request.body, 65_536);
      if (data.repository !== repository) return empty(403);
      if (Array.isArray(data.packets)) {
        return empty((await run(data))?.recorded ? 204 : 422);
      }
      if (!enrolled(env, clock())) return empty(503);
      const result = await run(data);
      if (!result || !enrolled(env, clock())) return empty(422);
      return Response.json({ ...result, expires: Math.min(result.expires ?? Infinity, Number(env.CREDIT_END_MS)) },
        { headers: { 'Cache-Control': 'no-store' } });
    } catch {
      return empty(503);
    }
  };
}

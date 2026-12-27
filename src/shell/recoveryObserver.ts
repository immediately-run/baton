// The deployment selects one approved repository and a private observer. No
// address, credential, tool or command comes from the course or its tickets.
import { inferenceBudget } from '../shared/inferenceBudget';
import { InvestigationFailure } from '../core/investigationFailure';
import type { Observer } from '../core/ports';

const short = (s: unknown): s is string => typeof s === 'string' && s.trim().length > 0 && s.length <= 500;

async function readReply(res: Response, limit: number) {
  if (!res.body) return null;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let raw = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    raw += decoder.decode(value, { stream: true });
    if (raw.length > limit) { await reader.cancel(); return null; }
  }
  return JSON.parse(raw + decoder.decode());
}

export function recoveryObserver(repository: unknown, send: (body: string, signal: AbortSignal) => Promise<Response>): Observer | undefined {
  if (typeof repository !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(repository)) return;
  return {
    repository,
    async budget() {
      const res = await send(JSON.stringify({ repository, budget: true }), AbortSignal.timeout(3000));
      if (!res.ok) {
        await res.body?.cancel();
        return null;
      }
      return inferenceBudget(await readReply(res, 1024));
    },
    // No incident or snapshot: even a legacy receiver cannot spend a reservation
    // or overwrite its feed. Never depend on surviving until another alarm.
    async supportsSignals() {
      const res = await send(JSON.stringify({ repository, capabilities: true }), AbortSignal.timeout(3000));
      await res.body?.cancel();
      return res.ok && res.headers.get('Baton-Recovery-Signals') === '1';
    },
    cached(incident) {
      return this.diagnose(incident);
    },
    async snapshot(packets, truncated) {
      const res = await send(JSON.stringify({ repository, packets, truncated }), AbortSignal.timeout(3000));
      await res.body?.cancel();
      if (!res.ok) throw new Error('observer unavailable');
    },
    async diagnose(incident, focus) {
      const body = JSON.stringify({ repository, incident, focus });
      if (body.length > 8192) return null;
      const res = await send(body, AbortSignal.timeout(35_000));
      if (!res.ok) {
        await res.body?.cancel();
        if (focus) throw new InvestigationFailure(res.headers.get('Baton-Recovery-Reason'),
          res.headers.get('Retry-After'), res.headers.get('Baton-Recovery-Remaining'), !!incident.findings?.length);
        return null;
      }
      const answer = await readReply(res, 8192);
      if (!answer || answer.repository !== repository || JSON.stringify(answer.incident) !== JSON.stringify(incident)) return null;
      const { hypothesis, check, uncertainty, sources, created, expires } = answer;
      if (!Number.isSafeInteger(created) || (expires !== undefined && !Number.isSafeInteger(expires))) return null;
      if (![hypothesis, check, uncertainty].every(short) || !Array.isArray(sources) || !sources.length ||
          sources.length > 8 || !sources.every(short)) return null;
      const order = answer.priority;
      if (order === undefined) {
        const manual = answer.trigger === 'manual' && answer.focus === 'priority';
        return { hypothesis, check, uncertainty, sources, created, expires,
          ...(manual ? { trigger: 'manual' as const, focus: 'priority' as const } : {}) };
      }
      if (!Array.isArray(order) || !order.length || order.length > 5 || new Set(order).size !== order.length ||
        order.some(i => !Number.isSafeInteger(i) || i < 0 || !incident.findings?.[i]) ||
        (answer.trigger !== 'manual' && answer.trigger !== incident.trigger) ||
        ![undefined,'priority','retry','recurrence','runner'].includes(answer.focus)) return null;
      return { hypothesis, check, uncertainty, sources, created, expires, priority: order, trigger: answer.trigger, focus: answer.focus };
    },
  };
}

import { BatonError } from './http';
import { checkClaim, checkRepositoryId } from './validate';

export const DISPATCH_VERSION = 1;
export const DISPATCH_TTL = 30_000;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const invalid = (field: string): never => { throw new BatonError('invalid-params', `dispatch: invalid ${field}`); };
function object(v: unknown, keys: string): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).some(k => !keys.split(' ').includes(k))) return invalid('fields');
  return v as Record<string, unknown>;
}
function text(v: unknown, pattern: RegExp, field: string) {
  if (typeof v !== 'string' || !pattern.test(v)) return invalid(field);
  return v;
}
function integer(v: unknown, field: string, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) return invalid(field);
  return v;
}
export type DispatchArena = { arena: string; binding: string; legs?: string[]; before?: number };
export type DispatchMember = { runner: number; incarnation: number; arenas: DispatchArena[] };
export type DispatchBinding = Omit<DispatchMember, 'arenas'> & DispatchArena;

function scope(v: unknown) {
  const o = object(v, 'room members');
  if (!Array.isArray(o.members) || !o.members.length || o.members.length > 32) return invalid('roster size');
  const members: DispatchMember[] = o.members.map(v => {
    const m = object(v, 'runner incarnation arenas');
    if (!Array.isArray(m.arenas) || !m.arenas.length || m.arenas.length > 32) return invalid('member arenas');
    const arenas = m.arenas.map(value => {
      const a = object(value, 'arena binding legs before');
      const legs = a.legs === undefined ? undefined : checkClaim({ request_id: 'dispatch-schema', legs: a.legs }).legs;
      return { arena: checkRepositoryId(a.arena), binding: text(a.binding, /^[a-zA-Z0-9._:-]{1,128}$/, 'binding'),
        ...(legs ? { legs: legs.sort() } : {}), ...(a.before === undefined ? {} : { before: integer(a.before, 'member deadline') }) };
    }).sort((a, b) => a.arena < b.arena ? -1 : a.arena > b.arena ? 1 : 0);
    if (new Set(arenas.map(a => a.arena)).size !== arenas.length) return invalid('duplicate arena');
    return { runner: integer(m.runner, 'runner'), incarnation: integer(m.incarnation, 'incarnation', 0), arenas };
  }).sort((a, b) => a.runner - b.runner);
  if (new Set(members.map(m => m.runner)).size !== members.length) return invalid('duplicate runner');
  return { room: integer(o.room, 'host room', 0, 32), members };
}

export type DispatchScope = ReturnType<typeof scope>;
export type DispatchRequest = ReturnType<typeof checkDispatch>;

export function checkDispatch(action: string, value: unknown) {
  const keys = 'version generation';
  const v = (extra = '') => {
    const b = object(value, `${keys} ${extra}`);
    if (b.version !== DISPATCH_VERSION) throw new BatonError('invalid-params', 'unsupported dispatch protocol version');
    return b;
  };
  const generation = (b: Record<string, unknown>) => text(b.generation, uuid, 'generation');
  const round = (b: Record<string, unknown>) => integer(b.round, 'round');
  const id = (v: unknown) => text(v, uuid, 'operation identity');
  switch (action) {
    case 'open': {
      const b = v('operation_id enabled');
      if (typeof b.enabled !== 'boolean') return invalid('mode');
      return { action, generation: b.generation === null ? null : generation(b), operation: id(b.operation_id), enabled: b.enabled } as const;
    }
    case 'advise': {
      const b = v('round scope');
      return { action, generation: generation(b), round: round(b), scope: scope(b.scope) } as const;
    }
    case 'commit': {
      const b = v('round scope request_id advice start_before');
      return { action, generation: generation(b), round: round(b), scope: scope(b.scope), request: id(b.request_id),
        advice: b.advice === undefined ? null : text(b.advice, /^[a-zA-Z0-9_.-]{1,1024}$/, 'advice'),
        deadline: integer(b.start_before, 'start deadline') } as const;
    }
    case 'status': {
      const b = v();
      return { action, generation: b.generation === null ? null : generation(b) } as const;
    }
    case 'close': {
      const b = v('round scope advice');
      if ((b.scope === undefined) !== (b.advice === undefined)) return invalid('empty round proof');
      return { action, generation: generation(b), round: round(b), scope: b.scope === undefined ? null : scope(b.scope),
        advice: b.advice === undefined ? null : text(b.advice, /^[a-zA-Z0-9_.-]{1,1024}$/, 'advice') } as const;
    }
    case 'ack': {
      const b = v('round result_generation');
      return { action, generation: generation(b), round: round(b), resultGeneration: id(b.result_generation) } as const;
    }
    case 'observe': {
      const b = v('round missing paused failed');
      const ids = (v: unknown) => {
        if (!Array.isArray(v) || v.length > 32) return invalid('observed runners');
        return [...new Set(v.map(x => integer(x, 'runner')))].sort((a, b) => a - b);
      };
      const missing = ids(b.missing), paused = ids(b.paused), failed = ids(b.failed);
      if (new Set([...missing, ...paused, ...failed]).size !== missing.length + paused.length + failed.length
        || missing.length + paused.length + failed.length > 32) return invalid('overlapping observations');
      return { action, generation: generation(b), round: round(b), report: { missing, paused, failed } } as const;
    }
    default: throw new BatonError('not-found', 'unknown dispatch action');
  }
}

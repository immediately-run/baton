import { protocolCapabilities, protocolEntry, type ProtocolEntry } from '../shared/protocol.mjs';
import { baseChain, type Resolve } from '../shared/schema.mjs';

// S-BTN-380: the common runtime paths and the additional messages of individual legs.
const IDs = (kind: string, names: readonly string[]) => names.map((name) => `${kind}:${name}@1`);
const common = IDs('ctx', ['checkout', 'ticket', 'leg', 'claim.station', 'claim.nonce', 'run_id', 'snapshot', 'sourced_course', 'signed_control']);
const agent = [...IDs('ctx', ['run', 'reads_only', 'review_store', 'review_head', 'agent_activity', 'instructions', 'passes', 'signal']), 'result:conclusion@1'];
const rows: Readonly<Record<string, readonly string[]>> = {
  'create-pr/implement': ['ctx:can_interact@1', 'std:ticket-dependency@1'],
  'create-pr/review': ['ctx:replay@1', 'std:review-question@1'],
  'create-pr/fix': ['ctx:can_interact@1', 'ctx:claim.offered_leg@1', 'std:git.commit@1'],
  'create-pr/merge': ['result:finished_self_loop@1'],
  'create-pr/run-tests': ['result:finished_self_loop@1'],
};

export function legProtocolIds(course: string, leg: string): readonly string[] {
  const key = `${course}/${leg}`;
  if (key === 'create-pr/archive') return [...common, 'result:reached@1', 'result:next@1'];
  return [...common, ...IDs('result', ['reached', 'next', 'suspend', 'end', 'detail', 'release', 'outputs']),
    ...(key === 'create-pr/run-tests' ? [] : agent), ...(rows[key] ?? [])];
}

export function protocolNeeds(stamp: readonly string[], schemas: readonly string[] = [], resolve: Resolve = () => null) {
  const ids = new Set([...stamp, ...schemas.flatMap((id) => baseChain(id, resolve)).filter((id) => id.startsWith('std:'))]);
  const entries: ProtocolEntry[] = [];
  const unknown: string[] = [];
  for (const id of ids) {
    const entry = protocolEntry(id);
    if (entry) entries.push(entry);
    else unknown.push(id);
  }
  return { capabilities: protocolCapabilities(entries), unknown };
}

export function legCapabilities(course: string, leg: string, existing: readonly string[] = []): string[] {
  const { capabilities, unknown } = protocolNeeds(legProtocolIds(course, leg));
  if (unknown.length) throw new Error(`${course}/${leg} lists unknown protocol entries: ${unknown.join(', ')}`);
  return [...new Set([...existing, ...capabilities])];
}

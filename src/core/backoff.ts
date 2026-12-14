export { backoffMs, fixedBackoff, type Backoff } from '../shared/backoff.mjs';

/** A stable sample: replaying a decision must not move its deadline just by drawing again. */
export function backoffSample(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193);
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  return (hash >>> 0) / 0x100000000;
}

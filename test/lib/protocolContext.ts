import { expect } from 'vitest';
import { PROTOCOL, type StartPath } from '../../src/shared/protocol.mjs';
import { validate } from '../../src/shared/schema.mjs';

/** Check the context observed by a real script, including the wrapper's non-JSON values. */
export function expectProtocolContext(ctx: Record<string, unknown>, path: StartPath): void {
  const required = ['ticket', 'claim.id', 'claim.nonce', 'claim.station', 'leg', 'run', 'snapshot', 'checkout', 'session', 'signal', 'raise',
    ...(path === 'claim' ? ['inputs', 'claim.offered_leg', 'state', 'runner', 'can_interact'] :
      path === 'offline' ? ['local_order', 'state', 'runner', 'can_interact'] : ['inputs', 'replay'])];
  for (const entry of Object.values(PROTOCOL).filter((entry) => entry.kind === 'ctx')) {
    const value = entry.name.split('.').reduce<unknown>((data, key) => (data as Record<string, unknown> | undefined)?.[key], ctx);
    if (required.includes(entry.name)) expect(value, entry.id).not.toBeUndefined();
    if (value === undefined) continue;
    expect(entry.paths, entry.id).toContain(path);
    expect(validate(value, entry.id, (id) => PROTOCOL[id]?.schema ?? null), entry.id).toEqual([]);
  }
  expect(ctx.signal).toBe(true);
  expect(ctx.raise).toBe(true);
}

// S-BTN-202 (§12.9; B-441): claim scope remains, but there is no broker read.
import { expect, it } from 'vitest';
import { call, keyCall } from '../helpers';
import { makeKey } from '../lib/sshKeys';

it('answers both retired broker reads like an unknown route, signed or unsigned', async () => {
  const key = await makeKey('ssh-ed25519', 'retired-broker');
  const unknown = '/v1/no-such-route';
  const absent = await call(unknown);
  expect(absent.status).toBe(404);
  const body = await absent.json();
  expect(body).toMatchObject({ code: 'not-found' });
  const signedAbsent = await keyCall(key, unknown);
  for (const kind of ['runner', 'broker']) {
    const path = `/v1/forge-scope/${kind}/r_${'0'.repeat(26)}`;
    const response = await call(path);
    expect(response.status).toBe(absent.status);
    expect(await response.json()).toEqual(body);
    expect(await keyCall(key, path)).toEqual(signedAbsent);
  }
});

import { isDibberVersion, parseClientVersions } from '../shared/versions.mjs';

export const COORDINATOR_PROTOCOL = 1;

/** R-BTN-199: validate before reading the git floor or making a Baton request. */
export function coordinatorHeaders(): Record<string, string> {
  const requested = process.env.DIBBER_COORDINATOR_PROTOCOL ?? String(COORDINATOR_PROTOCOL);
  if (requested !== String(COORDINATOR_PROTOCOL)) {
    throw new Error(`unsupported DIBBER_COORDINATOR_PROTOCOL; Baton speaks protocol ${COORDINATOR_PROTOCOL}`);
  }
  const [client] = (process.env.DIBBER_CLIENT ?? '').split('+', 1);
  const version = client.startsWith('dibber/') ? client.slice('dibber/'.length) : '';
  return { 'Dibber-Client': `dibber/${isDibberVersion(version) ? version : '0.0.0'}` };
}

export function servedDibberVersions(headers: Headers) {
  const served = parseClientVersions(headers.get('Dibber-Client-Versions'));
  return served && isDibberVersion(served.min) && isDibberVersion(served.recommended) ? served : null;
}

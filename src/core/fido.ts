import { BatonError } from './http';

const decode = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const encode = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const sha256 = async (s: string) => encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));

/** Host-pinned P-256 attestation public points, not credential public keys. */
export function attestationPins(config: { BATON_FIDO_ATTESTERS?: string; BATON_TEST_BINDINGS?: string; TEST_FIDO_ATTESTERS?: string }): Set<string> {
  return new Set([config.BATON_FIDO_ATTESTERS, config.BATON_TEST_BINDINGS === 'true' ? config.TEST_FIDO_ATTESTERS : undefined]
    .flatMap((pins) => pins?.trim().split(/\s+/).filter(Boolean) ?? []));
}

function bytes(value: unknown, max: number): Uint8Array<ArrayBuffer> {
  if (typeof value !== 'string' || value.length > Math.ceil(max / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error('invalid base64 field');
  const b = decode(value);
  if (b.length > max || encode(b) !== value) throw new Error('invalid base64 field');
  return b;
}

/** Packed ES256 attestation. Restrict COSE to the deterministic CTAP2 encoding of ES256
 * P-256; no self-attestation or caller-selected algorithm. The same verifier
 * can bind a WebAuthn registration to its RP and client-data hash; its result is public only. */
export async function verifyPackedAttestation(input: unknown, pins: ReadonlySet<string>, rpId: string, clientHash?: string) {
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('expected a packed attestation object');
    const proof = input as Record<string, unknown>;
    if (Object.keys(proof).some((field) => !['attester', 'authenticator_data', 'client_data_hash', 'signature'].includes(field))) throw new Error('unexpected attestation field');
    const pin = bytes(proof.attester, 65);
    if (pin.length !== 65 || !pins.has(encode(pin))) throw new Error('attester is not allowlisted');
    const data = bytes(proof.authenticator_data, 2048);
    const hash = bytes(proof.client_data_hash, 32);
    const signature = bytes(proof.signature, 64);
    if (hash.length !== 32 || (clientHash !== undefined && encode(hash) !== clientHash) || signature.length !== 64) throw new Error('invalid signature or client data hash');
    const rpHash = encode(data.subarray(0, 32));
    // AT + UP + UV, optionally ED, never backup. UV is checked again on use.
    const flags = data[32];
    if (rpHash !== await sha256(rpId) || (flags !== 0x45 && flags !== 0xc5) || data.length < 55) throw new Error('expected the relying party, touch and user verification');
    const end = 55 + data[53] * 256 + data[54];
    const cose = data.subarray(end, end + 77);
    if (end === 55 || cose.length !== 77 || encode(cose.subarray(0, 10)) !== 'pQECAyYgASFYIA==' || cose[42] !== 0x22 || cose[43] !== 0x58 || cose[44] !== 32) throw new Error('expected a CTAP2 ES256 credential');
    const extensions = data.subarray(end + cose.length);
    // OpenSSH verify-required requests credProtect=3 (UV required). Match the entire
    // canonical CBOR map {"credProtect": 3}, including its end; do not strip it from the signature.
    if (flags === 0xc5 ? encode(extensions) !== 'oWtjcmVkUHJvdGVjdAM=' : extensions.length !== 0) throw new Error('unexpected authenticator extensions');
    const publicKey = new Uint8Array(65);
    publicKey[0] = 4;
    publicKey.set(cose.subarray(10, 42), 1);
    publicKey.set(cose.subarray(45), 33);
    const key = await crypto.subtle.importKey('raw', pin, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const signed = new Uint8Array(data.length + hash.length);
    signed.set(data);
    signed.set(hash, data.length);
    if (!await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, signed)) throw new Error('signature does not verify');
    return { attester: encode(pin), credentialId: encode(data.subarray(55, end)), publicKey: encode(publicKey), rpIdHash: rpHash };
  } catch (e) {
    throw new BatonError('invalid-params', `FIDO attestation: ${e instanceof Error ? e.message : 'malformed'}`);
  }
}

export async function verifySshAttestation(input: unknown, pins: ReadonlySet<string>, key: import('./auth').SshKey) {
  if (key.type !== 'sk-ecdsa-sha2-nistp256@openssh.com' || key.application === null) throw new BatonError('invalid-params', 'FIDO attestation needs an OpenSSH FIDO P-256 key');
  const evidence = await verifyPackedAttestation(input, pins, key.application);
  if (evidence.publicKey !== encode(key.point)) throw new BatonError('invalid-params', 'FIDO attestation names a different credential key');
  return evidence;
}

import { createHash, X509Certificate } from 'node:crypto';
import { Wire } from '../src/core/publicKeys.mjs';

/** @param {Uint8Array} der */
function rawEs256(der) {
  const w = new Wire(der);
  const sequence = w.bytes(2);
  if (sequence[0] !== 0x30 || sequence[1] !== der.length - 2 || der.length > 72) throw new Error('expected DER ES256 signature');
  const raw = Buffer.alloc(64);
  for (const end of [32, 64]) {
    const header = w.bytes(2);
    if (header[0] !== 2 || header[1] < 1 || header[1] > 33) throw new Error('expected DER integer');
    const n = w.bytes(header[1]);
    if ((n[0] & 128) || (n.length === 33 && n[0] !== 0)) throw new Error('invalid DER integer');
    const magnitude = n.length === 33 ? n.subarray(1) : n;
    raw.set(magnitude, end - magnitude.length);
  }
  w.end();
  return raw;
}

/** Unwrap OpenSSH's write-attestation file; server, not CLI, decides which attester to trust.
 * @param {Uint8Array} blob @param {Uint8Array} hash The `-O challenge` file. */
export function opensshAttestation(blob, challenge) {
  if (blob.length > 16384 || challenge.length !== 32) throw new Error('expected a bounded OpenSSH attestation and 32-byte challenge file');
  const w = new Wire(blob);
  if (w.text() !== 'ssh-sk-attest-v01') throw new Error('expected ssh-sk-attest-v01');
  const jwk = new X509Certificate(Buffer.from(w.string())).publicKey.export({ format: 'jwk' });
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.x || !jwk.y) throw new Error('expected P-256 attestation signer');
  const signature = rawEs256(w.string());
  // libfido2 wraps the authenticator data in a CBOR byte string.
  const data = w.string();
  const header = data[0] === 0x58 ? 2 : data[0] === 0x59 ? 3 : 0;
  if (!header || (header === 2 ? data[1] : data[1] * 256 + data[2]) !== data.length - header) throw new Error('expected CBOR-wrapped authenticator data');
  if (w.u32() !== 0 || w.string().length !== 0) throw new Error('unsupported OpenSSH attestation extension');
  w.end();
  return {
    attester: Buffer.concat([Buffer.of(4), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64'),
    authenticator_data: Buffer.from(data.subarray(header)).toString('base64'),
    client_data_hash: createHash('sha256').update(challenge).digest('base64'),
    signature: signature.toString('base64'),
  };
}

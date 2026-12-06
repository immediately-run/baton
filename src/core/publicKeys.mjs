// Public key syntax and SSH wire parsing shared by the verifier and the operator CLI.
/** @type {readonly ['ssh-ed25519', 'ecdsa-sha2-nistp256', 'sk-ssh-ed25519@openssh.com', 'sk-ecdsa-sha2-nistp256@openssh.com']} */
export const KEY_TYPES = ['ssh-ed25519', 'ecdsa-sha2-nistp256', 'sk-ssh-ed25519@openssh.com', 'sk-ecdsa-sha2-nistp256@openssh.com'];

const API_KEY_LINE = /^(bak_[0-9a-f]{16}) sha256:([0-9a-f]{64})(?: [\x20-\x7e]{0,200})?$/;

/** An API key's public line, or null when `line` is not one. */
/** @param {string} line */
export function parseApiKeyLine(line) {
  const m = API_KEY_LINE.exec(line.trim());
  return m ? { fingerprint: m[1], hash: m[2], line: `${m[1]} sha256:${m[2]}` } : null;
}

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** Standard base64, padded; anything else (a length that is no multiple of 4 included) throws
 *  a plain Error for the caller to name. */
/** @param {string} s */
export function b64decode(s) {
  if (s.length % 4 !== 0 || !B64.test(s)) throw new Error('not base64');
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}
/** A reader of SSH wire encoding; any overrun is a malformed blob. */
export class Wire {
  #at = 0;
  #b;
  /** @param {Uint8Array} b */
  constructor(b) { this.#b = b; }
  /** @param {number} n */
  bytes(n) {
    if (n < 0 || this.#at + n > this.#b.length) throw new Error('truncated');
    return this.#b.subarray(this.#at, (this.#at += n));
  }
  u32() {
    const v = this.bytes(4);
    return ((v[0] << 24) | (v[1] << 16) | (v[2] << 8) | v[3]) >>> 0;
  }
  string() {
    return this.bytes(this.u32());
  }
  text() {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(this.string());
  }
  end() {
    if (this.#at !== this.#b.length) throw new Error('trailing bytes');
  }
}

/** An OpenSSH public key line (`type base64 [comment]`) of one of the four types, or throws
 *  a plain Error.
 *  @param {string} text */
export function parseSshPublicKey(text) {
  const m = /^(\S+) (\S+)(?: [^\r\n]*)?$/.exec(text.trim());
  const type = m && KEY_TYPES.find((type) => type === m[1]);
  if (!m || !type) throw new Error('the type is not one of ' + KEY_TYPES.join(', '));
  if (!B64.test(m[2]) || m[2].length > 1024) throw new Error('the key is not base64');
  const blob = b64decode(m[2]);
  const w = new Wire(blob);
  if (w.text() !== type) throw new Error('the blob names another type');
  let point;
  if (type.includes('ed25519')) {
    point = w.string();
    if (point.length !== 32) throw new Error('an Ed25519 key is 32 bytes');
  } else {
    if (w.text() !== 'nistp256') throw new Error('the curve is not nistp256');
    point = w.string();
    if (point.length !== 65 || point[0] !== 4) throw new Error('not an uncompressed P-256 point');
  }
  const application = type.startsWith('sk-') ? w.text() : null;
  w.end();
  return { type, blob, point, application };
}

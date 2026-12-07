export const KEY_TYPES: readonly ['ssh-ed25519', 'ecdsa-sha2-nistp256', 'sk-ssh-ed25519@openssh.com', 'sk-ecdsa-sha2-nistp256@openssh.com'];
export function parseApiKeyLine(line: string): { fingerprint: string; hash: string; line: string } | null;
export function b64decode(s: string): Uint8Array;
export class Wire {
  constructor(bytes: Uint8Array);
  bytes(n: number): Uint8Array;
  u32(): number;
  string(): Uint8Array;
  text(): string;
  end(): void;
}
export function parseSshPublicKey(text: string): {
  type: (typeof KEY_TYPES)[number];
  blob: Uint8Array;
  point: Uint8Array;
  application: string | null;
};

// R-BTN-82 / S-BTN-48: the same bounded record goes in a close and comes back in sync.
import { checkOutputs, LOCAL_ID } from '../core/validate';
import { SYNC_ATTESTATION_BYTES, type PostedAttestation } from '../core/board';

const PREFIX = 'Baton-Output: ';
const MAX = 256 * 1024;

/** A forge comment vouches for the immutable commit it is attached to, not arbitrary Git authorship. */
export const TICKET_OUTPUT_WITNESS = 'baton: ticket close outputs';

export function syncAttestations(outside: PostedAttestation[], confirmation: PostedAttestation[], outputs: PostedAttestation[], observation: number): PostedAttestation[] {
  const limit = 100;
  if (confirmation.length + outputs.length <= limit) return [...outside, ...confirmation, ...outputs];
  // Both streams get room. Consecutive observations page through the same evidence instead of
  // taking its first page forever; a later sweep can revisit a marker seen while its claim lived.
  const capacity = Math.min(confirmation.length, limit - Math.min(outputs.length, limit / 2));
  const page = (items: PostedAttestation[], size: number) => {
    if (size === 0 || items.length <= size) return items.slice(0, size);
    const start = ((observation - 1) % Math.ceil(items.length / size)) * size;
    return items.slice(start, start + size);
  };
  return [...outside, ...page(confirmation, capacity), ...page(outputs, limit - capacity)];
}

/** S-BTN-309: bound the attestation list in each post and, if signing, the entire JSON body. */
export async function postAttestationParts<T extends { ok: boolean }>(
  body: Record<string, unknown>, post: (body: Record<string, unknown>) => Promise<T>, maxBodyBytes = Infinity,
): Promise<T> {
  const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
  const fitsBody = (envelope: Record<string, unknown>) => maxBodyBytes === Infinity || bytes(envelope) <= maxBodyBytes;
  const attestations = (body.attestations as PostedAttestation[] | undefined) ?? [];
  if (bytes(attestations) <= SYNC_ATTESTATION_BYTES && fitsBody(body)) return post(body);

  // Charge one comma per entry; a nonempty array uses one fewer comma.
  const sizes = attestations.map((a) => bytes(a) + 1);
  let remaining = sizes.reduce((sum, size) => sum + size, 0);
  const capacity = (envelope: Record<string, unknown>) => maxBodyBytes === Infinity ? SYNC_ATTESTATION_BYTES - 2
    : Math.min(SYNC_ATTESTATION_BYTES - 2, maxBodyBytes - bytes(envelope));
  const parts: Record<string, unknown>[] = [];
  let start = 0;
  const { attestations: _attestations, ...board } = body;
  const final = { ...board, attestation_parts: 0 };
  while (true) {
    final.attestation_parts = parts.length;
    if (!fitsBody(final)) throw new Error('sync board without attestations exceeds the signed body limit');
    if (remaining === 0 || remaining - 1 <= capacity({ ...final, attestations: [] })) break;

    const part = { observation: body.observation, attestation_part: parts.length + 1, attestations: [] as PostedAttestation[] };
    const limit = capacity(part);
    let end = start;
    let used = 0;
    while (end < sizes.length && used + sizes[end] - 1 <= limit) used += sizes[end++];
    if (end === start) throw new Error('one sync attestation exceeds the per-post limit');
    part.attestations = attestations.slice(start, end);
    parts.push(part);
    remaining -= used;
    start = end;
  }
  for (const part of parts) {
    const ack = await post(part);
    if (!ack.ok) return ack;
  }
  return post(remaining ? { ...final, attestations: attestations.slice(start) } : final);
}

interface OutputContext {
  ticket: { id: string; home?: string | null };
  leg: string;
  run_id?: string;
  claim?: { nonce?: string };
}

export function outputLine(ctx: OutputContext, raw: unknown): string | null {
  const outputs = checkOutputs(raw);
  if (!outputs.length) return null;
  if (!ctx.run_id || !ctx.claim?.nonce) throw new Error('output evidence requires an online run and claim nonce');
  const ticket = ctx.ticket.id.split(':').at(-1);
  return PREFIX + encodeURIComponent(JSON.stringify({ ticket, leg: ctx.leg, run_id: ctx.run_id, claim_nonce: ctx.claim.nonce, outputs }));
}

/** Call only on default-branch commits of a plain-git home or pusher-verified forge text. */
export function outputAttestation(body: string, ref: string): PostedAttestation | null {
  const lines = body.split('\n').filter((line) => line.startsWith(PREFIX));
  if (lines.length !== 1 || lines[0].length > MAX) return null;
  try {
    const { ticket, leg, run_id, claim_nonce, outputs: raw } = JSON.parse(decodeURIComponent(lines[0].slice(PREFIX.length)));
    if (typeof ticket !== 'string' || !LOCAL_ID.test(ticket) || typeof leg !== 'string'
      || typeof run_id !== 'string' || typeof claim_nonce !== 'string') return null;
    const outputs = checkOutputs(raw);
    return outputs.length ? { type: 'std:git.output@1', ticket, ref, value: { leg, run_id, claim_nonce, outputs } } : null;
  } catch {
    return null;
  }
}

import type { Store } from '../../src/core/ports';

type Reservation = { reservation: string; turn: object; generation: number; expires_at: number;
  policy_revision: number; evidence_revision: number };

function version(input: Reservation) {
  return JSON.stringify([input.turn, input.generation, input.expires_at, input.policy_revision, input.evidence_revision]);
}

export function seedPublicationAuthority(store: Store, actor: string, input: Reservation) {
  store.exec('CREATE TABLE test_publication_authority (reservation TEXT PRIMARY KEY, actor TEXT, binding TEXT)');
  setPublicationAuthority(store, actor, input);
}

export function setPublicationAuthority(store: Store, actor: string, input: Reservation) {
  store.exec('INSERT OR REPLACE INTO test_publication_authority VALUES (?, ?, ?)', input.reservation, actor, version(input));
}

export function revokePublicationAuthority(store: Store, reservation: string) {
  store.exec('DELETE FROM test_publication_authority WHERE reservation = ?', reservation);
}

export function matchesPublicationAuthority(store: Store, actor: string, input: Reservation, now: number) {
  return now < input.expires_at && store.exec(`SELECT 1 FROM test_publication_authority
    WHERE reservation = ? AND actor = ? AND binding = ?`, input.reservation, actor, version(input)).toArray().length === 1;
}

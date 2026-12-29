import { ROSTER_TYPE, type RosterAttestation, type RosterSource, type RosterValue } from '../shared/roster';
import type { BatonCore } from './baton';
import { logEvent } from './db';
import { BatonError } from './http';
import type { Repository } from './registry';
import type { Store } from './ports';

export const ROSTER_TTL_MS = 24 * 60 * 60 * 1000;
export const ROSTER_STALE = 'baton.roster-stale';
export const ROSTER_MIGRATION = 212;
export interface RosterWriter { kind: 'sync-key' | 'ci-identity' | 'service'; key: string }
type RosterCore = Pick<BatonCore, 'store' | 'registry' | 'policies' | 'now'>;

export function rosterSource(store: Store, repo: string): RosterSource {
  return store.exec<{ roster_source: RosterSource }>('SELECT roster_source FROM repositories WHERE id = ?', repo).toArray()[0].roster_source;
}

function host(repo: Repository): string | null {
  if (repo.web_base) return new URL(repo.web_base).host;
  const url = URL.parse(repo.remote);
  return url?.host || /^(?:[^@/:]+@)?([^/:]+\.[^/:]+):[^/]/.exec(repo.remote)?.[1]?.toLowerCase() || null;
}

function registration(repo: Repository, writer: RosterWriter): string {
  return JSON.stringify([repo.forge, repo.github, repo.web_base, repo.forge_repo_id,
    ...(repo.forge === 'git' ? [repo.remote] : []),
    ...(writer.kind === 'ci-identity' ? [repo.ci_identity, repo.sync_workflow, repo.default_branch] : [])]);
}

function admitsWriter(core: RosterCore, repo: Repository, writer: RosterWriter): boolean {
  if (repo.forge === 'git') {
    return writer.kind === 'service' && !!core.policies.current(repo.id)?.policy.attestations[ROSTER_TYPE]?.includes(`service:${writer.key}`)
      && !!core.store.exec("SELECT 1 FROM credentials WHERE id = ? AND kind = 'probe' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)", writer.key, core.now()).toArray()[0];
  }
  return writer.kind === 'sync-key' ? core.registry.syncKey(writer.key)?.repository === repo.id
    : writer.kind === 'ci-identity' && repo.ci_identity != null && writer.key === `ci:${repo.id}`;
}

/** Within the accepting transaction. Recheck the registration after any awaited board work. */
export function keepRoster(core: RosterCore, readRepo: Repository, attestation: RosterAttestation, writer: RosterWriter, accepted: boolean, authorizeWriter?: (repository: string) => void): void {
  const repo = core.registry.live(readRepo.id);
  if (!repo || !admitsWriter(core, repo, writer) || registration(repo, writer) !== registration(readRepo, writer)) {
    throw new BatonError('forbidden', 'only the arena roster writer may post std:roster@1 (R-BTN-181)');
  }
  authorizeWriter?.(repo.id);
  const { value } = attestation;
  if (value.host !== host(repo) || value.source !== rosterSource(core.store, repo.id)) {
    throw new BatonError('invalid-params', 'roster host or source differs from the arena setting (R-BTN-66)');
  }
  if (!accepted) return;
  const prev = latest(core.store, repo.id)?.value;
  const before = new Set(prev?.members ?? []);
  const after = new Set(value.members);
  const added = value.members.filter((id) => !before.has(id));
  const dropped = [...before].filter((id) => !after.has(id));
  const at = core.now();
  core.store.exec(`INSERT INTO roster_attestations (repository_id, value_json, registration, writer_kind, writer_key, at)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (repository_id) DO UPDATE SET value_json = excluded.value_json,
      registration = excluded.registration, writer_kind = excluded.writer_kind, writer_key = excluded.writer_key, at = excluded.at`,
  repo.id, JSON.stringify(value), registration(repo, writer), writer.kind, writer.key, at);
  if (!prev || prev.source !== value.source || prev.host !== value.host || added.length || dropped.length) {
    logEvent(core.store, at, 'admin', writer.key, { act: 'roster-changed', type: ROSTER_TYPE, host: value.host, source: value.source, added, dropped }, null, null, repo.id);
  }
}

function latest(store: Store, repository: string) {
  const row = store.exec<{ value_json: string; registration: string; writer_kind: RosterWriter['kind']; writer_key: string; at: number }>(
    'SELECT value_json, registration, writer_kind, writer_key, at FROM roster_attestations WHERE repository_id = ?', repository).toArray()[0];
  return row && { ...row, value: JSON.parse(row.value_json) as RosterValue };
}

export function readRoster(core: RosterCore, repository: string) {
  const repo = core.registry.live(repository);
  if (!repo) throw new BatonError('not-found', 'no live arena');
  const row = latest(core.store, repository);
  if (!row && repo.forge === 'git') return { state: 'owners' } as const;
  if (row) {
    const writer = { kind: row.writer_kind, key: row.writer_key };
    if (row.value.host === host(repo) && row.value.source === rosterSource(core.store, repository) &&
        row.registration === registration(repo, writer) && admitsWriter(core, repo, writer) && core.now() < row.at + ROSTER_TTL_MS) {
      return { state: 'fresh', value: row.value, expires_at: row.at + ROSTER_TTL_MS } as const;
    }
  }
  return { state: ROSTER_STALE } as const;
}

/** For keyless start, claim and renewal. The caller supplies the currently verified identity
 *  and, on plain git only, whether its person owns the arena through a currently linked key. */
export function requireRoster(core: RosterCore, repo: string, identity: { host: string; id: string }, ownerPerson = false): void {
  const roster = readRoster(core, repo);
  if (roster.state === ROSTER_STALE) throw new BatonError('unavailable', ROSTER_STALE);
  if (roster.state === 'owners' ? !ownerPerson : roster.value.host !== identity.host || !roster.value.members.includes(identity.id)) {
    throw new BatonError('forbidden', 'the person is not on the arena roster (R-BTN-66)');
  }
}

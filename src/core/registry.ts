// registry.ts — the registered repositories (BATON_SPEC §2a R-BTN-47, R-BTN-15, R-BTN-66).
// Only the instance administrator registers or retires one (R-BTN-57; `POST /v1/admin/
// repositories`, src/core/admin.ts). The deployment may also seed them from BATON_REPOSITORIES
// through the same validated `register`, insert-only: a seed never changes a repository Baton
// already knows. The sync principal is bound to one repository here.
import { BatonError } from './http';
import { parseSshKey } from './auth';
import { logEvent } from './db';
import type { Config, ForgeDispatch, Store } from './ports';
import { checkForgeDispatch, checkForgeRepositoryId, checkMirrorPusher, REPOSITORY_ID } from './validate';
import { isForgePath, isWebBase, parseTranscriptRepo, type Forge } from './links';
import { DEFAULT_FORGE, FORGES, FORGE_SHAPES, forgeForCi, WORKFLOW_PATH, hasPrs, isForge } from './forges';
import type { ForgeSecretEntry } from './forgeSecrets';

export { REPOSITORY_ID, TICKET_ID, qualify, repositoryOf, localOf } from './validate';

/** A default branch, registered by the administrator: stricter than any branch a push may name
 *  (GIT_BRANCH), as it goes unencoded into the dashboard's GitHub links. */
const BRANCH = /^(?!.*\.\.)[A-Za-z0-9._/-]{1,100}$/;
export function checkRegisteredDispatch(value: unknown, field: string, forge: Forge, path: unknown, webBase: unknown, branch: unknown) {
  if (typeof path !== 'string' || !isForgePath(forge, path) || typeof webBase !== 'string' || !isWebBase(forge, webBase, path)) {
    return bad(field, 'needs the registered repository web base');
  }
  if (typeof branch !== 'string' || !BRANCH.test(branch)) return bad(field, 'needs the registered default branch');
  // The App serves the default forge's own host alone (R-BTN-92).
  const onDefaultOrigin = usesDefaultForgeOrigin({ forge, github: path, web_base: webBase });
  return checkForgeDispatch(value, field, forge === DEFAULT_FORGE && !onDefaultOrigin ? 'git' : forge, branch);
}

/** How a repository's sync proves itself besides a sync key (R-BTN-93): GitHub Actions OIDC from its
 *  sync and mirror workflows, or a GitLab CI `id_tokens` JWT from its issuer. */
export type CiIdentity = { kind: 'github-actions' } | { kind: 'gitlab-ci'; issuer: string; mirror: boolean };

export interface Repository {
  id: string;
  /** The forge path (R-BTN-92), stored under its old name. */
  github: string;
  forge: Forge;
  remote: string;
  web_base: string | null;
  ci_identity: CiIdentity | null;
  default_branch: string;
  sync_workflow: string;
  mirror_workflow: string | null;
  mirror_pusher: string | null;
  forge_repo_id: string | null;
  weight: number;
  transcript_repos: string[];
  cutover_at: number | null;
  retired_at: number | null;
  /** R-BTN-138 (B-173): the paths a retirement moved off the row, latest first. They reach
   *  the fence alone (the branch-holder query, §9), never authentication or links. */
  former_paths: string[];
}

/** R-BTN-138: a retired repository's row carries this in place of its forge path, so the path
 *  is free among live rows. The tombstone names the id, so no two rows ever share one. */
export const retiredPath = (id: string) => `~retired/${id}`;

/** A registration as `POST /v1/admin/repositories` takes it (§11), less the owner keys
 *  (`registration` in admin.ts), checked before anything is written (§10.4). */
export interface Registration {
  id: string;
  github: string;
  forge: Forge;
  remote: string;
  web_base: string | null;
  ci_identity: CiIdentity | null;
  dispatch: ForgeDispatch | null;
  sync_keys: { public_key: string; role: 'sync' | 'mirror' }[];
  default_branch: string;
  /** '' for none (R-BTN-93: only with a github-actions identity). */
  sync_workflow: string;
  mirror_workflow: string | null;
  mirror_pusher: string | null;
  forge_repo_id: string | null;
  weight: number;
  transcript_repos: string[];
  cut_over: boolean;
}

/** A registered repository's fields — every field a registration has but the owner keys, which
 *  live in `repository_owners` (R-BTN-58), above a registration's own (B-91). */
const REGISTRATION_FIELDS = ['github', 'forge', 'remote', 'web_base', 'ci_identity', 'dispatch', 'sync_keys', 'default_branch', 'sync_workflow', 'mirror_workflow', 'mirror_pusher', 'forge_repo_id', 'weight', 'transcript_repos', 'cut_over'] as const;

/** BATON_REPOSITORIES' entries, each with its checked registration and its place (`at`), for the
 *  start's three passes over the seed — the registration, its sync keys and its owner keys
 *  (`Admin.readSeedOwners`, B-91). A value that is not a JSON array, or any malformed entry,
 *  throws before anything is written, so a broken deploy is seen at once. */
export function seedEntries(config: Pick<Config, 'BATON_REPOSITORIES'>): { entry: unknown; r: Registration; at: string }[] {
  const raw = config.BATON_REPOSITORIES;
  if (!raw) return [];
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    throw new Error('BATON_REPOSITORIES is not JSON');
  }
  if (!Array.isArray(list)) throw new Error('BATON_REPOSITORIES must be a JSON array');
  return list.map((rawEntry, i) => {
    const at = `BATON_REPOSITORIES[${i}]`;
    // Old environment seeds are not requests and may stay configured across restarts.
    const entry = rawEntry && typeof rawEntry === 'object' && !Array.isArray(rawEntry)
      ? { cut_over: true, ...Object.fromEntries(Object.entries(rawEntry).filter(([k]) => k !== 'tiers')) } : rawEntry;
    return { entry, r: checkRegistration(entry, at), at };
  });
}

const bad = (field: string, why: string): never => {
  throw new BatonError('invalid-params', `${field}: ${why}`);
};

export function checkRegistration(v: unknown, at = 'repository'): Registration {
  if (!v || typeof v !== 'object' || Array.isArray(v)) bad(at, 'must be an object');
  const r = v as Record<string, unknown>;
  const known = new Set(['id', ...REGISTRATION_FIELDS, 'owner_keys']);
  for (const k of Object.keys(r)) if (!known.has(k)) bad(`${at}.${k}`, 'unknown field');
  const str = (k: string, re: RegExp) => (typeof r[k] === 'string' && re.test(r[k] as string) ? (r[k] as string) : bad(`${at}.${k}`, `must match ${re}`));
  const transcript = r.transcript_repos === undefined ? []
    : Array.isArray(r.transcript_repos) && r.transcript_repos.length <= 20 && r.transcript_repos.every((x) => typeof x === 'string' && parseTranscriptRepo(x) !== null)
      ? (r.transcript_repos as string[]) : bad(`${at}.transcript_repos`, 'must be at most 20 repositories, each a GitHub owner/name or <forge>:<web_base>');
  const weight = r.weight === undefined ? 100
    : Number.isInteger(r.weight) && (r.weight as number) >= 0 && (r.weight as number) <= 10_000 ? (r.weight as number) : bad(`${at}.weight`, 'must be an integer from 0 to 10000');
  if (r.cut_over !== undefined && typeof r.cut_over !== 'boolean') bad(`${at}.cut_over`, 'must be true or false');
  // R-BTN-92: the forge, its path's grammar, the remote, the page every link is built from.
  const named = r.forge ?? DEFAULT_FORGE;
  const forge = isForge(named) ? named : bad(`${at}.forge`, `must be one of ${FORGES.join(', ')}`);
  const github = typeof r.github === 'string' && isForgePath(forge, r.github) ? r.github : bad(`${at}.github`, `must be a ${forge} forge path (owner/name${FORGE_SHAPES[forge].depth[1] > 2 ? ', up to four segments' : ''})`);
  const origin = FORGE_SHAPES[forge].defaultOrigin;
  const defaultBase = origin && `${origin}/${github}`;
  const webBase = r.web_base !== undefined ? r.web_base : defaultBase ?? undefined;
  if (!hasPrs(forge) ? webBase != null : typeof webBase !== 'string' || !isWebBase(forge, webBase, github)) {
    bad(`${at}.web_base`, !hasPrs(forge) ? 'a git repository has none' : 'must be https://<host>[:<port>]/<forge path>, with no userinfo, query or fragment');
  }
  const remote = r.remote !== undefined ? r.remote : defaultBase ? `${defaultBase}.git` : undefined;
  // No credential ever reaches SQLite (R-BTN-94): an https remote has no userinfo, an ssh one a user
  // name at most (round 1, 1-A-5, 1-B-2).
  if (typeof remote !== 'string' || remote.length > 500
    || !/^(https:\/\/[A-Za-z0-9.-]+(:\d+)?\/|ssh:\/\/([A-Za-z0-9._-]+@)?[A-Za-z0-9.-]+(:\d+)?\/|[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:)[^\s\\@?#\u0000-\u001f\u007f]+$/.test(remote)) {
    bad(`${at}.remote`, 'must be an https:// URL with no userinfo, an ssh:// URL, or user@host:path — never a credential');
  }
  const syncWorkflow = r.sync_workflow == null ? '' : str('sync_workflow', WORKFLOW_PATH);
  // GitHub Actions workflows and the App serve github.com alone (R-BTN-92): another forge, or a
  // GitHub Enterprise host, has none (round 1, 1-A-0, 1-A-6, 1-B-0).
  const onGithubCom = defaultBase != null && typeof webBase === 'string' && webBase.toLowerCase() === defaultBase.toLowerCase();
  if ((syncWorkflow || r.mirror_workflow != null) && !onGithubCom) bad(`${at}.sync_workflow`, 'workflows are GitHub Actions on github.com only');
  // A mirror workflow posts with the Actions identity; a repository of sync keys has its mirror key
  // instead (round 2, 2-A-0).
  if (r.mirror_workflow != null && !syncWorkflow) bad(`${at}.mirror_workflow`, 'needs the github-actions identity (a sync_workflow); a repository of sync keys uses a mirror key');
  const ci = checkCiIdentity(r.ci_identity, forge, syncWorkflow, `${at}.ci_identity`);
  // A GitLab token's issuer is the repository's own instance (round 1, 1-A-3).
  if (ci?.kind === 'gitlab-ci' && typeof webBase === 'string' && new URL(ci.issuer).origin !== new URL(webBase).origin) bad(`${at}.ci_identity.issuer`, "must be the web_base's GitLab instance");
  // B-91: a seed entry's `owner_keys` (R-BTN-58) ride beside the registration; they are read and
  // checked by `Admin.readSeedOwners`, the parse the administrator's route applies (admin.ts).
  const keys = r.sync_keys === undefined ? []
    : Array.isArray(r.sync_keys) && r.sync_keys.length <= 4 && r.sync_keys.every((k) => k && typeof k === 'object' && typeof (k as Record<string, unknown>).public_key === 'string' && ['sync', 'mirror'].includes((k as Record<string, unknown>).role as string))
      ? (r.sync_keys as Registration['sync_keys']) : bad(`${at}.sync_keys`, 'must be at most 4 {public_key, role: sync|mirror}');
  // A passive git server can rely entirely on a runner grant made after registration (R-BTN-102).
  if (forge !== 'git' && !ci && !keys.some((k) => k.role === 'sync')) bad(at, 'a repository needs a CI identity or a sync key for its sync (R-BTN-93)');
  const branch = str('default_branch', BRANCH);
  const dispatch = r.dispatch === undefined ? (onGithubCom ? { kind: 'github-app' } as const : null)
    : r.dispatch === null ? null : checkRegisteredDispatch(r.dispatch, `${at}.dispatch`, forge, github, webBase, branch);
  return {
    id: str('id', REPOSITORY_ID),
    github,
    forge,
    remote: remote as string,
    web_base: (webBase ?? null) as string | null,
    ci_identity: ci,
    dispatch,
    sync_keys: keys,
    default_branch: branch,
    sync_workflow: syncWorkflow,
    mirror_workflow: r.mirror_workflow == null ? null : str('mirror_workflow', WORKFLOW_PATH),
    mirror_pusher: checkMirrorPusher(r.mirror_pusher, `${at}.mirror_pusher`),
    forge_repo_id: r.forge_repo_id === undefined ? null : checkForgeRepositoryId(r.forge_repo_id, `${at}.forge_repo_id`),
    weight,
    transcript_repos: transcript,
    cut_over: r.cut_over === true,
  };
}

/** R-BTN-93: a repository's CI identity. Absent, a GitHub repository with a sync workflow is
 *  `github-actions` (the shape every registration had before R3-1262); a GitLab one names its
 *  issuer; `null` means sync keys only. */
function checkCiIdentity(v: unknown, forge: Forge, syncWorkflow: string, at: string): CiIdentity | null {
  if (v === undefined) return FORGE_SHAPES[forge].ci === 'github-actions' && syncWorkflow ? { kind: 'github-actions' } : null;
  if (v === null) {
    if (syncWorkflow) bad(at, 'a sync_workflow needs the github-actions identity');
    return null;
  }
  const o = v as Record<string, unknown>;
  if (o && o.kind === 'github-actions' && Object.keys(o).length === 1) {
    if (FORGE_SHAPES[forge].ci !== o.kind || !syncWorkflow) bad(at, 'github-actions needs a github repository and its sync_workflow');
    return { kind: 'github-actions' };
  }
  if (o && o.kind === 'gitlab-ci' && typeof o.issuer === 'string' && (o.mirror === undefined || typeof o.mirror === 'boolean') && Object.keys(o).every((k) => ['kind', 'issuer', 'mirror'].includes(k))) {
    if (FORGE_SHAPES[forge].ci !== o.kind) bad(at, 'gitlab-ci needs a gitlab repository');
    if (syncWorkflow) bad(at, 'sync_workflow is the github-actions identity\'s');
    let u: URL | null = null;
    try {
      u = new URL(o.issuer);
    } catch {
      u = null;
    }
    if (!u || u.protocol !== 'https:' || u.username || u.search || u.hash || u.pathname !== '/' || o.issuer.endsWith('/')) bad(`${at}.issuer`, 'must be https://<gitlab host>');
    return { kind: 'gitlab-ci', issuer: o.issuer, mirror: o.mirror === true };
  }
  return bad(at, "must be {kind: 'github-actions'} or {kind: 'gitlab-ci', issuer, mirror?}");
}

function usesDefaultForgeOrigin(r: Pick<Repository, 'forge' | 'github' | 'web_base'>): boolean {
  const origin = FORGE_SHAPES[r.forge].defaultOrigin;
  return origin !== null && r.web_base?.toLowerCase() === `${origin}/${r.github.toLowerCase()}`;
}

export function forgeCoordinates(r: Pick<Repository, 'forge' | 'github' | 'web_base'>) {
  return { forge: r.forge, path: r.github, webBase: r.web_base };
}

/** R-BTN-107: the unclaimed session's registered home, with no path for plain git. */
export function homeForgePath(r: Pick<Repository, 'forge' | 'github'>): string | null {
  return hasPrs(r.forge) ? r.github.toLowerCase() : null;
}

/** §6.8: the transcript repositories, for a repository that has named none yet. */
export const DEFAULT_TRANSCRIPT_REPOS = ['immediately-run/claude-sessions', 'immediately-run-worker/session-transcripts'];

/** §6.8: one repository's transcript repositories, or the defaults while it names none. */
export function transcriptReposOf(store: Store, repo: string): string[] {
  const raw = store.exec<{ transcript_repos: string }>('SELECT transcript_repos FROM repositories WHERE id = ?', repo).toArray()[0]?.transcript_repos;
  const list = raw ? (JSON.parse(raw) as string[]) : [];
  return list.length ? list : DEFAULT_TRANSCRIPT_REPOS;
}

/** The claims of a verified GitHub Actions OIDC token that bind it (R-BTN-15). */
export interface SyncClaims {
  repository: string;
  ref: string;
  job_workflow_ref: string;
}

type RepoRow = Omit<Repository, 'transcript_repos' | 'ci_identity' | 'former_paths'> & { transcript_repos: string; ci_identity: string | null; former_paths: string | null };
const parse = (r: RepoRow): Repository => ({ ...r, transcript_repos: JSON.parse(r.transcript_repos), ci_identity: r.ci_identity ? JSON.parse(r.ci_identity) : null, former_paths: r.former_paths ? JSON.parse(r.former_paths) : [] });
const REPO_COLUMNS = 'id, github, forge, remote, web_base, ci_identity, default_branch, sync_workflow, mirror_workflow, mirror_pusher, forge_repo_id, weight, transcript_repos, cutover_at, retired_at, former_paths';

export class Registry {
  constructor(private readonly c: { store: Store; now: () => number; ensurePolicy: (repository: string, forge: Forge) => void;
    forgeSecretEntry: (repository: string) => ForgeSecretEntry | undefined;
    humanBreakGlass: () => Promise<ReadonlyMap<string, string>> }) {}

  private rows<T>(q: string, ...p: unknown[]): T[] {
    return this.c.store.exec<T>(q, ...p).toArray();
  }

  /** Register a repository, insert-only: an id or GitHub repository already known is refused
   *  `invalid-params` (retiring and changing one are the administrator's, R3-1240). */
  register(input: unknown, opts: { keysAddedLater?: boolean } = {}): Repository {
    const r = checkRegistration(input);
    const secret = this.c.forgeSecretEntry(r.id);
    if (secret?.forge !== undefined && secret.forge !== r.forge) bad('forge', 'does not match the configured forge secret');
    if (hasPrs(r.forge) && r.forge_repo_id === null && (secret?.webhook !== undefined || secret?.webhook_sources !== undefined)) {
      bad('forge_repo_id', 'is required when registering a repository with webhooks');
    }
    // Keys are added by registerWithKeys or the seed's seedSyncKeys (their fingerprints need
    // WebCrypto, an await); never dropped in silence (round 1, 1-A-7).
    if (r.sync_keys.length && !opts.keysAddedLater) bad('sync_keys', 'are added with registerWithKeys');
    if (this.rows('SELECT 1 FROM repositories WHERE id = ? OR github = ? COLLATE NOCASE', r.id, r.github).length) {
      bad('repository', `${r.id} (${r.github}) is already registered`);
    }
    this.c.store.exec(
      `INSERT INTO repositories (id, github, forge, remote, web_base, ci_identity, dispatch, default_branch, sync_workflow, mirror_workflow, mirror_pusher, forge_repo_id, weight, transcript_repos, cutover_at, insertion_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(insertion_order), 0) + 1 FROM repositories))`,
      r.id, r.github, r.forge, r.remote, r.web_base, r.ci_identity ? JSON.stringify(r.ci_identity) : null,
      r.dispatch ? JSON.stringify(r.dispatch) : null,
      r.default_branch, r.sync_workflow, r.mirror_workflow, r.mirror_pusher, r.forge_repo_id, r.weight, JSON.stringify(r.transcript_repos),
      r.cut_over ? this.c.now() : null);
    this.c.store.exec('INSERT INTO board_head (repository_id, sha) VALUES (?, NULL) ON CONFLICT (repository_id) DO NOTHING', r.id);
    // §12.8 (B-145): version 1 with the repository — the `cooperative` preset on a forge,
    // `plain-git` where the forge is git — in the same transaction.
    this.c.ensurePolicy(r.id, r.forge);
    return this.get(r.id)!;
  }

  /** BATON_REPOSITORIES at start: each entry not yet known is registered; a known one is left
   *  as it is. A malformed value throws, so a broken deploy is seen at once. B-91: an entry's
   *  `owner_keys` (R-BTN-58) are its repository's first owners — read before this runs and
   *  written after it by `Admin.readSeedOwners` / `Admin.seedOwners`. R-BTN-47 (B-173): an
   *  entry naming a retired id is skipped and logged, never a stop, as a revoked owner key is. */
  seed(config: Pick<Config, 'BATON_REPOSITORIES'>): string[] {
    const added: string[] = [];
    for (const { entry, r } of seedEntries(config)) {
      const known = this.rows<{ retired_at: number | null }>('SELECT retired_at FROM repositories WHERE id = ?', r.id)[0];
      if (known) {
        if (known.retired_at != null) {
          logEvent(this.c.store, this.c.now(), 'admin', 'server', { act: 'seed-skipped-retired', repository: r.id }, null, null, r.id);
        }
        continue;
      }
      this.register(entry, { keysAddedLater: true });
      added.push(r.id);
    }
    return added;
  }

  /** R-BTN-93: a sync key for `repository` in `role`. A key serves one repository and holds one
   *  role (R-BTN-57); a human-only key cannot serve as a sync or mirror credential (R-BTN-185).
   *  `adminKeys` are BATON_ADMIN_KEYS' lines. */
  async addSyncKey(repository: string, publicKey: string, role: 'sync' | 'mirror', addedBy: string, adminKeys: string[], beforeInsert?: (fingerprint: string) => void): Promise<string> {
    const key = await this.prepareSyncKey(publicKey, adminKeys);
    this.c.store.transaction(() => {
      beforeInsert?.(key.fingerprint);
      this.insertSyncKey(repository, key, role, addedBy);
    });
    return key.fingerprint;
  }

  revokeSyncKey(repository: string, fingerprint: string): boolean {
    return this.rows('UPDATE sync_keys SET revoked_at = ? WHERE fingerprint = ? AND repository_id = ? AND revoked_at IS NULL RETURNING fingerprint',
      this.c.now(), fingerprint, repository).length > 0;
  }

  /** The awaited half of adding a sync key: its fingerprint, its stored line and the host key checks. */
  private async prepareSyncKey(publicKey: string, adminKeys: string[]): Promise<{ fingerprint: string; line: string }> {
    const key = await parseSshKey(publicKey);
    const admins = await Promise.all(adminKeys.map((k) => parseSshKey(k).then((p) => p.fingerprint, () => null)));
    if (admins.includes(key.fingerprint)) throw new BatonError('conflict', 'an administrator key holds no other role (R-BTN-57)');
    if ((await this.c.humanBreakGlass()).has(key.fingerprint)) {
      throw new BatonError('conflict', 'this key is already in use');
    }
    return { fingerprint: key.fingerprint, line: `${key.type} ${publicKey.trim().split(/\s+/)[1]}` };
  }

  /** The synchronous half: the one-role checks and the insert, in the caller's transaction. */
  private insertSyncKey(repository: string, key: { fingerprint: string; line: string }, role: 'sync' | 'mirror', addedBy: string): void {
    {
      if (!this.rows('SELECT 1 FROM repositories WHERE id = ? AND retired_at IS NULL', repository).length) bad('repository', `${repository} is not registered`);
      if (this.rows('SELECT 1 FROM credentials WHERE id = ? OR public_key = ?', key.fingerprint, key.line).length) {
        throw new BatonError('conflict', 'this key is already a runner, probe or courier key (R-BTN-57: one role per key)');
      }
      if (this.rows('SELECT 1 FROM repository_owners WHERE fingerprint = ? AND removed_at IS NULL', key.fingerprint).length) {
        throw new BatonError('conflict', 'this key is an owner key (R-BTN-57: one role per key)');
      }
      if (this.rows('SELECT 1 FROM human_keys WHERE fingerprint = ? AND revoked_at IS NULL', key.fingerprint).length) {
        throw new BatonError('conflict', 'this key is already in use');
      }
      if (this.rows('SELECT 1 FROM sync_keys WHERE fingerprint = ?', key.fingerprint).length) {
        throw new BatonError('conflict', 'this key is already a sync key: a sync key serves one repository in one role (R-BTN-93)');
      }
      this.c.store.exec('INSERT INTO sync_keys (fingerprint, repository_id, role, public_key, added_by, added_at) VALUES (?, ?, ?, ?, ?, ?)',
        key.fingerprint, repository, role, key.line, addedBy, this.c.now());
    }
  }

  /** Register a repository and add its `sync_keys` (R-BTN-93), for `POST /v1/admin/repositories`. */
  async registerWithKeys(input: unknown, addedBy: string, adminKeys: string[]): Promise<Repository> {
    const r = checkRegistration(input);
    // Every key is read first; then the repository and its keys go in one transaction, so a key
    // that conflicts leaves nothing behind (round 2, 2-A-3).
    const keys = await Promise.all(r.sync_keys.map(async (k) => ({ ...(await this.prepareSyncKey(k.public_key, adminKeys)), role: k.role })));
    return this.c.store.transaction(() => {
      const repo = this.register(input, { keysAddedLater: true });
      for (const k of keys) this.insertSyncKey(r.id, k, k.role, addedBy);
      return repo;
    });
  }

  /** BATON_REPOSITORIES' `sync_keys` at start, beside the administrator's routes: each key not yet known is
   *  added for its repository; one already serving that repository in that role is left; any other
   *  conflict throws, as a malformed seed does. R-BTN-47 (B-173): a retired repository's entry is
   *  skipped with its keys, never a stop. */
  async seedSyncKeys(config: Config, adminKeys: string[]): Promise<void> {
    for (const { r } of seedEntries(config)) {
      if (this.rows('SELECT 1 FROM repositories WHERE id = ? AND retired_at IS NOT NULL', r.id).length) continue;
      for (const k of r.sync_keys) {
        const fp = (await parseSshKey(k.public_key)).fingerprint;
        const known = this.rows<{ repository_id: string; role: string }>('SELECT repository_id, role FROM sync_keys WHERE fingerprint = ?', fp)[0];
        if (known && known.repository_id === r.id && known.role === k.role) continue;
        await this.addSyncKey(r.id, k.public_key, k.role, 'admin:seed', adminKeys);
      }
    }
  }

  /** The repository and role a sync key serves, or null for a key that is no sync key; a revoked
   *  one is null too (R-BTN-93). */
  syncKey(fingerprint: string): { repository: string; role: 'sync' | 'mirror'; public_key: string } | null {
    const k = this.rows<{ repository_id: string; role: 'sync' | 'mirror'; public_key: string }>(
      `SELECT k.repository_id, k.role, k.public_key FROM sync_keys k JOIN repositories r ON r.id = k.repository_id
       WHERE k.fingerprint = ? AND k.revoked_at IS NULL AND r.retired_at IS NULL`, fingerprint)[0];
    return k ? { repository: k.repository_id, role: k.role, public_key: k.public_key } : null;
  }

  get(id: string): Repository | null {
    const r = this.rows<RepoRow>(`SELECT ${REPO_COLUMNS} FROM repositories WHERE id = ?`, id)[0];
    return r ? parse(r) : null;
  }

  /** R-BTN-47 (B-173): the one predicate every rule that counts registered repositories reads —
   *  a repository is live while its row is not retired. `get` answers for administrators' reads
   *  and the retire route; this answers for every rule. */
  live(id: string): Repository | null {
    const r = this.rows<RepoRow>(`SELECT ${REPO_COLUMNS} FROM repositories WHERE id = ? AND retired_at IS NULL`, id)[0];
    return r ? parse(r) : null;
  }

  /** §6.8: the repositories a transcript pointer under one of `repo`'s claims may name — its
   *  own `transcript_repos` (R-BTN-66), or the defaults while it names none. */
  transcriptReposOf(repo: string): string[] {
    return transcriptReposOf(this.c.store, repo);
  }

  /** Every repository not retired, by id. */
  all(): Repository[] {
    return this.rows<RepoRow>(`SELECT ${REPO_COLUMNS} FROM repositories WHERE retired_at IS NULL ORDER BY id`).map(parse);
  }

  /** The one repository a verified GitLab CI token may act for (R-BTN-93): a `gitlab` repository
   *  whose `ci_identity` names the token's issuer and whose forge path is its `project_path`, on
   *  its default branch as a branch (`ref_type`, so a tag of that name is not it), in the role its
   *  audience names — `mirror` only where the identity says the repository has a GitLab mirror. */
  forGitlab(c: { issuer: string; project_path: string; ref: string; ref_type: string; role: 'sync' | 'mirror' }, role: 'sync' | 'mirror'): Repository {
    const row = this.rows<RepoRow>(
      `SELECT ${REPO_COLUMNS} FROM repositories WHERE lower(github) = lower(?) AND forge = ? AND retired_at IS NULL`, c.project_path, forgeForCi('gitlab-ci'))[0];
    const ci = row?.ci_identity ? (JSON.parse(row.ci_identity) as CiIdentity) : null;
    if (!row || ci?.kind !== 'gitlab-ci' || ci.issuer !== c.issuer) throw new BatonError('forbidden', 'the GitLab token is from a project this Baton does not serve');
    if (c.ref_type !== 'branch' || c.ref !== row.default_branch) throw new BatonError('forbidden', `the GitLab token is not from ${row.github}'s default branch`);
    if (c.role !== role || (role === 'mirror' && !ci.mirror)) throw new BatonError('forbidden', `the GitLab token's audience is not this route's role (${role})`);
    return parse(row);
  }

  /** The one repository a verified sync token may act for (R-BTN-15): its `repository` names a
   *  registered, unretired repository, `ref` is that repository's default branch, and
   *  `job_workflow_ref` is its sync workflow (role `sync`) or its mirror workflow (`mirror`)
   *  on that branch. Anything else is `forbidden`. */
  forSync(claims: SyncClaims, role: 'sync' | 'mirror'): Repository {
    return this.bindGithubSync(claims, role).repo;
  }

  bindGithubSync(claims: SyncClaims, role?: 'sync' | 'mirror'): { repo: Repository; role: 'sync' | 'mirror' } {
    const row = this.rows<RepoRow>(
      `SELECT ${REPO_COLUMNS} FROM repositories WHERE lower(github) = lower(?) AND forge = ?
       AND lower(web_base) = ? || '/' || lower(github) AND retired_at IS NULL`, claims.repository, DEFAULT_FORGE, FORGE_SHAPES[DEFAULT_FORGE].defaultOrigin)[0];
    if (!row) throw new BatonError('forbidden', 'the OIDC token is from a repository this Baton does not serve');
    const branch = `refs/heads/${row.default_branch}`;
    const matches = (workflow: string | null) => !!workflow && claims.job_workflow_ref === `${claims.repository}/${workflow}@${branch}`;
    const selected = role ?? (matches(row.sync_workflow) ? 'sync' : 'mirror');
    const workflow = selected === 'sync' ? row.sync_workflow : row.mirror_workflow;
    // GitHub spells the repository its own way; it matched case-insensitively above.
    if (!matches(workflow) || JSON.parse(row.ci_identity ?? 'null')?.kind !== 'github-actions' || claims.ref !== branch) {
      throw new BatonError('forbidden', `the OIDC token is not from this route’s workflow on ${row.github} ${row.default_branch}`);
    }
    return { repo: parse(row), role: selected };
  }
}

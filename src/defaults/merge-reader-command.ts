import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ARRIVAL_TYPE } from '../core/attestations';
import { GIT_BRANCH, GIT_SHA } from '../core/validate';
import { signHeaders, signingKey } from '../client/sign.mjs';
import { clientVersion } from '../client/version.mjs';
import { git, gitText } from './git.mjs';
import { forgeClient, mergeLookup, prRepo } from './forges';
import type { ForgeRegistration } from './forges/types';
import { matchPatterns, prRefs, sameRepo, ticketOwns } from './course-pr';
import { mappedMerges } from './outside-work';
import { readMerges, type MergeCursor } from './merge-reader';
import { type CourseEntry, type CourseSettings } from './repo-source';
import { ticketsMarkdown, type MarkdownSettings } from './tickets-markdown';
import type { CodeRepo } from '../core/codeRepos';

interface ReaderRecord {
  home: ForgeRegistration & { defaultBranch: string };
  codeRepos: CodeRepo[];
  live: string[];
  claim_prs: Record<string, string[]>;
  claim_shas: Record<string, string[]>;
  merge_refs: Record<string, string[]>;
}
interface ReaderConfig {
  url: string;
  arena: string;
  key: string;
  state: string;
  mirrors: Record<string, string>;
}

class BatonReadError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function currentHead(root: string, branch: string) {
  if (!GIT_BRANCH.test(branch)) throw new Error('invalid default branch');
  if (gitText(root, 'rev-parse', '--is-shallow-repository') !== 'false') throw new Error('merge reader needs a full git mirror');
  git(root, ['fetch', '--no-tags', 'origin', `refs/heads/${branch}`]);
  return gitText(root, 'rev-parse', '--verify', 'FETCH_HEAD^{commit}');
}

function treeJson<T>(root: string, at: string, path: string, fallback: T): T {
  const found = gitText(root, 'ls-tree', at, '--', path);
  return found.startsWith('100') ? JSON.parse(git(root, ['show', `${at}:${path}`])) as T : fallback;
}

/** Host-only command. Git reads pinned trees; it never loads a repository's executable source. */
export async function mergeReaderMain(argv: string[]) {
  if (argv.length !== 1) throw new Error('baton repo read-merges CONFIG.json');
  const cfg = JSON.parse(readFileSync(argv[0], 'utf8')) as ReaderConfig;
  const origin = new URL(cfg.url);
  if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))) throw new Error('merge reader requires HTTPS or loopback');
  const key = signingKey(cfg.key);
  const api = `/v1/repositories/${encodeURIComponent(cfg.arena)}`;
  async function request<T>(path: string, value?: unknown): Promise<T> {
    const url = new URL(`${api}/${path}`, origin).href;
    const method = value === undefined ? 'GET' : 'POST';
    const body = value === undefined ? undefined : JSON.stringify(value);
    const res = await fetch(url, { method, body, redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { ...signHeaders({ method, url, body, key }), 'Content-Type': 'application/json', 'Baton-Client': clientVersion() } });
    if (!res.ok) throw new BatonReadError(res.status, `Baton ${path}: HTTP ${res.status} ${await res.text()}`);
    return await res.json() as T;
  }
  const record = await request<ReaderRecord>('merge-facts');
  const mirror = (path: string) => {
    if (!Object.hasOwn(cfg.mirrors, path)) throw new Error(`no reader mirror for ${path}`);
    return cfg.mirrors[path];
  };
  const home = record.home.path;
  const root = mirror(home);
  const at = currentHead(root, record.home.defaultBranch);
  const settings = treeJson<MarkdownSettings & { courses?: CourseEntry[] }>(root, at, '.baton/baton.json', {});
  const dir = settings.items ?? 'tickets';
  const live = new Set(record.live);
  const files = git(root, ['ls-tree', '-rz', '--name-only', at, '--', dir]).split('\0').filter((path) => /\.mdx?$/.test(path));
  const patterns = new Map<string, string[]>();
  const tickets = ticketsMarkdown(files.map((path) => ({ path, text: git(root, ['show', `${at}:${path}`]) })), { ...settings, batonClosure: true }).tickets
    .filter((ticket) => live.has(ticket.id)).map((ticket) => {
      const course = ticket.course_id;
      if (!patterns.has(course)) {
        const defaults = treeJson<CourseSettings>(root, at, `.baton/courses/${course}/course.json`, {});
        const effective = { ...defaults, ...settings.courses?.find(({ id }) => id === course) };
        patterns.set(course, matchPatterns([effective.branch_pattern, effective.previous_branch_pattern].filter((p): p is string => typeof p === 'string')));
      }
      return { ...ticket, patterns: patterns.get(course)!, claimPrs: record.claim_prs[ticket.id] ?? [], claimShas: record.claim_shas[ticket.id] ?? [] };
    });
  const repos = [record.home, ...record.codeRepos.map((entry) => ({ ...entry, webBase: entry.web_base, defaultBranch: undefined }))];
  const clients = new Map(repos.flatMap((r) => {
    const repo = prRepo(r);
    return repo ? [[r.path, forgeClient(repo)] as const] : [];
  }));
  const branches = new Map<string, string>();
  for (const repo of repos) {
    const client = clients.get(repo.path);
    if ('repo_id' in repo) await client!.verifyRepository(repo);
    const branch = client ? await client.defaultBranch() : repo.defaultBranch!;
    if (repo.defaultBranch && repo.defaultBranch !== branch) throw new Error(`${repo.path}: registered default branch differs from the forge`);
    branches.set(repo.path, branch);
  }
  const prLists = new Map<string, ReturnType<ReturnType<typeof forgeClient>['listPrs']>>();
  const listPrs = (path: string) => {
    const client = clients.get(path);
    if (!client) return [];
    if (!prLists.has(path)) prLists.set(path, client.listPrs());
    return prLists.get(path)!;
  };
  mkdirSync(cfg.state, { recursive: true, mode: 0o700 });
  let failed = false;
  for (const repo of repos) {
    try {
      const checkout = mirror(repo.path);
      const base = branches.get(repo.path)!;
      const file = join(cfg.state, `${encodeURIComponent(repo.path)}.json`);
      let cursor: MergeCursor | null = null;
      try { cursor = JSON.parse(readFileSync(file, 'utf8')) as MergeCursor; }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      if (cursor && (!GIT_SHA.test(cursor.sha) || (cursor.rewrittenTo !== undefined && !GIT_SHA.test(cursor.rewrittenTo)))) throw new Error('invalid cursor');
      if (!cursor) await request('merge-facts', { path: repo.path, cursor: null, head: null });
      const forge = prRepo(repo);
      await readMerges({ path: repo.path, home, base, webBase: repo.webBase, tickets, cursor,
        forge: forge ? mergeLookup(forge, {}) : null,
        history: {
          head: () => repo.path === home ? at : currentHead(checkout, base),
          ancestor(before, after) {
            try { git(checkout, ['cat-file', '-e', `${before}^{commit}`]); }
            catch (e) { if ((e as { status?: number }).status === 128) return false; throw e; }
            try { git(checkout, ['merge-base', '--is-ancestor', before, after]); return true; }
            catch (e) { if ((e as { status?: number }).status === 1) return false; throw e; }
          },
          commits: (before, after) => gitText(checkout, 'rev-list', '--first-parent', '--reverse', `${before}..${after}`).split('\n').filter(Boolean),
          subject: (sha) => gitText(checkout, 'show', '-s', '--format=%s', sha),
        },
        save(value) {
          const temp = `${file}.${randomUUID()}.tmp`;
          writeFileSync(temp, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
          renameSync(temp, file);
        },
        async rewrite(cursor, head) { await request('merge-facts', { path: repo.path, cursor, head }); },
        async attest(ticket, ref) {
          const mine = ticket;
          const mergedByLeg = record.merge_refs[ticket.id] ?? [];
          if (mergedByLeg.includes(ref)) return;
          const required = mine.repos ?? [];
          const facts = (await Promise.all(repos.filter((r) => sameRepo(r.path, home) || required.some((name) => sameRepo(r.path, name)))
            .map(async (r) => (await listPrs(r.path)).filter((p) => p.state && !/^baton-ticket\//i.test(p.headRefName)
              && ticketOwns(mine, { number: p.number, head: p.headRefName, repository: r.path, sameRepository: p.sameRepository === true }, mine.patterns, home))
              .map((p) => ({ state: p.state!, repository: r.path, mergeSha: p.mergeSha, base: p.baseRefName, defaultBranch: branches.get(r.path) }))))).flat();
          const { merged, complete } = mappedMerges(facts, [...required, ...prRefs((mine.course?.prs as unknown[] | undefined) ?? [], home).flatMap((p) => p.repository ? [p.repository] : [])], home);
          const partial = !complete || merged.some((p) => p.mergeSha && mergedByLeg.includes(p.mergeSha));
          try {
            await request('attestations', { type: ARRIVAL_TYPE, subject: { ticket: ticket.id, ref }, nonce: randomUUID(),
              value: { kind: 'pr-merged', ref, ...(partial ? { partial: true } : {}) } });
          } catch (e) {
            if (!(e instanceof BatonReadError && e.status === 404) || (await request<ReaderRecord>('merge-facts')).live.includes(ticket.id)) throw e;
            console.error(`${repo.path} ${ref}: ${ticket.id} is no longer live`);
          }
        },
        log: console.error,
      });
    } catch (e) { failed = true; console.error(`${repo.path}: ${(e as Error).message}`); }
  }
  return failed ? 1 : 0;
}

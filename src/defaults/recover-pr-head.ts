import { LegError } from '../runner/legClient.mjs';
import { branchMatches, DEFAULT_BRANCH_PATTERN } from './course-pr';
import { GIT_TIMEOUT_MS } from './git.mjs';
import type { PrOpenAsk } from './pr-verify';
import { retryPush } from './push-failure';
import { bareTicketId, exec, type Exec } from './ticket-state';

const oid = /^[0-9a-f]{40}$/;

/** No PR exists. Preserve only the checkout's committed work on its own ticket branch. */
export async function recoverPrHead(ask: PrOpenAsk & { defaultBranch?: string | null; signal?: AbortSignal }, run: Exec = exec): Promise<void> {
  const { checkout, ticket, signal } = ask;
  const git = (...args: string[]) => run('git', args, checkout, { timeoutMs: GIT_TIMEOUT_MS });
  const branch = git('branch', '--show-current');
  const id = bareTicketId(ticket);
  if (!branch || branch === ask.defaultBranch || !/^[\w.-]+$/.test(id)) return;
  const patterns = ask.branchPatterns?.length ? ask.branchPatterns : [DEFAULT_BRANCH_PATTERN];
  if (!patterns.some((p) => p.includes('{ticket}') && (!p.includes('{repository}') || (ticket.home && /^[\w./-]+$/.test(ticket.home)))
    && branchMatches(p.replaceAll('{ticket}', id).replaceAll('{repository}', ticket.home ?? ''), branch))) return;
  if (!git('remote').split('\n').includes('origin')) return;

  const ref = `refs/heads/${branch}`;
  const head = git('rev-parse', '--verify', `${ref}^{commit}`);
  const refs = new Map(git('ls-remote', '--symref', 'origin', 'HEAD', ref).split('\n').map((line) => {
    const [value, name] = line.split('\t');
    return [name === 'HEAD' && value.startsWith('ref: ') ? 'default' : name, value];
  }));
  const baseRef = refs.get('default')?.slice('ref: '.length);
  const base = refs.get('HEAD');
  const tip = refs.get(ref);
  if (!baseRef?.startsWith('refs/heads/') || baseRef === ref || !base || !oid.test(base) || head === base || head === tip) return;
  if (!oid.test(head) || (tip != null && !oid.test(tip))) return;

  const remoteHeads = [base, ...(tip ? [tip] : [])];
  for (const [i, sha] of remoteHeads.entries()) {
    try { git('cat-file', '-e', `${sha}^{commit}`); }
    catch { git('fetch', '-q', '--no-tags', '--no-write-fetch-head', '--refmap=', 'origin', i === 0 ? baseRef : ref); }
  }
  if (!git('rev-list', '--max-count=1', head, '--not', ...remoteHeads)) return;
  try {
    await retryPush(() => git('push', '--no-follow-tags', 'origin', `${head}:${ref}`), signal);
  } catch (e) {
    if (e instanceof LegError && e.type === 'error.transient') {
      // The runner records the last line (bounded): put the full SHA before the free-text reason.
      throw new LegError(e.type, `${head} on ${branch}: ${e.message}`);
    }
    throw e;
  }
}

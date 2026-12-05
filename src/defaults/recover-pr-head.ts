import { GIT_TIMEOUT_MS } from './git.mjs';
import { retryPush } from './push-failure';
import { exec } from './ticket-state';

const oid = /^[0-9a-f]{40}$/;

/** Push the already selected ticket head, but only if origin lacks its work. */
export async function recoverPrHead(checkout: string, ref: string, head: string, checkOrigin: () => void, signal?: AbortSignal, configuredBase?: string): Promise<'preserved' | 'already' | undefined> {
  const git = (...args: string[]) => exec('git', args, checkout, { timeoutMs: GIT_TIMEOUT_MS });
  const refs = new Map(git('ls-remote', '--symref', 'origin', 'HEAD', ref, ...(configuredBase ? [configuredBase] : [])).split('\n').map((line) => {
    const [value, name] = line.split('\t');
    return [name === 'HEAD' && value.startsWith('ref: ') ? 'default' : name, value];
  }));
  const remoteDefault = refs.get('default')?.slice('ref: '.length);
  // Protect the symbolic default even when the arena tests a different base.
  if (!remoteDefault?.startsWith('refs/heads/') || remoteDefault === ref) return;
  const baseRef = configuredBase ?? remoteDefault;
  const base = configuredBase ? refs.get(configuredBase) : refs.get('HEAD');
  const tip = refs.get(ref);
  if (baseRef === ref || !base || !oid.test(base) || head === base) return;
  if (!oid.test(head) || (tip != null && !oid.test(tip))) return;

  const remoteHeads = [base, ...(tip ? [tip] : [])];
  for (const [i, sha] of remoteHeads.entries()) {
    try { git('cat-file', '-e', `${sha}^{commit}`); }
    catch { git('fetch', '-q', '--no-tags', '--no-write-fetch-head', '--refmap=', 'origin', i === 0 ? baseRef : ref); }
  }
  if (!git('rev-list', '--max-count=1', head, '--not', base)) return;
  if (tip && !git('rev-list', '--max-count=1', head, '--not', ...remoteHeads)) return 'already';
  await retryPush(() => {
    checkOrigin();
    git('push', '--no-follow-tags', 'origin', `${head}:${ref}`);
  }, signal);
  return 'preserved';
}

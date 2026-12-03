import { setTimeout as wait } from 'node:timers/promises';
import { LegError } from '../runner/legClient.mjs';

// Match the reason, not the ref names or the surrounding diagnostic (free text, §12.3).
const SERVER_ERRORS = [
  /^fatal error in commit_refs_rules$/i, // GitHub, B-443's implement (2026-12-01).
  /^internal (?:server )?error$/i, // Forge receive-pack status, or `remote:` diagnostic.
  /^(?:HTTP(?:\/\d+(?:\.\d+)?)? )?5\d\d(?: [\w -]+)?$/i, // HTTP status reason.
  /\bThe requested URL returned error: 5\d\d\b/i, // Git's curl error (HTTP push).
];

const serverError = (reason: string): boolean => SERVER_ERRORS.some((p) => p.test(reason));

export function pushFailure(error: unknown): unknown {
  const stderr = String((error as { stderr?: string } | null)?.stderr ?? '');
  let transient: string | undefined;
  for (const raw of stderr.split('\n')) {
    const line = raw.trim();
    const rejected = /\[(remote )?rejected\]/.exec(line);
    const reason = rejected ? /\(([^()]*)\)$/.exec(line)?.[1] : line.replace(/^remote:\s*/i, '');
    if ((!rejected || rejected[1]) && reason && serverError(reason)) {
      transient ??= reason;
    } else if (rejected || /Permission denied|Authentication failed|returned error: 40[13]\b/i.test(line)) {
      return new LegError('error.blocked', `git push refused: ${line}`);
    }
  }
  return transient ? new LegError('error.transient', `git push failed: ${transient}`) : error;
}

const RETRY_MS = [250, 1000];

/** Retry just the push, not the work that produced the commit. Unknown transport failures
 * keep their existing handling; only the named server failures get these in-leg attempts. */
export async function retryPush(push: () => void, signal?: AbortSignal): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    try { push(); return; }
    catch (e) {
      const failure = pushFailure(e);
      const delay = RETRY_MS[attempt];
      if (!(failure instanceof LegError) || failure.type !== 'error.transient' || delay == null) throw failure;
      await wait(delay, undefined, { signal });
    }
  }
}

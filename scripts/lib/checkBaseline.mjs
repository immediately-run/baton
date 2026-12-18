import { readFileSync } from 'node:fs';
import { git, gitText } from '../../src/defaults/git.mjs';

const MAIN = 'refs/heads/main';
const ORIGIN_MAIN = 'refs/remotes/origin/main';

function localMergeBase(root) {
  const shallow = gitText(root, 'rev-parse', '--is-shallow-repository') === 'true';
  let base;
  try { base = gitText(root, 'merge-base', 'HEAD', ORIGIN_MAIN); }
  catch (e) {
    if (shallow && e.status === 1) return undefined;
    throw e;
  }
  if (!shallow) return base;

  // Hidden parents of the base or its ancestors cannot yield a better base.
  // A cut on any other path from either tip can hide one, even if merge-base succeeded.
  const shallowPath = gitText(root, 'rev-parse', '--path-format=absolute', '--git-path', 'shallow');
  const cuts = new Set(readFileSync(shallowPath, 'utf8').trim().split('\n'));
  const aboveBase = gitText(root, 'rev-list', 'HEAD', ORIGIN_MAIN, `^${base}`, '--');
  return aboveBase.split('\n').some((sha) => cuts.has(sha)) ? undefined : base;
}

function firstParent(root) {
  // A shallow boundary hides HEAD^, but not the parent IDs in the commit header.
  const header = gitText(root, 'cat-file', 'commit', 'HEAD').split('\n\n', 1)[0];
  return /^parent ([a-f0-9]{40})$/m.exec(header)?.[1];
}

/** Resolve the tree against which a repository check measures new entries.
 * With pushParentFallback, all CI pushes use an event SHA or first parent, or return
 * undefined if neither commit is available. PR and local behavior is unchanged. */
export function checkBaseline(root, env = process.env, { pushParentFallback = false } = {}) {
  const fetch = (...args) => git(root, ['fetch', '--no-tags', 'origin', ...args], { timeoutMs: 120_000 });
  const hasCommit = (ref) => {
    try { gitText(root, 'cat-file', '-e', `${ref}^{commit}`); return true; }
    catch { return false; }
  };
  const pull = env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'pull_request';
  const push = env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'push';
  if (pull || (push && (pushParentFallback || env.GITHUB_REF === MAIN))) {
    const event = env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')) : {};
    const sha = pull ? event?.pull_request?.base?.sha : event?.before;
    const base = typeof sha === 'string' && /^[a-f0-9]{40}$/.test(sha) && !/^0+$/.test(sha) ? sha : undefined;
    if (push && pushParentFallback) {
      const available = (candidate) => {
        if (!candidate) return undefined;
        if (hasCommit(candidate)) return candidate;
        try { fetch('--depth=1', candidate); }
        catch { return undefined; }
        return hasCommit(candidate) ? candidate : undefined;
      };
      if (available(base)) return base;
      const parent = firstParent(root);
      return parent === base ? undefined : available(parent);
    }
    if (!base) throw new Error(pull ? 'Missing pull request base SHA' : 'main push event has no valid previous commit');
    if (!hasCommit(base)) fetch('--depth=1', base);
    return base;
  }

  const local = hasCommit(ORIGIN_MAIN) ? localMergeBase(root) : undefined;
  if (local) return local;
  if (gitText(root, 'rev-parse', '--is-shallow-repository') === 'true') {
    // Deepen the configured refs first: in a single-branch clone they may track
    // the topic, whose missing history a fetch of main alone cannot supply.
    fetch('--unshallow');
  }
  if (!hasCommit(ORIGIN_MAIN)) fetch(`${MAIN}:${ORIGIN_MAIN}`);
  const base = localMergeBase(root);
  if (!base) throw new Error('Insufficient Git history to resolve the merge base of HEAD and origin/main');
  return base;
}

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

/** Resolve the tree against which a repository check measures new entries. */
export function checkBaseline(root, env = process.env) {
  const fetch = (...args) => git(root, ['fetch', '--no-tags', 'origin', ...args], { timeoutMs: 120_000 });
  const hasCommit = (ref) => {
    try { gitText(root, 'cat-file', '-e', `${ref}^{commit}`); return true; }
    catch { return false; }
  };
  const pull = env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'pull_request';
  const mainPush = env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'push' && env.GITHUB_REF === MAIN;
  if (pull || mainPush) {
    const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    const base = pull ? event.pull_request?.base?.sha : event.before;
    if (typeof base !== 'string' || !/^[a-f0-9]{40}$/.test(base) || /^0+$/.test(base)) {
      throw new Error(pull ? 'Missing pull request base SHA' : 'main push event has no valid previous commit');
    }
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

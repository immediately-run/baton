import { readFileSync } from 'node:fs';
import { git, gitText } from '../../src/defaults/git.mjs';

const MAIN = 'refs/heads/main';
const ORIGIN_MAIN = 'refs/remotes/origin/main';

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

  const mergeBase = () => gitText(root, 'merge-base', 'HEAD', ORIGIN_MAIN);
  if (gitText(root, 'rev-parse', '--is-shallow-repository') === 'true') {
    if (hasCommit(ORIGIN_MAIN)) {
      try { return mergeBase(); }
      catch (e) { if (e.status !== 1) throw e; } // 1 means no common ancestor in the available history.
    }
    // Deepen the configured refs first: in a single-branch clone they may track
    // the topic, whose missing history a fetch of main alone cannot supply.
    fetch('--unshallow');
  }
  if (!hasCommit(ORIGIN_MAIN)) fetch(`${MAIN}:${ORIGIN_MAIN}`);
  return mergeBase();
}

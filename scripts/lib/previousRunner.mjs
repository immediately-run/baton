import { execFileSync, spawnSync } from 'node:child_process';

const localGit = { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' };

/** Use only local history. Read raw parents so a shallow merge cannot look like a root. */
export function previousRunner(root) {
  const git = (...args) => {
    const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', env: localGit });
    if (r.error) throw r.error;
    return r.status === 0 ? r.stdout.trim() : null;
  };
  const head = git('rev-parse', '--verify', 'HEAD^{commit}');
  if (!head) return { reason: 'HEAD is not a reachable commit' };
  const parents = git('cat-file', 'commit', head)?.split('\n\n', 1)[0].match(/^parent (\w+)$/gm) ?? [];
  if (parents.length > 1) {
    const commit = git('rev-parse', '--verify', 'HEAD^1^{commit}');
    return commit ? { commit } : { reason: 'the merge commit first parent is not reachable' };
  }
  const commit = git('merge-base', 'HEAD', 'refs/remotes/origin/main');
  return commit && commit !== head ? { commit } : { reason: 'no earlier merge base with origin/main is reachable' };
}

export function extractHistory(root, commit, dest, paths) {
  const archive = execFileSync('git', ['-C', root, 'archive', commit, '--', ...paths], { env: localGit, maxBuffer: 64 * 1024 * 1024 });
  execFileSync('tar', ['-xf', '-', '-C', dest], { input: archive });
}

import { execFileSync } from 'node:child_process';
import { git, gitText } from '../../src/defaults/git.mjs';
import { bundleInputs, fetchedDefault } from './standardSourceHistory.mjs';

const branch = 'bundles/refresh';
const ref = `refs/heads/${branch}`;
const title = 'Refresh generated standard course bundles';

function github(root) {
  const gh = (...args) => execFileSync('gh', args, { cwd: root, encoding: 'utf8', timeout: 60_000 }).trim();
  const origin = gitText(root, 'config', '--get', 'remote.origin.url');
  const { url, nameWithOwner } = JSON.parse(gh('repo', 'view', origin, '--json', 'url,nameWithOwner'));
  const host = new URL(url).host;
  const owner = nameWithOwner.split('/')[0];
  return {
    open(base) {
      const pulls = JSON.parse(gh('pr', 'list', '--repo', `${host}/${nameWithOwner}`, '--head', branch, '--base', base,
        '--state', 'open', '--json', 'number,url,headRepositoryOwner,isCrossRepository'));
      return pulls.find((pr) => !pr.isCrossRepository && pr.headRepositoryOwner?.login.toLowerCase() === owner.toLowerCase());
    },
    save(base, body, open) {
      if (open) {
        gh('api', '--hostname', host, '--method', 'PATCH', `repos/${nameWithOwner}/pulls/${open.number}`,
          '--raw-field', `title=${title}`, '--raw-field', `body=${body}`);
        return open.url;
      }
      return gh('pr', 'create', '--repo', `${host}/${nameWithOwner}`, '--base', base, '--head', branch, '--title', title, '--body', body);
    },
    commitLink(sha, base) {
      const pulls = JSON.parse(gh('api', '--hostname', host, `repos/${nameWithOwner}/commits/${sha}/pulls`));
      return pulls.find((pr) => pr.merged_at && pr.base?.ref === base && pr.base.repo?.full_name === nameWithOwner)?.html_url ?? `${url}/commit/${sha}`;
    },
  };
}

export async function refreshBundles(root, builds) {
  const shallow = gitText(root, 'rev-parse', '--is-shallow-repository') === 'true';
  const { branch: base, ref: defaultRef } = fetchedDefault(root, { unshallow: shallow });
  if (base === branch) throw new Error('Refresh branch cannot be the default branch');
  const tip = gitText(root, 'rev-parse', defaultRef);
  const files = await builds.generate(tip);
  const { checkout } = builds;

  // Stage exactly the writer's outputs in the detached worktree's index. No glob staging,
  // following checked-in symlinks, clean filters, or modifications to the operator's checkout.
  for (const [path, file] of files) {
    if (file) {
      const blob = git(checkout, ['hash-object', '-w', '--stdin'], { input: file.bytes }).trim();
      git(checkout, ['update-index', '--add', '--cacheinfo', '100644', blob, path]);
    } else git(checkout, ['update-index', '--force-remove', '--', path]);
  }
  const tree = gitText(checkout, 'write-tree');
  if (tree === gitText(root, 'rev-parse', `${tip}^{tree}`)) {
    console.log('Standard course bundles already match the default branch.');
    return;
  }

  const lastRefresh = gitText(root, 'log', '--first-parent', '-1', '--format=%H', tip, '--', ...files.keys());
  const commits = gitText(root, 'log', '--first-parent', '--reverse', '--format=%H',
    lastRefresh ? `${lastRefresh}..${tip}` : tip, '--', ...bundleInputs);
  const commit = gitText(root, 'commit-tree', tree, '-p', tip, '-m', title);
  const { default: cli } = await import('../baton-cli.mjs');
  let diff = '';
  await cli.initMain(['--check', '--diff', tip, commit], { root, log: (text) => { diff = text; } });
  const forge = github(root);
  const links = commits ? commits.split('\n').map((sha) =>
    `- [${sha.slice(0, 12)}](${forge.commitLink(sha, base)})`) : ['- None.'];
  const body = [
    `Regenerated from \`${tip}\`, the fetched tip of \`${base}\`. Only generated course files change.`,
    'These bundles are control paths. The owner reviews and lands this PR. Runner behavior changes when this refresh lands, not when the source PRs land.',
    `### Stub-input commits since the last bundle refresh\n\n${links.join('\n')}`,
    cli.courseDiffBlock(diff),
  ].join('\n\n');

  const open = forge.open(base);
  const previous = gitText(root, 'ls-remote', '--refs', 'origin', ref).split('\t')[0];
  // The push's PR event captures the body as it was when the push arrived.
  const url = open && forge.save(base, body, open);
  git(root, ['push', `--force-with-lease=${ref}:${previous}`, 'origin', `${commit}:${ref}`], { timeoutMs: 120_000 });
  console.log(url || forge.save(base, body));
}

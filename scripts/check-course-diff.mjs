// S-BTN-447: CI computes the block itself; the PR description is only evidence to compare.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export async function checkCourseDiff(root, baseRef, headRef, body, cli) {
  const base = cli.courseDiffCommit(root, baseRef);
  const head = cli.courseDiffCommit(root, headRef);
  if (!cli.changesBaton(root, base, head)) return;
  let diff = '';
  await cli.initMain(['--check', '--diff', base, head], { root, log: (text) => { diff = text; } });
  const expected = cli.courseDiffBlock(diff);
  const lines = (body ?? '').replace(/\r\n/g, '\n').split('\n');
  const block = expected.split('\n');
  const headings = [];
  let fence;
  for (const [i, line] of lines.entries()) {
    if (fence) {
      if (new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`).test(line)) fence = undefined;
    } else {
      fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (line === block[0]) headings.push(i);
    }
  }
  if (headings.length !== 1 || !block.every((line, i) => line === lines[headings[0] + i])) {
    throw new Error(`This PR changes .baton/. Update the description, then push a commit for a fresh PR event; rerunning the old check reuses the old description. Include this exact block:\n\n${expected}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]) &&
  process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_EVENT_NAME === 'pull_request') {
  try {
    const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    if (!event.pull_request) throw new Error('missing pull_request in the Actions event');
    const { default: cli } = await import('./baton-cli.mjs');
    // Actions already checks out the synthetic merge (depth 2), with the target as its first parent.
    await checkCourseDiff(resolve(import.meta.dirname, '..'), 'HEAD^1', 'HEAD', event.pull_request.body, cli);
  } catch (error) {
    console.error(`check-course-diff: ${error.message}`);
    process.exitCode = 1;
  }
}

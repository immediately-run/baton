#!/usr/bin/env node
import { request as httpRequest } from 'node:http';
import { existsSync } from 'node:fs';

// Only the commands this course and its scripted agent use. Never falls through to real gh.
const [group, command, target, ...flags] = process.argv.slice(2);
const option = (flag) => {
  const args = process.argv.slice(2);
  const index = args.indexOf(flag);
  return index < 0 ? undefined : args[index + 1];
};
const sibling = process.env.TEST_SIBLING_REPO;
const useSibling = sibling && process.argv.slice(2).some((arg) => arg.startsWith(`repos/${sibling}/`) || arg === `repos/${sibling}` || arg.startsWith(`https://github.com/${sibling}/`) || arg.startsWith(`id=${sibling}:`));
const origin = useSibling ? process.env.TEST_SIBLING_URL : process.env.TEST_FORGE_URL;
const repo = useSibling ? sibling : process.env.TEST_FORGE_REPO;
const pr = new RegExp(`^https://github\\.com/${repo}/pull/(\\d+)$`).exec(target)?.[1];
const root = `/repos/${repo}`;
async function request(path, method = 'GET', body) {
  // Each fake gh invocation makes one loopback request. Don't initialize Fetch/Undici in every child.
  const { status, text } = await new Promise((resolve, reject) => {
    const req = httpRequest(`${origin}${root}${path}`, { method, agent: false }, (res) => {
      res.setEncoding('utf8');
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
  const json = JSON.parse(text);
  if (status < 200 || status >= 300) throw new Error(`HTTP ${status}: ${json.message ?? path}`);
  return json;
}
try {
  const unreadableWhen = useSibling ? process.env.TEST_SIBLING_UNREADABLE_WHEN : process.env.TEST_HOME_UNREADABLE_WHEN;
  if (process.env.TEST_FORGE_UNREADABLE || (unreadableWhen && existsSync(unreadableWhen))) throw new Error('fixture forge unavailable');
  if (group === 'api') {
    const args = process.argv.slice(2);
    const fields = args.flatMap((arg, i) => arg === '-f' ? [args[i + 1].split(/=(.*)/s, 2)] : []);
    if (args.includes('graphql')) {
      const { query, id } = Object.fromEntries(fields);
      let data;
      if (/^query \{ repository\(owner: "[^"/]+", name: "[^"/]+"\) \{ pullRequest\(number: 7\) \{ viewerCanUpdate \} \} \}$/.test(query)) {
        data = { repository: { pullRequest: { viewerCanUpdate: true } } };
      } else if (query?.includes('@skip(if: true)') && query.includes('pullRequestId: ""') && id === undefined) {
        data = { __typename: 'Mutation' };
      }
      else if (query?.includes('markPullRequestReadyForReview') && id === `${repo}:7`) {
        await request('/pulls/7/ready', 'POST');
        data = { markPullRequestReadyForReview: { pullRequest: { id, isDraft: false } } };
      } else throw new Error('unexpected fixture GraphQL document');
      console.log('HTTP/2.0 200 OK\nContent-Type: application/json\n\n' + JSON.stringify({ data }));
      process.exit(0);
    }
    const endpoint = args.find((arg) => arg.startsWith(`repos/${repo}`));
    if (!endpoint) throw new Error('wrong fixture repository');
    console.log(JSON.stringify(await request(endpoint.slice(root.length - 1), option('-X'), fields.length ? Object.fromEntries(fields) : undefined)));
  } else if (group === 'pr' && command === 'merge' && pr) {
    await request(`/pulls/${pr}/merge`, 'PUT', { sha: option('--match-head-commit') });
  } else {
    throw new Error(`unsupported fake gh: ${process.argv.slice(2).join(' ')}`);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

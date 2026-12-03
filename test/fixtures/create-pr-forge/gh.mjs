#!/usr/bin/env node
// Only the commands this course and its scripted agent use. Never falls through to real gh.
const [group, command, target, ...flags] = process.argv.slice(2);
const option = (flag) => {
  const args = process.argv.slice(2);
  const index = args.indexOf(flag);
  return index < 0 ? undefined : args[index + 1];
};
const sibling = process.env.TEST_SIBLING_REPO;
const useSibling = sibling && process.argv.slice(2).some((arg) => arg.startsWith(`repos/${sibling}/`) || arg === `repos/${sibling}` || arg.startsWith(`https://github.com/${sibling}/`));
const origin = useSibling ? process.env.TEST_SIBLING_URL : process.env.TEST_FORGE_URL;
const repo = useSibling ? sibling : process.env.TEST_FORGE_REPO;
const pr = new RegExp(`^https://github\\.com/${repo}/pull/(\\d+)$`).exec(target)?.[1];
const root = `/repos/${repo}`;
async function request(path, method = 'GET', body) {
  const res = await fetch(`${origin}${root}${path}`, { method, body: JSON.stringify(body) });
  const json = await res.json();
  if (!res.ok) throw new Error(json.message ?? `forge answered ${res.status} for ${path}`);
  return json;
}
try {
  if (process.env.TEST_FORGE_UNREADABLE) throw new Error('fixture forge unavailable');
  if (group === 'api') {
    const args = process.argv.slice(2);
    const endpoint = args.find((arg) => arg.startsWith(`repos/${repo}`));
    if (!endpoint) throw new Error('wrong fixture repository');
    const body = option('-f')?.slice('body='.length);
    console.log(JSON.stringify(await request(endpoint.slice(root.length - 1), option('-X'), body == null ? undefined : { body })));
  } else if (group === 'pr' && command === 'merge' && pr) {
    await request(`/pulls/${pr}/merge`, 'PUT');
  } else if (group === 'pr' && command === 'ready' && pr) {
    await request(`/pulls/${pr}/ready`, 'POST');
  } else {
    throw new Error(`unsupported fake gh: ${process.argv.slice(2).join(' ')}`);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

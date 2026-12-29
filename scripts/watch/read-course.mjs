// S-BTN-289. Run only on the trusted reader side of the pipe. This process
// does not open the observation journal or publish a review. The private
// monitor never imports this module or receives a Baton credential.
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { DEFAULT_URL } from '../../src/client/config.mjs';
import { send } from '../../src/client/send.mjs';
import { check, project, scopeKey } from './signals.mjs';

const maxBody = 8 * 1024 * 1024;
const minute = 60000;

// Only this deployment is bound here. Ignore BATON_URL and any supplied
// origin, path, headers or query. Validate scope before opening a key.
function route(scope) {
  scopeKey(scope);
  check(scope.tenant === 'baton' && scope.instance === 'production' &&
    DEFAULT_URL === 'https://baton.immediately.run');
  return `/v1/repositories/${scope.repository}/courses/${scope.course}`;
}

async function bounded(response) {
  if (response.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') ||
      Number(response.headers.get('content-length')) > maxBody) {
    await response.body?.cancel();
    throw new Error('No current course response');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    check(size <= maxBody);
    chunks.push(chunk);
  }
  // Keep the generic client's response decoding. Nothing from the original
  // headers (including client notices) is forwarded or logged.
  return new Response(Buffer.concat(chunks));
}

function retryDelay(value, now) {
  if (!value) return 0;
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isNaN(delay) ? 0 : Math.max(0, delay);
}

export async function readCourse(scope, keyFile, { request = fetch, clock = Date.now, signal } = {}) {
  const path = route(scope);
  let delay = 0, status, attempted = false;
  try {
    check(typeof keyFile === 'string' && keyFile.startsWith('/'));
    const { json } = await send(DEFAULT_URL, { method: 'GET', path }, keyFile, async (url, init) => {
      check(url === DEFAULT_URL + path && init.method === 'GET' && init.redirect === 'error');
      attempted = true;
      const response = await request(url, {
        // Inspect the status without following an Access or other redirect.
        ...init, redirect: 'manual', cache: 'no-store', credentials: 'omit',
        signal: signal ? AbortSignal.any([signal, init.signal]) : init.signal,
      });
      status = response.status;
      if (status === 429 || status === 503) delay = retryDelay(response.headers.get('retry-after'), clock());
      return bounded(response);
    });
    const age = clock() - json.server_time;
    check(age >= 0 && age < 3 * minute && !json.summary && json.metrics &&
      (json.repository === undefined || json.repository === scope.repository) &&
      (json.arena === undefined || json.arena === scope.repository));
    const sample = project(scope, { tenant: 'baton', instance: 'production', repository: scope.repository, body: json });
    return { sample };
  } catch {
    // No HTTP body, URL, exception text or credential material reaches either
    // output. Stop on access refusal, redirects and permanent request errors.
    const stop = !attempted || (status >= 300 && status < 500 && ![408, 429].includes(status)) || delay > 86400000;
    return { sample: { scope, unavailable: true }, stop, delay };
  }
}

// Wait after each completed write. No overlapping reads or catch-up burst.
// The consumer also checks age and order at receipt.
export async function collect(read, write, { follow, signal, wait = sleep, random = Math.random }) {
  let failures = 0;
  while (!signal.aborted) {
    const { sample, stop, delay = 0 } = await read();
    if (signal.aborted) break;
    await write(sample);
    if (!follow || stop) return !sample.unavailable;
    failures = sample.unavailable ? Math.min(failures + 1, 4) : 0;
    const backoff = Math.min(15, 2 ** failures) * minute;
    await wait(Math.max(delay, backoff) + Math.floor(random() * 5000), undefined, { signal });
  }
  return true;
}

async function main([file, mode, ...rest]) {
  check(!rest.length && (mode === undefined || mode === '--follow'));
  const scope = JSON.parse(readFileSync(file, 'utf8'));
  const keyFile = process.env.BATON_WATCH_KEY_FILE;
  const controller = new AbortController();
  const { signal } = controller;
  for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => controller.abort());
  process.stdout.on('error', () => { process.exitCode = 1; controller.abort(); });
  try {
    const ok = await collect(() => readCourse(scope, keyFile, { signal }), async sample => {
      if (!process.stdout.write(JSON.stringify(sample) + '\n')) await once(process.stdout, 'drain', { signal });
    }, { follow: mode === '--follow', signal });
    if (!ok) process.exitCode = 1;
  } catch (e) {
    if (!signal.aborted) throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(() => {
    console.error('read-course: check the production scope and dedicated reader configuration');
    process.exitCode = 1;
  });
}

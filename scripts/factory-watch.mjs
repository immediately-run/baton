// S-BTN-289. Run each role with its own filesystem permissions. No network,
// commands, runner state, model, or ability to act on an observation.
import { readFileSync, statfsSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { brief } from './watch/brief.mjs';
import { baseline, journal, publisher, recall, reviewHistory } from './watch/journal.mjs';
import { check, project, scopeKey } from './watch/signals.mjs';

export function sampleHost(path, time, read = readFileSync, stat = statfsSync) {
  let memoryAvailable = null, diskAvailable = null;
  try {
    const info = read('/proc/meminfo', 'utf8');
    const total = Number(/^MemTotal:\s+(\d+) kB$/m.exec(info)?.[1]);
    const available = Number(/^MemAvailable:\s+(\d+) kB$/m.exec(info)?.[1]);
    if (total > 0 && available >= 0 && available <= total) memoryAvailable = 100 * available / total;
  } catch { /* No Linux memory sample. */ }
  try {
    const { blocks, bavail } = stat(path);
    if (blocks > 0 && bavail >= 0 && bavail <= blocks) diskAvailable = 100 * bavail / blocks;
  } catch { /* No filesystem sample. */ }
  return { time, memoryAvailable, diskAvailable };
}

async function input(limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    check(size <= limit);
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// A private pipe from one approved reader. Require complete, bounded JSON
// lines. Neither a parse error nor a partial final line is an observation.
export async function ingest(stream, state, clock = Date.now) {
  let pending = Buffer.alloc(0);
  for await (const chunk of stream) {
    let start = 0;
    while (start < chunk.length) {
      const end = chunk.indexOf(10, start);
      const part = chunk.subarray(start, end === -1 ? chunk.length : end);
      check(pending.length + part.length <= 16384);
      pending = Buffer.concat([pending, part]);
      if (end === -1) break;
      const packet = JSON.parse(pending.toString('utf8'));
      if (packet.unavailable === true) state.unavailable(packet, clock());
      else state.observe('course', packet, clock(), { streaming: true });
      pending = Buffer.alloc(0);
      start = end + 1;
    }
  }
  check(!pending.length);
}

const print = data => console.log(JSON.stringify(data));
async function main([command, settings, path, extra, ...rest]) {
  process.umask(0o077);
  const scope = JSON.parse(readFileSync(settings, 'utf8'));
  scopeKey(scope);
  check(!rest.length);
  if (command === 'project') {
    check(!path);
    return print(project(scope, await input(8 * 1024 * 1024)));
  }
  check(path && ['observe', 'ingest', 'watch', 'status', 'brief', 'record', 'withdraw', 'history', 'capture', 'baseline'].includes(command));
  check(!extra || ['status', 'brief', 'watch', 'withdraw'].includes(command));
  const body = ['observe', 'record', 'capture'].includes(command) ? await input(16384) : null;
  const readOnly = ['brief', 'status', 'baseline', 'history'].includes(command);
  const db = new DatabaseSync(path, { readOnly });
  db.exec('PRAGMA busy_timeout = 1000');
  try {
    if (command === 'capture') return baseline(db, scope).capture(body, Date.now());
    if (command === 'baseline') return print(baseline(db, scope, true).report());
    if (command === 'record') return publisher(db, scope).record(body, Date.now());
    if (command === 'withdraw') return publisher(db, scope).withdraw(extra, Date.now());
    if (command === 'history') return print(reviewHistory(db, scope));
    const state = journal(db, scope, readOnly);
    if (command === 'ingest') {
      await ingest(process.stdin, state);
      return;
    }
    if (command === 'observe') return state.observe('course', body, Date.now());

    const report = now => {
      let knowledge;
      try {
        let lookup;
        if (extra) {
          try {
            knowledge = new DatabaseSync(extra, { readOnly: true });
            lookup = recall(knowledge, scope);
          } catch { /* Unavailable knowledge cannot suppress current facts. */ }
        }
        return state.digest(now, lookup);
      } finally { knowledge?.close(); }
    };
    if (command === 'brief') return console.log(brief(report(Date.now())));
    if (command === 'status') return print(report(Date.now()));

    // Emit transitions, including stale data and withdrawals. Do not copy
    // private precedent text to the monitor's output stream.
    let last;
    function poll() {
      const now = Date.now();
      // A quick service restart may fall within the last observation interval.
      const lastHost = state.digest(now).feeds.host.last;
      if (!lastHost || now - lastHost.time >= 10000) state.observe('host', sampleHost(dirname(path), now), now);
      const { feeds, alerts } = report(now);
      const change = {
        course: feeds.course.status, host: feeds.host.status,
        alerts: alerts.map(({ signal, status, occurrence, precedents }) =>
          ({ signal, status, occurrence, knowledge: precedents?.state, cases: precedents?.cases.map(c => c.id) })),
      };
      const key = JSON.stringify(change);
      if (key !== last) print({ scope, at: now, ...change });
      last = key;
    }
    poll();
    await new Promise(resolve => {
      const timer = setInterval(() => {
        try { poll(); } catch { last = undefined; print({ event: 'sample-unavailable' }); }
      }, 15000);
      for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { clearInterval(timer); resolve(); });
    });
  } finally { db.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(() => {
    // Parse errors may contain private input.
    console.error('factory-watch: check the command, enrollment, journal access and sample freshness');
    process.exitCode = 1;
  });
}

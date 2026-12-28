// S-BTN-289. Optional, isolated advisory process for a single repository.
// Run on a private loopback network, separate from runner sandboxes. This
// process has no Baton client, repository checkout or privileged operations.
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { manualRefusal } from './lib/recoveryRefusal.mjs';
import { analyst as createAnalyst, status } from './lib/recoveryAnalyst.mjs';
import { casebook } from './lib/recoveryCases.mjs';

export { status };

async function localModel(model, messages) {
  const res = await fetch('http://127.0.0.1:11434/v1/chat/completions', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages, temperature: 0, max_tokens: 400, response_format: { type: 'json_object' } }),
  });
  if (!res.ok) throw new Error('inference unavailable');
  let raw = '';
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    raw += decoder.decode(chunk, { stream: true });
    if (raw.length > 32_768) throw new Error('inference response too large');
  }
  const reply = JSON.parse(raw + decoder.decode());
  return JSON.parse(reply.choices[0].message.content);
}

export function analyst(db, config, infer = localModel, clock = Date.now) {
  return createAnalyst(db, config, infer, clock);
}

export function observerServer(diagnose) {
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    if (req.method !== 'POST' || req.url !== '/diagnose' || req.headers.origin ||
        req.headers['content-type'] !== 'application/json') return res.writeHead(403).end();
    try {
      let raw = '';
      for await (const chunk of req.setEncoding('utf8')) {
        raw += chunk;
        if (raw.length > 65_536) return res.writeHead(413).end();
      }
      let failure;
      const result = await diagnose(JSON.parse(raw), (reason, amount) => { failure = manualRefusal(reason, amount); });
      if (failure) return res.writeHead(failure.status, failure.headers).end();
      if (result?.capabilities) return res.writeHead(204, { 'Baton-Recovery-Signals': '1' }).end();
      if (result?.recorded) return res.writeHead(204).end();
      if (!result) return res.writeHead(422).end();
      res.end(JSON.stringify(result));
    } catch {
      res.writeHead(503).end();
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  const [, , settings, journal, mode, argument] = process.argv;
  if (!settings || !journal || (mode && !['--status', '--record-review', '--withdraw', '--history'].includes(mode)) ||
      Boolean(argument) !== (mode === '--record-review' || mode === '--withdraw')) {
    throw new Error('usage: node scripts/recovery-observer.mjs settings.json journal.sqlite [--status | --history | --record-review file.json | --withdraw id]');
  }
  const config = JSON.parse(readFileSync(settings, 'utf8'));
  const db = new DatabaseSync(journal, { readOnly: mode === '--status' });
  if (mode && mode !== '--status') {
    const book = casebook(db, config.repository);
    if (mode === '--record-review') book.record(JSON.parse(readFileSync(argument, 'utf8')), Date.now());
    if (mode === '--withdraw') book.withdraw(argument, Date.now());
    if (mode === '--history') console.log(JSON.stringify(book.history()));
    db.close();
  } else if (mode === '--status') {
    console.log(JSON.stringify(status(db, config.repository)));
    db.close();
  } else {
    observerServer(analyst(db, config)).listen(8799, '127.0.0.1');
    let stale = false;
    setInterval(() => {
      const observation = status(db, config.repository);
      if (stale !== observation.stale) {
        stale = observation.stale;
        console.warn(JSON.stringify({ event: stale ? 'recovery-feed-stale' : 'recovery-feed-resumed', ...observation }));
      }
    }, 60_000).unref();
  }
}

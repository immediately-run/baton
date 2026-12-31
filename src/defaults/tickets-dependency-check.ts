import { readFileSync } from 'node:fs';
import { send } from '../client/send.mjs';
import { checkDependencyProposal } from '../core/validate';
import { DEPENDENCY_CHECK_PATH, DEPENDENCY_CHECK_PROTOCOL } from '../shared/dependencyCheckProtocol';
import { batonTarget } from './sequences';
import { checkKey } from './tickets-baton';
import type { TicketsIo } from './tickets';

const usage = 'baton tickets dependency-check FILE [-i KEY] [--url URL] [--offline]';

export async function ticketsDependencyCheck(argv: string[], io: TicketsIo): Promise<number> {
  const log = io.log ?? ((line: string) => process.stdout.write(`${line}\n`));
  if (argv.length === 1 && argv[0] === '--help') { log(usage); return 0; }
  let file: string | undefined;
  let { identity, offline, url } = io;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--offline') offline = true;
    else if (arg === '-i' || arg === '--url') {
      const value = argv[++i];
      if (!value || value.startsWith('-')) throw new Error(usage);
      if (arg === '-i') identity = value;
      else url = value;
    } else if (!file && !arg.startsWith('-')) file = arg;
    else throw new Error(usage);
  }
  if (!file) throw new Error(usage);
  if (offline) throw new Error('dependency check unavailable offline; no publication decision was made');
  const body = checkDependencyProposal(JSON.parse(readFileSync(file, 'utf8')));
  const target = batonTarget(io.root ?? process.cwd(), { identity, url });
  if (!target.keyFile) throw new Error('dependency check unavailable: supply an arena owner or administrator key with -i');
  checkKey(target.keyFile);
  const response = await send(target.url, { method: 'POST', path: DEPENDENCY_CHECK_PATH, body }, target.keyFile, io.fetchImpl).catch(() => {
    throw new Error('dependency check unavailable: Baton did not answer');
  });
  const result = response.json as { protocol?: unknown; status?: unknown } | null;
  if (response.status !== 200 || result?.protocol !== DEPENDENCY_CHECK_PROTOCOL) {
    throw new Error(`dependency check unavailable (HTTP ${response.status}); check server support and key access`);
  }
  switch (result.status) {
    case 'clear': log(JSON.stringify(result)); return 0;
    case 'blocked': case 'split-required': case 'stale-head': log(JSON.stringify(result)); return 1;
    case 'unavailable': log(JSON.stringify(result)); return 2;
    default: throw new Error('dependency check unavailable: invalid response');
  }
}

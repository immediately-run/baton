#!/usr/bin/env node
// check-ticket-moves.mjs — ticket files never move (B-557; Dibber: "Ticket files never move, so
// code can link to them"). Baton records a ticket's completion at its end station and the file
// stays where it is; `tickets/archive/` holds only the tickets closed before that, and nothing
// moves into it. On 2026-12-12 a supervising session still moved 52 closed tickets there by hand,
// and the links to their old paths broke (`docs/interventions.mdx`, 2026-12-13).
//
// Against a base, this fails for:
//   - a ticket file the base holds that is renamed or deleted (a withdrawal is a status a ticket
//     keeps, written with `dibber`, never a removal);
//   - any ticket file added under `tickets/archive/`.
// A ticket the base does not hold yet is the change's own: renumbering it before it lands is fine.
//
//   node scripts/check-ticket-moves.mjs [BASE]
//
// BASE defaults to the first parent of a merge commit at HEAD (CI's pull-request checkout, and a
// merge pushed to main), else the merge-base with origin/main, else HEAD's parent. The working
// tree is compared, so an uncommitted `git mv` is caught locally. With no base it can read, it
// says so and passes.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TICKET = /^tickets\/(archive\/)?[A-Za-z][A-Za-z0-9]*-[0-9][A-Za-z0-9]*\.mdx?$/;
const ARCHIVED = /^tickets\/archive\//;

const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const rev = (cwd, ref) => {
  const r = git(cwd, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
  return r.status === 0 ? r.stdout.trim() : null;
};

/** The commit to compare against, and why it was chosen; `null` when none can be read. */
export function defaultBase(cwd = process.cwd()) {
  const head = rev(cwd, 'HEAD');
  if (!head) return null;
  const parents = git(cwd, 'rev-list', '--parents', '-n', '1', 'HEAD').stdout.trim().split(' ').slice(1);
  if (parents.length > 1 && rev(cwd, parents[0])) return { base: parents[0], why: 'the merge commit’s first parent' };
  const main = rev(cwd, 'origin/main');
  if (main) {
    const mb = git(cwd, 'merge-base', main, head);
    const base = mb.status === 0 ? mb.stdout.trim() : null;
    if (base && base !== head) return { base, why: 'the merge-base with origin/main' };
  }
  if (parents.length && rev(cwd, parents[0])) return { base: parents[0], why: 'HEAD’s parent' };
  return null;
}

/** Every way the change from `base` to the working tree moves, removes or archives a ticket. */
export function ticketMoves(base, cwd = process.cwd()) {
  const diff = git(cwd, 'diff', '--name-status', '-M', base, '--', 'tickets');
  if (diff.status !== 0) throw new Error(`could not diff against ${base.slice(0, 9)}: ${diff.stderr.trim()}`);
  const found = [];
  for (const line of diff.stdout.split('\n').filter(Boolean)) {
    const [status, from, to] = line.split('\t');
    if (status.startsWith('R') && (TICKET.test(from) || TICKET.test(to))) found.push(`${from} → ${to}: moved`);
    else if (status === 'D' && TICKET.test(from)) found.push(`${from}: deleted`);
    else if (status === 'A' && TICKET.test(from) && ARCHIVED.test(from)) found.push(`${from}: added to tickets/archive/`);
  }
  const untracked = git(cwd, 'ls-files', '--others', '--exclude-standard', '--', 'tickets/archive').stdout;
  for (const f of untracked.split('\n').filter((f) => TICKET.test(f))) found.push(`${f}: added to tickets/archive/`);
  return found;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const given = process.argv[2];
  const chosen = given ? { base: rev(process.cwd(), given), why: `the given base ${given}` } : defaultBase();
  if (!chosen?.base) {
    console.log(`check-ticket-moves: no base to compare against${given ? ` (${given} is not a commit here)` : ''}; nothing checked`);
    process.exit(0);
  }
  const found = ticketMoves(chosen.base);
  if (found.length) {
    console.error(`check-ticket-moves: against ${chosen.why} (${chosen.base.slice(0, 9)}), ticket files moved:`);
    for (const f of found) console.error(`  ✗ ${f}`);
    console.error('A ticket file never moves (B-557): Baton records completion, and the file stays where it is with its');
    console.error('status. Withdraw a ticket with dibber; never git mv it into tickets/archive/ or delete it.');
    process.exit(1);
  }
  console.log(`check-ticket-moves OK — no ticket file moved, deleted or archived against ${chosen.why} (${chosen.base.slice(0, 9)})`);
}

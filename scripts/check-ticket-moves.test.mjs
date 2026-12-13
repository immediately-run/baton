// check-ticket-moves (B-557: ticket files never move). Each case builds a real repository.
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultBase, ticketMoves } from './check-ticket-moves.mjs';

const repo = () => {
  const dir = mkdtempSync(join(tmpdir(), 'ticket-moves-'));
  const g = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim();
  g('init', '-q', '-b', 'main');
  mkdirSync(join(dir, 'tickets', 'archive'), { recursive: true });
  writeFileSync(join(dir, 'tickets', 'B-1.mdx'), '---\nid: B-1\nstatus: available\n---\n');
  writeFileSync(join(dir, 'tickets', 'archive', 'B-0.mdx'), '---\nid: B-0\nstatus: done\n---\n');
  writeFileSync(join(dir, 'tickets', 'home.mdx'), 'home\n');
  g('add', '-A');
  g('commit', '-qm', 'base');
  return { dir, g, base: g('rev-parse', 'HEAD') };
};

describe('ticketMoves', () => {
  it('passes a ticket closed in place, a new ticket and an edit outside the ticket files', () => {
    const { dir, base } = repo();
    writeFileSync(join(dir, 'tickets', 'B-1.mdx'), '---\nid: B-1\nstatus: done\n---\n');
    writeFileSync(join(dir, 'tickets', 'B-2.mdx'), '---\nid: B-2\nstatus: available\n---\n');
    rmSync(join(dir, 'tickets', 'home.mdx'));
    expect(ticketMoves(base, dir)).toEqual([]);
  });

  it('fails a ticket moved into tickets/archive/, committed or not', () => {
    const { dir, g, base } = repo();
    g('mv', 'tickets/B-1.mdx', 'tickets/archive/B-1.mdx');
    expect(ticketMoves(base, dir)).toEqual(['tickets/B-1.mdx → tickets/archive/B-1.mdx: moved']);
    g('commit', '-qm', 'archive B-1');
    expect(ticketMoves(base, dir)).toEqual(['tickets/B-1.mdx → tickets/archive/B-1.mdx: moved']);
  });

  it('fails a ticket moved out of tickets/archive/ as well', () => {
    const { dir, g, base } = repo();
    g('mv', 'tickets/archive/B-0.mdx', 'tickets/B-0.mdx');
    expect(ticketMoves(base, dir)).toEqual(['tickets/archive/B-0.mdx → tickets/B-0.mdx: moved']);
  });

  it('fails a deleted ticket, and a ticket added under tickets/archive/, tracked or not', () => {
    const { dir, g, base } = repo();
    rmSync(join(dir, 'tickets', 'B-1.mdx'));
    writeFileSync(join(dir, 'tickets', 'archive', 'B-9.mdx'), '---\nid: B-9\nstatus: done\n---\n');
    expect(ticketMoves(base, dir).sort()).toEqual(['tickets/B-1.mdx: deleted', 'tickets/archive/B-9.mdx: added to tickets/archive/']);
    g('add', '-A');
    expect(ticketMoves(base, dir).sort()).toEqual(['tickets/B-1.mdx: deleted', 'tickets/archive/B-9.mdx: added to tickets/archive/']);
  });

  it('passes renumbering a ticket the base does not hold yet', () => {
    const { dir, g, base } = repo();
    writeFileSync(join(dir, 'tickets', 'B-2.mdx'), '---\nid: B-2\nstatus: available\n---\n');
    g('add', '-A');
    g('commit', '-qm', 'file B-2');
    g('mv', 'tickets/B-2.mdx', 'tickets/B-3.mdx');
    expect(ticketMoves(base, dir)).toEqual([]);
  });
});

describe('defaultBase', () => {
  it('takes a merge commit’s first parent, as CI’s pull-request checkout is one', () => {
    const { dir, g, base } = repo();
    g('checkout', '-qb', 'topic');
    g('mv', 'tickets/B-1.mdx', 'tickets/archive/B-1.mdx');
    g('commit', '-qm', 'archive B-1');
    g('checkout', '-q', 'main');
    g('merge', '-q', '--no-ff', '-m', 'merge topic', 'topic');
    expect(defaultBase(dir)).toEqual({ base, why: 'the merge commit’s first parent' });
    expect(ticketMoves(base, dir)).toEqual(['tickets/B-1.mdx → tickets/archive/B-1.mdx: moved']);
  });

  it('takes HEAD’s parent for a plain commit with no origin/main, and nothing in an empty repository', () => {
    const { dir, g, base } = repo();
    writeFileSync(join(dir, 'x.txt'), 'x\n');
    g('add', '-A');
    g('commit', '-qm', 'x');
    expect(defaultBase(dir)).toEqual({ base, why: 'HEAD’s parent' });
    const empty = mkdtempSync(join(tmpdir(), 'ticket-moves-empty-'));
    execFileSync('git', ['-C', empty, 'init', '-q']);
    expect(defaultBase(empty)).toBeNull();
  });
});

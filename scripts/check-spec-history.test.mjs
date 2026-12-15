import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { specHistoryWarning } from './check-spec.mjs';
import { pendingBaseRef } from './spec-ledger.mjs';

describe('spec history advice', () => {
  const part = 'spec/BATON_SPEC/01-example.md';
  const history = 'spec/BATON_SPEC_HISTORY.md';
  let root;
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'pipe' });
  const write = (path, text) => writeFileSync(join(root, path), text);

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'spec-history-'));
    git('init', '-q');
    mkdirSync(join(root, 'spec/BATON_SPEC'), { recursive: true });
    write(part, 'Old rule.\n');
    write(history, '# History\nOld amendment.\n');
    git('add', 'spec');
    git('commit', '-qm', 'base');
    git('branch', 'baseline');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('ignores a diff outside the split spec', () => {
    write('spec/other.md', 'A different page.\n');
    expect(specHistoryWarning(root, 'baseline')).toBeNull();
  });

  it('warns for a committed spec diff even when the history diff only deletes a line', () => {
    write(part, 'New rule.\n');
    write(history, '# History\n');
    git('commit', '-qam', 'change');
    expect(specHistoryWarning(root, 'baseline')).toMatch(/add no history line/);
  });

  it('does not count a history line deleted only on the diverged default branch', () => {
    git('switch', '-qc', 'topic');
    git('switch', '-q', 'baseline');
    write(history, '# History\n');
    git('commit', '-qam', 'remove old history');
    git('update-ref', 'refs/remotes/origin/main', 'baseline');
    git('switch', '-q', 'topic');
    write(part, 'New rule.\n');
    git('commit', '-qam', 'change spec only');
    expect(specHistoryWarning(root, pendingBaseRef(root, {}))).toMatch(/add no history line/);
  });

  it('can compare against a previous main tip without known ancestry', () => {
    git('switch', '-q', '--orphan', 'main-push');
    mkdirSync(join(root, 'spec/BATON_SPEC'), { recursive: true });
    write(part, 'New rule.\n');
    write(history, '# History\nOld amendment.\n');
    git('add', 'spec');
    git('commit', '-qm', 'main push');
    expect(specHistoryWarning(root, 'baseline')).toMatch(/add no history line/);
  });

  it('accepts a history addition in the working tree', () => {
    write(part, 'New rule.\n');
    expect(specHistoryWarning(root, 'baseline')).toMatch(/add no history line/);
    write(history, '# History\nOld amendment.\nNew amendment.\n');
    expect(specHistoryWarning(root, 'baseline')).toBeNull();
  });

  it('accepts a per-ticket history page, untracked or committed', () => {
    write(part, 'New rule.\n');
    mkdirSync(join(root, 'spec/history'));
    write('spec/history/B-1.md', '# New amendment\n');
    expect(specHistoryWarning(root, 'baseline')).toBeNull();
    git('add', 'spec');
    git('commit', '-qm', 'amendment');
    expect(specHistoryWarning(root, 'baseline')).toBeNull();
  });
});

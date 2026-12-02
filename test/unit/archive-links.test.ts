import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { archiveLinkEdits } from '../../src/defaults/archive-links';

// B-460: preserve the link planner's checks independently of the retired archive writer.
describe('archive link planning', () => {
  const move = { from: 'tickets/nested/B-1.mdx', to: 'tickets/archive/nested/B-1.mdx' };
  const sibling = 'tickets/nested/B-2.mdx';
  const evidence = 'spec/evidence.md';
  const header = '---\nid: B-1\nstatus: orchestrator\n---\n';
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'baton-archive-links-'));
    for (const dir of ['tickets/nested', 'tickets/archive/nested', 'spec']) mkdirSync(join(root, dir), { recursive: true });
    for (const path of [move.from, sibling, evidence]) writeFileSync(join(root, path), 'fixture');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('rebases links in both directions and preserves spelling outside the destinations', () => {
    const untouched = '[section](#delivery) [external](https://example.test/) `[code](./B-2.mdx)`\n\n```md\n[fenced](./B-2.mdx)\n```';
    const moved = archiveLinkEdits(root, move, { path: move.from, text: `${header}[work](../../spec/evidence.md#work "Proof") [sibling](./B-2.mdx) [old directory](./)\n\n<a title="Proof" href = '../../spec/evidence.md?view=full#work'>Work</a>\n\nInline <a href="./B-2.mdx ">sibling</a> and <a href={destination}>dynamic</a>.\n\n${untouched}` });
    const inbound = archiveLinkEdits(root, move, { path: sibling, text: '[delivery][d] [[other|./B-1.mdx#delivery]]\n\n<a href=" ./B-1.mdx#delivery ">Delivery</a>\n\n[d]: ./B-1.mdx#delivery\n' });
    expect(moved.rewritten).toBe(`[work](../../../spec/evidence.md#work "Proof") [sibling](../../nested/B-2.mdx) [old directory](../../nested/)\n\n<a title="Proof" href = '../../../spec/evidence.md?view=full#work'>Work</a>\n\nInline <a href="../../nested/B-2.mdx ">sibling</a> and <a href={destination}>dynamic</a>.\n\n${untouched}`);
    expect(inbound.rewritten).toBe('[delivery][d] [[other|../archive/nested/B-1.mdx#delivery]]\n\n<a href=" ../archive/nested/B-1.mdx#delivery ">Delivery</a>\n\n[d]: ../archive/nested/B-1.mdx#delivery\n');
    renameSync(join(root, move.from), join(root, move.to));
    const staged = new Set([move.to, 'tickets/nested', sibling, evidence]);
    expect(() => moved.check(staged)).not.toThrow();
    expect(() => inbound.check(staged)).not.toThrow();
    expect(() => moved.check(new Set([move.to, sibling, evidence]))).toThrow('previous target will not exist in the archive commit');
    rmSync(join(root, evidence));
    expect(() => moved.check(staged)).toThrow('previous target will not exist after the move');
  });

  it('refuses ambiguous destination spellings and paths crossing symlinks', () => {
    for (const text of ['[delivery](./B&#45;1.mdx)', '<a href=" ./B&#45;1.mdx ">Delivery</a>']) {
      expect(() => archiveLinkEdits(root, move, { path: sibling, text })).toThrow('destination spelling cannot be located exactly');
    }
    symlinkSync('spec', join(root, 'alias'));
    expect(() => archiveLinkEdits(root, move, { path: move.from, text: '[work](../../alias/../spec/evidence.md)' })).toThrow('target traverses a symlink');
  });
});

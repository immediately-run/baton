import { createProcessor } from '@mdx-js/mdx';
import { lstatSync } from 'node:fs';
import { join, posix } from 'node:path';
import { frontmatterBlock } from '../../scripts/lib/stripFrontmatter.mjs';
import { LegError } from '../runner/legClient.mjs';

const processors = { md: createProcessor({ format: 'md' }), mdx: createProcessor({ format: 'mdx' }) };
type Position = { start: { offset?: number }; end: { offset?: number } };
type Node = { type: string; url?: string; value?: string; children?: Node[]; name?: string | null; position?: Position;
  attributes?: { type: string; name?: string; value?: unknown; position?: Position }[] };
type Destination = { url: string; start: number | undefined };

/** Read links, definitions, wiki-link text and literal MDX anchor attributes. Keep source
 * offsets so only destinations change, never the label, title or surrounding Markdown. */
function* destinations(node: Node, text: string): Generator<Destination> {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (node.url && start != null && end != null && (node.type === 'link' || node.type === 'definition')) {
    const labelEnd = node.children?.at(-1)?.position?.end.offset ?? start + 1;
    const tail = text.slice(node.type === 'link' ? labelEnd : start, end);
    const opening = (node.type === 'link' ? /^\]\(\s*(<?)/ : /^\[(?:\\.|[^\]\\])+\]:\s*(<?)/).exec(tail);
    const offset = opening?.[0].length ?? 0;
    const after = tail.slice(offset + node.url.length);
    const exact = opening && tail.startsWith(node.url, offset) && (opening[1] ? after.startsWith('>') : /^(?:[\s)]|$)/.test(after));
    yield { url: node.url, start: exact ? (node.type === 'link' ? labelEnd : start) + offset : undefined };
  }
  if ((node.type === 'mdxJsxTextElement' || node.type === 'mdxJsxFlowElement') && node.name === 'a') {
    for (const attr of node.attributes ?? []) {
      if (attr.type !== 'mdxJsxAttribute' || attr.name !== 'href' || typeof attr.value !== 'string') continue;
      const start = attr.position?.start.offset;
      const end = attr.position?.end.offset;
      const source = start != null && end != null ? text.slice(start, end) : '';
      const opening = /^href\s*=\s*(["'])/.exec(source);
      const exact = opening && source.slice(opening[0].length) === attr.value + opening[1];
      // URL parsing strips leading and trailing ASCII controls and spaces, but the edit
      // must leave that padding in the source attribute.
      let first = 0;
      let last = attr.value.length;
      while (first < last && attr.value.charCodeAt(first) <= 0x20) first++;
      while (last > first && attr.value.charCodeAt(last - 1) <= 0x20) last--;
      yield { url: attr.value.slice(first, last), start: exact && start != null ? start + opening[0].length + first : undefined };
    }
  }
  if (node.type === 'text' && start != null && end != null) {
    const wiki = /\[\[([^\[\]]+)\]\]/g;
    const raw = [...text.slice(start, end).matchAll(wiki)];
    const parsed = [...(node.value ?? '').matchAll(wiki)];
    const exact = raw.length === parsed.length && raw.every((match, i) => match[0] === parsed[i][0]);
    for (const [i, [, inner]] of parsed.entries()) {
      const pathOffset = inner.indexOf('|') + 1;
      const path = inner.slice(pathOffset);
      yield { url: path.trim(), start: exact ? start + raw[i].index + 2 + pathOffset + path.length - path.trimStart().length : undefined };
    }
  }
  for (const child of node.children ?? []) yield* destinations(child, text);
}

/** Probe one component at a time: normalizing `link/../file` first would hide a symlink.
 * Never stat outside the worktree or inside its Git metadata. */
function regularTarget(root: string, path: string, refuse: (why: string) => never): boolean {
  const parts: string[] = [];
  const segments = path.split('/');
  for (const [i, part] of segments.entries()) {
    if (part === '..') {
      if (!parts.length) refuse('target leaves the worktree');
      parts.pop();
    } else if (part && part !== '.') {
      if (part.toLowerCase() === '.git' || /[\\\0]/.test(part)) refuse('unsafe target path');
      parts.push(part);
      const stat = lstatSync(join(root, ...parts), { throwIfNoEntry: false });
      if (stat?.isSymbolicLink()) refuse('target traverses a symlink');
      if (!stat || (i < segments.length - 1 && !stat.isDirectory())) return false;
    }
  }
  return true;
}

export function archiveLinkEdits(root: string, move: { from: string; to: string }, file: { path: string; text: string }) {
  const { from, to } = move;
  const { path, text } = file;
  const moved = path === from;
  const oldDir = posix.dirname(path);
  const newDir = posix.dirname(moved ? to : path);
  const body = text.slice(frontmatterBlock(text).length);
  let tree: Node;
  try {
    tree = (/\.mdx$/i.test(path) ? processors.mdx : processors.md).parse(body);
  } catch (e) {
    throw new LegError('error.spec', `${path}: cannot check archive links: ${(e as Error).message}`);
  }
  const edits: { start: number; old: string; url: string }[] = [];
  const checks: ((staged: ReadonlySet<string>) => void)[] = [];
  for (const { url, start } of destinations(tree, body)) {
    if (!url || /^(?:[a-z][a-z0-9+.-]*:|[#/?])/i.test(url)) continue;
    const raw = url.split(/[?#]/, 1)[0];
    const refuse = (why: string): never => { throw new LegError('error.spec', `${path}: cannot rewrite archive link ${url}: ${why}`); };
    let decoded: string;
    try { decoded = decodeURIComponent(raw); } catch { if (!moved) continue; return refuse('invalid URL encoding'); }
    const oldTarget = posix.normalize(`${oldDir}/${decoded}`).replace(/\/$/, '');
    if (!moved && oldTarget !== from) continue;
    if (decoded.startsWith('/') || oldTarget === '..' || oldTarget.startsWith('../')) refuse('target leaves the worktree');
    const existed = regularTarget(root, `${oldDir}/${decoded}`, refuse);
    const target = oldTarget === from ? to : oldTarget;
    const rebased = posix.relative(newDir, target) || '.';
    const encoded = rebased.split('/').map((part) => encodeURIComponent(part)
      .replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join('/');
    const replacement = encoded + (decoded.endsWith('/') ? '/' : '');
    checks.push((staged) => {
      const exists = regularTarget(root, `${newDir}/${rebased}${decoded.endsWith('/') ? '/' : ''}`, refuse);
      if (existed && !exists) refuse('previous target will not exist after the move');
      if (existed && target !== '.' && !staged.has(target)) refuse('previous target will not exist in the archive commit');
    });
    if (replacement !== raw) {
      if (start == null) return refuse('destination spelling cannot be located exactly');
      edits.push({ start, old: raw, url: replacement });
    }
  }
  let rewritten = body;
  for (const { start, old, url } of edits.sort((a, b) => b.start - a.start)) {
    rewritten = rewritten.slice(0, start) + url + rewritten.slice(start + old.length);
  }
  return { body, rewritten, check: (staged: ReadonlySet<string>) => { for (const check of checks) check(staged); } };
}

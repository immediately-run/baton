// B-116 / S-BTN-433: the Markdown source's explicit Git answer, not the legacy scalar verdict.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PostedAttestation } from '../core/board';
import { validate, PATTERN_STEPS_MAX } from '../shared/schema.mjs';
import { stdSchema } from '../shared/std.mjs';
import { git, gitBuffer, gitText } from './git.mjs';
import { parseFrontmatter } from './tickets-markdown';

const TYPE = 'std:decision@1';
export const GIT_ANSWER_PREFIX = 'git:';

/** Limit blob reads to candidates at the posted snapshot, even for a large Markdown store. */
export function gitAnswerPaths(root: string, at: string, items: string): Set<string> {
  try {
    const names = git(root, ['grep', '-l', '-z', '--full-name', '-e', '^answer:', at, '--', `:(literal)${items}`]);
    return new Set(names.split('\0').filter(Boolean).map((name) => name.slice(at.length + 1)));
  } catch (error) {
    if ((error as { status?: number }).status === 1) return new Set(); // no matches
    throw error;
  }
}

function parseGitAnswer(raw: unknown) {
  if (typeof raw !== 'string' || !raw.startsWith(GIT_ANSWER_PREFIX)) return null;
  if (Buffer.byteLength(raw) > 4096) throw new Error('answer exceeds 4 KiB');
  const value: unknown = JSON.parse(raw.slice(GIT_ANSWER_PREFIX.length));
  const [fault] = validate(value, TYPE, stdSchema, { steps: PATTERN_STEPS_MAX });
  if (fault) throw new Error(`answer ${fault.path || '/'}: ${fault.message}`);
  return value as { id: string; leg: string; option: string; reached: string; ref?: string };
}

function answerLine(blob: string) {
  const lines = /^---\r?\n([\s\S]*?)\r?\n---/.exec(blob)?.[1].split('\n') ?? [];
  const index = lines.findIndex((line) => line.startsWith('answer:'));
  if (index < 0 || lines.findLastIndex((line) => line.startsWith('answer:')) !== index) throw new Error('expected exactly one answer field');
  return { line: index + 2, text: lines[index] };
}

const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;
function checkDocument(ref: string | undefined, read: (path: string) => Buffer) {
  if (ref == null) return;
  const match = /^([a-zA-Z0-9._/-]+)#sha256:([a-f0-9]{64})$/.exec(ref);
  if (!match || match[1].split('/').some((part) => !part || part === '.' || part === '..' || part.toLowerCase() === '.git')) {
    throw new Error('output-invalid: answer ref must name a repository-relative document path and SHA-256 digest');
  }
  const [, path, digest] = match;
  const bytes = read(path);
  if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error('output-invalid: answer document digest differs');
}

function gitDocument(root: string, at: string | null, path: string): Buffer {
  const literal = `:(literal)${path}`;
  const entry = at == null ? gitText(root, 'ls-files', '--stage', '--', literal) : gitText(root, 'ls-tree', at, '--', literal);
  if (!(at == null ? /^100(?:644|755) [0-9a-f]{40} 0\t[^\n]+$/ : /^100(?:644|755) blob /).test(entry)) {
    throw new Error(`output-invalid: answer document is not a regular file ${at == null ? 'in the index' : 'at the answer commit'}`);
  }
  return gitBuffer(root, ['cat-file', 'blob', `${at ?? ''}:${path}`], { maxBuffer: MAX_DOCUMENT_BYTES });
}

/** Read the document at the answer commit, not whatever is now in the checkout. */
export function gitAnswer(root: string, at: string, ticket: string, file: string, blob: string, raw: unknown): PostedAttestation | null {
  const value = parseGitAnswer(raw);
  if (!value) return null;
  const { line } = answerLine(blob);
  const ref = gitText(root, 'blame', '--porcelain', '-L', `${line},${line}`, at, '--', file).split(' ')[0];
  if (!/^[0-9a-f]{40}$/.test(ref)) throw new Error('answer was not found in Git history');
  checkDocument(value.ref, (path) => gitDocument(root, ref, path));
  return { type: TYPE, ticket, ref, value };
}

/** Preflight a proposed answer. An unchanged answer still refers to its original commit. */
export function checkGitAnswer(root: string, ticket: string, file: string, raw: unknown, staged: boolean): void {
  const isDraft = typeof raw === 'string' && raw.startsWith(GIT_ANSWER_PREFIX);
  if (!staged && !isDraft) return;
  const readBlob = (rev: string) => git(root, ['cat-file', 'blob', `${rev}:${file}`], { stdio: ['ignore', 'pipe', 'ignore'] });
  let proposed: string;
  try {
    proposed = staged ? readBlob('') : readFileSync(join(root, file), 'utf8');
  } catch (error) {
    if (staged && !isDraft) return;
    throw error;
  }
  const fm = parseFrontmatter(proposed);
  if (isDraft && fm?.answer !== raw) throw new Error('ticket answer differs from the proposed version');
  const value = parseGitAnswer(fm?.answer);
  if (!value) return;
  if (fm?.id !== ticket) throw new Error('ticket id differs from the proposed version');
  const line = answerLine(proposed).text;
  let committed: string | undefined;
  try { committed = readBlob('HEAD'); } catch { /* a new ticket */ }
  if (committed && parseFrontmatter(committed)?.answer === fm.answer && answerLine(committed).text === line) {
    gitAnswer(root, 'HEAD', ticket, file, committed, fm.answer);
    return;
  }
  checkDocument(value.ref, (path) => {
    if (staged) return gitDocument(root, null, path);
    let target = root;
    const parts = path.split('/');
    for (const [i, part] of parts.entries()) {
      target = join(target, part);
      const stat = lstatSync(target, { throwIfNoEntry: false });
      if (i < parts.length - 1 ? !stat?.isDirectory() : !stat?.isFile() || stat.size > MAX_DOCUMENT_BYTES) {
        throw new Error('output-invalid: answer document must be a regular file of at most 4 MiB inside the checkout');
      }
    }
    return readFileSync(target);
  });
}

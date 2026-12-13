// B-116 / S-BTN-1160: the Markdown source's explicit Git answer, not the legacy scalar verdict.
import { createHash } from 'node:crypto';
import type { PostedAttestation } from '../core/board';
import { validate, PATTERN_STEPS_MAX } from '../shared/schema.mjs';
import { stdSchema } from '../shared/std.mjs';
import { gitBuffer, gitText } from './git.mjs';

const TYPE = 'std:decision@1';
export const GIT_ANSWER_PREFIX = 'git:';

export function parseGitAnswer(raw: unknown) {
  if (typeof raw !== 'string' || !raw.startsWith(GIT_ANSWER_PREFIX)) return null;
  if (Buffer.byteLength(raw) > 4096) throw new Error('answer exceeds 4 KiB');
  const value: unknown = JSON.parse(raw.slice(GIT_ANSWER_PREFIX.length));
  const [fault] = validate(value, TYPE, stdSchema, { steps: PATTERN_STEPS_MAX });
  if (fault) throw new Error(`answer ${fault.path || '/'}: ${fault.message}`);
  return value as { id: string; leg: string; option: string; reached: string; ref?: string };
}

/** Read the document at the answer commit, not whatever is now in the checkout. */
export function gitAnswer(root: string, at: string, ticket: string, file: string, blob: string, raw: unknown): PostedAttestation | null {
  const value = parseGitAnswer(raw);
  if (!value) return null;
  const lines = /^---\r?\n([\s\S]*?)\r?\n---/.exec(blob)?.[1].split('\n') ?? [];
  const index = lines.findIndex((line) => line.startsWith('answer:'));
  if (index < 0 || lines.findLastIndex((line) => line.startsWith('answer:')) !== index) throw new Error('expected exactly one answer field');
  const line = index + 2;
  const ref = gitText(root, 'blame', '--porcelain', '-L', `${line},${line}`, at, '--', file).split(' ')[0];
  if (!/^[0-9a-f]{40}$/.test(ref)) throw new Error('answer was not found in Git history');
  if (value.ref != null) {
    const match = /^([a-zA-Z0-9._/-]+)#sha256:([a-f0-9]{64})$/.exec(value.ref);
    if (!match || match[1].split('/').some((part) => !part || part === '.' || part === '..')) {
      throw new Error('output-invalid: answer ref must name a repository-relative document path and SHA-256 digest');
    }
    const [, path, digest] = match;
    if (!/^100(?:644|755) blob /.test(gitText(root, 'ls-tree', ref, '--', `:(literal)${path}`))) {
      throw new Error('output-invalid: answer document is not a regular file at the answer commit');
    }
    const bytes = gitBuffer(root, ['cat-file', 'blob', `${ref}:${path}`], { maxBuffer: 4 * 1024 * 1024 });
    if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error('output-invalid: answer document digest differs');
  }
  return { type: TYPE, ticket, ref, value };
}

// Read the section files without importing the index generator's script entry point.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { frontmatterBlock } from './stripFrontmatter.mjs';

export const SPEC_DIR = 'spec/BATON_SPEC';

/** A part file's name: two digits, a dash, a slug, `.md`. */
export const PART = /^\d{2}-[a-z0-9-]+\.md$/;

// Old citations still open this wiki page, but it no longer contributes any text to the spec.
export const RETIRED_PARTS = new Map([[10, '10-checks.md']]);

/** The live part files and unexpected entries of `dir` (under `root`), sorted. */
export function entries(root, dir) {
  const at = join(root, dir);
  if (!existsSync(at)) throw new Error(`${dir}: no such directory — the spec lives there, one file per section (B-179)`);
  const names = readdirSync(at).filter((name) => RETIRED_PARTS.get(Number(name.slice(0, 2))) !== name).sort();
  return { at, parts: names.filter((n) => PART.test(n)), others: names.filter((n) => !PART.test(n)) };
}

/** Strip the frontmatter, keeping its line count for source locations. */
export function part(name, path, raw) {
  const frontmatter = frontmatterBlock(raw);
  return { name, path, text: raw.slice(frontmatter.length), frontmatter, offset: frontmatter.split('\n').length - 1 };
}

/** Read the parts in name order. A name outside the grammar is not read. */
export function specParts(root, dir = SPEC_DIR) {
  const { at, parts } = entries(root, dir);
  return parts.map((name) => part(name, `${dir}/${name}`, readFileSync(join(at, name), 'utf8')));
}

/** The spec as one text: its parts joined in order. */
export const joinParts = (parts) => parts.map((p) => p.text).join('');

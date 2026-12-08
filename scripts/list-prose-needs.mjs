// One-off B-363 migration inventory; read only, including archived paths if still open.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const closed = new Set(['done', 'withdrawn', 'superseded', 'deferred']);
const root = process.argv[2] ?? 'tickets';
for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && /\.mdx?$/i.test(entry.name))
  .map((entry) => join(entry.parentPath, entry.name)).sort()) {
  const [, frontmatter, body] = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(readFileSync(entry, 'utf8')) ?? [];
  if (!frontmatter || !/^id:/m.test(frontmatter)) continue;
  const status = /^status:\s*([^\r\n]*)/m.exec(frontmatter)?.[1].trim().replace(/^["']|["']$/g, '') ?? '';
  if (closed.has(status)) continue;
  const reasons = [
    /^title:[^\r\n]*\[OP\]/m.test(frontmatter) ? '[OP]' : '',
    /^\s*(?:[-*]\s+)?(?:\*\*Needs:\*\*|\*\*Needs\*\*:|Needs:)/im.test(body) ? 'Needs:' : '',
  ].filter(Boolean);
  if (reasons.length) console.log(`${entry}\t${status}\t${reasons.join(', ')}`);
}

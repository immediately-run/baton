// CLI-only fast path: portable legs resolve source pins from Git, not a bundled registry.
import { builtIn, type BuiltIn } from './courses';
import { parseSource } from './course-source';
import { cliSelf, sameRepo } from './repo-source';
import { resolveSource as readSource } from './resolved-course';

export function builtInSource(id: string, source: string): BuiltIn | undefined {
  const src = parseSource(source);
  const self = cliSelf();
  if (!src.pinned || !self || !sameRepo(src, self) || src.ref !== self.sha) return;
  const b = builtIn(src.course.replace(/^standard-/, ''));
  return b?.id === id ? b : undefined;
}

export function resolveSource(id: string, source: string, cache: string, resolved?: string, warn?: (line: string) => void) {
  return readSource(id, source, cache, resolved, warn, builtInSource);
}

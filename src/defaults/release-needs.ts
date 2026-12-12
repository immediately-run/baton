import { releaseSpec, type OutsideNeed } from '../core/validate';
import type { TicketsResult } from './tickets-markdown';

export async function observeMarkdownNeeds(result: TicketsResult): Promise<TicketsResult> {
  const closed = new Set(result.closed.map((t) => t.id));
  await observeReleaseNeeds(result.tickets.filter((t) => !closed.has(t.id)).flatMap((t) => t.outside_needs ?? []));
  return result;
}

/** Use the same registry reader, without turning a runtime need into a source declaration. */
export async function observeLegReleases(pending: readonly string[], read = fetch): Promise<string[]> {
  const needs = pending.map((text) => ({ kind: 'release' as const, text, met: false }));
  await observeReleaseNeeds(needs, read);
  return needs.filter((n) => n.met).map((n) => n.text);
}

/** Registry reads use fixed anonymous hosts. Baton itself observes registered releases. */
async function available(text: string, read: typeof fetch): Promise<boolean> {
  const spec = releaseSpec(text);
  if (!spec || spec.source === 'repo') return false;
  const { source, name, version } = spec;
  const url = source === 'npm'
    ? `https://registry.npmjs.org/${encodeURIComponent(name)}/${encodeURIComponent(version)}`
    : `https://proxy.golang.org/${name.replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`)}/@v/${encodeURIComponent(version)}.info`;
  try {
    const options = { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(5000) } as const;
    const response = await read(url, options);
    if (!response.ok) {
      await response.body?.cancel();
      return false;
    }
    const metadata = await response.json() as { name?: string; version?: string; Version?: string } | null;
    return source === 'go' ? metadata?.Version === version : metadata?.name === name && metadata.version === version;
  } catch {
    return false;
  }
}

export async function observeReleaseNeeds(needs: readonly OutsideNeed[], read = fetch): Promise<void> {
  const releases = new Map<string, Extract<OutsideNeed, { kind: 'release' }>[]>();
  for (const need of needs) {
    if (need.kind !== 'release') continue;
    const others = releases.get(need.text);
    if (others) others.push(need);
    else releases.set(need.text, [need]);
  }
  const pending = releases.entries();
  await Promise.all(Array.from({ length: Math.min(8, releases.size) }, async () => {
    for (const [text, occurrences] of pending) {
      const met = await available(text, read);
      for (const need of occurrences) need.met = met;
    }
  }));
}

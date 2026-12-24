import { ticketOwns } from './course-pr';
import { parsePrUrl } from '../core/forges';
import type { SourceTicket } from './tickets-markdown';
import type { mergeLookup } from './forges';

export type MergeTicket = Pick<SourceTicket, 'id' | 'repos' | 'course'> & {
  patterns: string[];
  claimPrs: string[];
  claimShas: string[];
};
export type MergeCursor = { sha: string; rewrittenTo?: string };
export interface MergeHistory {
  head(): string;
  ancestor(before: string, after: string): boolean;
  commits(before: string, after: string): string[];
  subject(sha: string): string;
}

/** Drain the pinned default-branch window. A thrown read/write leaves its commit pending. */
export async function readMerges(input: {
  path: string; home: string; base: string; webBase: string | null;
  tickets: MergeTicket[]; history: MergeHistory; forge: ReturnType<typeof mergeLookup> | null;
  cursor: MergeCursor | null; save: (cursor: MergeCursor) => void;
  rewrite: (cursor: string, head: string) => Promise<void>;
  attest: (ticket: MergeTicket, ref: string) => Promise<void>; log: (line: string) => void;
}): Promise<void> {
  const { history, forge, cursor, save, log } = input;
  if (cursor?.rewrittenTo) {
    await input.rewrite(cursor.sha, cursor.rewrittenTo);
    return;
  }
  const head = history.head();
  if (!cursor) { save({ sha: head }); return; }
  if (!history.ancestor(cursor.sha, head)) {
    save({ sha: cursor.sha, rewrittenTo: head });
    await input.rewrite(cursor.sha, head);
    return;
  }
  for (const sha of history.commits(cursor.sha, head)) {
    const reject = (why: string) => log(`${input.path} ${sha}: ${why}`);
    if (!forge) {
      // Plain Git can recognize reported work by ancestry, but cannot supply a verified PR URL.
      const reported = input.tickets.some((t) => t.claimShas.some((oid) => history.ancestor(oid, sha)));
      reject(reported ? 'reported work is reachable, but plain git has no PR to verify' : 'no reported work is reachable');
      save({ sha });
      continue;
    }
    const tried = new Set<number>();
    const verify = async (numbers: Iterable<number>) => {
      for (const number of numbers) {
        if (tried.has(number)) continue;
        tried.add(number);
        const pr = await forge.read(number);
        // The merge SHA is also the final landed SHA of a GitHub rebase merge.
        // Its original PR commit SHAs and commit associations do not prove earlier landings.
        if (!pr || pr.state !== 'merged' || pr.baseRefName !== input.base || pr.mergeSha !== sha) {
          reject(`#${number} did not verify as this default-branch landing`);
          continue;
        }
        if (/^baton-ticket\//i.test(pr.headRefName)) { reject(`#${number} is a filing PR`); continue; }
        const mine = input.tickets.filter((t) => ticketOwns(t, { number, head: pr.headRefName, repository: input.path, sameRepository: pr.sameRepository === true }, t.patterns, input.home));
        if (mine.length !== 1) { reject(`#${number} has no unique live ticket mapping`); continue; }
        await input.attest(mine[0], pr.url);
        return true;
      }
      return false;
    };
    const reported = input.tickets.flatMap((t) => t.claimPrs.length && t.claimShas.some((oid) =>
      !history.ancestor(oid, cursor.sha) && history.ancestor(oid, sha)) ? t.claimPrs : []);
    const byAncestry = reported.flatMap((url) => {
      const pr = parsePrUrl(url);
      return pr && pr.path === input.path && url.startsWith(`${input.webBase}/`) ? [Number(pr.number)] : [];
    });
    const message = /^(?:Merge pull request #(\d{1,9})\b)|\(#(\d{1,9})\)\s*$/.exec(history.subject(sha));
    const mentioned = Number(message?.[1] ?? message?.[2]);
    if (!await verify(byAncestry) && !(mentioned > 0 && await verify([mentioned])) && !await verify(await forge.candidates(sha))) {
      reject('no verified work PR');
    }
    save({ sha });
  }
}

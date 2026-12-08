import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FORGE_SHAPES } from '../core/forges';
import { verdictOf, type PrFact } from './course-pr';
import { forgeClient } from './forges';
import { fromRemote, targetOf } from './forges/targets';
import type { ReviewConversation } from './forges/types';
import { gitBuffer } from './git.mjs';
import { owns, type PrExec, type PrOpenAsk } from './pr-verify';

const SHA = /^[a-f0-9]{40}$/;
const HEADS_PREFIX = 'baton: reviewed-heads ';
export type ReviewedHead = { pr: string; head: string };

export function reviewedHeadsLine(heads?: ReviewedHead[]): string | null {
  return heads?.length ? HEADS_PREFIX + JSON.stringify(heads) : null;
}

function recordedHead(verdict: PrFact['reviews'][number], pr: string): string | undefined {
  const line = verdict.body?.split('\n').find((l) => l.startsWith(HEADS_PREFIX));
  if (!line) return undefined;
  try {
    const heads: unknown = JSON.parse(line.slice(HEADS_PREFIX.length));
    if (!Array.isArray(heads)) return undefined;
    const head = heads.find((h) => h?.pr === pr)?.head;
    return typeof head === 'string' && SHA.test(head) ? head : undefined;
  } catch { return undefined; }
}

export async function reviewPrs(ask: PrOpenAsk & { forge_pushers?: { host: string; id: string }[] }, run: PrExec, log: (msg: string) => void) {
  const legacy = () => {
    try { return fromRemote(run('git', ['remote', 'get-url', 'origin'], ask.checkout), true); }
    catch { return null; }
  };
  const home = ask.forge_home ? targetOf(ask) : legacy();
  const homePath = ask.forge_home?.path ?? home?.path;
  const siblings = new Set((ask.repositories ?? []).map((p) => p.toLowerCase()));
  if (homePath) siblings.delete(homePath.toLowerCase());
  const targets = [home, ...[...siblings].map((p) => ask.forge_home ? targetOf(ask, p)
    : home && fromRemote(`${new URL(home.webBase).origin}/${p}`, true))];
  const prs = [];
  for (const repo of targets) {
    if (!repo || (ask.scope && !ask.scope.includes(repo.path.toLowerCase()))) continue;
    const client = forgeClient(repo, { run, checkout: ask.checkout });
    const pusherIds = (ask.forge_pushers ?? []).filter((p) => p.host === new URL(repo.webBase).host).map((p) => p.id);
    try {
      const open = await client.listOpenPrs();
      for (const pr of open.sort((a, b) => a.number - b.number)) {
        if (!owns(ask, homePath ?? null, repo.path, pr) || !SHA.test(pr.headRefOid)) continue;
        const url = `${repo.webBase}${FORGE_SHAPES[repo.forge].pr}${pr.number}`;
        const isHome = repo.path === home?.path && repo.webBase === home.webBase;
        prs.push({ pr: url, head: pr.headRefOid, checkout: ask.checkout,
          remote: isHome ? 'origin' : `${repo.webBase}.git`,
          ref: pr.sameRepository ? `refs/heads/${pr.headRefName}` : repo.forge === 'github' ? `refs/pull/${pr.number}/head` : null,
          conversation: client.reviewConversation && (() => client.reviewConversation!(pr.number, pusherIds)) });
      }
    } catch { log(`cannot read review PRs in ${repo.path}; use the forge directly`); }
  }
  return prs;
}

type ReviewPr = Awaited<ReturnType<typeof reviewPrs>>[number];

/** Use the pushed head named in the manifest (HEAD in that PR's checkout), not the
 * home checkout's HEAD for every PR. Fetch objects only, never switch or update a ref. */
function deltaFor(pr: ReviewPr, since: string, file: string, run: PrExec) {
  const git = (...args: string[]) => run('git', ['--no-replace-objects', ...args], pr.checkout);
  try { git('merge-base', '--is-ancestor', since, pr.head); }
  catch {
    if (!pr.ref) throw new Error('no fetchable PR ref');
    git('check-ref-format', pr.ref);
    git('fetch', '-q', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--refmap=', '--', pr.remote, pr.ref);
    git('merge-base', '--is-ancestor', since, pr.head);
  }
  const patch = gitBuffer(pr.checkout, ['--no-replace-objects', 'diff', '--no-ext-diff', '--no-textconv', '--binary', `${since}..${pr.head}`, '--'],
    { maxBuffer: 64 * 1024 * 1024, timeoutMs: 30_000 });
  writeFileSync(file, patch);
}

/** S-BTN-370: a forge conversation is optional advice. Only a counted verdict can
 * narrow scope, and only if its head is an ancestor of the PR head being reviewed. */
export async function reviewScope(prs: ReviewPr[], opts: { dir: string; previous?: string; log: (msg: string) => void }, run: PrExec) {
  const conversations = new Map<string, ReviewConversation>();
  for (const pr of prs) {
    if (!pr.conversation) continue;
    try { conversations.set(pr.pr, await pr.conversation()); }
    catch { opts.log(`cannot read review conversation for ${pr.pr}; use the forge directly`); }
  }
  if (!conversations.size) return {};
  const previous = opts.previous ? [...conversations.values()].flatMap((c) => c.verdicts).find((v) => v.url === opts.previous) : undefined;
  const env: Record<string, string> = {};
  const manifest = prs.map((pr, i) => {
    const local = conversations.get(pr.pr);
    const recorded = previous && recordedHead(previous, pr.pr);
    const candidates = [...(local?.verdicts ?? []), ...(recorded && previous ? [{ ...previous, headSha: recorded }] : [])];
    // At equal timestamps, prefer changes as latestHeadVerdict does. Among copies of
    // the same recorded verdict, prefer the one whose head the stub recorded.
    const latest = candidates.sort((a, b) => b.submittedAt - a.submittedAt
      || Number(verdictOf(b) === 'changes') - Number(verdictOf(a) === 'changes')
      || Number(b.url === opts.previous && b.headSha === recorded) - Number(a.url === opts.previous && a.headSha === recorded))[0];
    const since = latest?.headSha;
    let delta: string | null = null;
    if (local && since && SHA.test(since)) {
      env[prs.length === 1 ? 'BATON_REVIEW_SINCE' : `BATON_REVIEW_SINCE_${i + 1}`] = since;
      const file = join(opts.dir, `review-${i + 1}.diff`);
      try { deltaFor(pr, since, file, run); delta = file; }
      catch { opts.log(`cannot read delta for ${pr.pr}: reviewed head ${since} is unreachable from ${pr.head} or git diff failed; read the whole change`); }
    }
    return { pr: pr.pr, head: pr.head, delta, conversation: local ? { reviews: local.reviews, comments: local.comments, inline: local.inline } : null };
  });
  if (manifest.some((item) => item.delta !== null)) {
    if (manifest.length === 1) env.BATON_REVIEW_DELTA = manifest[0].delta!;
    else {
      env.BATON_REVIEW_DELTA = join(opts.dir, 'review-deltas.json');
      writeFileSync(env.BATON_REVIEW_DELTA, JSON.stringify(manifest.map(({ pr, head, delta }) => ({ pr, head, delta }))));
    }
  }
  env.BATON_REVIEW_OPEN = join(opts.dir, 'review-open.json');
  writeFileSync(env.BATON_REVIEW_OPEN, JSON.stringify(manifest.map(({ pr, head, conversation }) => ({ pr, head, conversation }))));
  return env;
}

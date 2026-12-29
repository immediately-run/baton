import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FORGE_SHAPES } from '../core/forges';
import type { PrFact } from './course-pr';
import { forgeClient } from './forges';
import { gitRepoUrl } from './forges/connection.mjs';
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

export function recordedHead(verdict: PrFact['reviews'][number], pr: string): string | undefined {
  const line = verdict.body?.split('\n').find((l) => l.startsWith(HEADS_PREFIX));
  if (!line) return undefined;
  try {
    const heads: unknown = JSON.parse(line.slice(HEADS_PREFIX.length));
    if (!Array.isArray(heads)) return undefined;
    const head = heads.find((h) => h?.pr === pr)?.head;
    return typeof head === 'string' && SHA.test(head) ? head : undefined;
  } catch { return undefined; }
}

export async function reviewPrs(ask: PrOpenAsk & { forge_pushers?: { host: string; id: string }[] }, run: PrExec, log: (msg: string) => void, previous?: string) {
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
  const previousPage = previous?.split('#')[0];
  for (const repo of targets) {
    if (!repo || (ask.scope && !ask.scope.includes(repo.path.toLowerCase()))) continue;
    const client = forgeClient(repo, { run, checkout: ask.checkout });
    const pusherIds = (ask.forge_pushers ?? []).filter((p) => p.host === new URL(repo.webBase).host).map((p) => p.id);
    const prefix = `${repo.webBase}${FORGE_SHAPES[repo.forge].pr}`;
    try {
      const open = await client.listOpenPrs();
      const inputs = open.map((pr) => ({ pr, merged: false }));
      // Fetch only the PR named by the recorded round, not every closed PR in the repo.
      const priorNumber = previousPage?.toLowerCase().startsWith(prefix.toLowerCase()) ? previousPage.slice(prefix.length) : '';
      if (client.reviewConversation && /^[1-9]\d*$/.test(priorNumber) && !open.some((pr) => String(pr.number) === priorNumber)) {
        try {
          const pr = await client.readPr(Number(priorNumber));
          if (pr.state === 'merged') inputs.push({ pr, merged: true });
        } catch { log(`cannot read PR for the previous verdict in ${repo.path}; use the forge directly`); }
      }
      for (const { pr, merged } of inputs.sort((a, b) => a.pr.number - b.pr.number)) {
        if (!owns(ask, homePath ?? null, repo.path, pr) || !SHA.test(pr.headRefOid)) continue;
        const url = `${prefix}${pr.number}`;
        const isHome = repo.path === home?.path && repo.webBase === home.webBase;
        prs.push({ pr: url, head: pr.headRefOid, checkout: ask.checkout, merged,
          remote: isHome ? 'origin' : gitRepoUrl(repo.forge, new URL(repo.webBase).host, repo.path),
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
  const priorPr = opts.previous?.split('#')[0];
  const previous = priorPr ? conversations.get(priorPr)?.verdicts.find((v) => v.url === opts.previous) : undefined;
  const env: Record<string, string> = {};
  const open = prs.filter((pr) => !pr.merged);
  const manifest = open.map((pr, i) => {
    // A native verdict's commit is local to its PR. Only the recorded comment's
    // head manifest can supply baselines for other repositories in the round.
    const since = previous && (recordedHead(previous, pr.pr) ?? (pr.pr === priorPr ? previous.headSha : undefined));
    let delta: string | null = null;
    if (since && SHA.test(since)) {
      env[open.length === 1 ? 'BATON_REVIEW_SINCE' : `BATON_REVIEW_SINCE_${i + 1}`] = since;
      const file = join(opts.dir, `review-${i + 1}.diff`);
      try { deltaFor(pr, since, file, run); delta = file; }
      catch { opts.log(`cannot read delta for ${pr.pr}: reviewed head ${since} is unreachable from ${pr.head} or git diff failed; read the whole change`); }
    }
    return { pr: pr.pr, head: pr.head, delta };
  });
  if (manifest.some((item) => item.delta !== null)) {
    if (manifest.length === 1) env.BATON_REVIEW_DELTA = manifest[0].delta!;
    else {
      env.BATON_REVIEW_DELTA = join(opts.dir, 'review-deltas.json');
      writeFileSync(env.BATON_REVIEW_DELTA, JSON.stringify(manifest));
    }
  }
  env.BATON_REVIEW_OPEN = join(opts.dir, 'review-open.json');
  // Keep the open PRs first so their indices agree with the delta manifest.
  writeFileSync(env.BATON_REVIEW_OPEN, JSON.stringify([...open, ...prs.filter((pr) => pr.merged)].map(({ pr, head, merged }) => {
    const local = conversations.get(pr);
    return { pr, head, merged, conversation: local ? { reviews: local.reviews, comments: local.comments, inline: local.inline } : null };
  })));
  return env;
}

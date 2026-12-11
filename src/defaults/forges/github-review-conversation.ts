import { verdictOf, type PrFact } from '../course-pr';
import { githubCanHavePushPermission, githubPushPermission } from './github-facts';
import { uneditedGithubComment, type GithubCommentText } from './github-comment';
import { field } from './rest';
import type { ReviewConversation } from './types';

/** Use the same R-BTN-139 text/state rules as sync. Raw comments (including inline replies)
 * are returned separately as data; they never become scope just by naming a commit. */
export async function githubReviewConversation(path: string, number: number, pusherIds: string[],
  list: (endpoint: string) => unknown[] | Promise<unknown[]>, read: (endpoint: string) => Promise<unknown>): Promise<ReviewConversation> {
  const root = `/repos/${path}`;
  const reviews = await list(`${root}/pulls/${number}/reviews`);
  const comments = await list(`${root}/issues/${number}/comments`);
  const inline = await list(`${root}/pulls/${number}/comments`);
  const permissions = new Map<string, boolean>();
  const verdicts: PrFact['reviews'] = [];
  for (const [items, native] of [[reviews, true], [comments, false]] as const) {
    for (const raw of items) {
      const author = field(raw, 'user', 'login');
      const url = field(raw, 'html_url');
      const at = field(raw, native ? 'submitted_at' : 'created_at');
      if (typeof author !== 'string' || !/^[\w-]+(?:\[bot\])?$/.test(author) || typeof at !== 'string') continue;
      const state = native ? field(raw, 'state') : 'COMMENTED';
      if (state !== 'APPROVED' && state !== 'CHANGES_REQUESTED' && state !== 'COMMENTED') continue;
      const body = native ? undefined : field(raw, 'body');
      if (!native && !uneditedGithubComment(raw as GithubCommentText)) continue;
      const head = native ? field(raw, 'commit_id') : undefined;
      const fact: PrFact['reviews'][number] = { state, author, submittedAt: Date.parse(at), body: typeof body === 'string' ? body : undefined,
        url: typeof url === 'string' ? url : undefined,
        headSha: typeof head === 'string' ? head : undefined };
      if (!Number.isFinite(fact.submittedAt) || !verdictOf(fact)) continue;
      const id = field(raw, 'user', 'id');
      if (id != null && pusherIds.includes(String(id))) { verdicts.push(fact); continue; }
      if (!githubCanHavePushPermission(field(raw, 'author_association'))) continue;
      if (!permissions.has(author)) {
        // A refusal is not permission. Preserve the conversation for the reviewer even then.
        const permission = await read(`${root}/collaborators/${encodeURIComponent(author)}/permission`).catch(() => null);
        permissions.set(author, githubPushPermission(field(permission, 'permission')));
      }
      if (permissions.get(author)) verdicts.push(fact);
    }
  }
  return { verdicts, reviews, comments, inline };
}

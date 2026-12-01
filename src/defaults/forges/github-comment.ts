export type GithubCommentText = { body?: string | null; created_at?: string; updated_at?: string };

/** R-BTN-139: only an unedited GitHub comment can supply marker text, not output evidence. */
export function uneditedGithubComment<T extends GithubCommentText>(comment: T): comment is T & { created_at: string } {
  return typeof comment.created_at === 'string' && comment.created_at === comment.updated_at
    && Number.isFinite(Date.parse(comment.created_at));
}

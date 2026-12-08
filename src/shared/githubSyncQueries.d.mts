// githubSyncQueries.d.mts — types for the shared githubSyncQueries.mjs source (B-517, R-BTN-37).
export type GithubSyncVariableKind = 'owner' | 'name' | 'number' | 'boolean' | 'cursor';
export interface GithubSyncQuery {
  readonly name: string;
  /** The SHA-256 of `document`'s UTF-8 text, hex. */
  readonly id: string;
  readonly variables: Readonly<Record<string, GithubSyncVariableKind>>;
  readonly document: string;
}
export declare const GITHUB_SYNC_BATCH: number;
export declare const VARIABLE_BOUNDS: { owner: RegExp; name: RegExp; cursor: RegExp };
export declare const PR_DETAIL: GithubSyncQuery;
export declare const PR_COMMENTS: GithubSyncQuery;
export declare const GITHUB_SYNC_QUERIES: readonly GithubSyncQuery[];
export declare function queryById(id: string): GithubSyncQuery | null;
export declare function checkVariables<T extends Record<string, unknown>>(query: GithubSyncQuery, variables: T): T;
export declare function detailVariables(owner: string, name: string, numbers: number[]): Record<string, string | number | boolean>;

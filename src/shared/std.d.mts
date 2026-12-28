// Types for std.mjs (R-BTN-110).
export const STD: Readonly<Record<string, Record<string, unknown>>>;
export function stdSchema(id: string): Record<string, unknown> | null;

export declare const TICKET_DEPENDENCY_SCHEMA: 'std:ticket-dependency@1';
export declare const DECISION_TYPE_NAME: 'std:decision@1';
export declare const OWNER_QUESTION_SCHEMA: 'std:owner-question@1';
export declare const HEAD_QUESTION_SCHEMA: 'std:head-question@1';
export declare const REVIEW_QUESTION_SCHEMA: 'std:review-question@1';
export declare const HOST_FLAKY_SCHEMA: 'std:host-flaky@1';
export declare const FIX_START_SCHEMA: 'std:git.commit@1';
export declare const MERGE_CONFLICT_SCHEMA: 'std:merge-conflict@1';

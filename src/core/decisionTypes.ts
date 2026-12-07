export const NO_PROGRESS = 'baton:no-progress';
export const TICKET_DEPENDENCY_SCHEMA = 'std:ticket-dependency@1';
export const DECISION_TYPE_NAME = 'std:decision@1';
export const OWNER_QUESTION_SCHEMA = 'std:owner-question@1';
export const REVIEW_QUESTION_SCHEMA = 'std:review-question@1';
export const IMPLEMENT_DEPENDENCY = 'implement-dependency-';
export type ImplementDependencyDecision = `${typeof IMPLEMENT_DEPENDENCY}${number}`;
export const isImplementDependencyDecision = (id: string): id is ImplementDependencyDecision => /^implement-dependency-[1-9][0-9]*$/.test(id);
export type BatonDecision = typeof NO_PROGRESS | ImplementDependencyDecision;

export const dependLabel = (ticket: string) => `Add ${ticket} to depends_on`;
export const goOnLabel = (ticket: string) => `Go on without ${ticket}`;
export const DECISION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

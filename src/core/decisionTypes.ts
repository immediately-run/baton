export const TICKET_DEPENDENCY_SCHEMA = 'std:ticket-dependency@1';
export const DECISION_TYPE_NAME = 'std:decision@1';
export const OWNER_QUESTION_SCHEMA = 'std:owner-question@1';
export const REVIEW_QUESTION_SCHEMA = 'std:review-question@1';
export const DEPENDENCY_OUTPUT = ['implement', 'dependency'].join('-');
export const dependencyAnswerId = (id: number) => `${DEPENDENCY_OUTPUT}-${id}`;
export const isDependencyAnswerId = (id: string) => id.startsWith(`${DEPENDENCY_OUTPUT}-`) && /^[1-9][0-9]*$/.test(id.slice(DEPENDENCY_OUTPUT.length + 1));
export const goOnLabel = (ticket: string) => `Go on without ${ticket}`;
export const DECISION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

export { TICKET_DEPENDENCY_SCHEMA, DECISION_TYPE_NAME, OWNER_QUESTION_SCHEMA, HEAD_QUESTION_SCHEMA, REVIEW_QUESTION_SCHEMA } from '../shared/std.mjs';
export const questionHeadSet = (heads: readonly string[]) => JSON.stringify([...heads].sort());
export const DEPENDENCY_OUTPUT = ['implement', 'dependency'].join('-');
export const dependencyAnswerId = (id: number) => `${DEPENDENCY_OUTPUT}-${id}`;
export const isDependencyAnswerId = (id: string) => id.startsWith(`${DEPENDENCY_OUTPUT}-`) && /^[1-9][0-9]*$/.test(id.slice(DEPENDENCY_OUTPUT.length + 1));
export const goOnLabel = (ticket: string) => `Go on without ${ticket}`;
export const DECISION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

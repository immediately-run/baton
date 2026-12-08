export const TICKET_DEPENDENCY_SCHEMA = 'std:ticket-dependency@1';
export const DEPENDENCY_OUTPUT = ['implement', 'dependency'].join('-');
export const dependencyAnswerId = (id: number) => `${DEPENDENCY_OUTPUT}-${id}`;
export const isDependencyAnswerId = (id: string) => id.startsWith(`${DEPENDENCY_OUTPUT}-`) && /^[1-9][0-9]*$/.test(id.slice(DEPENDENCY_OUTPUT.length + 1));
export const goOnLabel = (ticket: string) => `Go on without ${ticket}`;

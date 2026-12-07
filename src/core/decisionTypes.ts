export const NO_PROGRESS = 'baton:no-progress';
export const TICKET_DEPENDENCY_SCHEMA = 'std:ticket-dependency@1';
export const IMPLEMENT_DEPENDENCY = 'implement-dependency-';
export type ImplementDependencyDecision = `${typeof IMPLEMENT_DEPENDENCY}${number}`;
export const isImplementDependencyDecision = (id: string): id is ImplementDependencyDecision => /^implement-dependency-[1-9][0-9]*$/.test(id);
export type BatonDecision = typeof NO_PROGRESS | ImplementDependencyDecision;

export const dependLabel = (ticket: string) => `Add ${ticket} to depends_on`;
export const goOnLabel = (ticket: string) => `Go on without ${ticket}`;

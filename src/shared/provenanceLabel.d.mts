export type LandingRole = 'human_owner' | 'owner_agent';
export function provenanceLabel(writtenBy: { landing_role?: LandingRole } | null | undefined): string | null;
export const PROVENANCE_LIMIT: string;

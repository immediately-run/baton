/** R-BTN-194: a forge label identifies the landing account, not the author or driver. */
export function provenanceLabel(writtenBy) {
  if (writtenBy?.landing_role === 'human_owner') return 'human owner account';
  if (writtenBy?.landing_role === 'owner_agent') return "owner's agent account";
  return null;
}

export const PROVENANCE_LIMIT = 'Landing account only; not proof of authorship, who drove a session, or authority.';

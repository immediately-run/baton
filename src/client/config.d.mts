export const DEFAULT_URL: string;
export function identityFile(identity: string | undefined, env?: { BATON_KEY_FILE?: string }): string | null;
export function requireIdentityFile(identity: string | undefined, role: string, env?: { BATON_KEY_FILE?: string }): string;
export function homesPath(env?: { XDG_CONFIG_HOME?: string; HOME?: string }): string;

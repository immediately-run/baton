import type { StartPath } from '../shared/protocol.mjs';
export function readScriptStamp(script: string): string[] | null;
export function unsupportedScript(script?: string, path?: StartPath): string | undefined;

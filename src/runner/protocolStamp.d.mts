import type { StartPath } from '../shared/protocol.mjs';
export function readScriptStamp(script: string): string[] | null;
export const HOST_HARNESS_MARKER: string;
export function supportsHostHarness(script?: string): boolean;
export function unsupportedScript(script?: string, path?: StartPath): string | undefined;

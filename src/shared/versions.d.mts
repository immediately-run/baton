// versions.d.mts — the types of src/shared/versions.mjs for the TypeScript side (the .d.mts
// convention of this directory: links.d.mts, mask.d.mjs's, std.d.mts).
export interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  pre: string[] | null;
}
export declare function parseVersion(v: unknown): ParsedVersion | null;
export declare function compareVersions(a: string, b: string): number;
export declare function maxVersion(a: string, b: string): string;
export declare const CLIENT_VERSION_MAX: number;
export declare const DIBBER_VERSION: string;
export declare const DIBBER_READS: string;
export declare const DIBBER_MIN: string;
export declare const DIBBER_CLIENT_HEADER: string;
export declare const DIBBER_VERSIONS_HEADER: string;
export declare function isDibberVersion(value: unknown): value is string;
export declare function parseDibberFormatVersion(value: unknown): { major: number; minor: number } | null;
export declare function dibberClientVersionOf(header: unknown): string;
export declare function clientVersionOf(header: unknown): string | null;
export declare function clientVersionsValue(versions: { min: string; recommended: string }): string;
export declare function parseClientVersions(header: unknown): { min: string; recommended: string } | null;

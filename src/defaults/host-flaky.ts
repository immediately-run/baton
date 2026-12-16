export { HOST_FLAKY_SCHEMA } from '../shared/std.mjs';
export type RerunFile = { file: string; seconds: number };
export type HostFlaky = { host: string; files: RerunFile[] };

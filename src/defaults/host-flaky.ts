export const HOST_FLAKY_SCHEMA = 'std:host-flaky@1';
export type RerunFile = { file: string; seconds: number };
export type HostFlaky = { host: string; files: RerunFile[] };

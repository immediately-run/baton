import type { Forge, PrForge } from '../../core/forges';
import type { CodeRepoEntry, PrFact } from '../course-pr';
import type { OutsideRecord } from '../outside-work';

/** Coordinates come from a registered repository, not an agent's answer URL. */
export interface ForgeRegistration {
  forge: Forge;
  path: string;
  webBase: string | null;
  forge_repo_id?: string | null;
}
export interface ForgeRepo extends ForgeRegistration {
  forge: PrForge;
  webBase: string;
}
export type ForgeExec = (cmd: 'git' | 'gh', args: string[], cwd: string) => string;
export interface ForgeOptions {
  checkout?: string;
  run?: ForgeExec;
  /** Signal-aware reads for the merge verifier's PR listing and default branch. */
  readCli?: (args: string[]) => Promise<string>;
  env?: Record<string, string | undefined>;
  /** B-735: the names of the checks `headChecks` leaves out (`ignoredChecks`). */
  ignoredChecks?: ReadonlySet<string>;
  fetchImpl?: typeof fetch;
}
export interface OpenPr {
  head: string;
  base: string;
  title: string;
  body?: string;
}
export interface OpenPrRef {
  number: number;
  headRefName: string;
  headRefOid: string;
  sameRepository?: boolean;
  draft?: boolean;
  state?: PrFact['state'];
  baseRefName?: string;
  mergeSha?: string;
}
export interface FactRead { tickets: string[]; entry?: CodeRepoEntry }
export interface ReviewConversation {
  verdicts: PrFact['reviews'];
  reviews: unknown[];
  comments: unknown[];
  inline: unknown[];
}
export interface FactContext {
  log: (line: string) => void;
  owns: (pr: Pick<PrFact, 'number' | 'head' | 'repository' | 'sameRepository' | 'url'>) => boolean;
  pushers: { host: string; id: string }[];
  /** B-311: the outside-work record the sync reads trusted merges and head pushes against. */
  outside?: OutsideRecord;
  mentionSince?: number | null;
  /** B-735: the names of the checks no fact holds (`ignoredChecks`). */
  ignoredChecks?: ReadonlySet<string>;
}
export interface ForgeClient {
  openPr(pr: OpenPr): Promise<string>;
  listOpenPrs(head?: string): Promise<OpenPrRef[]>;
  probeDraftReady?(number?: number): Promise<'graphql' | 'rest'>;
  ready(pr: OpenPrRef): Promise<void>;
  headChecks(oid: string): Promise<(string | null)[]>;
  verifyRepository(entry: CodeRepoEntry): Promise<void>;
  listPrs(head?: string): Promise<OpenPrRef[]>;
  listPrsUpdatedSince(since: number): Promise<OpenPrRef[]>;
  readPr(number: number): Promise<OpenPrRef>;
  defaultBranch(): Promise<string>;
  comment(number: number, body: string): Promise<string>;
  reviewConversation?(number: number, pusherIds: string[]): Promise<ReviewConversation>;
  facts(read: FactRead): Promise<PrFact[]>;
  protectedRefusal(detail: string): boolean;
  /** R-BTN-10: the read answering whether a commit of this repository, or an object a URL on it
   *  names, exists — its HTTP status, or null when the request failed — or null when this
   *  adapter has no credential or does not read that form. */
  evidence(ref: string): (() => Promise<number | null>) | null;
}

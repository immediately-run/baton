import type { PostedAttestation } from '../../core/board';
import type { Forge, PrForge } from '../../core/forges';
import type { CodeRepoEntry, PrFact } from '../course-pr';
import type { OutsideRecord } from '../outside-work';

/** Coordinates come from a registered repository, not an agent's answer URL. */
export interface ForgeRegistration {
  forge: Forge;
  path: string;
  webBase: string | null;
}
export interface ForgeRepo extends ForgeRegistration {
  forge: PrForge;
  webBase: string;
}
export type ForgeExec = (cmd: 'git' | 'gh', args: string[], cwd: string) => string;
export interface ForgeOptions {
  checkout?: string;
  run?: ForgeExec;
  env?: Record<string, string | undefined>;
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
export interface FactRead { tickets: string[]; entry?: CodeRepoEntry; ticketOutputs?: PostedAttestation[]; readPrs?: boolean }
export interface FactContext {
  log: (line: string) => void;
  owns: (pr: Pick<PrFact, 'number' | 'head' | 'repository' | 'sameRepository' | 'url'>) => boolean;
  outputEvidence?: PostedAttestation[];
  ownsOutput?: (ticket: string, pr: Parameters<FactContext['owns']>[0]) => boolean;
  pushers: { host: string; id: string }[];
  /** B-311: the outside-work record the sync reads trusted merges and head pushes against. */
  outside?: OutsideRecord;
  mentionSince?: number | null;
}
export interface ForgeClient {
  openPr(pr: OpenPr): Promise<string>;
  listOpenPrs(head?: string): Promise<OpenPrRef[]>;
  ready(pr: OpenPrRef): Promise<void>;
  headChecks(oid: string): Promise<(string | null)[]>;
  verifyRepository(entry: CodeRepoEntry): Promise<void>;
  listPrs(head?: string): Promise<OpenPrRef[]>;
  listPrsUpdatedSince(since: number): Promise<OpenPrRef[]>;
  readPr(number: number): Promise<OpenPrRef>;
  defaultBranch(): Promise<string>;
  comment(number: number, body: string): Promise<string>;
  facts(read: FactRead): Promise<PrFact[]>;
  protectedRefusal(detail: string): boolean;
  /** R-BTN-82: post a ticket close's output witness on its commit; false where this forge's
   *  adapter reads no witness back. */
  witness(sha: string, body: string): Promise<boolean>;
  /** R-BTN-10: the read answering whether a commit of this repository, or an object a URL on it
   *  names, exists — its HTTP status, or null when the request failed — or null when this
   *  adapter has no credential or does not read that form. */
  evidence(ref: string): (() => Promise<number | null>) | null;
}

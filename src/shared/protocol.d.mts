import type { Schema } from './schema.mjs';
export type StartPath = 'claim' | 'offline' | 'replay';
export type ProtocolKind = 'std' | 'result' | 'channel' | 'ctx';
export interface ProtocolEntry {
  id: string;
  kind: ProtocolKind;
  name: string;
  version: number;
  schema: Schema;
  since: 'baseline' | number;
  paths?: readonly StartPath[];
  conditional?: boolean;
}
export const PROTOCOL: Readonly<Record<string, ProtocolEntry>>;
export function protocolEntry(id: string): ProtocolEntry | undefined;
export function stampedProtocolEntry(id: string): ProtocolEntry | undefined;
export function protocolCapability(entry: Pick<ProtocolEntry, 'kind' | 'name' | 'version'>): string;
export function protocolCapabilityLabel(capability: string): string | undefined;
export function protocolCapabilities(entries?: readonly ProtocolEntry[]): string[];
export function runnerProtocolCapabilities(entries?: readonly ProtocolEntry[]): string[];
export function protocolStamp(ids: readonly string[]): string;
export function readProtocolStamp(firstLine: string): string[] | null;
export function unsupportedProtocol(ids: readonly string[] | null, path?: StartPath): string | undefined;

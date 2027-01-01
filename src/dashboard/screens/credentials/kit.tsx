// kit.tsx — what the read-only screens share (B-199, B-200, B-214, B-215): the one grants read
// Access and Rules draw from, a fingerprint drawn short with the whole of
// it one focus away, an actor (`owner:<fingerprint>`) as text, a list as chips, and the block
// that names the CLI commands changing what the screen shows. None of these is a control: no
// credential, policy, setting or tenant write admits a session (§11.4, §12.2).
import type { ReactNode } from 'react';
import { useRead, type Read } from '../../lib/reads';
import { Text, textOf } from '../../lib/Text';
import { CliLine } from '../../lib/ui';
import { COMMANDS, type CommandId } from './commands';
import type { GrantsAnswer } from './types';
import './readonly.css';

/** `GET /v1/owner/{repository}/grants` (`owner.grant.list`): the read Access and Rules share. */
export function useGrants(repository: string): Read<GrantsAnswer> {
  return useRead<GrantsAnswer>(`/v1/owner/${encodeURIComponent(repository)}/grants`);
}

/** A read's list, or none: a field an older server leaves out is an empty list, never a crash. */
export function listOf<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

/** A key's fingerprint: its first characters, the whole of it on focus or hover (it is a
 *  focusable element, so a keyboard reaches it) and for a screen reader. Text, never a link. */
export function Fingerprint({ value }: { value: unknown }) {
  const full = textOf(value);
  if (typeof value !== 'string' || full.length <= 22) return <Text mono value={value} />;
  return (
    <span className="fp mono" tabIndex={0} title={full} aria-label={full}>
      <span className="fp-short" aria-hidden="true">{full.slice(0, 18)}…</span>
      <span className="fp-full">{full}</span>
    </span>
  );
}

/** Who did it, as Baton recorded it: `owner:<fingerprint>`, `admin:<fingerprint>`, `admin:seed`. */
export function Actor({ value }: { value: unknown }) {
  if (typeof value !== 'string' || value === '') return <span className="mut">—</span>;
  const at = value.indexOf(':');
  if (at < 1) return <Fingerprint value={value} />;
  return <span className="actor"><Text value={value.slice(0, at)} />: <Fingerprint value={value.slice(at + 1)} /></span>;
}

/** A table's own entry for a key a read supplied: never an inherited one, so a value named
 *  `constructor` or `__proto__` is an unknown key like any other. */
export function own<T>(table: Readonly<Record<string, T>>, key: unknown): T | undefined {
  return typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined;
}

/** A list of names — capabilities and hosts — as chips; "none" for an empty one. */
export function Chips({ values, none = 'none' }: { values: unknown; none?: ReactNode }) {
  const list = listOf<unknown>(values);
  if (list.length === 0) return <span className="mut">{none}</span>;
  return <span className="chips">{list.map((v, i) => <span className="chip" key={i}><Text mono value={v} /></span>)}</span>;
}

/** Yes or no as a word and a shape — never colour alone. */
export function YesNo({ value, yes = 'yes', no = 'no' }: { value: unknown; yes?: string; no?: string }) {
  return value ? <span className="yes">● {yes}</span> : <span className="mut">○ {no}</span>;
}

/** The commands that change what a read-only screen shows, each as text to copy, with whose
 *  key signs them. With `summary` the lines sit behind that disclosure (§11.4: Access,
 *  Policy and Rules lead with effect; a `details` opens by keyboard and touch, and grants nothing). */
export function HowToChange({ ids, summary, children }: { ids: readonly CommandId[]; summary?: string; children?: ReactNode }) {
  const roles = new Set(ids.map((id) => COMMANDS[id].role));
  const who = roles.size === 2 ? 'an owner’s or an administrator’s key, as each line says'
    : roles.has('owner') ? 'an owner’s key (-i <key>)' : 'an administrator’s key (-i <key>)';
  const body = (
    <>
      <p className="how-head">Read-only here. Change it from a terminal, signed with {who}:</p>
      <ul className="how-lines">
        {ids.map((id) => <li key={id}><CliLine>{COMMANDS[id].line}</CliLine></li>)}
      </ul>
      {children}
    </>
  );
  if (summary === undefined) return <aside className="how" aria-label="How to change this">{body}</aside>;
  return (
    <details className="how exact">
      <summary>{summary}</summary>
      {body}
    </details>
  );
}

/** Exact keys, raw values and fingerprints, one keyboard-operable disclosure away from the
 *  explanation they back. Its children are text nodes like everything else (§12.3). */
export function Exact({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  return (
    <details className="exact">
      <summary>{summary}</summary>
      <div className="exact-body">{children}</div>
    </details>
  );
}

/** A stored value that is absent. The grants and policy reads carry no default, so the page
 *  names none: it says the value is unset and nothing more. */
export function Unset({ why = 'No value is stored, and this read reports no default.' }: { why?: string }) {
  return <span className="unset"><strong>Unset</strong> <span className="mut">{why}</span></span>;
}

const UNITS: readonly [name: string, seconds: number][] = [['d', 86_400], ['h', 3600], ['min', 60], ['s', 1]];

/** Whole seconds in the units a person reads (`1 d`, `1 h 30 min`), or null where the value is
 *  not a whole, non-negative number of seconds: then the caller draws the value as it stands. */
export function secondsInUnits(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return null;
  if (value === 0) return '0 s';
  let rest = value;
  const parts: string[] = [];
  for (const [name, size] of UNITS) {
    const n = Math.floor(rest / size);
    if (n > 0) parts.push(`${n} ${name}`);
    rest -= n * size;
  }
  return parts.join(' ');
}

/** A duration stored in seconds: readable units first, the exact stored number beside it. */
export function Seconds({ value }: { value: unknown }) {
  const units = secondsInUnits(value);
  if (units === null) return <Text mono value={value} />;
  return <span className="seconds">{units} <span className="mut nw">(<Text mono value={value} /> s)</span></span>;
}

/** A kind the ticket lists and Baton does not hold yet: the plain fact, and what builds it. */
export function NotBuiltBand({ lead, by, children }: { lead: ReactNode; by: string; children?: ReactNode }) {
  return (
    <div className="band" role="note">
      <p><strong>{lead}</strong> (<span className="mono">{by}</span>).</p>
      {children}
    </div>
  );
}

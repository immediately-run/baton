// mask.ts — R-BTN-144 classes 4–7: what a leg's output may not carry, as it leaves the
// runner for a leg log (R-BTN-128) or a transcript repository (R-BTN-20). Class 5's bearer
// prefixes and class 6's private key block are one pattern, `src/shared/mask.mjs`; class 7 is by
// name (B-170): the value of every variable of an environment whose name ends `_KEY`, `_TOKEN`,
// `_SECRET`, `_PASSWORD` or `_PAT`, or is `PGPASSWORD`, compared exactly as the environment spells
// it, and of every name `runner.json` `mask_env` lists — computed once, from the environment it is
// given, so a model provider's key is masked without core or the runner naming a provider.
//
// Class 7 is a pattern, never a literal handed to `String.prototype.replace`: a provider key may
// hold characters a replacement pattern reads as its own (`$&`, `$'`).
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { BEARER_TOKEN, createMasker, KEY_BEGIN, KEY_END, KEY_HOLD, maskKeys } from '../shared/mask.mjs';
import { forgeFileSecrets } from '../defaults/forges/connection.mjs';
import { END_DETAIL_MAX } from '../core/text';

/** R-BTN-144 class 7: the name endings the environment decides, compared case-sensitively. */
export const SECRET_NAME_SUFFIXES = ['_KEY', '_TOKEN', '_SECRET', '_PASSWORD', '_PAT'];
/** R-BTN-144 class 7: the one name that says nothing by its ending. */
export const SECRET_NAME_EXACT = 'PGPASSWORD';
/** R-BTN-144: a literal value under 8 bytes is not masked — it would redact ordinary words of
 *  the leg's output, and is logged once instead. */
export const MIN_SECRET_BYTES = 8;

/** Host-to-leg masking metadata: only names, never additional credential values. */
export const LEG_MASK_ENV = 'BATON_LEG_MASK_ENV';

export function legMaskEnv(env: NodeJS.ProcessEnv): string[] | null {
  const raw = env[LEG_MASK_ENV];
  if (raw === undefined) return [];
  try {
    const names: unknown = JSON.parse(raw);
    return Array.isArray(names) && names.every((name) => typeof name === 'string') ? names : null;
  } catch {
    return null;
  }
}

/** Whether `name` is one R-BTN-144 class 7 masks by its spelling alone. */
export const namesASecret = (name: string): boolean =>
  name === SECRET_NAME_EXACT || SECRET_NAME_SUFFIXES.some((suffix) => name.endsWith(suffix));

/** R-BTN-144 class 7's values from an environment: every variable `namesASecret` or `mask_env`
 *  names, of `MIN_SECRET_BYTES` bytes or more, each once. A `mask_env` name is taken as written. */
export function secretValues(env: Record<string, string | undefined>, maskEnv: readonly string[] = []): string[] {
  const named = new Set(maskEnv);
  const out = new Set<string>(forgeFileSecrets(env));
  for (const [name, value] of Object.entries(env)) {
    if (typeof value !== 'string' || !(named.has(name) || namesASecret(name))) continue;
    if (Buffer.byteLength(value, 'utf8') >= MIN_SECRET_BYTES) out.add(value);
  }
  return [...out];
}

/** KMP's failure table: after matching k characters, the next shorter prefix still possible. */
const prefixTable = (length: number, charAt: (i: number) => number): number[] => {
  const fail = new Array<number>(length + 1).fill(0);
  for (let i = 1, k = 0; i < length; i++) {
    const c = charAt(i);
    while (k > 0 && c !== charAt(k)) k = fail[k];
    if (c === charAt(k)) k++;
    fail[i + 1] = k;
  }
  return fail;
};

/** Where in `text` any class 7 literal stands: every occurrence of every literal, as sorted,
 *  disjoint `[start, end)` runs — occurrences that overlap are one run, whichever literal each is,
 *  so a literal inside, or overlapping, another is masked with it in one piece, in any order of
 *  the set. Memory stays linear in the runs: a periodic run (`aaaa…` against `aaaa`) is taken
 *  whole, never one occurrence at a time. */
export function literalSpans(text: string, literals: readonly string[]): Array<[number, number]> {
  const found: Array<[number, number]> = [];
  for (const literal of literals) {
    const n = literal.length;
    if (n === 0) continue;
    const p = n - prefixTable(n, (i) => literal.charCodeAt(i))[n];
    let from = 0;
    while (from <= text.length - n) {
      const i = text.indexOf(literal, from);
      if (i < 0) break;
      // The text goes on with the literal's period: every window `p` further is an occurrence.
      let j = i + n;
      while (j < text.length && text.charCodeAt(j) === text.charCodeAt(j - p)) j++;
      const end = i + n + Math.floor((j - i - n) / p) * p;
      const last = found.length > 0 && found[found.length - 1][0] <= i ? found[found.length - 1] : null;
      if (last && i < last[1]) last[1] = Math.max(last[1], end);
      else found.push([i, end]);
      // An occurrence starting before `end - n + 1` ends inside the run already found.
      from = Math.max(i + 1, end - n + 1);
    }
  }
  return mergeSpans(found);
}

function mergeSpans(found: Array<[number, number]>): Array<[number, number]> {
  found.sort((a, b) => a[0] - b[0]);
  const runs: Array<[number, number]> = [];
  for (const [s, e] of found) {
    const last = runs[runs.length - 1];
    if (last && s < last[1]) last[1] = Math.max(last[1], e);
    else runs.push([s, e]);
  }
  return runs;
}

/** `text` with every class-7 literal replaced by `***` — the literals alone: class 6 belongs to
 *  whoever sees the whole stream (a block is held line by line), so a line on its way into the
 *  block stream is masked of its literals, never of a block it may be part of. One pass over the
 *  merged runs (`literalSpans`), so one literal inside or overlapping another leaves nothing of
 *  either, whatever order the environment listed them in. */
const maskLiterals = (text: string, literals: readonly string[]): string => {
  let out = '';
  let at = 0;
  for (const [s, e] of literalSpans(text, literals)) {
    out += `${text.slice(at, s)}***`;
    at = e;
  }
  return out + text.slice(at);
};

/** `text` with every class-5, class-6 and class-7 occurrence replaced by `***`. */
export function maskLegOutput(text: string, secrets: readonly string[]): string {
  // B-311: key blocks first, on the raw text — a literal masked inside a banner must not hide
  // the block from its own pattern — then the literals, then class 5.
  return maskLiteralsAndBearers(maskKeys(text), secrets);
}

/** Serialize refused outputs without applying text replacements to JSON syntax. */
export function maskedOutputsJson(outputs: readonly unknown[], secrets: readonly string[]): string {
  const mask = (text: string) => maskLegOutput(text, secrets);
  const json = JSON.stringify(outputs, (_key, value: unknown) => {
    if (typeof value === 'string') return mask(value);
    if (typeof value === 'number') {
      const token = JSON.stringify(value);
      return mask(token) === token ? value : '***';
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;

    const entries = Object.entries(value).map(([key, child]) => ({ key, masked: mask(key), child }));
    // Keep unrelated fields, even if a masked key would collide with one of them.
    const used = new Set(entries.filter(({ key, masked }) => key === masked).map(({ key }) => key));
    const nextSuffix = new Map<string, number>();
    return Object.fromEntries(entries.map(({ key, masked, child }) => {
      if (key === masked) return [key, child];
      let name = masked;
      if (used.has(name)) {
        let suffix = nextSuffix.get(masked) ?? 2;
        do { name = `${masked} (${suffix++})`; } while (used.has(name));
        nextSuffix.set(masked, suffix);
      }
      used.add(name);
      return [name, child];
    }));
  });

  // Class 7 can also match across JSON tokens. Check both spellings the serialized text
  // can carry, and redact whole values instead of replacing bytes of JSON syntax.
  const literals = [...new Set(secrets.filter(Boolean).flatMap((secret) => [secret, JSON.stringify(secret).slice(1, -1)]))];
  const matches = (text: string) => literals.some((literal) => text.includes(literal));
  if (!matches(json)) return json;

  const redact = (value: unknown): unknown => {
    if (!matches(JSON.stringify(value))) return value;
    const masked = Array.isArray(value) ? value.map(redact)
      : value !== null && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, redact(child)]))
        : '***';
    // A match spanning siblings (or involving a field name) may require masking their parent.
    return matches(JSON.stringify(masked)) ? '***' : masked;
  };
  // An archive is a list of independent envelopes. For a match that survives masking
  // within each envelope, omit only those whose serialized text the match touches.
  let entries = (JSON.parse(json) as unknown[]).map((entry) => JSON.stringify(redact(entry)));
  while (entries.length > 0) {
    const masked = `[${entries.join(',')}]`;
    const spans = literalSpans(masked, literals);
    if (spans.length === 0) return masked;
    let start = 1;
    let span = 0;
    const remaining = entries.filter((entry) => {
      const end = start + entry.length;
      while (span < spans.length && spans[span][1] <= start) span++;
      const keep = span === spans.length || spans[span][0] >= end;
      start = end + 1;
      return keep;
    });
    // Class-7 literals are at least eight bytes, so each match touches an envelope.
    if (remaining.length === entries.length) throw new Error('Cannot mask refused-output JSON framing');
    // Scan again: removing envelopes can bring two other envelopes together.
    entries = remaining;
  }
  return '[]';
}

const maskLiteralsAndBearers = (text: string, secrets: readonly string[]): string =>
  maskLiterals(text, secrets).replace(new RegExp(BEARER_TOKEN.source, 'g'), '***');

/** Match against the whole stderr frame, then remove only the framing that survived masking. */
export function maskStderrLine(line: string, frame: '\n' | '\r\n' | undefined, secrets: readonly string[]): string {
  // To the key-block masker, the delimiter is not a second line of key material.
  const masked = maskLiteralsAndBearers(maskKeys(line) + (frame ?? ''), secrets);
  if (frame === undefined || !masked.endsWith('\n')) return masked;
  return frame === '\r\n' && masked.endsWith('\r\n') ? masked.slice(0, -2) : masked.slice(0, -1);
}

/** The end `detail` a failed leg's claim carries (§9.4, B-256): the last line of the leg's error —
 *  for an agent stub, the agent's own last line of output — masked as the log line is, then made
 *  §10.4 free text (no control characters, none of `< > { }`) of at most 200 characters, its
 *  head kept. Null when nothing is left. Baton stores and shows it and never reads it. */
export function failureDetail(error: string, secrets: readonly string[]): string | null {
  const last = maskLegOutput(error, secrets).split('\n').map((l) => l.trim()).filter((l) => l !== '').at(-1) ?? '';
  return boundedDetail(last);
}

/** A refusal is one diagnostic, even when its message spans lines. */
export function refusalDetail(message: string, secrets: readonly string[]): string | null {
  return boundedDetail(maskLegOutput(message, secrets));
}

function boundedDetail(message: string): string | null {
  const text = message.replace(/[\u0000-\u001f\u007f-\u009f<>{}]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (text === '') return null;
  return text.length <= FAILURE_DETAIL_MAX ? text : `${text.slice(0, FAILURE_DETAIL_MAX - 1)}…`;
}

/** §9.4: an end's `detail` is at most 200 characters (src/core/validate.ts `checkEnd`). */
export const FAILURE_DETAIL_MAX = END_DETAIL_MAX;

/** Length of the longest proper prefix that is also a suffix of this line. */
function tailLength(line: string, literal: string, fail: number[]): number {
  let k = 0;
  for (let i = Math.max(0, line.length - literal.length + 1); i < line.length; i++) {
    while (k > 0 && line[i] !== literal[k]) k = fail[k];
    if (line[i] === literal[k]) k++;
  }
  return k;
}

/** Hold the longest tail that could begin a class 7 literal. */
export function holdLiteralTail(text: string, literals: readonly string[]): { head: string; tail: string } {
  let longest = 0;
  for (const literal of literals) {
    const fail = prefixTable(literal.length, (i) => literal.charCodeAt(i));
    longest = Math.max(longest, tailLength(text, literal, fail));
  }
  const cut = text.length - longest;
  return { head: text.slice(0, cut), tail: text.slice(cut) };
}

/** Z scan of `linePrefix + sentinel + literal`: how much of the line matches at each literal
 *  offset. Each scan either reuses a known overlap or extends the furthest match. */
function lineOverlaps(line: string, literal: string): number[] {
  const size = Math.min(line.length, literal.length);
  const base = size + 1;
  const z = new Array<number>(base + literal.length).fill(0);
  const charAt = (i: number) => i < size ? line.charCodeAt(i) : i === size ? -1 : literal.charCodeAt(i - base);
  for (let i = 1, left = 0, right = 0; i < z.length; i++) {
    let k = i < right ? Math.min(right - i, z[i - left]) : 0;
    while (i + k < z.length && charAt(k) === charAt(i + k)) k++;
    z[i] = k;
    if (i + k > right) [left, right] = [i, i + k];
  }
  z.push(0);
  return z.slice(base);
}

/** Advance one literal across line boundaries. For each still-possible prefix length, keep its
 *  earliest start: the histories have the same future, and that start covers all their bytes.
 *  Positions count only line contents, so blank lines cannot grow the buffered text. */
function createBoundaryMatcher(literal: string) {
  const n = literal.length;
  const fail = prefixTable(n, (i) => literal.charCodeAt(i));
  let prefixes = new Map<number, number>();
  return {
    push(line: string, offset: number, boundary: '' | '\n' | '\r\n') {
      const end = offset + line.length;
      const next = new Map<number, number>();
      let first = end;
      let crossed = offset;
      let leading = offset;
      const keep = (length: number, start: number) => {
        next.set(length, Math.min(start, next.get(length) ?? start));
        first = Math.min(first, start);
      };
      for (let k = tailLength(line, literal, fail); k > 0; k = fail[k]) keep(k, end - k);

      const crlf = boundary === '\r\n';
      if (boundary && (literal[0] === '\n' || (crlf && literal[0] === '\r'))) prefixes.set(0, offset);
      if (prefixes.size > 0) {
        // Comparing the line separately at every active prefix is quadratic on repeats.
        const overlap = lineOverlaps(line, literal);
        const extend = (k: number, start: number) => {
          const matched = overlap[k];
          if (k + matched === n) {
            if (start < offset) crossed = Math.max(crossed, offset + matched);
            else leading = Math.max(leading, offset + matched);
          } else if (matched === line.length) {
            keep(k + matched, start);
          }
        };
        for (const [k, start] of prefixes) {
          if (k > 0) extend(k, start); // a wrapped value: omit the framing boundary
          if (boundary && literal[k] === '\n') extend(k + 1, start);
          if (crlf && literal[k] === '\r') {
            // The CR may belong to the literal, whether the LF does or not.
            extend(k + 1, start);
            if (literal[k + 1] === '\n') extend(k + 2, start);
          }
        }
      }
      prefixes = next;
      return { first, crossed, leading };
    },
    reset() { prefixes.clear(); },
  };
}

function completeLiterals(text: string, literals: readonly string[]) {
  const matches: { start: number; end: number }[] = [];
  for (const literal of literals) {
    for (let start = text.indexOf(literal); start !== -1; start = text.indexOf(literal, start + 1)) {
      matches.push({ start, end: start + literal.length });
    }
  }
  return matches.sort((a, b) => a.start - b.start || b.end - a.end);
}

/** R-BTN-144 across a stream, which a line-at-a-time sink cannot do. Class 6's key block is
 *  `src/shared/mask.mjs`'s stream (`createMasker`: a block's lines are held until its `END` line
 *  or `KEY_HOLD` bytes, and classes 5 and 6 are masked on every line as it leaves) — each line
 *  is masked of its class-7 literals and handed to that stream, never the other way round: a
 *  block's body lines must reach the holder as they came, or the holder never sees the block.
 *  Class 7 is masked here, as each line is handed on: the tail `holdLiteralTail` says a literal
 *  still extends is held back, unlogged, until the next line completes the literal (masked as
 *  one) or shows it will never complete — and a hold that never completes leaves as `***`,
 *  never verbatim, for its bytes may be the literal's own.
 *  That includes a disproved hold shorter than `MIN_SECRET_BYTES`: it stays masked (B-373, the
 *  owner's answer of 2026-11-30 to B-316's criterion (c)). The bound is on a literal's length,
 *  never on a hold's.
 *
 *  Three rules keep every byte of a literal out of the log (S-BTN-119):
 *  - the hold never cuts a literal the text holds whole: the run of literals the cut crosses
 *    leaves as `***` with the head, and its bytes past the cut are held only as the next
 *    literal's possible start (a value's last bytes can begin another's: `…9f2c71`, `1abc…`);
 *  - held bytes are masked whatever the next line does — the hold is one masked run with any
 *    literal it is part of — and bytes that already left as such a `***` never leave again,
 *    neither in clear nor as a second `***` of their own;
 *  - literals are masked as merged runs (`literalSpans`), never one after another.
 *
 *  Boundary interpretations stay live until disproved: with the newline the framing ate, or
 *  without it (the value wrapped). CRLF also admits the CR as literal data before a wrap.
 *  Match spans refer to the same line content in each interpretation, so mask their union.
 *  `push` takes one line (never with its `\n`: the stream's own) and returns what may leave
 *  now, joined by `\n` — `''` while a block, or a tail, is held; `flush` returns the rest at
 *  the stream's end: the `***` a held tail leaves and an unclosed block's. */
export function createLegMasker(secrets: readonly string[], refresh: () => readonly string[] = () => []) {
  // Keep raw CR as a matchable character, as well as the LF spelling for normalized output.
  // Drop a final LF so a value can be masked without waiting for another line.
  const literals = [...new Set(secrets.flatMap((secret) => [secret, secret.replace(/\r\n/g, '\n')])
    .map((secret) => secret.replace(/\n$/, '')).filter((secret) => secret !== ''))];
  const block = createMasker();
  const matchers = literals.map(createBoundaryMatcher);
  const known = new Set(literals);
  let offset = 0;
  let boundary: '' | '\n' | '\r\n' = '';
  // What is held back, unlogged: a tail some literal may still extend.
  let held = '';
  // How many of `held`'s leading bytes already left, as part of a `***` (a literal the hold's
  // cut crossed): those bytes leave again as nothing, never in clear and never as more `***`.
  let gone = 0;
  const load = () => {
    for (const token of refresh()) {
      if (known.has(token)) continue;
      known.add(token);
      literals.push(token);
      const matcher = createBoundaryMatcher(token);
      if (held) matcher.push(held, offset - held.length, '');
      matchers.push(matcher);
    }
  };
  const said: string[] = [];
  const out = (text: string) => {
    for (const line of text.split('\n')) said.push(block.push(line));
  };
  const take = (line: string) => {
    const text = held + line;
    const hold = held.length;
    const base = offset - hold;
    const end = offset + line.length;
    let first = end;
    let crossed = offset;
    let leading = offset;
    for (const matcher of matchers) {
      const match = matcher.push(line, offset, boundary);
      first = Math.min(first, match.first);
      crossed = Math.max(crossed, match.crossed);
      leading = Math.max(leading, match.leading);
    }
    const cut = first - base;
    const spans = literalSpans(line, literals).map(([s, e]): [number, number] => [s + hold, e + hold]);
    // Every crossing that started in the hold overlaps its mask. A match starting on a bare
    // boundary, without touching held characters, is a separate run unless the spans overlap.
    if (hold > 0) spans.push([0, crossed - base]);
    if (leading > offset) spans.push([hold, leading - base]);
    let text_ = '';
    let at = 0;
    let nextGone = Math.max(0, gone - cut);
    for (const [s, e] of mergeSpans(spans)) {
      if (s >= cut) break;
      // The run's bytes this push lets go: masked, unless every one of them already left.
      const emitsNew = !(s === 0 && Math.min(e, cut) <= gone);
      text_ += text.slice(at, s) + (emitsNew ? '***' : '');
      at = Math.min(e, cut);
      if (emitsNew && e > cut) nextGone = Math.max(nextGone, e - cut);
      if (e === hold && at < cut) text_ += '\n';
    }
    text_ += text.slice(at, cut);
    if (text_ !== '' || cut > 0) out(text_);
    held = text.slice(cut);
    gone = Math.min(nextGone, held.length);
    offset = end;
  };
  // B-311: a key block is recognized on the raw line, before any literal is masked — a literal
  // that overlaps a banner must not break the banner and leak the block. While a block is held
  // its lines go to the block stream as they came; the literal state restarts after it.
  let keyBytes = -1;
  const restart = () => {
    if (held !== '' && gone < held.length) said.push(block.push('***'));
    held = '';
    gone = 0;
    offset = 0;
    boundary = '';
    for (const matcher of matchers) matcher.reset();
  };
  return {
    push(line: string, frame: '\n' | '\r\n' = '\n'): string {
      load();
      said.length = 0;
      if (keyBytes >= 0) {
        keyBytes += line.length + 1;
        said.push(block.push(line));
        if (KEY_END.test(line) || keyBytes >= KEY_HOLD) keyBytes = -1;
        return said.filter(Boolean).join('\n');
      }
      const open = line.search(KEY_BEGIN);
      if (open >= 0) {
        // What precedes the banner on its line is ordinary text, masked as any other line.
        if (open > 0) take(line.slice(0, open));
        restart();
        const rest = line.slice(open);
        said.push(block.push(rest));
        keyBytes = rest.length;
        return said.filter(Boolean).join('\n');
      }
      take(line);
      boundary = frame;
      return said.filter(Boolean).join('\n');
    },
    flush(): string {
      said.length = 0;
      // The stream ended inside what may be a literal: those bytes leave masked, not verbatim —
      // unless every one of them already left as the `***` of a literal the head held whole.
      if (held !== '' && gone < held.length) said.push(block.push('***'));
      held = '';
      gone = 0;
      offset = 0;
      boundary = '';
      keyBytes = -1;
      for (const matcher of matchers) matcher.reset();
      said.push(block.flush());
      return said.filter(Boolean).join('\n');
    },
  };
}

/** `runner.json`'s location — `$BATON_CONFIG`, else `$XDG_CONFIG_HOME` (or `~/.config`) beside
 *  `baton/runner.json`, the default §5.6 names. */
export function runnerConfigPath(env: Record<string, string | undefined> = process.env): string {
  if (env.BATON_CONFIG) return resolve(env.BATON_CONFIG);
  return join(env.XDG_CONFIG_HOME || join(env.HOME || homedir(), '.config'), 'baton', 'runner.json');
}

/** Whether `path` lies under a directory named `.baton` — where a checkout keeps its own settings
 *  (a home's, a course's), which are a repository's files and never a runner host's configuration:
 *  no `mask_env` of a repository may name a credential of the runner's host. */
export function underBatonDirectory(path: string): boolean {
  return resolve(path).split(/[\\/]/).includes('.baton');
}

/** R-BTN-144 class 7: the names `runner.json` `mask_env` lists, or null for a file that is absent
 *  or not JSON — a runner with no readable configuration masks by name alone. A `mask_env` that
 *  is not a list of names refuses the runner at start, as the file's other settings do, and so
 *  does a file that is not JSON but says `mask_env` somewhere: the operator asked for masking by
 *  name, and a trailing comma must not turn that off in silence. */
export function readMaskEnv(path: string, read: (path: string) => string = (file) => readFileSync(file, 'utf8')): string[] | null {
  let text: string;
  try {
    text = read(path);
  } catch {
    return null;
  }
  let config: unknown;
  try {
    config = JSON.parse(text) as unknown;
  } catch {
    // A file that is not JSON carries no name a runner could trust: none are masked from it —
    // unless it names mask_env, when the refusal above says the list cannot be read.
    if (/\bmask_env\b/.test(text)) throw new Error(`${path}: not JSON, so its mask_env cannot be read (R-BTN-144)`);
    return null;
  }
  const maskEnv = config && typeof config === 'object' && !Array.isArray(config) ? (config as { mask_env?: unknown }).mask_env : undefined;
  if (maskEnv === undefined) return [];
  if (!Array.isArray(maskEnv) || !maskEnv.every((n) => typeof n === 'string' && n.trim() !== '')) {
    throw new Error(`${path}: mask_env must be a list of environment variable names (R-BTN-144)`);
  }
  return maskEnv as string[];
}

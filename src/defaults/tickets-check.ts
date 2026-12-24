// tickets-check.ts — `baton tickets check` (BATON_SPEC R-BTN-74, §4.4; B-111): runs a
// repository's ticket source — an ejected `.baton/tickets.mjs`, else the CLI's markdown default —
// exactly as `baton repo sync` reads it, and checks what it would post, without posting: the
// source's own refusals, the board post's validation (the core's `checkPayload`, so a pull
// request fails on what the sync would refuse), every `depends_on` naming a live or closed
// ticket, and the dependencies forming no cycle (including Markdown waits_for). For the built-in source, behind
// `.baton/baton.json`'s `check.depends_line`, each body's `**Depends on:**` line against its
// `depends_on` — a dependency written only in prose hides a loop the cycle check cannot see.
// Two process guards over the live tickets' files (tickets-rules.ts, 2026-11-03): behind
// `check.sections_since`, a ticket filed on or after that day without `### Trust` and
// `### Invariants` is a finding, and behind `check.sections_from_id` a ticket at or above that id
// without a `_filed` line is one too, so a shallow clone decides them; and every live ticket citing a rule the spec's history amended
// after the ticket answered for it (filed, or re-read) is reported — a count and a line each,
// never a finding, so a ruling cannot turn every older ticket's pull request red.
// Course code in the CLI, never core (§2b): defaults import core, never the reverse.
import { git } from './git.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { bodyDependencies, checkPayload, checkTicketDependencyFields, dependsCycle, dependsCycles } from '../core/board';
import { localDependencyId, legacyTicketWaits, postedTicketWaits } from '../core/ticketWaits';
import { LOCAL_ID } from '../core/validate'; // the board's own grammar, cited below (§4.4)
import { splitFrontmatter } from '../shared/ticketPr.mjs';
import { readItems } from './read-items';
import { DIBBER_PACKAGE, DIBBER_VERSION, readDibberConfig, storeSettings } from './dibber';
import { ownRepositoryId } from './remote-slug';
import { joinParts, SPEC_DIR, specParts } from '../../scripts/lib/specParts.mjs';
import { ruleStatuses } from '../../scripts/spec-ledger.mjs';
import { filingWarnings, ticketProse } from './tickets-filing';
import { atOrAbove, filedDate, filingDate, firstCommits, historyEntries, isShallow, missingSections, proposalRuleLinks, proposalRuleNotes, rulesConfig, sectionGaps, sectionHint, sectionsDate, sectionsExempt, sectionsFromId, sectionsSince, staleRules, staleSummary, type RulesConfig, type StaleRule } from './tickets-rules';
import { parseFrontmatter, ticketsMarkdown, type MarkdownFile, type MarkdownSettings, type TicketsResult } from './tickets-markdown';
import { checkGitAnswer } from './git-answer';

/** The ids a `**Depends on:**` line may name, as prose writes them (B-111, round 1): an
 *  id-shaped token — a prefix and a number, `B-2`, `R3-1205`, `R-BTN-83` — which the board
 *  would admit once its prefix is whole. The board's own `LOCAL_ID`
 *  (`[A-Za-z0-9][A-Za-z0-9._-]{0,63}`) is right for `depends_on`'s list and wrong for prose: read
 *  over a sentence it takes `none.`, `the` and `and` for ids (round 1, 1-A-0). The prefix's own
 *  dashes are part of it (`R-BTN-83` is never `BTN-83`), so the pattern refuses a token that
 *  starts mid-id: a `-` or an alphanumeric directly before the match, or a letter, digit or
 *  underscore directly after the number, means the token is something else (round 2, 2-r0-1).
 *  A full stop after it is usually the sentence's (`… see B-2.`), so only a stop followed by
 *  more token (`B-4.1`) is part of the id (round 3, 3-r1-1) — except a wiki link's `.md`/`.mdx`
 *  (`[[R3-1128.mdx]]`, docs' form: 117 of its 218 lines, round 4, 4-r2-0).
 *  B-113: a token may carry another repository's id before it — `baton:B-111`, the repository
 *  id exactly as Baton registers it (`^[a-z][a-z0-9-]{0,39}$`), a colon, then the local id — so
 *  the comparison reads a qualified dependency as one token, never its local half alone. */
const ID_TOKEN = /(?<![A-Za-z0-9._-])((?:[a-z][a-z0-9-]{0,39}:)?[A-Za-z](?:[A-Za-z0-9]*|[A-Za-z0-9]*(?:-[A-Za-z0-9]+)*)-\d+[a-z]?)(?![A-Za-z0-9_]|\.(?!mdx?(?![A-Za-z0-9]))[A-Za-z0-9])/g;

/** The ticket ids a markdown ticket's body names on its `**Depends on:**` line, or null when it
 *  has no such line (B-111). The body is the file's text with its frontmatter blanked; the line
 *  itself — the first marker outside a fenced block, running to the next blank or `**Label:**`
 *  line — is core's `bodyDependencies` (`src/core/board.ts`), the one algorithm, so this and the
 *  board's own reading cannot disagree (rounds 1-2). `none` is the empty list, as `depends_on:
 *  []` is (§4.4's own spelling). */
export function dependsLine(text: string, idPattern: RegExp = ID_TOKEN): string[] | null {
  const { body } = splitFrontmatter(text);
  // A pattern without the token boundary would read prose words; the boundary is this module's.
  const cited = bodyDependencies(body, new RegExp(idPattern.source, idPattern.flags.includes('g') ? idPattern.flags : `${idPattern.flags}g`));
  return cited == null ? null : cited.filter((id) => id.toLowerCase() !== 'none');
}

/** S-BTN-172 (B-421): a cue directly introducing an id or a list of ids, not a prose parser.
 *  Markdown link labels count as mentions; link destinations and fenced examples do not. */
function prosePrerequisites(text: string): Set<string> {
  const ids = new Set<string>();
  const paragraph: string[] = [];
  const scan = () => {
    const prose = paragraph.join(' ').replace(/\[\[([^\]]+?)\.mdx?\]\]/g, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    paragraph.length = 0;
    let listEnd: number | undefined;
    for (const match of prose.matchAll(ID_TOKEN)) {
      const before = prose.slice(0, match.index);
      const cue = /\b(?:needs|requires|after)\s+[`*_]*$/i.test(before);
      const next = listEnd !== undefined && /^[`*_]*(?:,\s*(?:and\s+)?|\s+and\s+)[`*_]*$/i.test(before.slice(listEnd));
      if (cue || next) {
        ids.add(match[1]);
        listEnd = match.index + match[0].length;
      } else listEnd = undefined;
    }
  };
  for (const line of ticketProse(text)) {
    if (!line.trim()) {
      scan();
      continue;
    }
    // Keep soft wraps, but do not carry a cue into a new list item, heading or quote.
    const heading = /^\s*#{1,6}\s/.test(line);
    if (heading || /^\s*(?:>|(?:[-+*]|\d+[.)])\s)/.test(line)) scan();
    paragraph.push(line.trim());
    if (heading || /(?: {2,}|\\)$/.test(line)) scan();
  }
  scan();
  return ids;
}

/** One finding, as `baton tickets check` prints it: `path: message`. */
export interface TicketFinding {
  path: string;
  message: string;
}

export interface TicketsCheckResult {
  findings: TicketFinding[];
  /** What was checked: the tickets the source posted, and the closed list it built. */
  counts: { tickets: number; closed: number };
  /** The live tickets citing a rule amended since they answered for it — reported, never a
   *  finding; present only when there is one. */
  stale?: { path: string; since: string; rules: StaleRule[] }[];
  /** Advice about ticket prose and what the check could not judge — never findings. */
  notes?: string[];
}

/** `.baton/baton.json`'s `check` settings (B-111). */
export interface CheckSettings {
  /** Compare each markdown ticket's `**Depends on:**` body line with its `depends_on`
   *  (`check: {depends_line: true}`). Off, no line is read. */
  depends_line?: boolean;
  /** The day (`YYYY-MM-DD`) from which a live ticket filed on it or later — its `_filed` Status
   *  line, else its file's first commit — must carry `### Trust` and `### Invariants`
   *  (`check: {sections_since: "2026-11-03"}`). Absent, off. */
  sections_since?: string;
  /** The first ticket id (`B-176`) that must carry a `_filed` Status line — a finding without
   *  one — and is judged by it, so the sections check is decided in a shallow clone too; ids below
   *  it, and other prefixes', are dated by `_filed` or first commit (`check: {sections_from_id:
   *  "B-176"}`). Absent, none must. Needs `sections_since`. */
  sections_from_id?: string;
  /** Where the amendments are and the rule ids they name, for the stale-rule report:
   *  `{history: "spec/BATON_SPEC_HISTORY.md", prefix: "R-BTN"}` unless set. No file, no report. */
  rules?: Partial<RulesConfig>;
  /** Replace the default owner-only phrases used in outside-need advice (B-589). */
  owner_only_phrases?: string[];
}

interface DibberFinding { rule: string; file: string; message: string }

/** S-BTN-189: let the pinned checker decide what it owns. `check` never calls the
 * coordinator. If its result is unavailable or unrecognised, keep Baton's finding. */
function dibberFindings(root: string): DibberFinding[] {
  const run = spawnSync('npx', ['--yes', '--ignore-scripts', `${DIBBER_PACKAGE}@${DIBBER_VERSION}`, 'check', '--json'], {
    cwd: root, encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL', maxBuffer: 8 << 20,
  });
  if (run.error || run.status !== 1) return [];
  try {
    const report = JSON.parse(run.stdout);
    if (report?.ok !== false || !Array.isArray(report.errors)) return [];
    return report.errors.filter((entry: Partial<DibberFinding> | null) =>
      typeof entry?.rule === 'string' && typeof entry.file === 'string' && typeof entry.message === 'string');
  } catch {
    return [];
  }
}

/** Dibber reports every repeated id against its first file, which may not be ours. */
function dibberDuplicateFiles(errors: DibberFinding[], id: string): Set<string> {
  const prefix = `the id \`${id}\` is already taken by `;
  const suffix = '; an id is never reused';
  const files = new Set<string>();
  for (const { rule, file, message } of errors) {
    if (rule !== 'R-DIB-4' || !message.startsWith(prefix) || !message.endsWith(suffix)) continue;
    const first = message.slice(prefix.length, -suffix.length);
    if (!first || first === file) continue;
    files.add(first);
    files.add(file);
  }
  return files;
}

/** Check a repository's ticket source without posting it, as `baton tickets check` does (B-111):
 *  loads the source exactly as the sync's `readBoard` does — `.baton/tickets.mjs` when the
 *  repository has one, else the markdown default over `items` — and reports, as one string each:
 *  - the source's own refusals (a duplicate id, an unknown `repos` short name, an `order` that is
 *    not a number), which the sync throws and a pull request must fail on instead;
 *  - the board post's validation, run locally (`checkPayload`, §4.4): ids, courses, paths, lists,
 *    and the dependency cycle the board refuses — once, against the first ticket's file;
 *  - a `depends_on` or Markdown `waits_for` naming no live or closed ticket of this repository;
 *  - with `check.depends_line` (the markdown source only), each body's `**Depends on:**` line
 *    against its `depends_on`, both ways.
 *  The `parent` edge is not read as a dependency: the markdown source turns a parent into its
 *  children's `blocked_by`, never into a `depends_on` a rule order could wait on, so a parent
 *  cycle is not one the board holds. A cycle finding names the first ticket's file. The check
 *  reads; it never writes. `settings` overrides the file's, as `readBoard`'s caller does. */
export async function checkTickets(root: string, settings: MarkdownSettings = {}, check: CheckSettings = {}, opts: { today?: string; boardDone?: () => Promise<ReadonlySet<string>>; filingId?: string; stagedAnswers?: boolean } = {}): Promise<TicketsCheckResult> {
  const findings: TicketFinding[] = [];
  const settingsPath = join(root, '.baton', 'baton.json');
  if (!existsSync(settingsPath)) throw new Error(`${root} has no .baton/baton.json — run \`baton repo init\` first`);
  let batonJson: { items?: string; default_course?: string; repos?: Record<string, string> };
  try {
    batonJson = JSON.parse(readFileSync(settingsPath, 'utf8')) as typeof batonJson;
  } catch (e) {
    throw new Error(`.baton/baton.json is not JSON: ${(e as Error).message.split('\n')[0]}`);
  }
  // Custom sources get the old context unless they declare that they read the Dibber store.
  const used: MarkdownSettings = {
    items: settings.items ?? batonJson.items ?? 'tickets',
    default_course: settings.default_course ?? batonJson.default_course,
    repos: settings.repos ?? batonJson.repos,
  };
  const ctx = { root, settings: used };

  // The ticket source: the repository's own, else the markdown default — readBoard's order. A
  // source that throws is itself the finding: its message already opens with the file to fix.
  const own = join(root, '.baton', 'tickets.mjs');
  // Whether the repository has its own source: asked by reading it, never by a truthiness test,
  // so no optimisation of this module can turn the path into `false` (it did once, in esbuild).
  const ownSource = existsSync(own);
  const markdown = !ownSource;
  let markdownWaits = markdown;
  let markdownAnswers = markdown;
  let dibberManaged = false;
  const useDibberStore = () => {
    const config = readDibberConfig(root);
    const items = storeSettings(config, batonJson).items ?? 'tickets';
    used.items = settings.items ?? items;
    dibberManaged = config !== null && used.items === items;
  };
  let result: TicketsResult;
  let files: MarkdownFile[] = [];
  let dibberErrors: DibberFinding[] | undefined;
  const dibberReport = () => dibberManaged ? (dibberErrors ??= dibberFindings(root)) : [];
  const dibberReports = (match: (entry: DibberFinding) => boolean) => dibberReport().some(match);
  const repoPath = (...path: string[]) => relative(root, join(root, ...path)).split(sep).join('/');
  try {
    if (ownSource) {
      const mod = (await import(`${pathToFileURL(own).href}?at=${headOf(root)}`)) as { default?: { tickets?: (ctx: unknown) => Promise<TicketsResult>; markdownWaits?: unknown; markdownAnswers?: unknown; versions?: unknown; dibberStore?: unknown } };
      if (typeof mod.default?.tickets !== 'function') throw new Error('.baton/tickets.mjs default-exports no tickets(ctx)');
      markdownWaits = mod.default.markdownWaits === true;
      markdownAnswers = mod.default.markdownAnswers === true && mod.default.versions === 'pinned';
      if (mod.default.dibberStore === true) useDibberStore();
      result = await mod.default.tickets(ctx);
    } else {
      useDibberStore();
      files = readItems(root, used.items);
      result = ticketsMarkdown(files, used);
    }
  } catch (e) {
    // The marker survives bundling an ejected reader (unlike instanceof). Do not delegate a
    // duplicate involving files Dibber does not consider tickets, or one in a custom store.
    const cause = (e as Error)?.cause as { code?: string; id?: string; files?: string[] } | undefined;
    if (cause?.code === 'markdown-duplicate-id' && typeof cause.id === 'string'
      && Array.isArray(cause.files) && cause.files.length === 2 && cause.files[0] !== cause.files[1]
      && cause.files.every((file) => typeof file === 'string')) {
      const [a, b] = cause.files.map((file) => repoPath(used.items ?? 'tickets', file));
      const duplicates = dibberDuplicateFiles(dibberReport(), cause.id);
      if (a !== b && duplicates.has(a) && duplicates.has(b)) {
        return { findings: [], counts: { tickets: 0, closed: 0 }, notes: ['baton tickets check: projection unavailable; run dibber check for the duplicate ticket id'] };
      }
    }
    // The source's own message, passed through as it came — the markdown source names the file
    // to fix (`tickets/B-4.mdx: id B-4 already appears in …`), so the finding's path is the
    // folder it was read from; a source that fails without naming one is `.baton/tickets.mjs`'s
    // (`default-exports no tickets(ctx)`), and its own path is the finding's.
    const message = (e as Error)?.message ?? String(e);
    const path = message.startsWith('.baton/tickets.mjs') ? '.baton/tickets.mjs'
      : message.startsWith('.dibber/config.json:') ? '.dibber/config.json' : (used.items ?? 'tickets');
    return { findings: [{ path, message }], counts: { tickets: 0, closed: 0 } };
  }
  if (!result || !Array.isArray(result.tickets) || !Array.isArray(result.closed)) {
    return { findings: [{ path: '.baton/tickets.mjs', message: '.baton/tickets.mjs tickets(ctx) returned no {tickets, closed}' }], counts: { tickets: 0, closed: 0 } };
  }
  const counts = { tickets: result.tickets.length, closed: result.closed.length };

  // The board post's validation, run here so a pull request fails instead of the sync: the one
  // throw it makes is one finding — the validator names its field (`tickets[3].requires: …`) — at
  // `board`, or, a cycle, at the first ticket's file, which the author opens.
  // B-113 (§3.1, round 1): this repository's own id spelled qualified reads as the local id
  // alone — in the cycle graph here, in `checkPayload` (which the board's own judgment passes
  // the repository's id), and in the known-ticket finding below.
  const ownId = ownRepositoryId(root, used.repos ?? {});
  const selfAsLocal = (d: string): string => localDependencyId(ownId, d);
  const liveIds = new Set(result.tickets.map((t) => t.id));
  for (const c of result.closed) liveIds.delete(c.id);
  const live = result.tickets.filter((t) => liveIds.has(t.id));
  const fileOf = new Map(result.tickets.map((t) => [t.id, t.path]));
  const dependencyFields = (t: (typeof live)[number]) => {
    try { checkTicketDependencyFields(t); } catch { return { depends_on: [], waits_for: [] }; } // checkPayload reports the malformed input below.
    const arena = ownId ?? ''; // no forge-to-arena mapping in a detached/offline store
    const ids = (waits: ReturnType<typeof postedTicketWaits>) =>
      waits.flatMap((w) => w.target.kind === 'ticket' ? [w.target.declaredId] : []);
    return {
      depends_on: ids(legacyTicketWaits(arena, t.id, { depends_on: t.depends_on })),
      waits_for: markdownWaits ? ids(postedTicketWaits(arena, t.id, t.depends_at ?? [], t.depends_at_origins)) : [],
    };
  };
  const declaredIds = (t: (typeof live)[number]) => Object.values(dependencyFields(t)).flat().map(selfAsLocal);
  const loops = dependsCycles(live.map((t) => ({ id: t.id, depends_on: declaredIds(t) })));
  const cycles = loops.map((loop) => `a dependency cycle: ${loop.join(' → ')}`);
  const byId = new Map(live.map((t) => [t.id, t]));
  // Each cycle is checked first so that its finding takes a file, and the board's own answer for
  // it — the same sentence, after `tickets.depends_on:` — is then not printed a second time (the
  // board names the first, so a second loop is the check's alone: round 1, 1-A-2). A cycle does
  // not stop the rest: the validator is one throw, and the findings after it are the same post's.
  for (const [i, message] of cycles.entries()) {
    const loop = loops[i];
    // The same directed cycle may start at a different vertex in Dibber's report.
    const ring = loop.slice(0, -1);
    if (ring.every((id, j) => byId.get(id)?.depends_on?.includes(loop[j + 1])) &&
      dibberReports(({ rule, message }) => rule === 'R-DIB-8' && ring.some((id, j) =>
        message === `dependencies form a cycle: ${[...ring.slice(j), ...ring.slice(0, j), id].join(' → ')}`))) continue;
    findings.push({ path: fileOf.get(loop[0]) ?? 'board', message });
  }
  try {
    checkPayload({ sha: '0'.repeat(40), parent_sha: null, observation: 1, tickets: result.tickets, closed: result.closed }, ownId ?? undefined);
  } catch (e) {
    const message = (e as Error).message ?? String(e);
    if (!cycles.some((cycle) => message.includes(`: ${cycle}`))) findings.push({ path: 'board', message });
  }

  // 1-A-6: a repository with its own source has no markdown body to compare — the setting does
  // nothing there, and saying so once beats a silent no-op for the operator who set it.
  if (!dibberManaged && check?.depends_line && ownSource) findings.push({ path: '.baton/tickets.mjs', message: 'check.depends_line is on, but this repository\'s tickets come from its own source — there is no markdown **Depends on:** line to compare' });

  // Every dependency names a live or a closed ticket of this repository (all of these are). A
  // source may post an id twice (the board says so), so the same sentence on the same file is
  // printed once, never once per posting.
  const known = new Set([...liveIds, ...result.closed.map((c) => c.id)]);
  const filingId = opts.filingId == null ? undefined : selfAsLocal(opts.filingId);
  if (filingId != null && !known.has(filingId)) throw new Error(`${opts.filingId}: no such ticket in this store`);
  const said = new Set(findings.map((f) => `${f.path}\u0000${f.message}`));
  const add = (f: TicketFinding): void => {
    const key = `${f.path}\u0000${f.message}`;
    if (!said.has(key)) findings.push(f);
    said.add(key);
  };
  // A qualified id (B-113) names another repository's ticket: not this repository's to check —
  // `baton tickets check <id> --claimable` resolves it through the repos map, the sync's dependencies read
  // against its board, and the post's judgment refuses what neither resolves. This
  // repository's own id spelled qualified is the local id's own (§3.1), checked as one.
  for (const t of live) {
    const at = typeof t.path === 'string' ? t.path : (used.items ?? 'tickets');
    if (markdownAnswers && t.path) try {
      checkGitAnswer(root, t.id, t.path, t.course?.answer, opts.stagedAnswers === true);
    } catch (error) {
      add({ path: at, message: `answer: ${(error as Error).message}` });
    }
    for (const [field, ids] of Object.entries(dependencyFields(t))) for (const dep of ids) {
      const local = selfAsLocal(dep);
      if (local.includes(':') || known.has(local)) continue;
      if (dibberManaged && field === 'depends_on' && typeof t.path === 'string' && t.path && !dep.includes(':')) {
        const filePath = repoPath(t.path);
        if (dibberReports(({ rule, file, message }) => rule === 'R-DIB-8' && file === filePath &&
          message === `\`depends_on\` names \`${dep}\`, which is not a ticket in this store`)) continue;
      }
      add({ path: at, message: `${field} names ${dep}, which is neither live nor closed` });
    }
  }

  // The markdown source's body line (B-111): `**Depends on:**` names exactly `depends_on`.
  if (!dibberManaged && markdown && check.depends_line === true) {
    // 4-r2-1: only this repository's own ticket ids count. A line cites requirement and scenario
    // ids too (`R-FH-40/41/42`, `S-BTN-62`) — fieldhouse's check reads ids of its own prefix
    // (`^FLDH-\d+$`, `.baton/baton.json`'s ticket_prefix), so those are prose there and here.
    const ownIds = new Set([...result.tickets.map((t) => t.id), ...result.closed.map((c) => c.id)]);
    const prefixes = new Set([...ownIds].map((id) => id.replace(/\d+[a-z]?$/, '')));
    // B-113: a qualified id is this comparison's when its repository is one the repos map names
    // (the own repository included, a key of its own map) — its local half alone is not: the
    // line names `baton:B-111` or nothing, and `B-111` alone would be another repository's id
    // read as prose.
    const reposNamed = new Set(Object.keys(used.repos ?? {}));
    const isMine = (id: string): boolean => ownIds.has(id)
      || prefixes.has(id.replace(/\d+[a-z]?$/, ''))
      || (id.includes(':') && reposNamed.has(id.slice(0, id.indexOf(':'))));
    const texts = new Map(files.map((f) => [`${(used.items ?? 'tickets').replace(/\/$/, '')}/${f.path}`, f.text]));
    for (const t of result.tickets) {
      if (t.path == null) continue; // a pathless ticket has no body line to compare
      const text = texts.get(t.path);
      if (text == null) continue;
      const named = dependsLine(text);
      if (named == null) continue; // a ticket with no such line is not compared
      const deps = t.depends_on ?? [];
      for (const id of named.filter(isMine)) if (!deps.includes(id)) add({ path: t.path, message: `**Depends on:** names ${id}, which depends_on does not` });
      for (const id of deps) if (!named.includes(id)) add({ path: t.path, message: `depends_on names ${id}, which **Depends on:** does not` });
    }
  }

  // The live tickets' own files, whichever source posted them: the two process guards read them.
  // Each is dated by the day it was filed — its `_filed` line, else its file's first commit — and
  // never by a later edit. In a shallow clone the boundary commit would date every file older than
  // it, so the stale report is skipped there, and a ticket it cannot date is said, not passed.
  const since = sectionsSince(check);
  const fromId = sectionsFromId(check);
  const rules = rulesConfig(check);
  const historyPath = join(root, rules.history);
  const entries = existsSync(historyPath) ? historyEntries(readFileSync(historyPath, 'utf8')) : [];
  const shallow = isShallow(root);
  const reportStale = entries.length > 0 && !shallow;
  const firsts = since || reportStale ? firstCommits(root, used.items ?? 'tickets') : new Map();
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const stale: NonNullable<TicketsCheckResult['stale']> = [];
  const undetermined: string[] = [];
  const notes: string[] = [];
  const proposalLinks = proposalRuleLinks(root);
  let filing: { ticket: typeof live[number]; path: string; text: string } | undefined;
  for (const t of live) {
    // A pathless ticket (a tracker source's) has no file to read: the sections and stale-rule
    // checks are over files, so it is not judged by them.
    if (typeof t.path !== 'string' || !/\.mdx?$/i.test(t.path) || !existsSync(join(root, t.path))) continue;
    const text = readFileSync(join(root, t.path), 'utf8');
    if (t.id === filingId) filing = { ticket: t, path: t.path, text };
    if (filingId == null || t.id === filingId) {
      for (const note of proposalRuleNotes(text, proposalLinks)) notes.push(`${t.path}: ${note}`);
    }
    if (filingId == null) {
      for (const warning of filingWarnings(text, Boolean(t.outside_needs?.length), { ownerOnlyPhrases: check.owner_only_phrases })) {
        notes.push(`${t.path}: ${warning}`);
      }
      const declared = new Set(declaredIds(t));
      const cited = new Set([...prosePrerequisites(text)].map(selfAsLocal));
      for (const id of cited) {
        if (id !== t.id && liveIds.has(id) && !declared.has(id)) {
          notes.push(`${t.path}: possible prerequisite ${id} is not in depends_on (advice, not a finding)`);
        }
      }
    }
    const first = firsts.get(t.path);
    const filed = filingDate(text, first, today);
    // Trust and Invariants, for a ticket filed on or after the cutover — not a project page, which
    // builds nothing, nor a request ticket or a leg's child, whose course's legs write the
    // work's own tickets (sectionsExempt). A ticket at or above `sections_from_id` carries a
    // `_filed` line, so it is judged in a depth-1 clone too; each is dated by the later of that
    // line and the first commit git shows (sectionsDate).
    if (since && !sectionsExempt(parseFrontmatter(text))) {
      const isNew = fromId != null && atOrAbove(t.id, fromId);
      if (isNew && !filedDate(text)) add({ path: t.path ?? (used.items ?? 'tickets'), message: `${t.id} is at or above check.sections_from_id (${check.sections_from_id}) and has no \`_filed YYYY-MM-DD\` line in its ## Status — the line \`baton ticket new\` writes; add the day it was filed` });
      const missing = missingSections(text);
      const when = sectionsDate(text, first, today);
      if (missing.length) {
        if ('undetermined' in when) {
          if (!isNew) undetermined.push(t.id);
        } else if (when.date >= since) {
          const { absent } = sectionGaps(text);
          for (const s of missing) add({ path: t.path ?? (used.items ?? 'tickets'), message: `filed ${when.date}, on or after check.sections_since (${since}), and ${absent.includes(s) ? `has no ### ${s} section` : `its ### ${s} section is empty or still the skeleton's placeholder`} — ${sectionHint(s)}` });
        }
      }
    }
    // Rules amended since the ticket answered for them: reported, never a finding.
    if ((filingId == null || t.id === filingId) && reportStale && 'date' in filed) {
      const amended = staleRules(text, filed.date, entries, rules.prefix);
      if (amended.length) stale.push({ path: t.path ?? (used.items ?? 'tickets'), since: filed.date, rules: amended });
    }
  }
  let boardDone: ReadonlySet<string> | undefined;
  if (opts.boardDone) {
    try {
      const done = await opts.boardDone();
      boardDone = done;
      for (const t of live) {
        if ((filingId == null || t.id === filingId) && done.has(t.id) && typeof t.path === 'string' && t.path && existsSync(join(root, t.path))) notes.push(`${t.path}: ${t.id} is done on Baton's board but its file is still live (reported, not a finding)`);
      }
    } catch (e) {
      notes.push(`baton tickets check: board-done report unavailable (${(e as Error).message}; not a finding)`);
    }
  }
  if (filing) {
    const { ticket, path, text } = filing;
    let statuses: ReturnType<typeof ruleStatuses>['rules'] = new Map();
    try {
      if (existsSync(join(root, SPEC_DIR))) statuses = ruleStatuses(joinParts(specParts(root))).rules;
    } catch (e) {
      notes.push(`${path}: filing rule-status advice unavailable (${(e as Error).message}; not a finding)`);
    }
    const open = boardDone ? new Set([...liveIds].filter((id) => !boardDone.has(id))) : liveIds;
    const declared = new Set((ticket.depends_on ?? []).map(selfAsLocal));
    for (const warning of filingWarnings(text, Boolean(ticket.outside_needs?.length), {
      ownerOnlyPhrases: check.owner_only_phrases,
      filing: { id: ticket.id, declared, live: open, rules: statuses },
    })) notes.push(`${path}: ${warning}`);
  }
  if (entries.length && shallow) notes.push('baton tickets check: a shallow clone — the stale-rule report is skipped, since its dates need the whole history (`git fetch --unshallow` to read it; never a finding)');
  if (undetermined.length) notes.push(`baton tickets check: ${undetermined.length} ticket(s) lacking ### Trust or ### Invariants, with no _filed line and a first commit this shallow clone does not show, not judged against check.sections_since (${since})${fromId ? ` — each below check.sections_from_id (${check.sections_from_id})` : ''}: ${undetermined.join(', ')}`);
  return { findings, counts, ...(stale.length ? { stale } : {}), ...(notes.length ? { notes } : {}) };
}

/** The stale-rule report's lines: one per ticket, then the count. Not findings: the exit code is
 *  the findings' alone. */
export function staleLines(stale: NonNullable<TicketsCheckResult['stale']>): string[] {
  if (!stale.length) return [];
  return [
    ...stale.map((s) => `${s.path}: cites rules amended since it answered for them (filed ${s.since}): ${staleSummary(s.rules)}`),
    `baton tickets check: ${stale.length} live ticket(s) cite rules amended since they answered for them (reported, not a finding)`,
  ];
}

/** The root's commit, the cachebuster `baton repo sync` imports a ticket source at (cli.ts
 *  readBoard's `?at=`): the clock alone where the directory is no git checkout. */
function headOf(root: string): string {
  try {
    return git(root, ['rev-parse', 'HEAD'], { stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return String(Date.now());
  }
}

/** `baton tickets check [--repo DIR] [--quiet]` (B-111): one `path: message` line per finding on
 *  stdout, then a count, so a CI log holds both; exit 1 with findings, 0 without. `--quiet` keeps
 *  stdout for the exit code alone. An unreadable root or a `.baton/baton.json` that is not JSON
 *  throws, which the CLI prints as `baton: …` and exits 2 on. */
export async function checkTicketsMain(argv: string[], io: { log?: (l: string) => void; boardDone?: () => Promise<ReadonlySet<string>>; filingId?: string; stagedAnswers?: boolean } = {}): Promise<number> {
  const log = io.log ?? ((l: string) => process.stdout.write(`${l}\n`));
  let root = process.env.BATON_HOME ?? process.cwd();
  let quiet = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--repo') root = value();
    else if (a === '--quiet') quiet = true;
    else throw new Error(`${a}: not a flag of baton tickets check`);
  }
  if (!existsSync(root)) throw new Error(`--repo ${root}: no such directory`);
  const settingsPath = join(root, '.baton', 'baton.json');
  let check: CheckSettings = {};
  if (existsSync(settingsPath)) {
    try {
      check = ((JSON.parse(readFileSync(settingsPath, 'utf8')) as { check?: CheckSettings }).check ?? {}) as CheckSettings;
    } catch (e) {
      throw new Error(`.baton/baton.json is not JSON: ${(e as Error).message.split('\n')[0]}`);
    }
  }
  const { findings, counts, stale, notes } = await checkTickets(root, {}, check, { boardDone: quiet ? undefined : io.boardDone, filingId: io.filingId, stagedAnswers: io.stagedAnswers });
  if (!quiet) for (const f of findings) log(`${f.path}: ${f.message}`);
  if (!quiet) for (const l of [...staleLines(stale ?? []), ...(notes ?? [])]) log(l);
  if (findings.length) {
    log(`baton tickets check: ${counts.tickets} ticket(s), ${findings.length} finding(s)`);
    return 1;
  }
  if (!quiet) log(`baton tickets check: ${counts.tickets} ticket(s), ✓ no findings`);
  return 0;
}

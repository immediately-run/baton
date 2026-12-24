import { FORGES } from '../core/forges';
import { isForgePath } from '../core/links';
import { checkOutsideNeed, OUTSIDE_NEEDS_MAX } from '../core/validate';
// tickets-markdown.ts — the CLI's default ticket source (BATON_SPEC §2f R-BTN-74): every
// `*.md`/`*.mdx` file under the `items` setting whose frontmatter carries an `id`, no `page` and no other page kind is a ticket.
// Pure over injected file texts, so the sync command reads the tree and this decides; the same
// function serves an ejected `.baton/tickets.mjs` through its default export (one interface
// for override and default, so `baton repo init --eject tickets` copies a working file).
import { completionEntries } from '../core/ticketWaits';
import type { PostedTicket } from '../core/board';

export interface MarkdownSettings {
  batonClosure?: boolean;
  /** Where ticket files live, relative to the repository root (default `tickets/`). */
  items?: string;
  /** The course a ticket names none for (default `create-pr`, R-BTN-131). */
  default_course?: string;
  /** Short repository names a ticket's `repos` may use, mapped to `owner/name`. */
  repos?: Record<string, string>;
}

export interface MarkdownFile {
  path: string;
  text: string;
}

/** A ticket as a ticket source posts it (§7.1): the generic fields core reads, plus the
 * fields core stores unread — the opaque `course` fields and `not_before` (R-BTN-89). `parent`
 * (R-BTN-86) is PostedTicket's own since R3-1258, read and stored by the snapshot; typed there,
 * so `src/core/` gains no line (S-BTN-43). */
export interface SourceTicket extends PostedTicket {
  course?: Record<string, unknown>;
  not_before?: unknown;
}

export interface TicketsResult {
  tickets: SourceTicket[];
  closed: { id: string; as: 'done' | 'withdrawn' }[];
}

/** A ticket source (R-BTN-74, §4.2): what a repository's `.baton/tickets.mjs` default-exports,
 *  and what the markdown default is. The contract a new source — a tracker, another file layout —
 *  is written to; `baton tickets check` is its conformance run. The module is the repository's
 *  own code, so each reader still checks the members it calls at run time (readBoard, the
 *  runner's read): this type guides an author and is never a cast over a loaded module. */
export interface TicketSource {
  /** The live tickets and the ones closed since, read from `ctx.root` under `ctx.settings`. */
  tickets(ctx: { root: string; settings: MarkdownSettings; versions?: unknown }): Promise<TicketsResult> | TicketsResult;
  /** Whether a ticket's `version` pins its content (`pinned`: read at the version) or only
   *  marks a moment (`current`: read now, compared). Absent: the source declares nothing. */
  versions?: 'pinned' | 'current' | null;
  /** Report live tickets with no rank as missing orders, without changing source identity. */
  reportUnranked?: boolean;
  /** The source's depends_at entries are Markdown waits_for, resolved and checked as such. */
  markdownWaits?: boolean;
  /** Opt a pinned Markdown reader into the shared `git:` answer handling. */
  markdownAnswers?: boolean;
  /** Reads the Dibber Markdown store: use its store folder and leave file-only dependencies to Dibber. */
  dibberStore?: boolean;
  /** One ticket as the leg reads it, at `version` for a pinned source. Required of a source
   *  that declares `versions`. */
  read?(id: string, o?: { version?: string | null; checkout?: string }): Promise<{ version?: string; ticket: unknown }>;
}

/** Frontmatter: a `---`-fenced block of `key: value` lines, each value text (unquoted, never
 * turned into a number here), an inline `[a, b]` or a `- item` block list. A file with no fence, or none carrying `id`, is not a ticket. */
export function parseFrontmatter(text: string): Record<string, unknown> | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const out: Record<string, unknown> = {};
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const kv = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/.exec(line);
    if (!kv) continue; // prose or malformed lines are not fields
    const [, key, raw] = kv;
    const rest = key === 'needs' ? stripNeedComment(raw, raw.startsWith('[')) : raw;
    if (rest.trim() === '') {
      // Comments and blank lines do not end a block list; the next field does.
      const items: string[] = [];
      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        const item = /^\s*-\s+(.*)$/.exec(next);
        if (item) items.push(unquote(key === 'needs' ? stripNeedComment(item[1]) : item[1]));
        else if (!/^\s*(?:#.*)?$/.test(next)) break;
        i++;
      }
      out[key] = items;
    } else if (/^\[.*\]$/.test(rest.trim())) {
      out[key] = inlineList(rest.trim().slice(1, -1));
    } else {
      out[key] = unquote(rest);
    }
  }
  return out;
}

/** A YAML comment starts at a separated hash outside a quoted list entry. */
function stripNeedComment(text: string, inline = false): string {
  let quote = '';
  let atEntryStart = true;
  for (let i = inline ? 1 : 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (quote === '"' && ch === '\\') i++;
      else if (quote === "'" && ch === "'" && text[i + 1] === "'") i++;
      else if (ch === quote) quote = '';
    } else if (ch === '#' && (i === 0 || /\s/.test(text[i - 1]))) {
      return text.slice(0, i);
    } else if (inline && ch === ',') {
      atEntryStart = true;
    } else if (!/\s/.test(ch)) {
      if (atEntryStart && (ch === '"' || ch === "'")) quote = ch;
      atEntryStart = false;
    }
  }
  return text;
}

/** A value without its surrounding quotes, `"a"` or `'a'`. */
const unquote = (v: string): string => {
  const t = v.trim();
  return /^(["']).*\1$/.test(t) && t.length >= 2 ? t.slice(1, -1) : t;
};

/** A quote opens only at the start of an entry: an apostrophe in plain text is literal. */
function inlineList(text: string): string[] {
  const items: string[] = [];
  let start = 0;
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\' && quote === '"') i++;
      else if (ch === quote) quote = '';
    } else if (ch === ',') {
      items.push(unquote(text.slice(start, i)));
      start = i + 1;
    } else if ((ch === '"' || ch === "'") && !text.slice(start, i).trim()) {
      quote = ch;
    }
  }
  items.push(unquote(text.slice(start)));
  return items.filter(Boolean);
}
/** A scalar field, as the text the file wrote (`id: 0042` is the id `0042`, never `42`). */
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
/** A list field: a list, or one scalar standing for a list of one (`depends_on: S0`). */
/** A list field: a list, or one scalar standing for a list of one (`depends_on: S0`). B-127's
 *  signed-control walk reads tags through the same rule as the source itself. */
export const strList = (v: unknown): string[] => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]).map(str).filter((x): x is string => x != null);

export function resolveTicketRepo(name: string, aliases?: Record<string, string>): string | null {
  const valid = (path: string) => FORGES.some((f) => isForgePath(f, path));
  const path = valid(name) ? name : (aliases && Object.hasOwn(aliases, name) ? aliases[name] : undefined);
  return typeof path === 'string' && valid(path) ? path : null;
}

const CLOSED: Record<string, 'done' | 'withdrawn'> = { done: 'done', withdrawn: 'withdrawn', superseded: 'withdrawn', deferred: 'withdrawn' };

function* markdownEntries(files: MarkdownFile[], batonClosure = false) {
  for (const f of files) {
    // Every `*.md` or `*.mdx` file (R-BTN-74), the extension in any case: a space or a non-ASCII
    // letter in the name is still a ticket.
    if (!/\.mdx?$/i.test(f.path)) continue;
    const fm = parseFrontmatter(f.text);
    const id = str(fm?.id);
    // A page (Dibber's R-DIB-1: `page: project`, `page: doc`, …) is never a ticket, whatever its
    // `status`; the older `kind` marker still skips one (B-482).
    if (fm == null || id == null || fm.page !== undefined || (fm.kind !== undefined && fm.kind !== 'ticket')) continue;
    // `order` is a number or nothing: anything else fails the sync naming the file, rather
    // than silently unranking the ticket.
    // Every value stays text; `order` alone is parsed, being the one field that is a number.
    const order = fm.order == null || fm.order === '' ? null
      : typeof fm.order === 'string' && /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(fm.order) ? Number(fm.order) : Number.NaN;
    if (order != null && !Number.isFinite(order)) throw new Error(`${f.path}: order ${JSON.stringify(fm.order)} is not a number`);
    const status = str(fm.status) ?? '';
    const as = Object.hasOwn(CLOSED, status) ? CLOSED[status] : undefined;
    yield { f, fm, id, order, as: batonClosure && as === 'done' && !f.path.startsWith('archive/') ? undefined : as };
  }
}

/** Inherit an explicitly ranked parent; otherwise use the median of the ranked open files. */
export function filingOrder(files: MarkdownFile[], parent?: string): number {
  const orders: number[] = [];
  for (const entry of markdownEntries(files)) {
    if (entry.order == null) continue;
    if (entry.id === parent) return entry.order;
    if (!entry.as) orders.push(entry.order);
  }
  orders.sort((a, b) => a - b);
  const mid = Math.floor(orders.length / 2);
  if (!orders.length) return 0;
  return orders.length % 2 ? orders[mid] : orders[mid - 1] / 2 + orders[mid] / 2;
}

/** The markdown source over `files` (S-BTN-43, [DIB-12](https://github.com/immediately-run/dibber/blob/main/tickets/DIB-12.md)): the board's `tickets` and `closed`. A duplicate `id`, or
 * a `repos` short name with no mapping, throws naming the file — the sync fails, nothing is
 * posted. Unknown frontmatter fields are ignored, so an existing wiki needs no rewrite. */
export function ticketsMarkdown(files: MarkdownFile[], settings: MarkdownSettings = {}, closedFile?: (id: string, path: string) => void): TicketsResult {
  const itemsDir = settings.items ?? 'tickets';
  const defaultCourse = settings.default_course ?? 'create-pr';
  const tickets: SourceTicket[] = [];
  const closed: { id: string; as: 'done' | 'withdrawn' }[] = [];
  const byId = new Map<string, string>(); // id → file, for duplicate detection
  const openChildren = new Map<string, string[]>(); // parent id → its live children (R-BTN-86)
  for (const { f, fm, id, order, as } of markdownEntries(files, settings.batonClosure)) {
    const previous = byId.get(id);
    if (previous !== undefined) throw new Error(`${f.path}: id ${id} already appears in ${previous}`, {
      cause: { code: 'markdown-duplicate-id', id, files: [previous, f.path] },
    });
    byId.set(id, f.path);
    if (as) {
      closed.push({ id, as });
      closedFile?.(id, `${itemsDir}/${f.path}`);
      continue;
    }
    const tags = strList(fm.tags);
    const names = strList(fm.repos);
    const resolved = names.map((r) => resolveTicketRepo(r, settings.repos));
    const unknown = names[resolved.indexOf(null)];
    if (unknown != null || resolved.some((r) => r == null)) {
      throw new Error(`${f.path}: repos names ${unknown}, which the baton.json repos map does not resolve`);
    }
    const dep = strList(fm.depends_on);
    const waits = completionEntries(strList(fm.waits_for), 'waits_for');
    const rawNeeds = fm.needs ?? [];
    if (!Array.isArray(rawNeeds) || rawNeeds.length > OUTSIDE_NEEDS_MAX) {
      throw new Error(`${f.path}: needs must be a list of at most ${OUTSIDE_NEEDS_MAX}`);
    }
    const needs = rawNeeds.map((raw, i) => {
      const colon = raw.indexOf(':');
      const kind = colon < 0 ? '' : raw.slice(0, colon);
      const text = raw.slice(colon + 1).trim();
      const need = kind === 'release' ? { kind, text, met: false } : { kind, text };
      if (!checkOutsideNeed(need)) throw new Error(`${f.path}: needs entry ${i + 1} must be release:[npm:|go:|repo:]name@version or person:text (at most 128 characters of plain text)`);
      return need;
    });
    const parent = fm.parent != null ? String(fm.parent) : null;
    if (parent != null) openChildren.set(parent, [...(openChildren.get(parent) ?? []), id]);
    tickets.push({
      id,
      course_id: str(fm.course) ?? defaultCourse,
      path: `${itemsDir.replace(/\/$/, '')}/${f.path}`,
      title: str(fm.title) ?? id,
      requires: strList(fm.requires),
      operator_only: tags.includes('OP'),
      expedite: tags.includes('EXPEDITE'),
      depends_on: dep,
      ...(waits.entries.length ? { depends_at: waits.entries, depends_at_origins: waits.origins } : {}),
      ...(fm.needs !== undefined ? { outside_needs: needs } : {}),
      blocked_by: [],
      repos: resolved as string[],
      rank: order != null ? Math.max(0, Math.round(order)) : null,
      // Opaque to Baton, read by the course's own code (§2b): the PR list the PR courses read,
      // the ticket's project (`dibber new --project` writes it, and the generated page groups by
      // it), and the owner's `answer:` the decision course waits on (R-BTN-131).
      course: { ...(strList(fm.prs).length ? { prs: strList(fm.prs) } : {}), ...(str(fm.project) != null ? { project: str(fm.project)! } : {}), ...(str(fm.answer) != null ? { answer: str(fm.answer)! } : {}) },
      ...(parent != null ? { parent } : {}),
      ...(fm.not_before != null ? { not_before: fm.not_before } : {}),
      ...(str(fm.status) != null ? { display: { status: str(fm.status)! } } : {}),
    });
  }
  // A live ticket's open children — the live tickets naming it as `parent` (R-BTN-86) — are
  // its `blocked_by` (R-BTN-74); a closed child is not open, so it never reaches the map. Its
  // dependencies' readiness is the course's to show: the pr course waits `implement` on them.
  for (const t of tickets) t.blocked_by = (openChildren.get(t.id) ?? []).slice().sort();
  // rank by `order`, then id (R-BTN-74); unranked tickets follow ranked ones, ids keeping order.
  tickets.sort((a, b) => (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { tickets, closed };
}

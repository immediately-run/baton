// The spec checker and the ticket checks read the same history pages and amendment grammar.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { stripFrontmatter } from './stripFrontmatter.mjs';

export const RULES_DEFAULTS = { prefix: 'R-BTN', history: 'spec/BATON_SPEC_HISTORY.md', fragments: 'spec/history' };

/** Read the canonical history and the regular Markdown fragments, in filename order.
 *  @param {string} root
 *  @param {{history: string, fragments: string}} settings */
export function readHistoryPages(root, { history, fragments } = RULES_DEFAULTS) {
  const paths = [history];
  try {
    const names = readdirSync(join(root, fragments), { withFileTypes: true });
    paths.push(...names.filter((e) => e.isFile() && e.name.endsWith('.md')).map((e) => join(fragments, e.name)).sort());
  } catch (e) {
    if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e;
  }
  return paths.flatMap((path) => {
    try {
      return [{ path, text: readFileSync(join(root, path), 'utf8') }];
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      return [];
    }
  });
}

/** @param {string} s */
export const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** One dated entry of the history's changelog: `- **YYYY-MM-DD — title.** …` (a range,
 *  `YYYY-MM-DD to YYYY-MM-DD — …`, is dated by its last day), to the next entry or heading. The
 *  rule ids it amended are those its bold title names and those of its `Rules changed: <ids>`
 *  line, the line directly under the one the title closes on (`entryIds`).
 *  @typedef {{date: string, title: string, text: string, changed: string | null}} HistoryEntry */

/** The line that names the rule ids an entry amended when its title names none (R-BTN-74; the
 *  same grammar scripts/check-spec.mjs reads, which fails a new entry without
 *  either): `Rules changed: R-BTN-74, R-BTN-51.`, or `Rules changed: none.` */
const RULES_CHANGED = /^\s*Rules changed:\s*(\S.*?)\s*$/;

const ENTRY = /^- \*\*(\d{4}-\d{2}-\d{2})(?: to (\d{4}-\d{2}-\d{2}))? — /;

/** The history file's dated entries, in file order. A title may wrap onto the next line: it runs
 *  to the bold's close. A dated heading also records an entry, with `Rules changed:` on its first
 *  nonblank line if present.
 *  @param {string} history
 *  @returns {HistoryEntry[]} */
export function historyEntries(history) {
  const out = [];
  /** @type {string[] | null} */
  let cur = null;
  const close = () => {
    if (!cur) return;
    const text = cur.join('\n');
    const m = ENTRY.exec(text);
    if (!m) return;
    const rest = text.slice(m[0].length).replace(/\s+/g, ' ');
    const title = (/^(.*?)\*\*/.exec(rest)?.[1] ?? rest).trim().replace(/\.$/, '');
    // The line under the one the title's bold closes on.
    const close = text.indexOf('**', m[0].length);
    const at = close < 0 ? -1 : text.slice(0, close).split('\n').length;
    const changed = at < 0 ? null : (RULES_CHANGED.exec(cur[at] ?? '')?.[1] ?? null);
    out.push({ date: m[2] ?? m[1], title, text, changed });
    cur = null;
  };
  const lines = stripFrontmatter(history).split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (ENTRY.test(line)) {
      close();
      cur = [line];
    } else if (/^#{1,6} /.test(line)) {
      close();
      const heading = /^#{1,6} (\d{4}-\d{2}-\d{2}): (.+)$/.exec(line);
      if (!heading) continue;
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      const changed = RULES_CHANGED.exec(lines[j] ?? '')?.[1] ?? null;
      out.push({ date: heading[1], title: heading[2].trim().replace(/\.$/, ''), text: changed ? lines.slice(i, j + 1).join('\n') : line, changed });
    } else if (/^- \*\*/.test(line)) close();
    else if (cur) cur.push(line);
  }
  close();
  return out;
}

/** The rule ids (`R-BTN-n`) a text names, each once, in first-seen order — never a longer id's
 *  head (`R-BTN-1` is not in `R-BTN-10`).
 *  @param {string} text */
export function ruleIds(text, prefix = RULES_DEFAULTS.prefix) {
  const re = new RegExp(`(?<![A-Za-z0-9_-])${esc(prefix)}-(\\d+)(?!\\d)`, 'g');
  return [...new Set([...text.matchAll(re)].map((m) => `${prefix}-${m[1]}`))];
}

/** The rule ids a history entry amended: those its bold title names, then those of its `Rules
 *  changed:` line (R-BTN-74). An id only its body mentions — evidence, a review round, a rejected
 *  alternative — is not one it amended.
 *  @param {HistoryEntry} e */
export const entryIds = (e, prefix = RULES_DEFAULTS.prefix) =>
  [...new Set([...ruleIds(e.title, prefix), ...ruleIds(e.changed ?? '', prefix)])];

// B-444 / S-BTN-172: filing advice is local to one ticket and never a finding.
import { splitFrontmatter } from '../shared/ticketPr.mjs';
import { esc, ruleIds } from './tickets-rules';

/** Body lines with fenced examples replaced by blank boundaries. */
export function* ticketProse(text: string): Iterable<string> {
  let fence: string | undefined;
  for (const line of splitFrontmatter(text).body.split(/\r?\n/)) {
    const marker = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
    } else if (marker) {
      fence = marker[1];
      yield '';
    } else yield line;
  }
}

export const FILING_ITEM_LIMIT = 6;
const BUILD = 'What to build';
const EXIT = 'Exit criteria';
const PLAN = 'Plan';
const NUMBERED = /\d+[.)]/;
// Prefer the more specific, existing filing cues over the configurable phrases.
const OUTSIDE_CUES = [
  /\b(?:only the owner|the owner must|owner[- ]only|owner (?:approval|sign[- ]off))\b/i,
  /\b(?:human[- ]only|manual (?:verification|sign[- ]off)|requires? (?:a person|a human))\b/i,
  /\b(?:real|live|production)\s+(?:(?:github actions|oidc|ssh|api|forge)\s+)*(?:credentials?|tokens?|keys?|secrets?)\b/i,
];
const OWNER_ONLY_PHRASES = ['on production', 'the owner rules', 'the owner records', 'the owner runs', 'the owner confirms', 'live'];

export function filingWarnings(text: string, hasNeeds: boolean, opts: {
  ownerOnlyPhrases?: readonly string[];
  filing?: { id: string; declared: ReadonlySet<string>; live: ReadonlySet<string>; rules: ReadonlyMap<string, { tickets: readonly string[] }> };
} = {}): string[] {
  const { filing, ownerOnlyPhrases } = opts;
  if (hasNeeds && !filing) return [];
  const answers = new Set<string>();
  const citations: string[] = [];
  const criteria: string[] = [];
  const plan: string[] = [];
  let buildItems = 0;
  let section: { name: string; level: number } | undefined;
  let itemIndent: number | undefined;
  let criterionOpen = false;
  for (const line of ticketProse(text)) {
    const answer = /^\*\*Not needed:\*\*\s+(.+?)\s+—\s+(\S.*)$/.exec(line);
    if (answer) { answers.add(answer[1]); continue; }
    if (filing) citations.push(line);
    const heading = /^ {0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/.exec(line);
    if (heading) {
      plan.push('');
      criterionOpen = false;
      const [, marks, title] = heading;
      if (title === BUILD || title === PLAN || title === EXIT) {
        section = { name: title, level: marks.length };
        itemIndent = undefined;
      } else if (section && marks.length <= section.level) section = undefined;
      continue;
    }
    if (!section) continue;
    const item = /^( {0,3})(\d+[.)]|[-+*])\s+(.*)$/.exec(line);
    if (section.name !== EXIT) plan.push(item ? `\n\n${item[3]}` : line);
    if (item && (itemIndent === undefined || item[1].length <= itemIndent)) {
      itemIndent = item[1].length;
      if (section.name === BUILD && NUMBERED.test(item[2])) buildItems++;
      if (section.name === EXIT) { criteria.push(item[3]); criterionOpen = true; }
    } else if (criterionOpen && line.trim()) {
      criteria[criteria.length - 1] += ` ${line.trim()}`;
    } else criterionOpen = false;
  }

  const out: string[] = [];
  const warn = (subject: string, message: string): void => {
    if (!answers.has(subject)) out.push(`filing warning: ${subject}: ${message}. To answer: **Not needed:** ${subject} — <why>`);
  };
  if (filing) {
    const missing = new Map<string, string[]>();
    for (const rule of ruleIds(citations.join('\n'))) {
      for (const id of new Set(filing.rules.get(rule)?.tickets)) {
        if (id === filing.id || !filing.live.has(id) || filing.declared.has(id)) continue;
        if (!missing.has(id)) missing.set(id, []);
        missing.get(id)!.push(rule);
      }
    }
    for (const [id, cited] of missing) warn(id, `the status of ${cited.join(', ')} names this open ticket, not declared in depends_on`);
    if (buildItems > FILING_ITEM_LIMIT) warn(BUILD, `${buildItems} numbered items exceed the limit of ${FILING_ITEM_LIMIT}; consider splitting the ticket`);
    if (criteria.length > FILING_ITEM_LIMIT) warn(EXIT, `${criteria.length} criteria exceed the limit of ${FILING_ITEM_LIMIT}; consider splitting the ticket`);
  }
  if (!hasNeeds) {
    const configured = Array.isArray(ownerOnlyPhrases) ? ownerOnlyPhrases : OWNER_ONLY_PHRASES;
    const phrases = configured.filter((phrase) => typeof phrase === 'string').map((phrase) => phrase.trim().replace(/\s+/g, ' ')).filter(Boolean);
    const ownerOnly = phrases.length ? new RegExp(`(?<!\\w)(?:${phrases.map(esc).join('|')})(?!\\w)`, 'i') : undefined;
    const cueIn = (prose: string): string | undefined => {
      for (const pattern of OUTSIDE_CUES) {
        const match = pattern.exec(prose);
        if (match) return match[0];
      }
      return ownerOnly?.exec(prose)?.[0];
    };
    const quote = (prose: string) => JSON.stringify(prose).replaceAll('\u2014', '\\u2014');
    const advice = (cue: string) => `“${cue}” suggests a person or live credential is needed, but no needs entry is declared; if required, declare needs: ["person:plain text"]`;
    // Key by criterion text, not position. Ignore line wrapping and checkbox state.
    const subjects = new Set(criteria.map((criterion) => criterion.replace(/^\[[ xX]\]\s+/, '').trim().replace(/\s+/g, ' ')));
    for (const criterion of subjects) {
      const cue = cueIn(criterion);
      if (!cue) continue;
      // Quote the text and escape the answer delimiter so the printed subject is unambiguous.
      warn(`exit criterion ${quote(criterion)}`, advice(cue));
    }
    const planCues = new Set(plan.join('\n').split(/\n(?:[ \t]*\n)+/).map((paragraph) => cueIn(paragraph.replace(/\s+/g, ' '))));
    for (const cue of planCues) if (cue) warn(`plan phrase ${quote(cue)}`, advice(cue));
  }
  return out;
}

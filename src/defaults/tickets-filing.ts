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
const AFTER_LANDING = 'After it lands';
const SECTION_TITLE = /^(What to build|Exit criteria|Plan)(?:\s+\(.+\)|,\s+.+)?$/;
const NUMBERED = /\d+[.)]/;
const COURSE_CHANGE_CUE = /(?<![\w./-])(?:\.{1,2}\/)*\.baton\/|\b(?:course|source)\s+pins?\b|\bcourses\[\]\.source\b/i;
// R-BTN-134's pinned source form, matched as a prose cue without reading a course.
const PINNED_SOURCE_CUE = /(?<![\w./-])github\/[\w.-]+\/[\w.-]+\/[0-9a-f]{40}\/[a-z][a-z0-9-]{0,39}(?![\w/-])/;
const paragraphs = (lines: string[]): string[] => lines.join('\n').split(/\n(?:[ \t]*\n)+/);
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
  const rolloutProse: string[] = [];
  let buildItems = 0;
  let exitItems = 0;
  let hasAfterLanding = false;
  let afterLandingLevel: number | undefined;
  let section: { name: string; level: number } | undefined;
  let itemIndent: number | undefined;
  for (const line of ticketProse(text)) {
    const answer = /^\*\*Not needed:\*\*\s+(.+?)\s+—\s+(\S.*)$/.exec(line);
    if (answer) { answers.add(answer[1]); rolloutProse.push(''); continue; }
    if (filing) citations.push(line);
    const heading = /^ {0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/.exec(line);
    if (heading) {
      plan.push('');
      criteria.push('');
      rolloutProse.push('');
      const [, marks, title] = heading;
      const level = marks.length;
      if (afterLandingLevel !== undefined && level <= afterLandingLevel) afterLandingLevel = undefined;
      if (title === AFTER_LANDING) afterLandingLevel = level;
      if (section && level > section.level) rolloutProse.push(title, '');
      const name = SECTION_TITLE.exec(title)?.[1];
      if (name) {
        section = { name, level };
        itemIndent = undefined;
      } else if (section && level <= section.level) section = undefined;
      continue;
    }
    if (afterLandingLevel !== undefined && line.trim()) hasAfterLanding = true;
    if (!section) continue;
    const item = /^([ \t]*)(\d+[.)]|[-+*])\s+(.*)$/.exec(line);
    rolloutProse.push(item ? `\n\n${item[3]}` : line);
    // Nested plan markers split advice subjects, but do not change filing counts.
    const topItem = item && /^ {0,3}$/.test(item[1]) && (itemIndent === undefined || item[1].length <= itemIndent);
    if (topItem) {
      itemIndent = item[1].length;
      if (section.name === BUILD && NUMBERED.test(item[2])) buildItems++;
      if (section.name === EXIT) exitItems++;
    }
    if (section.name === EXIT) criteria.push(topItem ? `\n\n${item[3]}` : line);
    else plan.push(item ? `\n\n${item[3]}` : line);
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
    if (exitItems > FILING_ITEM_LIMIT) warn(EXIT, `${exitItems} criteria exceed the limit of ${FILING_ITEM_LIMIT}; consider splitting the ticket`);
  }
  if (!hasNeeds) {
    if (paragraphs(rolloutProse).some((prose) => COURSE_CHANGE_CUE.test(prose) || PINNED_SOURCE_CUE.test(prose))) {
      const needs = 'declare in needs: what must be true of the runner hosts before landing';
      const rollout = `describe what changes for the running factory in an ${AFTER_LANDING} section`;
      warn('runner host needs and rollout', hasAfterLanding ? needs : `${needs}, and ${rollout}`);
    }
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
    // Key answers by item or paragraph text, ignoring line wrapping and checkbox state.
    const warnProse = (label: string, lines: string[]): void => {
      const subjects = new Set(paragraphs(lines)
        .map((paragraph) => paragraph.trim().replace(/^\[[ xX]\]\s+/, '').replace(/\s+/g, ' ')));
      for (const subject of subjects) {
        const cue = cueIn(subject);
        if (cue) warn(`${label} ${quote(subject)}`, advice(cue));
      }
    };
    warnProse('exit criterion', criteria);
    warnProse('plan step', plan);
  }
  return out;
}

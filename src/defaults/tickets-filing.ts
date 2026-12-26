// B-444 / S-BTN-172: filing advice is local to one ticket and never a finding.
import { splitFrontmatter } from '../shared/ticketPr.mjs';
import { parseSource } from './course-source';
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
const HEADING = /^ {0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/;
const ITEM = /^([ \t]*)(\d+[.)]|[-+*])\s+(.*)$/;
const ANSWER = /^\*\*Not needed:\*\*\s+(.+?)\s+—\s+(\S.*)$/;
const NUMBERED = /\d+[.)]/;
const COURSE_CHANGE_CUE = /(?<![\w./-])(?:\.{1,2}\/)*\.baton\/|\b(?:course|source)\s+pins?\b|\bcourses\[\]\.source\b/i;
const paragraphs = (lines: string[]): string[] => lines.join('\n').split(/\n(?:[ \t]*\n)+/);
// Prefer the more specific, existing filing cues over the configurable phrases.
const OUTSIDE_CUES = [
  /\b(?:only the owner|the owner must|owner[- ]only|owner (?:approval|sign[- ]off))\b/i,
  /\b(?:human[- ]only|manual (?:verification|sign[- ]off)|requires? (?:a person|a human))\b/i,
  /\b(?:real|live|production)\s+(?:(?:github actions|oidc|ssh|api|forge)\s+)*(?:credentials?|tokens?|keys?|secrets?)\b/i,
];
const OWNER_ONLY_PHRASES = ['on production', 'the owner rules', 'the owner records', 'the owner runs', 'the owner confirms', 'live'];

function hasCourseChangeCue(prose: string): boolean {
  if (COURSE_CHANGE_CUE.test(prose)) return true;
  // Parse the entire source token (minus sentence punctuation): a branch may contain slashes and dots.
  for (const [source] of prose.matchAll(/(?<![\w./-])github\/[\w./-]+/g)) {
    try {
      if (parseSource(source.replace(/\.+$/, '')).pinned) return true;
    } catch { /* Not an R-BTN-134 source. */ }
  }
  return false;
}

function rolloutDetails(text: string): { changesCourse: boolean; hasAfterLanding: boolean } {
  const prose = [...ticketProse(text)].join('\n').replace(/<!--[^]*?-->|\{\/\*[^]*?\*\/\}/g, (comment) => comment.replace(/[^\n]/g, ''));
  const plan: string[] = [];
  let planLevel: number | undefined;
  let afterLandingLevel: number | undefined;
  let hasAfterLanding = false;
  for (const line of prose.split('\n')) {
    if (ANSWER.test(line)) { plan.push(''); continue; }
    const heading = HEADING.exec(line);
    if (heading) {
      const [, marks, title] = heading;
      const level = marks.length;
      plan.push('');
      if (afterLandingLevel !== undefined && level <= afterLandingLevel) afterLandingLevel = undefined;
      if (title === AFTER_LANDING) afterLandingLevel = level;
      if (planLevel !== undefined && level <= planLevel) planLevel = undefined;
      // Keep the outermost plan/criteria section active across its nested siblings.
      if (planLevel !== undefined) plan.push(title, '');
      else if (SECTION_TITLE.test(title)) planLevel = level;
      continue;
    }
    if (afterLandingLevel !== undefined && line.trim()) hasAfterLanding = true;
    if (planLevel === undefined) continue;
    const item = ITEM.exec(line);
    plan.push(item ? `\n\n${item[3]}` : line);
  }
  return { changesCourse: paragraphs(plan).some(hasCourseChangeCue), hasAfterLanding };
}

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
  let exitItems = 0;
  let section: { name: string; level: number } | undefined;
  let itemIndent: number | undefined;
  for (const line of ticketProse(text)) {
    const answer = ANSWER.exec(line);
    if (answer) { answers.add(answer[1]); continue; }
    if (filing) citations.push(line);
    const heading = HEADING.exec(line);
    if (heading) {
      plan.push('');
      criteria.push('');
      const [, marks, title] = heading;
      const level = marks.length;
      const name = SECTION_TITLE.exec(title)?.[1];
      if (name) {
        section = { name, level };
        itemIndent = undefined;
      } else if (section && level <= section.level) section = undefined;
      continue;
    }
    if (!section) continue;
    const item = ITEM.exec(line);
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
    const { changesCourse, hasAfterLanding } = rolloutDetails(text);
    if (changesCourse) {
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

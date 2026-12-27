// The two checked excerpts of R-BTN-127. Run with --write after changing the shared
// table. Parser coverage and the documentation check run in the local Vitest project.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { vocabulary } from '../src/shared/publicVocabulary.mjs';

const code = value => `\`${value}\``;
export function vocabularyTable(rows, context = false) {
  const header = '| Public term | Implementation |';
  return [
    context ? header : `${header} CLI input or display source |`,
    context ? '|---|---|' : '|---|---|---|',
    ...rows.map(({ term, labels, core, syntax, displayOnly }) => {
      const mapping = `| ${[term, ...labels].join(' / ')} | ${code(core.join(', '))} |`;
      return context ? mapping : `${mapping} ${displayOnly ?? syntax.map(code).join('; ')} |`;
    }),
  ].join('\n');
}

export function checkVocabularyDocs(rows, write = false) {
  for (const [file, context] of [['spec/BATON_SPEC/11-people.md', false], ['docs/context/vocabulary.mdx', true]]) {
    const url = new URL(`../${file}`, import.meta.url);
    const text = readFileSync(url, 'utf8');
    const existing = text.match(/^\| Public term \| Implementation \|.*(?:\n\|.*)*/gm);
    if (existing?.length !== 1) throw new Error(`${file}: expected one public vocabulary table`);
    const table = vocabularyTable(rows, context);
    if (existing[0] === table) continue;
    if (!write) throw new Error(`${file}: stale vocabulary; run node scripts/public-vocabulary.mjs --write`);
    writeFileSync(url, text.replace(existing[0], () => table));
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) checkVocabularyDocs(vocabulary, process.argv[2] === '--write');

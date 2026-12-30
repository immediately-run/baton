import { definitionOf } from '../../shared/publicVocabulary.mjs';
import { Text } from './Text';
import './definition.css';

/** R-BTN-127: a local explanation, independent of the session's allowed actions.
 * Only reviewed terms enter the CLI example; arbitrary ticket text is never interpolated. */
export function Definition({ term }: { term: string }) {
  const row = definitionOf(term);
  if (!row) return <Text value={term} />;
  const argument = row.term.includes(' ') ? `"${row.term}"` : row.term;
  return <details className="term-definition">
    <summary>What does “{row.term}” mean?</summary>
    <p>{row.meaning}</p>
    <p>Implementation: <code>{row.core.join(', ')}</code></p>
    <p>Look up locally: <code>baton vocabulary show {argument}</code></p>
  </details>;
}

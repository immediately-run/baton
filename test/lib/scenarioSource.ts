import ts from 'typescript';

// SQLite skips a BOM at the start of a token, but accepts it inside an identifier.
const SQL_TOKEN = /--[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:[^"]|"")*"|'(?:[^']|'')*'|`(?:[^`]|``)*`|\[[^\]]*\]|<expression>|\uFEFF|[\w$\u0080-\uffff]+|[^ \t\n\f\r]/g;
const IDENTIFIER = /^(?:[\w$\u0080-\uffff]+|["'`\[]|<expression>)/;

function* sqlWrites(text: string) {
  const tokens = (text.match(SQL_TOKEN) ?? []).filter((token) => token !== '\uFEFF' && !token.startsWith('--') && !token.startsWith('/*')).map((token) => token.toLowerCase());
  for (const [i, verb] of tokens.entries()) {
    if (!['insert', 'replace', 'delete', 'update'].includes(verb)) continue;
    let at = i + 1;
    if ((verb === 'insert' || verb === 'update') && tokens[at] === 'or') at += 2;
    if (verb === 'update') {
      if (tokens[i - 1] === 'do') continue; // UPSERT's update is part of the insert.
    } else if (tokens[at++] !== (verb === 'delete' ? 'from' : 'into')) continue;

    const command = tokens.slice(i, at).join(' ');
    let table = tokens[at++];
    if (!table || !IDENTIFIER.test(table)) continue;
    if (tokens[at] === '.' && IDENTIFIER.test(tokens[at + 1] ?? '')) {
      table += `.${tokens[at + 1]}`;
      at += 2;
    }
    if (verb === 'update') {
      if (tokens[at] === 'as') at += 2;
      if (tokens[at] === 'indexed' && tokens[at + 1] === 'by') at += 3;
      else if (tokens[at] === 'not' && tokens[at + 1] === 'indexed') at += 2;
      if (tokens[at] !== 'set') continue;
    }
    yield `${command} ${table}`;
  }
}

function unwrap(node: ts.Node): ts.Node {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) ||
         ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) {
    node = node.expression;
  }
  return node;
}

// Only template interpolation coerces these primitives here; `+` still folds strings only.
function substitutionText(expression: ts.Expression): string | undefined {
  const node = unwrap(expression);
  if (ts.isNumericLiteral(node)) return String(Number(node.text));
  if (ts.isPrefixUnaryExpression(node) && (node.operator === ts.SyntaxKind.PlusToken || node.operator === ts.SyntaxKind.MinusToken)) {
    const operand = unwrap(node.operand);
    if (ts.isNumericLiteral(operand)) {
      const value = Number(operand.text);
      return String(node.operator === ts.SyntaxKind.MinusToken ? -value : value);
    }
  }
  if (ts.isBigIntLiteral(node)) {
    try { return String(BigInt(node.text.slice(0, -1))); }
    catch { return undefined; } // The parser can also return nodes for malformed literals.
  }
  switch (node.kind) {
    case ts.SyntaxKind.TrueKeyword: return 'true';
    case ts.SyntaxKind.FalseKeyword: return 'false';
    case ts.SyntaxKind.NullKeyword: return 'null';
    default: return staticString(node);
  }
}

function templateText(node: ts.TemplateExpression, opaque?: (node: ts.Expression) => string): string | undefined {
  let text = node.head.text;
  for (const { expression, literal } of node.templateSpans) {
    const part = substitutionText(expression) ?? opaque?.(expression);
    if (part === undefined) return;
    text += part + literal.text;
  }
  return text;
}

function staticString(source: ts.Node): string | undefined {
  const node = unwrap(source);
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) return templateText(node);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = staticString(node.left);
    const right = staticString(node.right);
    if (left !== undefined && right !== undefined) return left + right;
  }
}

/** Inspect static strings rather than comments or regexes describing expected queries. */
export function scenarioSource(file: string, source: string) {
  const writes: { key: string; line: number }[] = [];
  const fixtures: number[] = [];
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const visit = (node: ts.Node) => {
    const line = ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1;
    if ((ts.isClassDeclaration(node) || ts.isClassExpression(node)) && /^(Repo|Home)$/.test(node.name?.text ?? '')) fixtures.push(line);
    const opaque: ts.Expression[] = [];
    const text = ts.isTemplateExpression(node) ? templateText(node, (expression) => {
      opaque.push(expression);
      return '<expression>';
    }) : staticString(node);
    if (text === undefined) ts.forEachChild(node, visit);
    else {
      // Scan the composed string once, not its literal pieces as well.
      for (const key of sqlWrites(text)) writes.push({ key, line });
      opaque.forEach(visit);
    }
  };
  visit(ast);
  return { writes, fixtures };
}

export const scannerSample = [
  '// UPDATE tickets SET rank = 0',
  'const observed = /DELETE FROM claims/;',
  "rows(`WITH seed AS (SELECT 1) INSERT\n INTO claims SELECT * FROM seed`);",
  "rows(`UPDATE ${table} SET rank = 0`);",
  "rows('DELETE FROM tickets');",
  'class Home {}',
].join('\n');

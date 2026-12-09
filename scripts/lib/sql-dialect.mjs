import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';

const fingerprintOf = (tokens) => createHash('sha256').update(JSON.stringify(tokens)).digest('hex').slice(0, 16);
const rowidNames = new Set(['ROWID', '_ROWID_', 'OID']);
const interpolation = /\0[0-9a-f]{16}\0/g;
// Freeze the original tokenization for debt keys, independent of recognition changes.
const debtPattern = /--[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|[\w$]+|[^\s]/g;
const namedParameter = /[:@$][\w$]+(?:::[\w$]+)*(?:\([^\s)]*\))?/;
const sqlPattern = new RegExp(`${namedParameter.source}|${interpolation.source}|${debtPattern.source}`, 'g');

function sqlTokens(sql, pattern = sqlPattern) {
  return [...sql.matchAll(pattern)]
    .map(([token]) => token)
    .filter((token) => !token.startsWith('--') && !token.startsWith('/*'));
}

/** The pragmas a migration may use to rebuild a table (B-328, the owner's ruling of 2026-12-09):
 *  SQLite cannot drop a NOT NULL, so a rebuild defers the foreign keys pointing at the table and
 *  renames the copy back without rewriting triggers that name it. They stand in for
 *  PostgreSQL's `ALTER COLUMN … DROP NOT NULL`, and a move to it starts from a schema, never a
 *  replay of these files: in a migration they are not debt. Anywhere else they still are. */
const MIGRATION_PRAGMAS = new Set(['DEFER_FOREIGN_KEYS', 'LEGACY_ALTER_TABLE']);

/** This is a debt linter, not a SQL parser. Tokenize enough to ignore comments and string
 *  values, and to tell scalar MAX from aggregate MAX even with nested calls and subqueries.
 *  `migration`: the SQL is a numbered migration's, where `MIGRATION_PRAGMAS` are allowed. */
export function dialectUses(sql, { migration = false } = {}) {
  const tokens = sqlTokens(sql);
  const words = tokens.map((token) => token.toUpperCase());
  const identifier = (word, legacyQuote = false) => {
    if (word == null || !/^[\w$"`\[']/.test(word)) return;
    if (word.startsWith('[')) return word.slice(1, -1);
    if (word.startsWith("'") && !legacyQuote) return;
    if (/^["`']/.test(word)) return word.slice(1, -1);
    return word;
  };
  const uses = [];
  for (const [i, word] of words.entries()) {
    const next = words[i + 1];
    if (rowidNames.has(identifier(word, words[i - 1] === '.'))) uses.push('rowid');
    if (word === 'PRAGMA' && identifier(next, true) !== undefined &&
        !(migration && MIGRATION_PRAGMAS.has(identifier(next, true).toUpperCase()))) uses.push('PRAGMA');
    if (word === 'INSERT' && next === 'OR') uses.push('INSERT OR');
    if (word === 'IS') {
      let j = i + 1;
      while (words[j] === '(') j++;
      if (words[j] === '?') uses.push('IS ?');
    }
    if (word === 'COLLATE' && identifier(next, true) === 'NOCASE') uses.push('COLLATE NOCASE');
    if (next !== '(') continue;
    const fn = identifier(word);
    if (fn === 'LAST_INSERT_ROWID' || fn === 'CHANGES') uses.push(`${fn.toLowerCase()}()`);
    if (fn !== 'MAX' || words[i - 1] === '.') continue;
    let depth = 1;
    for (let j = i + 2; j < words.length && depth > 0; j++) {
      if (words[j] === '(') depth++;
      if (words[j] === ')') depth--;
      if (words[j] === ',' && depth === 1) {
        uses.push('scalar MAX');
        break;
      }
    }
  }
  return { uses, fingerprint: fingerprintOf(sqlTokens(sql, debtPattern)) };
}

function looksLikeSql(tokens, variant) {
  // Recognize statements and common clause fragments, not arbitrary TypeScript templates.
  const [first, ...rest] = tokens.map((token) => token.toUpperCase());
  if (first === 'WITH') return rest.some((word) => /^(AS|SELECT|INSERT|UPDATE|DELETE)$/.test(word));
  if (first === 'END') {
    if (rest[0] === 'TRANSACTION') return true;
    // END may take an optional TRANSACTION keyword. Accept opaque tokens in that slot,
    // but not prose with static words after the interpolation, e.g. "End ... of report".
    const [head, ...tail] = sqlTokens(variant);
    const opaque = (token) => token?.startsWith('\0') && token.length > 1;
    const firstStatic = tail.find((token) => !opaque(token));
    return head?.toUpperCase() === 'END' && opaque(tail[0]) && (firstStatic === undefined || firstStatic === ';');
  }
  if (/^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)$/.test(first)) return true;
  return /^(SELECT|INSERT|UPDATE|DELETE|REPLACE|PRAGMA|CREATE|ALTER|DROP|VALUES|WHERE|FROM|JOIN|EXPLAIN|VACUUM|ATTACH|DETACH)$/.test(first);
}

/** Check literals wherever defined, composing known fragments across interpolation boundaries. */
export function sourceUses(path, text) {
  const findings = [];
  const migration = /^src\/migrations\/[^/]+\.sql$/.test(path);
  const add = (variants, line) => {
    const seen = new Set();
    for (const variant of variants) {
      const sql = variant.replace(interpolation, ' ');
      if (sql !== variant && looksLikeSql(sqlTokens(sql), variant)) {
        // Include the opaque expression and its position in the debt fingerprint.
        const fingerprint = fingerprintOf([sqlTokens(variant, debtPattern), variant.match(interpolation)]);
        if (!seen.has(fingerprint)) findings.push({ key: `${path} | unresolved SQL interpolation | ${fingerprint}`, line });
        seen.add(fingerprint);
      }
      const { uses, fingerprint } = dialectUses(sql, { migration });
      if (seen.has(fingerprint)) continue;
      seen.add(fingerprint);
      for (const kind of uses) findings.push({ key: `${path} | ${kind} | ${fingerprint}`, line });
    }
  };
  if (path.endsWith('.sql')) {
    // Migration statements may include a trigger body. Splitting isn't necessary: migrations
    // are immutable, and a change to their token stream should invalidate their exemptions.
    add([text], 1);
  } else {
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
    // Let TypeScript bind lexical names, without loading imports, libraries or other files.
    const options = { noLib: true, noResolve: true, allowJs: true, types: [] };
    const host = ts.createCompilerHost(options);
    host.getSourceFile = (name) => name === path ? source : undefined;
    const checker = ts.createProgram([path], options, host).getTypeChecker();
    const expanding = new Set();
    const opaque = (node, inTemplate) => {
      if (!expanding.size) visit(node);
      return [inTemplate ? `\0${fingerprintOf(node.getText(source))}\0` : ' '];
    };
    const combine = (left, right) => {
      const variants = new Set();
      for (const a of left) for (const b of right) {
        variants.add(a + b);
        if (variants.size > 256) throw new Error(`${path}: too many static SQL variants in one expression`);
      }
      return [...variants];
    };
    const fragments = (node, inTemplate = false) => {
      if (ts.isStringLiteralLike(node)) return [node.text];
      if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) ||
          ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) return fragments(node.expression, inTemplate);
      if (inTemplate && ts.isIdentifier(node)) {
        const decl = checker.getSymbolAtLocation(node)?.valueDeclaration;
        if (decl && ts.isVariableDeclaration(decl) && decl.initializer &&
            (decl.parent.flags & ts.NodeFlags.Const) && !expanding.has(decl)) {
          expanding.add(decl);
          const variants = fragments(decl.initializer, true) ?? opaque(decl.initializer, true);
          expanding.delete(decl);
          return variants;
        }
      }
      if (ts.isConditionalExpression(node)) {
        const yes = fragments(node.whenTrue, inTemplate);
        const no = fragments(node.whenFalse, inTemplate);
        if (yes || no) {
          if (!expanding.size) visit(node.condition);
          return [...new Set([...(yes ?? opaque(node.whenTrue, inTemplate)), ...(no ?? opaque(node.whenFalse, inTemplate))])];
        }
      }
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        const left = fragments(node.left, inTemplate);
        const right = fragments(node.right, inTemplate);
        if (left || right) return combine(left ?? opaque(node.left, inTemplate), right ?? opaque(node.right, inTemplate));
      }
      if (ts.isTemplateExpression(node)) {
        let variants = [node.head.text];
        for (const { expression, literal } of node.templateSpans) {
          variants = combine(variants, (fragments(expression, true) ?? opaque(expression, true)).map((part) => part + literal.text));
        }
        return variants;
      }
    };
    const visit = (node) => {
      const variants = fragments(node);
      if (variants) add(variants, source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
      else ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return findings;
}

export function inventory(root) {
  const counts = {};
  const locations = {};
  for (const entry of readdirSync(join(root, 'src'), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(?:[cm]?[jt]sx?|sql)$/.test(entry.name)) continue;
    const file = join(entry.parentPath, entry.name);
    const path = relative(root, file).split(sep).join('/');
    // SQL lives in the core, its host adapters and migrations. In particular, do not
    // expand templates in the CLI that generate whole JavaScript programs or YAML documents.
    if (!path.endsWith('.sql') && !/^src\/(?:core|cloudflare|local|migrations)\//.test(path)) continue;
    for (const { key, line } of sourceUses(path, readFileSync(file, 'utf8'))) {
      counts[key] = (counts[key] ?? 0) + 1;
      (locations[key] ??= []).push(`${path}:${line}`);
    }
  }
  return { counts, locations };
}

export function excess(counts, ceiling) {
  return Object.keys(counts).filter((key) => counts[key] > (ceiling[key] ?? 0)).sort();
}

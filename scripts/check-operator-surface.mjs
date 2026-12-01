// B-409: inspect the parser in the npm artifact as data. Never import or run released code here.
import { execFileSync } from 'node:child_process';
import ts from 'typescript';

const nameIs = (node, name) => node && ts.isIdentifier(node) && node.text === name;
const stringIs = (node, value) => node && ts.isStringLiteral(node) && node.text === value;
const isFlag = (node) => ts.isStringLiteral(node) && /^(--|--?[a-z][a-z0-9-]*)$/.test(node.text);

function unparen(node) {
  while (ts.isParenthesizedExpression(node)) node = node.expression;
  return node;
}

function tree(source) {
  const ast = ts.createSourceFile('baton.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (ast.parseDiagnostics.length) throw new Error('cannot parse the CLI bundle');
  return ast;
}

function visit(node, inspect) {
  inspect(node);
  ts.forEachChild(node, (child) => visit(child, inspect));
}

// Match only the role portion of a dispatch guard; an unknown predicate may match either role.
function mayMatch(node, role) {
  if (ts.isParenthesizedExpression(node)) return mayMatch(node.expression, role);
  if (!ts.isBinaryExpression(node)) return true;
  const { left, right, operatorToken: { kind } } = node;
  if (kind === ts.SyntaxKind.AmpersandAmpersandToken) return mayMatch(left, role) && mayMatch(right, role);
  if (kind === ts.SyntaxKind.BarBarToken) return mayMatch(left, role) || mayMatch(right, role);
  if (kind === ts.SyntaxKind.EqualsEqualsEqualsToken && nameIs(left, 'role') && ts.isStringLiteral(right)) return right.text === role;
  return true;
}

// owner sign predates parseArgs. Read every branch of its argument loop rather than
// searching for known flag literals and silently treating an unfamiliar selector as absent.
function signOptions(block, tokens) {
  if (!ts.isBlock(block)) throw new Error('operator surface: unsupported owner sign parser');
  const loops = block.statements.filter(ts.isForStatement);
  const loop = loops[0];
  if (loops.length !== 1 || !ts.isBlock(loop.statement) || loop.statement.statements.length !== 1 ||
      !loop.initializer || !loop.condition || !loop.incrementor ||
      tokens(loop.initializer) !== 'let i = 0' || tokens(loop.condition) !== 'i < args . length' || tokens(loop.incrementor) !== 'i ++') {
    throw new Error('operator surface: unsupported owner sign argument loop');
  }
  const isArg = (node) => tokens(node) === 'args [ i ]';
  function selections(node) {
    if (ts.isParenthesizedExpression(node)) return selections(node.expression);
    if (ts.isBinaryExpression(node)) {
      if (node.operatorToken.kind === ts.SyntaxKind.BarBarToken) return [...selections(node.left), ...selections(node.right)];
      if (node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken && isArg(node.left) && isFlag(node.right)) return [node.right.text];
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'includes' &&
        ts.isArrayLiteralExpression(node.expression.expression) && node.arguments.length === 1 && isArg(node.arguments[0])) {
      const { elements } = node.expression.expression;
      if (elements.length && elements.every(isFlag)) return elements.map((option) => option.text);
    }
    throw new Error(`operator surface: unsupported owner sign selector ${tokens(node)}`);
  }
  const options = [];
  let branch = loop.statement.statements[0];
  while (branch && ts.isIfStatement(branch)) {
    options.push(...selections(branch.expression));
    branch = branch.elseStatement;
  }
  if (!branch || !ts.isThrowStatement(branch)) throw new Error('operator surface: unsupported owner sign selector fallback');
  return options;
}

export function operatorSurface(source) {
  const ast = tree(source);
  const top = new Map();
  for (const statement of ast.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) top.set(statement.name.text, statement.body);
    if (ts.isVariableStatement(statement)) for (const decl of statement.declarationList.declarations) {
      if (ts.isIdentifier(decl.name)) top.set(decl.name.text, decl.initializer);
    }
  }
  // 0.1.4's bundle put CLI constants in esbuild's lazy module initializer.
  for (const statement of ast.statements) visit(statement, (node) => {
    if (!ts.isMethodDeclaration(node) || !stringIs(node.name, 'cli/baton.mjs')) return;
    for (const line of node.body.statements) {
      if (ts.isExpressionStatement(line) && ts.isBinaryExpression(line.expression) &&
          line.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(line.expression.left)) {
        top.set(line.expression.left.text, line.expression.right);
      }
    }
  });
  const get = (name) => {
    if (!top.get(name)) throw new Error(`operator surface: missing CLI parser ${name}`);
    return top.get(name);
  };
  // Tokenize rather than compare source spelling: npm's bundle normalizes quotes and whitespace.
  function tokens(node) {
    const scan = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, node.getText(ast));
    const out = [];
    for (let k = scan.scan(); k !== ts.SyntaxKind.EndOfFileToken; k = scan.scan()) {
      const text = scan.getTokenText();
      // esbuild disambiguates local names that collide with names in bundled modules.
      out.push(k === ts.SyntaxKind.StringLiteral ? JSON.stringify(scan.getTokenValue()) :
        k === ts.SyntaxKind.Identifier ? text.replace(/^(argv|args|rest|clean|cmd|sub|verb|role)\d+$/, '$1') : text);
    }
    return out.join(' ');
  }
  function flags(node) {
    if (!node || node.kind === ts.SyntaxKind.NullKeyword) return '*';
    if (ts.isIdentifier(node)) return flags(get(node.text));
    if (ts.isArrayLiteralExpression(node)) return node.elements.map(flags).sort().join(',');
    if (ts.isStringLiteral(node)) return node.text;
    if (ts.isSpreadElement(node)) return flags(node.expression);
    if (ts.isParenthesizedExpression(node)) return flags(node.expression);
    if (ts.isConditionalExpression(node)) return `(${tokens(node.condition)} ? ${flags(node.whenTrue)} : ${flags(node.whenFalse)})`;
    throw new Error(`operator surface: unsupported flag expression ${tokens(node)}`);
  }
  // Before the connection options became a named array, main used literal comparisons.
  const rows = new Set([`connection: ${top.has('connectionOptions') ? flags(get('connectionOptions')) : '--home,--url,-i'}`]);
  function commands(node, role, guards) {
    if (ts.isIfStatement(node)) {
      if (mayMatch(node.expression, role)) {
        const guard = tokens(node.expression);
        const path = guard === `role === "${role}"` ? guards : [...guards, guard];
        commands(node.thenStatement, role, path);
      }
      if (node.elseStatement) commands(node.elseStatement, role, [...guards, `not (${tokens(node.expression)})`]);
      return;
    }
    if (ts.isCallExpression(node) && nameIs(node.expression, 'parseArgs') && guards.length) {
      rows.add(`${role} / ${guards.join(' / ')}: switches [${flags(node.arguments[1])}]; options [${flags(node.arguments[2])}]`);
    }
    ts.forEachChild(node, (child) => commands(child, role, guards));
  }
  for (const role of ['owner', 'admin']) commands(get('plan'), role, []);
  commands(get('policyMain'), 'owner', ['policy']);

  // The entry point also handles local privileged commands (such as owner sign), before plan.
  // These have their own argument loops; read their literal selectors and option tokens there.
  function selects(expression, args, value) {
    const guard = unparen(expression);
    if (!ts.isBinaryExpression(guard) || guard.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken) return false;
    const left = unparen(guard.left), right = unparen(guard.right);
    const firstArgument = (node) => ts.isElementAccessExpression(node) &&
      tokens(unparen(node.expression)) === args && ts.isNumericLiteral(unparen(node.argumentExpression)) &&
      unparen(node.argumentExpression).text === '0';
    return (firstArgument(left) && stringIs(right, value)) || (firstArgument(right) && stringIs(left, value));
  }
  let signParsers = 0;
  for (const node of get('main').statements) {
    if (!ts.isIfStatement(node)) continue;
    const role = ['owner', 'admin'].find((name) => selects(node.expression, 'argv', name));
    if (!role) continue;
    function entry(child) {
      if (role === 'owner' && ts.isIfStatement(child) && selects(child.expression, 'clean', 'sign')) {
        signParsers++;
        rows.add('owner entry selector: sign');
        for (const option of signOptions(child.thenStatement, tokens)) rows.add(`owner sign entry selector option: ${option}`);
        return;
      }
      if (ts.isBinaryExpression(child) && ts.isStringLiteral(child.right) && child.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
          /^(clean|rest|argv) \[/.test(tokens(child.left)) && !child.right.text.startsWith('-')) {
        rows.add(`${role} entry selector: ${child.right.text}`);
      }
      if (isFlag(child)) {
        const parent = child.parent;
        // Read actual option selectors, not the strings in diagnostics or git arguments.
        if (ts.isBinaryExpression(parent) && parent.right === child && /^(args|a|rest) \[/.test(tokens(parent.left))) {
          rows.add(`${role} entry selector ${tokens(parent.left)}: ${child.text}`);
        } else if (ts.isCallExpression(parent) && ts.isPropertyAccessExpression(parent.expression) && parent.expression.name.text === 'indexOf') {
          rows.add(`${role} entry lookup: ${child.text}`);
        }
      }
      ts.forEachChild(child, entry);
    }
    entry(node.thenStatement);
  }
  // Both supported layouts have one sign dispatch. If it moves or changes shape, update the
  // strict reader instead of treating its parser as generic entry-point comparisons.
  if (signParsers !== 1) throw new Error('operator surface: cannot identify a unique owner sign dispatch');
  return [...rows].sort();
}

export function assertOperatorSurface(current, baseline) {
  const actual = new Set(operatorSurface(current.source));
  // A new, not-yet-published version is allowed to carry new commands; once published it
  // is the baseline. An unreleased base or pre-push main at the same version is also a baseline.
  if (!baseline || current.version !== baseline.version) return;
  const expected = new Set(operatorSurface(baseline.source));
  const changes = [...[...expected].filter((row) => !actual.has(row)).map((row) => `- ${row}`),
    ...[...actual].filter((row) => !expected.has(row)).map((row) => `+ ${row}`)];
  if (changes.length) throw new Error(`owner/admin CLI surface differs at ${current.version} (${baseline.label}); bump package.json and the lockfile version:\n${changes.join('\n')}`);
}

export function publishedOperatorBaseline(pkg, dir) {
  const npm = (args) => execFileSync('npm', args, { encoding: 'utf8', timeout: 60_000 });
  const versions = JSON.parse(npm(['view', pkg.name, 'versions', '--json', '--prefer-online']));
  const entries = typeof versions === 'string' ? [versions] : versions;
  if (!Array.isArray(entries) || !entries.every((v) => typeof v === 'string')) throw new Error(`invalid npm versions for ${pkg.name}`);
  if (!entries.includes(pkg.version)) return null;
  const spec = `${pkg.name}@${pkg.version}`;
  const report = JSON.parse(npm(['pack', spec, '--ignore-scripts', '--json', '--pack-destination', dir]));
  const packed = Array.isArray(report) ? report[0] : report[pkg.name];
  if (packed?.version !== pkg.version || !packed.filename) throw new Error(`npm pack did not return ${spec}`);
  const source = execFileSync('tar', ['-xOzf', `${dir}/${packed.filename}`, 'package/dist/baton.mjs'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  return { version: pkg.version, source, label: spec };
}

import ts from 'typescript';

const METHOD = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/;
const ROUTERS = new Set(['route', 'runnerRoute', 'adminRoute', 'courierRoute', 'sequenceRoute']);
const METHOD_SUBJECTS = ['m', 'req.method'];
const PATH_SUBJECTS = ['p', 'path', 'url.pathname', 'rest', 'view'];
const unwrap = (expr) => ts.isParenthesizedExpression(expr) ? unwrap(expr.expression) : expr;

function methodTest(expr, operator, subjects) {
  return ts.isBinaryExpression(expr) && expr.operatorToken.kind === operator
    && ts.isStringLiteral(expr.right) && subjects.includes(expr.left.getText())
    && METHOD.test(expr.right.text) ? expr.right.text : null;
}

/** The read dispatcher's opening rejection guard is the source of the GET/HEAD expansion. */
export function readMethods(source) {
  const file = ts.createSourceFile('reads.ts', source, ts.ScriptTarget.Latest, true);
  const dispatch = file.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'dispatchRead');
  const guard = dispatch?.body?.statements[0];
  if (!guard || !ts.isIfStatement(guard) || !ts.isReturnStatement(guard.thenStatement)
      || guard.thenStatement.expression?.kind !== ts.SyntaxKind.NullKeyword) {
    throw new Error('cannot determine the methods accepted by dispatchRead');
  }
  function accepted(expr) {
    expr = unwrap(expr);
    if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      return [...accepted(expr.left), ...accepted(expr.right)];
    }
    const method = methodTest(expr, ts.SyntaxKind.ExclamationEqualsEqualsToken, ['req.method']);
    if (!method) throw new Error(`unsupported dispatchRead method guard: ${expr.getText()}`);
    return [method];
  }
  return [...new Set(accepted(guard.expression))];
}

// Positive method predicates form sets. Reject disjunctions mixing unrestricted and
// method-restricted branches: collecting paths separately would lose their correlation.
function positiveMethods(expr) {
  expr = unwrap(expr);
  if (!ts.isBinaryExpression(expr)) return null;
  const op = expr.operatorToken.kind;
  if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) {
    const left = positiveMethods(expr.left), right = positiveMethods(expr.right);
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
      return left && right ? left.filter((method) => right.includes(method)) : left ?? right;
    }
    if (!left && !right) return null;
    if (!left || !right || !methodOnly(expr)) throw new Error(`unsupported route method alternatives: ${expr.getText()}`);
    return [...new Set([...left, ...right])];
  }
  const method = methodTest(expr, ts.SyntaxKind.EqualsEqualsEqualsToken, METHOD_SUBJECTS);
  return method ? [method] : null;
}

function methodOnly(expr) {
  expr = unwrap(expr);
  if (methodTest(expr, ts.SyntaxKind.EqualsEqualsEqualsToken, METHOD_SUBJECTS)) return true;
  return ts.isBinaryExpression(expr)
    && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(expr.operatorToken.kind)
    && methodOnly(expr.left) && methodOnly(expr.right);
}

// The legacy dispatchers use exact string tests or anchored segment regexes. Normalize only
// the forms used by those guards; a new regex grammar must be taught to the checker explicitly.
function regexPaths(text) {
  const m = /^\/\^(.+)\$\/$/.exec(text);
  if (!m) throw new Error(`route regex must be anchored: ${text}`);
  const pattern = m[1].replaceAll('\\/', '/').replace(/\(?(?:\[\^\/\]\+|\\d\+)\)?/g, '{}');
  const paths = pattern.split(/(\([\w-]+(?:\|[\w-]+)+\))/).reduce((paths, part) => {
    const alternatives = part.startsWith('(') ? part.slice(1, -1).split('|') : [part];
    return paths.flatMap((path) => alternatives.map((suffix) => path + suffix));
  }, ['']);
  if (paths.some((path) => !/^[\w/{}-]+$/.test(path))) throw new Error(`unsupported route regex: ${text}`);
  return paths;
}

export function routeKey(method, path) {
  return `${method} ${path.replace(/\{[^}]*\}/g, '{}')}`;
}

/** The path prefixes each registry-driven write dispatcher is reached under (src/core/routes/
 *  index.ts): its branches serve only the routes an action declares there. operatorRoute is
 *  reached under every surface, so its branches are confined only by their own conditions. */
const WRITE_ROUTERS = new Map([
  ['dispatchRoute', []], ['publicRoute', []], ['probeRoute', ['/v1/probe/']], ['sequenceRoute', ['/v1/repositories/']],
  ['adminRoute', ['/v1/admin/']], ['ownerRoute', ['/v1/owner/']],
  ['sessionRoute', ['/v1/session/']],
  ['syncRoute', []], ['humanKeysRoute', []], ['route', []],
  ['dashboardSessionRoute', ['/v1/ui/']], ['dashboardWriteRoute', ['/v1/ui/']], ['operatorRoute', []],
]);
const WRITE_SUBJECTS = new Map([['operatorRoute', 'action.id']]);

/** The routes an action declares: its own, its dashboard's and its legacy aliases. */
export function declaredRoutes(action) {
  return [action.http, action.ui?.route, ...(action.legacyHttp ?? [])].filter(Boolean);
}

/** The declared routes of `action` one dispatch branch serves: those under every path prefix
 *  its router and its condition confine it to. Aliases one branch serves share its evidence;
 *  a route handled by another branch must have that branch's own (B-25). */
export function servedRoutes(action, { prefixes }) {
  return [...new Set(declaredRoutes(action).filter(({ path }) => prefixes.every((prefix) => path.startsWith(prefix)))
    .map(({ method, path }) => routeKey(method, path)))];
}

/** Collect registered writes from the branches that actually dispatch them, each with the path
 *  prefixes it is confined to (`{ id, prefixes }`). A registry declaration alone is not
 *  evidence of a handler, and one branch is not evidence for a route another branch handles. */
export function writeDispatches(source) {
  const file = ts.createSourceFile('baton.ts', source, ts.ScriptTarget.Latest, true);
  const dispatches = [];
  function visit(node, router) {
    if (ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node)) router = node.name?.getText(file);
    const scope = WRITE_ROUTERS.get(router);
    if (router === 'dashboardWriteRoute' && ts.isSwitchStatement(node) && node.expression.getText(file) === 'hit.action.id') {
      for (const clause of node.caseBlock.clauses) {
        if (!ts.isCaseClause(clause)) continue;
        if (!ts.isStringLiteral(clause.expression)) throw new Error('unsupported dashboard write action id');
        dispatches.push({ id: clause.expression.text, prefixes: scope });
      }
    }
    function ids(expr, subject) {
      const test = unwrap(expr);
      if (ts.isBinaryExpression(test) && test.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
        return [...ids(test.left, subject), ...ids(test.right, subject)];
      }
      if (ts.isBinaryExpression(test) && test.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
        && test.left.getText(file) === subject) {
        if (!ts.isStringLiteral(test.right)) throw new Error('unsupported write action id');
        return [test.right.text];
      }
      if (ts.isCallExpression(test) && ts.isPropertyAccessExpression(test.expression)
        && test.expression.name.text === 'includes' && test.arguments[0]?.getText(file) === subject
        && ts.isArrayLiteralExpression(test.expression.expression)) {
        return test.expression.expression.elements.map((item) => {
          if (!ts.isStringLiteral(item)) throw new Error('unsupported write action id');
          return item.text;
        });
      }
      return [];
    }
    function conjuncts(expr) {
      const test = unwrap(expr);
      return ts.isBinaryExpression(test) && test.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
        ? [...conjuncts(test.left), ...conjuncts(test.right)] : [test];
    }
    // `id test && path.startsWith('…')`: the branch serves only the action's routes there.
    function collect(expr, subject) {
      const found = [];
      const prefixes = [...scope];
      let other = null;
      for (const part of conjuncts(expr)) {
        const named = ids(part, subject);
        if (named.length) found.push(...named);
        else if (ts.isCallExpression(part) && ts.isPropertyAccessExpression(part.expression) && part.expression.name.text === 'startsWith'
          && ['url.pathname', 'path', 'p'].includes(part.expression.expression.getText(file))
          && part.arguments.length === 1 && ts.isStringLiteral(part.arguments[0])) prefixes.push(part.arguments[0].text);
        else other = part;
      }
      if (!found.length) return;
      if (other) throw new Error(`unsupported write dispatch condition: ${expr.getText(file)}`);
      for (const id of found) dispatches.push({ id, prefixes });
    }
    if (scope && router !== 'dashboardWriteRoute' && ts.isIfStatement(node)) {
      collect(node.expression, WRITE_SUBJECTS.get(router) ?? 'action?.id');
    }
    ts.forEachChild(node, (child) => { visit(child, router); });
  }
  visit(file);
  return dispatches;
}

/** Read dispatch guards, not comments, frontend forwarding prefixes or action declarations. */
export function legacyRoutes(source) {
  const file = ts.createSourceFile('baton.ts', source, ts.ScriptTarget.Latest, true);
  const routes = new Set();
  function router(node) {
    const bindings = new Map();
    const prefix = (subject) => subject === 'rest' ? '/v1/owner/{}/' : subject === 'view' ? '/v1/runner/' : '';
    function pathPrefix(expr) {
      expr = unwrap(expr);
      if (ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression)
          && expr.expression.name.text === 'startsWith' && PATH_SUBJECTS.includes(expr.expression.expression.getText(file))
          && expr.arguments.length === 1 && ts.isStringLiteral(expr.arguments[0]) && !/[{}]/.test(expr.arguments[0].text)) {
        return prefix(expr.expression.expression.getText(file)) + expr.arguments[0].text;
      }
      return null;
    }
    function addPaths(paths, { methods, prefixes, priorNullBranches }) {
      for (const path of paths.filter((p) => p.startsWith('/v1/'))) {
        for (const required of prefixes) {
          if (!path.startsWith(required)) throw new Error(`cannot inventory ${path} under route prefix ${required}`);
        }
        if (!methods) throw new Error(`cannot determine HTTP method for ${path}`);
        for (const method of methods) {
          const route = routeKey(method, path);
          // A parameter may match the guarded prefix. Only use the literal portion
          // of either path to prove that the branch and this route are disjoint.
          const literal = path.split('{', 1)[0];
          const overlap = priorNullBranches.find((branch) => (!branch.methods || branch.methods.includes(method))
            && branch.prefixes.every((p) => {
              const required = p.split('{', 1)[0];
              return literal.startsWith(required) || (literal !== path && required.startsWith(literal));
            }));
          if (overlap) throw new Error(`unsupported route guard fallthrough: ${route} may exit in ${overlap.condition}`);
          routes.add(route);
        }
      }
    }
    function rejectedPath(expr) {
      if (ts.isPrefixUnaryExpression(expr) && expr.operator === ts.SyntaxKind.ExclamationToken) {
        const operand = unwrap(expr.operand);
        if (ts.isIdentifier(operand) && bindings.has(operand.text)) {
          const { subject, regex } = bindings.get(operand.text);
          return { paths: regexPaths(regex).map((path) => prefix(subject) + path) };
        }
        const required = pathPrefix(operand);
        if (required !== null) return { required };
      }
      if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken
          && ts.isStringLiteral(expr.right) && PATH_SUBJECTS.includes(expr.left.getText(file))) {
        return { paths: [prefix(expr.left.getText(file)) + expr.right.text] };
      }
      return null;
    }
    function routePredicate(part) {
      const text = part.getText(file);
      return METHOD_SUBJECTS.includes(text) && !bindings.has(text) || PATH_SUBJECTS.includes(text)
        || ts.isIdentifier(part) && bindings.has(text)
        || ts.forEachChild(part, (child) => routePredicate(child) || undefined);
    }
    function guard(expr) {
      expr = unwrap(expr);
      const method = (part) => methodTest(part, ts.SyntaxKind.ExclamationEqualsEqualsToken, METHOD_SUBJECTS.filter((name) => !bindings.has(name)));
      const only = method(expr);
      if (only) return { method: only };
      const path = rejectedPath(expr);
      if (path?.required !== undefined) return path;
      // Exactly one rejected method and one rejected path, in either order. Do not collect
      // recognizable leaves from a larger predicate: that would invent a partial route.
      if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
        const left = unwrap(expr.left), right = unwrap(expr.right);
        const leftMethod = method(left);
        const rejected = leftMethod || method(right);
        const path = rejected && rejectedPath(leftMethod ? right : left);
        if (path) return { method: rejected, ...path };
      }
      if (routePredicate(expr)) throw new Error(`unsupported route method guard: ${expr.getText(file)}`);
      return null;
    }
    const returnsNull = (n) => ts.isReturnStatement(n) && !!n.expression && unwrap(n.expression).kind === ts.SyntaxKind.NullKeyword;
    const simpleNullBody = (n) => returnsNull(ts.isBlock(n) && n.statements.length === 1 ? n.statements[0] : n);
    function hasNullExit(n) {
      // A return in a callback or local function does not exit the router.
      return !ts.isFunctionLike(n) && (returnsNull(n) || ts.forEachChild(n, (child) => hasNullExit(child) || undefined));
    }
    function unsupportedNullBody(body, scoped) {
      if (!scoped || !ts.isBlock(body)) return hasNullExit(body);
      // A modeled positive scope may contain sequential guards of its own. Visit those
      // normally so their constraints apply within the block. The caller checks
      // whether any later route may also be affected by those exits.
      return body.statements.some((s) => hasNullExit(s) && !(ts.isIfStatement(s)
        && !s.elseStatement && simpleNullBody(s.thenStatement) && routePredicate(s.expression)));
    }
    function visit(n, scope) {
      if (ts.isBlock(n)) {
        let current = scope;
        for (const statement of n.statements) current = visit(statement, current) ?? current;
        return current;
      }
      if (ts.isVariableDeclaration(n) && n.initializer && ts.isCallExpression(n.initializer)) {
        const call = n.initializer;
        if (ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === 'exec'
          && ts.isRegularExpressionLiteral(call.expression.expression) && call.arguments.length === 1) {
          const subject = call.arguments[0].getText(file);
          if (['p', 'url.pathname', 'rest'].includes(subject)) bindings.set(n.name.getText(file), { subject, regex: call.expression.expression.text });
        }
      }
      if (ts.isIfStatement(n)) {
        const paths = [];
        const then = n.thenStatement;
        const elseExits = n.elseStatement && hasNullExit(n.elseStatement);
        if (simpleNullBody(then)) {
          // An else-side guard can constrain fallthrough too. Require sequential guards
          // rather than inventorying the next sibling with only the first guard's scope.
          if (elseExits) {
            throw new Error(`unsupported route guard chain: ${n.expression.getText(file)}; use sequential guards`);
          }
          const accepted = guard(n.expression);
          const next = accepted ? {
            ...scope,
            methods: accepted.method ? (scope.methods ?? [accepted.method]).filter((m) => m === accepted.method) : scope.methods,
            prefixes: accepted.required === undefined ? scope.prefixes : [...scope.prefixes, accepted.required],
          } : scope;
          if (accepted?.paths) addPaths(accepted.paths, next);
          if (n.elseStatement) visit(n.elseStatement, next);
          return next;
        }
        // The visitor does not model the negated condition that selects the else arm.
        // Reject its null exits rather than losing their effect on later routes.
        if (elseExits) {
          throw new Error(`unsupported route guard fallthrough in else arm: ${n.expression.getText(file)}`);
        }
        const branchPrefix = pathPrefix(n.expression);
        if (routePredicate(n.expression) && unsupportedNullBody(then, branchPrefix !== null || methodOnly(n.expression))) {
          throw new Error(`unsupported route guard body: ${n.expression.getText(file)}`);
        }
        const ownMethods = positiveMethods(n.expression);
        const branch = {
          ...scope,
          methods: scope.methods && ownMethods ? scope.methods.filter((m) => ownMethods.includes(m)) : ownMethods ?? scope.methods,
          prefixes: branchPrefix === null ? scope.prefixes : [...scope.prefixes, branchPrefix],
        };
        function condition(expr) {
          if (ts.isParenthesizedExpression(expr)) return condition(expr.expression);
          if (ts.isIdentifier(expr) && bindings.has(expr.text)) {
            const { subject, regex } = bindings.get(expr.text);
            paths.push(...regexPaths(regex).map((path) => prefix(subject) + path));
          }
          if (!ts.isBinaryExpression(expr)) return;
          const op = expr.operatorToken.kind;
          if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) {
            condition(expr.left);
            condition(expr.right);
          }
          if (!ts.isStringLiteral(expr.right)) return;
          const value = expr.right.text;
          const subject = expr.left.getText(file);
          if (op === ts.SyntaxKind.EqualsEqualsEqualsToken && PATH_SUBJECTS.includes(subject)) {
            paths.push(prefix(subject) + value);
          }
        }
        condition(n.expression);
        addPaths(paths, branch);
        const afterThen = visit(n.thenStatement, branch);
        if (n.elseStatement) visit(n.elseStatement, scope);
        if (afterThen && afterThen !== branch) {
          // A guard inside the branch can return from the router. We don't model
          // its path-dependent fallthrough, so reject later routes that may enter it.
          const { methods, prefixes } = branch;
          return { ...scope, priorNullBranches: [...scope.priorNullBranches, { methods, prefixes, condition: n.expression.getText(file) }] };
        }
      } else {
        ts.forEachChild(n, (child) => { visit(child, scope); });
      }
    }
    visit(node.body, { prefixes: [], priorNullBranches: [] });
  }
  function walk(node) {
    // B-272: the dispatchers are functions in src/core/routes/, beside any left as methods.
    const name = (ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node)) && node.body ? node.name?.getText(file) : null;
    if (name && (ROUTERS.has(name) || ts.isFunctionDeclaration(node) && /Route$/.test(name))) router(node);
    else ts.forEachChild(node, walk);
  }
  walk(file);
  return routes;
}

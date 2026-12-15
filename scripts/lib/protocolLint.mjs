import { PROTOCOL } from '../../src/shared/protocol.mjs';

import * as standardSchemas from '../../src/shared/std.mjs';

const entries = Object.values(PROTOCOL);
const ctxKeys = new Set(entries.filter((e) => e.kind === 'ctx').map((e) => e.name.split('.')[0]));
const stdIds = new Set(entries.filter((e) => e.kind === 'std').map((e) => e.id));
const stdConstants = new Set(Object.entries(standardSchemas).filter(([, id]) => stdIds.has(id)).map(([name]) => name));
const rawType = /^(?:LegWireCtx|CloseCtx)$/;
const keyOf = (node, computed) => !computed && node.type === 'Identifier' ? node.name
  : node.type === 'Literal' ? node.value : node.type === 'TemplateLiteral' && !node.expressions.length ? node.quasis[0].value.cooked : null;

// Standard runtime code takes StandardCtx, not LegWireCtx. Wire imports, assertions and literal
// schema ids get a second check here, so widening a wire argument does not bypass the accessor.
export const protocolLint = {
  meta: { schema: [] },
  create(context) {
    const report = (node) => context.report({ node, message: 'Use protocolCtx or protocolOutput for standard leg protocol.' });
    const source = context.sourceCode;
    const binding = (node) => {
      for (let scope = source.getScope(node); scope; scope = scope.upper) {
        const variable = scope.set.get(node.name);
        if (variable) return variable;
      }
    };
    const importOf = (name) => binding(name)?.defs.find((def) => def.type === 'ImportBinding')?.node;
    const isRawType = (annotation) => {
      const name = annotation?.typeName;
      if (name?.type === 'TSQualifiedName') {
        return name.left.type === 'Identifier' && importOf(name.left)?.type === 'ImportNamespaceSpecifier'
          && rawType.test(name.right.name);
      }
      if (name?.type !== 'Identifier') return false;
      const specifier = importOf(name);
      const imported = specifier?.type === 'ImportSpecifier' ? keyOf(specifier.imported, false) : name.name;
      return rawType.test(imported ?? '');
    };
    const marked = new Set();
    const calls = [];
    const flows = [];
    const reads = [];
    const paramsOf = (callee) => {
      if (['FunctionExpression', 'ArrowFunctionExpression'].includes(callee.type)) return callee.params;
      if (callee.type !== 'Identifier') return undefined;
      for (const def of binding(callee)?.defs ?? []) {
        if (def.type === 'FunctionName') return def.node.params;
        if (def.type === 'Variable') return def.node.init?.params;
      }
    };
    const raw = (node) => {
      if (node?.type === 'Identifier') return ['wire', 'ctx'].includes(node.name) || marked.has(binding(node));
      if (['TSAsExpression', 'TSTypeAssertion', 'TSNonNullExpression'].includes(node?.type)) {
        return isRawType(node.typeAnnotation) || raw(node.expression);
      }
      if (node?.type === 'ChainExpression') return raw(node.expression);
      if (node?.type === 'ConditionalExpression') return raw(node.consequent) || raw(node.alternate);
      if (node?.type === 'ObjectExpression') return node.properties.some((p) => p.type === 'SpreadElement' && raw(p.argument));
      return false;
    };
    const notePattern = (pattern, from) => {
      if (!pattern) return;
      const isRaw = () => from() || isRawType(pattern.typeAnnotation?.typeAnnotation);
      if (pattern.type === 'AssignmentPattern') return notePattern(pattern.left, () => from() || raw(pattern.right));
      if (pattern.type === 'Identifier') {
        flows.push(() => {
          const v = binding(pattern);
          if (!v || marked.has(v) || !isRaw()) return false;
          marked.add(v);
          return true;
        });
      } else if (pattern.type === 'ObjectPattern') {
        for (const p of pattern.properties) {
          if (p.type === 'RestElement') notePattern(p.argument, isRaw);
          else {
            const key = keyOf(p.key, p.computed);
            if (stdConstants.has(key ?? '')) reads.push(() => report(p));
            else if (ctxKeys.has(key)) reads.push(() => { if (isRaw()) report(p); });
          }
        }
      }
    };
    return {
      'Program:exit'() {
        // Follow lexical bindings, including arguments passed to local helpers, to a fixed point.
        for (const { callee, arguments: args } of calls) paramsOf(callee)?.forEach((p, i) => notePattern(p, () => raw(args[i])));
        let changed;
        do { changed = false; for (const flow of flows) changed = flow() || changed; } while (changed);
        for (const read of reads) read();
      },
      ':function'(node) { for (const parameter of node.params) notePattern(parameter, () => false); },
      VariableDeclarator(node) { notePattern(node.id, () => raw(node.init)); },
      AssignmentExpression(node) { notePattern(node.left, () => raw(node.right)); },
      CallExpression(node) { calls.push(node); },
      MemberExpression(node) {
        const key = keyOf(node.property, node.computed);
        if (stdConstants.has(key ?? '')) report(node);
        else if (ctxKeys.has(key)) reads.push(() => { if (raw(node.object)) report(node); });
      },
      Identifier(node) {
        if (stdConstants.has(node.name) && node.parent.type === 'ImportSpecifier' && node === node.parent.imported) report(node);
      },
      Literal(node) { if (stdIds.has(node.value)) report(node); },
      TemplateLiteral(node) { if (stdIds.has(keyOf(node, true))) report(node); },
    };
  },
};

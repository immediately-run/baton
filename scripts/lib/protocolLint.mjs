import { PROTOCOL } from '../../src/shared/protocol.mjs';

const entries = Object.values(PROTOCOL);
const ctxKeys = new Set(entries.filter((e) => e.kind === 'ctx').flatMap((e) => e.name.startsWith('claim.') ? ['claim', 'offered_leg'] : [e.name]));
const stdIds = new Set(entries.filter((e) => e.kind === 'std').map((e) => e.id));
const keyOf = (node, computed) => !computed && node.type === 'Identifier' ? node.name
  : node.type === 'Literal' ? node.value : node.type === 'TemplateLiteral' && !node.expressions.length ? node.quasis[0].value.cooked : null;

// Standard runtime code takes StandardCtx, not LegWireCtx. Wire imports, assertions and literal
// schema ids get a second check here, so widening a wire argument does not bypass the accessor.
export const protocolLint = {
  meta: { schema: [] },
  create(context) {
    const report = (node) => context.report({ node, message: 'Use protocolCtx or protocolOutput for standard leg protocol.' });
    const raw = (node) => ['wire', 'ctx'].includes(node.name) || ['TSAsExpression', 'TSTypeAssertion', 'TSNonNullExpression'].includes(node.type);
    return {
      MemberExpression(node) {
        if (raw(node.object) && ctxKeys.has(keyOf(node.property, node.computed))) report(node);
      },
      Property(node) {
        if (node.parent.type !== 'ObjectPattern' || !ctxKeys.has(keyOf(node.key, node.computed))) return;
        if (raw(node.parent.parent.init ?? {})) report(node);
      },
      Identifier(node) {
        if (/^(?:REVIEW_QUESTION_SCHEMA|TICKET_DEPENDENCY_SCHEMA|FIX_START_SCHEMA)$/.test(node.name) && node.parent.type === 'ImportSpecifier') report(node);
      },
      Literal(node) { if (stdIds.has(node.value)) report(node); },
      TemplateLiteral(node) { if (stdIds.has(keyOf(node, true))) report(node); },
    };
  },
};

import { defineRule } from "@oxlint/plugins";
import type { ESTree, SourceCode } from "@oxlint/plugins";

import { propertyName, resolveVariable, soleDefinition } from "../../shared/scope.ts";

const OFFSET_NAMES = new Set(["left", "top"]);

function unwrap(node: ESTree.Node): ESTree.Node {
  if (node.type === "ChainExpression") return unwrap(node.expression);
  if (node.type === "TSNonNullExpression" || node.type === "TSAsExpression" || node.type === "TSSatisfiesExpression") return unwrap(node.expression);
  return node;
}

function isUseThreeCall(node: ESTree.Node): node is ESTree.CallExpression {
  const call = unwrap(node);
  return call.type === "CallExpression" && unwrap(call.callee).type === "Identifier" && (unwrap(call.callee) as ESTree.IdentifierReference).name === "useThree";
}

/** Whether a selector passed to `useThree` returns the store's `size`, as `(s) => s.size`. */
function selectsSize(selector: ESTree.Node | undefined): boolean {
  if (selector === undefined || selector.type !== "ArrowFunctionExpression") return false;
  const body = selector.body.type === "BlockStatement" ? null : unwrap(selector.body);
  return body !== null && body.type === "MemberExpression" && propertyName(body.property, body.computed) === "size";
}

/** Whether `node` is R3F's size: `<any>.size`, or a variable bound from `useThree((s) => s.size)` or `const { size } = useThree()`. */
function isR3fSize(sourceCode: SourceCode, node: ESTree.Node): boolean {
  const target = unwrap(node);
  if (target.type === "MemberExpression") return propertyName(target.property, target.computed) === "size";
  if (target.type !== "Identifier") return false;
  const definition = soleDefinition(resolveVariable(sourceCode, target));
  if (definition === undefined || definition.node.type !== "VariableDeclarator") return false;
  const declarator = definition.node;
  if (declarator.init === null || !isUseThreeCall(declarator.init)) return false;
  const call = unwrap(declarator.init) as ESTree.CallExpression;
  if (declarator.id.type === "Identifier") return selectsSize(call.arguments[0]);
  if (declarator.id.type !== "ObjectPattern") return false;
  return declarator.id.properties.some(
    (property) => property.type === "Property" && propertyName(property.key, property.computed) === "size" && property.value.type === "Identifier" && property.value.name === target.name,
  );
}

/** Ban reads of the left and top of R3F's `size` in lab scenes and registry behaviors: R3F measures them only on a resize or a scroll. */
export const noR3fSizeOffsetRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow placing from the left and top of R3F's size; read the canvas's live rect in a frame callback.",
    },
    messages: {
      sizeOffset:
        "R3F's size keeps the left and top of its last resize or scroll, so a canvas moved any other way places from a stale rect (decisions.md #121). Read getCanvasViewport(canvasId) in a useCanvasFrame callback instead.",
    },
  },
  createOnce(context) {
    const reportDestructured = (pattern: ESTree.Node) => {
      if (pattern.type !== "ObjectPattern") return;
      for (const property of pattern.properties) {
        if (property.type !== "Property") continue;
        const name = propertyName(property.key, property.computed);
        if (name !== null && OFFSET_NAMES.has(name)) context.report({ node: property, messageId: "sizeOffset" });
      }
    };
    return {
      MemberExpression(node) {
        const name = propertyName(node.property, node.computed);
        if (name === null || !OFFSET_NAMES.has(name)) return;
        if (isR3fSize(context.sourceCode, node.object)) context.report({ node, messageId: "sizeOffset" });
      },
      VariableDeclarator(node) {
        if (node.init !== null && isR3fSize(context.sourceCode, node.init)) reportDestructured(node.id);
      },
      AssignmentExpression(node) {
        if (isR3fSize(context.sourceCode, node.right)) reportDestructured(node.left);
      },
    };
  },
});

import { defineRule } from "@oxlint/plugins";
import type { ESTree, SourceCode } from "@oxlint/plugins";

import { propertyName, resolveVariable } from "../../shared/scope.ts";

const WINDOW_OBJECTS = new Set(["window", "globalThis", "self"]);
const WINDOW_SIZE_NAMES = new Set(["innerWidth", "innerHeight"]);
const ROOT_SIZE_NAMES = new Set(["clientWidth", "clientHeight"]);

/** Whether `node` is an identifier that resolves to no declaration in the file, so it names a global. */
function isGlobalReference(sourceCode: SourceCode, node: ESTree.Node, names: ReadonlySet<string>): node is ESTree.IdentifierReference {
  if (node.type !== "Identifier" || !names.has(node.name)) return false;
  const variable = resolveVariable(sourceCode, node);
  return variable === null || variable.defs.length === 0;
}

function isWindowObject(sourceCode: SourceCode, node: ESTree.Node): boolean {
  if (node.type === "ChainExpression") return isWindowObject(sourceCode, node.expression);
  return isGlobalReference(sourceCode, node, WINDOW_OBJECTS);
}

/** Whether `node` is `document.documentElement`, optionally reached through the window. */
function isDocumentElement(sourceCode: SourceCode, node: ESTree.Node): boolean {
  if (node.type === "ChainExpression") return isDocumentElement(sourceCode, node.expression);
  if (node.type !== "MemberExpression" || propertyName(node.property, node.computed) !== "documentElement") return false;
  const owner = node.object.type === "ChainExpression" ? node.object.expression : node.object;
  if (isGlobalReference(sourceCode, owner, new Set(["document"]))) return true;
  return (
    owner.type === "MemberExpression" &&
    propertyName(owner.property, owner.computed) === "document" &&
    isWindowObject(sourceCode, owner.object)
  );
}

/** Whether a bare `innerWidth` identifier is read as a value, not written as a key, a member name or a declaration. */
function isValueReference(node: ESTree.IdentifierReference): boolean {
  const parent = node.parent;
  if (parent.type === "MemberExpression") return parent.object === node || parent.computed;
  if (parent.type === "Property") return parent.value === node && parent.parent.type === "ObjectExpression";
  if (parent.type === "MethodDefinition" || parent.type === "PropertyDefinition") return parent.value === node;
  if (parent.type === "ImportSpecifier" || parent.type === "ExportSpecifier") return false;
  if (parent.type === "LabeledStatement" || parent.type === "BreakStatement" || parent.type === "ContinueStatement") return false;
  if (parent.type === "TSPropertySignature" || parent.type === "TSMethodSignature") return false;
  return true;
}

/** Ban reads of the window's size in lab scenes and registry behaviors, which draw into a canvas that need not fill the window. */
export const noWindowSizeRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow reading the window's size; map through the canvas's own rect.",
    },
    messages: {
      windowSize:
        "A lab scene maps client points through its canvas's own rect, not the window (decisions.md #121). Use getGpuViewport(canvasId) on /gpu, React Three Fiber's size inside the root binding's canvas tree, or the rect of the element the size belongs to. A genuinely window-sized need takes an oxlint-disable-next-line comment saying why.",
    },
  },
  createOnce(context) {
    const reportDestructured = (pattern: ESTree.Node, names: ReadonlySet<string>) => {
      if (pattern.type !== "ObjectPattern") return;
      for (const property of pattern.properties) {
        if (property.type !== "Property") continue;
        const name = propertyName(property.key, property.computed);
        if (name !== null && names.has(name)) context.report({ node: property, messageId: "windowSize" });
      }
    };
    return {
      Identifier(node) {
        if (!isGlobalReference(context.sourceCode, node, WINDOW_SIZE_NAMES) || !isValueReference(node)) return;
        context.report({ node, messageId: "windowSize" });
      },
      MemberExpression(node) {
        const name = propertyName(node.property, node.computed);
        if (name === null) return;
        const readsWindowSize = WINDOW_SIZE_NAMES.has(name) && isWindowObject(context.sourceCode, node.object);
        const readsRootSize = ROOT_SIZE_NAMES.has(name) && isDocumentElement(context.sourceCode, node.object);
        if (readsWindowSize || readsRootSize) context.report({ node, messageId: "windowSize" });
      },
      VariableDeclarator(node) {
        if (node.init === null) return;
        if (isWindowObject(context.sourceCode, node.init)) reportDestructured(node.id, WINDOW_SIZE_NAMES);
        if (isDocumentElement(context.sourceCode, node.init)) reportDestructured(node.id, ROOT_SIZE_NAMES);
      },
      AssignmentExpression(node) {
        if (isWindowObject(context.sourceCode, node.right)) reportDestructured(node.left, WINDOW_SIZE_NAMES);
        if (isDocumentElement(context.sourceCode, node.right)) reportDestructured(node.left, ROOT_SIZE_NAMES);
      },
    };
  },
});

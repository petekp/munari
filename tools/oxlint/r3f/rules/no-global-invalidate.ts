import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import { moduleExportName, propertyName, resolveVariable } from "../shared/scope.ts";

const FIBER_MODULE = "@react-three/fiber";
const GLOBAL_INVALIDATE = "invalidate";

/** Ban R3F's module-level `invalidate`, which walks every root and throws on one that is not configured yet. */
export const noGlobalInvalidateRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow the global invalidate() from @react-three/fiber; use the invalidate of the root's own store.",
    },
    messages: {
      globalInvalidate:
        "Do not use the global `invalidate` from @react-three/fiber. It walks every root and reads `state.gl.xr` without a guard, so it throws on a root that is created but not configured yet. Call `state.invalidate()` on the root's own state, or select it with `useThree((s) => s.invalidate)`.",
    },
  },
  createOnce(context) {
    const namespaceBindings = new Set<ESTree.ImportNamespaceSpecifier>();

    function isFiberNamespace(identifier: ESTree.Expression): boolean {
      if (identifier.type !== "Identifier") return false;
      const variable = resolveVariable(context.sourceCode, identifier);
      return variable !== null && variable.defs.some((def) => namespaceBindings.has(def.node as ESTree.ImportNamespaceSpecifier));
    }

    return {
      before() {
        namespaceBindings.clear();
      },
      ImportDeclaration(node) {
        if (node.source.value !== FIBER_MODULE || node.importKind === "type") return;
        for (const specifier of node.specifiers) {
          if (specifier.type === "ImportNamespaceSpecifier") namespaceBindings.add(specifier);
          if (specifier.type !== "ImportSpecifier" || specifier.importKind === "type") continue;
          if (moduleExportName(specifier.imported) === GLOBAL_INVALIDATE) {
            context.report({ node: specifier, messageId: "globalInvalidate" });
          }
        }
      },
      ExportNamedDeclaration(node) {
        if (node.source?.value !== FIBER_MODULE || node.exportKind === "type") return;
        for (const specifier of node.specifiers) {
          if (specifier.exportKind === "type") continue;
          if (moduleExportName(specifier.local) === GLOBAL_INVALIDATE) {
            context.report({ node: specifier, messageId: "globalInvalidate" });
          }
        }
      },
      ExportAllDeclaration(node) {
        if (node.source.value !== FIBER_MODULE || node.exportKind === "type") return;
        context.report({ node, messageId: "globalInvalidate" });
      },
      MemberExpression(node) {
        if (!isFiberNamespace(node.object)) return;
        if (propertyName(node.property, node.computed) === GLOBAL_INVALIDATE) {
          context.report({ node, messageId: "globalInvalidate" });
        }
      },
      VariableDeclarator(node) {
        if (node.init === null || node.id.type !== "ObjectPattern" || !isFiberNamespace(node.init)) return;
        for (const property of node.id.properties) {
          if (property.type !== "Property") continue;
          if (propertyName(property.key, property.computed) === GLOBAL_INVALIDATE) {
            context.report({ node: property, messageId: "globalInvalidate" });
          }
        }
      },
    };
  },
});

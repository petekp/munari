import type { ESTree, SourceCode } from "@oxlint/plugins";

import { moduleExportName, propertyName, resolveVariable, soleDefinition } from "../../shared/scope.ts";

const FIBER_MODULE = "@react-three/fiber";

/** Whether `expression` names a namespace import of @react-three/fiber. */
export function isFiberNamespace(sourceCode: SourceCode, expression: ESTree.Expression): boolean {
  if (expression.type !== "Identifier") return false;
  const def = soleDefinition(resolveVariable(sourceCode, expression));
  if (def?.type !== "ImportBinding" || def.parent?.type !== "ImportDeclaration") return false;
  return def.parent.source.value === FIBER_MODULE && def.parent.importKind !== "type" && def.node.type === "ImportNamespaceSpecifier";
}

/**
 * Whether `identifier` names @react-three/fiber's export `name`: a named
 * import, or a property destructured from a namespace import.
 */
export function isFiberExport(sourceCode: SourceCode, identifier: ESTree.IdentifierReference, name: string): boolean {
  const def = soleDefinition(resolveVariable(sourceCode, identifier));
  if (def?.type === "ImportBinding") {
    if (def.parent?.type !== "ImportDeclaration" || def.parent.source.value !== FIBER_MODULE) return false;
    return def.node.type === "ImportSpecifier" && def.node.importKind !== "type" && moduleExportName(def.node.imported) === name;
  }
  if (def?.type !== "Variable" || def.node.type !== "VariableDeclarator" || def.node.id.type !== "ObjectPattern") return false;
  if (def.node.init === null || !isFiberNamespace(sourceCode, def.node.init)) return false;
  return def.node.id.properties.some((property) => {
    if (property.type !== "Property" || propertyName(property.key, property.computed) !== name) return false;
    const bound = property.value.type === "AssignmentPattern" ? property.value.left : property.value;
    return bound === def.name;
  });
}

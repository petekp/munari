// Import resolution — which module export a call reaches, through a named
// import, a namespace import, or three/webgpu's `TSL` export.
import type { ESTree, SourceCode } from "@oxlint/plugins";

import { moduleExportName, propertyName, resolveVariable, soleDefinition, type NamedNode } from "./scope.ts";

export const TSL_MODULE = "three/tsl";
const WEBGPU_MODULE = "three/webgpu";

/** The expression inside parentheses, type assertions and optional chains. */
export function unwrap(node: ESTree.Node): ESTree.Node {
  let current = node;
  while (
    current.type === "ParenthesizedExpression" ||
    current.type === "TSAsExpression" ||
    current.type === "TSSatisfiesExpression" ||
    current.type === "TSNonNullExpression" ||
    current.type === "TSTypeAssertion" ||
    current.type === "ChainExpression"
  ) {
    current = current.expression;
  }
  return current;
}

/** The module and export name an identifier was imported as, or null. */
export function importOf(sourceCode: SourceCode, identifier: NamedNode): { source: string; name: string } | null {
  const def = soleDefinition(resolveVariable(sourceCode, identifier));
  if (def?.type !== "ImportBinding" || def.parent?.type !== "ImportDeclaration" || def.parent.importKind === "type") return null;
  const source = String(def.parent.source.value);
  if (def.node.type === "ImportNamespaceSpecifier") return { source, name: "*" };
  if (def.node.type !== "ImportSpecifier" || def.node.importKind === "type") return null;
  return { source, name: moduleExportName(def.node.imported) };
}

/** The name of the export `callee` calls, when it comes from a module `isModule` accepts. */
export function calledExport(sourceCode: SourceCode, callee: ESTree.Node, isModule: (source: string) => boolean): string | null {
  const target = unwrap(callee);
  if (target.type === "Identifier") {
    const imported = importOf(sourceCode, target);
    return imported && imported.name !== "*" && isModule(imported.source) ? imported.name : null;
  }
  if (target.type !== "MemberExpression" || target.object.type !== "Identifier") return null;
  const name = propertyName(target.property, target.computed);
  const imported = importOf(sourceCode, target.object);
  if (name === null || imported === null) return null;
  if (imported.name === "*" && isModule(imported.source)) return name;
  if (imported.source === WEBGPU_MODULE && imported.name === "TSL" && isModule(TSL_MODULE)) return name;
  return null;
}

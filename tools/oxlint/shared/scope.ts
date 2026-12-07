import type { ESTree, Scope, SourceCode, Variable } from "@oxlint/plugins";

/** An identifier node of any role: a reference, a binding or a name. */
export type NamedNode = ESTree.Node & { readonly name: string };

export function resolveVariable(sourceCode: SourceCode, identifier: NamedNode): Variable | null {
  let scope: Scope | null = sourceCode.getScope(identifier);
  while (scope !== null) {
    const variable = scope.set.get(identifier.name);
    if (variable !== undefined) return variable;
    scope = scope.upper;
  }
  return null;
}

export function propertyName(property: ESTree.Expression | ESTree.PrivateIdentifier, computed: boolean): string | null {
  if (property.type === "Literal") return typeof property.value === "string" ? property.value : null;
  if (computed) return null;
  return property.type === "Identifier" ? property.name : null;
}

export function moduleExportName(name: ESTree.ModuleExportName): string {
  return name.type === "Identifier" ? name.name : String(name.value);
}

export function soleDefinition(variable: Variable | null) {
  return variable?.defs.length === 1 ? variable.defs[0] : undefined;
}

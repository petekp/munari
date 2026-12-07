import { defineRule } from "@oxlint/plugins";
import type { ESTree, SourceCode, Variable } from "@oxlint/plugins";

import { moduleExportName, propertyName, resolveVariable, soleDefinition, type NamedNode } from "../../shared/scope.ts";

const PACKAGE = "@petepetrash/munari";
const TSL_MODULE = "three/tsl";
const WEBGPU_MODULE = "three/webgpu";
const CAPTURE_HOOKS = new Set(["useSurfaceTexture", "useSurfaceTextureOf", "useSurfaceTextureFor"]);
const NODES_HOOK = "useSurfaceNodes";
const NODES_TYPE = "SurfaceNodes";
const TEXEL_READS = new Set(["textureLoad", "textureSize"]);
const NODE_TEXEL_READS = new Set(["load", "size"]);

type Seen = ReadonlySet<Variable>;

function unwrap(node: ESTree.Node): ESTree.Node {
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
function importOf(sourceCode: SourceCode, identifier: NamedNode): { source: string; name: string } | null {
  const def = soleDefinition(resolveVariable(sourceCode, identifier));
  if (def?.type !== "ImportBinding" || def.parent?.type !== "ImportDeclaration" || def.parent.importKind === "type") return null;
  const source = String(def.parent.source.value);
  if (def.node.type === "ImportNamespaceSpecifier") return { source, name: "*" };
  if (def.node.type !== "ImportSpecifier" || def.node.importKind === "type") return null;
  return { source, name: moduleExportName(def.node.imported) };
}

/** Munari's own modules: the published package, or a relative import inside it. */
function isMunariSource(source: string): boolean {
  return source === PACKAGE || source.startsWith(`${PACKAGE}/`) || source.startsWith(".");
}

/** The name of the export `callee` calls, when it comes from a module `isModule` accepts. */
function calledExport(sourceCode: SourceCode, callee: ESTree.Node, isModule: (source: string) => boolean): string | null {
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

/** The initializer of the `const` an identifier names, or null. */
function constInit(sourceCode: SourceCode, identifier: NamedNode, seen: Seen): [ESTree.Node, Seen] | null {
  const variable = resolveVariable(sourceCode, identifier);
  if (variable === null || seen.has(variable)) return null;
  const def = soleDefinition(variable);
  if (def?.type !== "Variable" || def.node.type !== "VariableDeclarator" || def.node.init === null) return null;
  if (def.parent?.type !== "VariableDeclaration" || def.parent.kind !== "const" || def.node.id.type !== "Identifier") return null;
  return [def.node.init, new Set([...seen, variable])];
}

function isTypedNodes(sourceCode: SourceCode, identifier: NamedNode): boolean {
  const def = soleDefinition(resolveVariable(sourceCode, identifier));
  if (def === undefined || def.name.type !== "Identifier") return false;
  const annotation = def.name.typeAnnotation?.typeAnnotation;
  return annotation?.type === "TSTypeReference" && annotation.typeName.type === "Identifier" && annotation.typeName.name === NODES_TYPE;
}

/** What `useSurfaceNodes()` returns, or a value typed `SurfaceNodes`. */
function isNodesBag(sourceCode: SourceCode, node: ESTree.Node, seen: Seen): boolean {
  const target = unwrap(node);
  if (target.type === "CallExpression") return calledExport(sourceCode, target.callee, isMunariSource) === NODES_HOOK;
  if (target.type !== "Identifier") return false;
  if (isTypedNodes(sourceCode, target)) return true;
  const init = constInit(sourceCode, target, seen);
  return init !== null && isNodesBag(sourceCode, init[0], init[1]);
}

/** A `map` destructured from a nodes bag: `const { map } = useSurfaceNodes()`. */
function isDestructuredMap(sourceCode: SourceCode, identifier: NamedNode, seen: Seen): boolean {
  const variable = resolveVariable(sourceCode, identifier);
  const def = soleDefinition(variable);
  if (variable === null || def?.type !== "Variable" || def.node.type !== "VariableDeclarator") return false;
  if (def.node.id.type !== "ObjectPattern" || def.node.init === null) return false;
  const bound = def.node.id.properties.some((property) => {
    if (property.type !== "Property" || propertyName(property.key, property.computed) !== "map") return false;
    const value = property.value.type === "AssignmentPattern" ? property.value.left : property.value;
    return value === def.name;
  });
  return bound && isNodesBag(sourceCode, def.node.init, new Set([...seen, variable]));
}

/** Either side of `a ?? b` or `a || b`. */
function eitherSide(node: ESTree.Node, test: (side: ESTree.Node) => boolean): boolean {
  return node.type === "LogicalExpression" && node.operator !== "&&" && (test(node.left) || test(node.right));
}

/** The capture's TextureNode: `surface.map`. */
function isCaptureNode(sourceCode: SourceCode, node: ESTree.Node, seen: Seen): boolean {
  const target = unwrap(node);
  if (eitherSide(target, (side) => isCaptureNode(sourceCode, side, seen))) return true;
  if (target.type === "MemberExpression") {
    return propertyName(target.property, target.computed) === "map" && isNodesBag(sourceCode, target.object, seen);
  }
  if (target.type !== "Identifier") return false;
  if (isDestructuredMap(sourceCode, target, seen)) return true;
  const init = constInit(sourceCode, target, seen);
  return init !== null && isCaptureNode(sourceCode, init[0], init[1]);
}

/** The capture's THREE.Texture: a capture hook's result, or `surface.map.value`. */
function isCaptureTexture(sourceCode: SourceCode, node: ESTree.Node, seen: Seen): boolean {
  const target = unwrap(node);
  if (eitherSide(target, (side) => isCaptureTexture(sourceCode, side, seen))) return true;
  if (target.type === "CallExpression") {
    const name = calledExport(sourceCode, target.callee, isMunariSource);
    return name !== null && CAPTURE_HOOKS.has(name);
  }
  if (target.type === "MemberExpression") {
    return propertyName(target.property, target.computed) === "value" && isCaptureNode(sourceCode, target.object, seen);
  }
  if (target.type !== "Identifier") return false;
  const init = constInit(sourceCode, target, seen);
  return init !== null && isCaptureTexture(sourceCode, init[0], init[1]);
}

/** Reject reads of a Surface capture that bypass the texture transform selecting its border box. */
export const noStoreReadRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow reads of a Surface capture that skip the repeat and offset selecting its border box.",
    },
    messages: {
      rawSample:
        "`texture(capture, uv)` skips the capture's repeat and offset, so it samples the whole store, including the pad around the border box (decisions.md #99). Sample the map node instead: `surface.map.sample(uv)`, or `texture(textureNode, uv)`.",
      texelRead:
        "`{{name}}` reads the capture's store in whole texels, and the store can hold a pad around the border box (decisions.md #99). Sample the box with `surface.map.sample(uv)`, and take its size from the Surface's `size` node.",
    },
  },
  createOnce(context) {
    return {
      CallExpression(node) {
        const { sourceCode } = context;
        const [first] = node.arguments;
        const tsl = calledExport(sourceCode, node.callee, (source) => source === TSL_MODULE);
        if (tsl === "texture" && node.arguments.length >= 2 && first && isCaptureTexture(sourceCode, first, new Set())) {
          context.report({ node, messageId: "rawSample" });
          return;
        }
        if (tsl !== null && TEXEL_READS.has(tsl) && first) {
          if (isCaptureTexture(sourceCode, first, new Set()) || isCaptureNode(sourceCode, first, new Set())) {
            context.report({ node, messageId: "texelRead", data: { name: tsl } });
          }
          return;
        }
        const callee = unwrap(node.callee);
        if (callee.type !== "MemberExpression") return;
        const method = propertyName(callee.property, callee.computed);
        if (method !== null && NODE_TEXEL_READS.has(method) && isCaptureNode(sourceCode, callee.object, new Set())) {
          context.report({ node, messageId: "texelRead", data: { name: `.${method}()` } });
        }
      },
    };
  },
});

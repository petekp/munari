// r3f/require-frame-step — a `useFrame` callback never reads R3F's delta.
//
// The law: frame motion on a three.js canvas steps by the canvas's frame step
// (decisions.md #114), which `useCanvasFrame` passes as its delta. R3F's own
// delta carries the whole idle gap on the first frame after a pause, and
// capping it at 1/30 s on every frame ran motion in slow motion below 30
// frames a second (decisions.md #114).
//
// Ownership: `useCanvasFrame` is the one reader of R3F's delta, under a
// disable directive.

import { defineRule } from "@oxlint/plugins";
import type { ESTree, SourceCode, Variable } from "@oxlint/plugins";

import { propertyName, resolveVariable } from "../../shared/scope.ts";
import { isFiberExport, isFiberNamespace } from "../shared/scope.ts";

const USE_FRAME = "useFrame";
// Each returns the function it is given: React's hook, and the mark on the library's own callbacks.
const RETURNS_ITS_CALLBACK = new Set(["useCallback", "libraryFrame"]);

type FrameCallback = ESTree.ArrowFunctionExpression | ESTree.Function;

function isUseFrame(sourceCode: SourceCode, callee: ESTree.Expression): boolean {
  if (callee.type === "Identifier") return isFiberExport(sourceCode, callee, USE_FRAME);
  if (callee.type !== "MemberExpression" || propertyName(callee.property, callee.computed) !== USE_FRAME) return false;
  return isFiberNamespace(sourceCode, callee.object);
}

function isFunction(node: ESTree.Node | null | undefined): node is FrameCallback {
  return node?.type === "ArrowFunctionExpression" || node?.type === "FunctionExpression" || node?.type === "FunctionDeclaration";
}

function returnsItsCallback(callee: ESTree.Expression): boolean {
  if (callee.type === "Identifier") return RETURNS_ITS_CALLBACK.has(callee.name);
  if (callee.type !== "MemberExpression") return false;
  return RETURNS_ITS_CALLBACK.has(propertyName(callee.property, callee.computed) ?? "");
}

/**
 * The function a useFrame call runs: a function, a useCallback or libraryFrame of one, or a
 * const or function name declared in this file for either.
 */
function frameCallback(sourceCode: SourceCode, node: ESTree.Argument | null | undefined, seen: Set<Variable>): FrameCallback | null {
  if (isFunction(node)) return node;
  if (node?.type === "ParenthesizedExpression") return frameCallback(sourceCode, node.expression, seen);
  if (node?.type === "CallExpression") return returnsItsCallback(node.callee) ? frameCallback(sourceCode, node.arguments[0], seen) : null;
  if (node?.type !== "Identifier") return null;
  const variable = resolveVariable(sourceCode, node);
  if (variable === null || seen.has(variable)) return null;
  const def = variable.defs.length === 1 ? variable.defs[0] : undefined;
  if (def?.type === "FunctionName" && isFunction(def.node)) return def.node;
  if (def?.type !== "Variable" || def.node.type !== "VariableDeclarator") return null;
  if (def.parent?.type !== "VariableDeclaration" || def.parent.kind !== "const") return null;
  return frameCallback(sourceCode, def.node.init, new Set([...seen, variable]));
}

// TypeScript's `this` parameter is listed in `params` but is not an argument.
const isThisParameter = (param: ESTree.ParamPattern) => param.type === "Identifier" && param.name === "this";

function deltaParameter(callback: FrameCallback): ESTree.BindingIdentifier | "absent" | "opaque" {
  const [state, delta] = callback.params.filter((param) => !isThisParameter(param));
  if (state?.type === "RestElement") return "opaque";
  if (delta === undefined) return "absent";
  if (delta.type === "Identifier") return delta;
  if (delta.type === "AssignmentPattern" && delta.left.type === "Identifier") return delta.left;
  return "opaque";
}

/** Reject every read of a useFrame callback's delta parameter. */
export const requireFrameStepRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Reject reading a useFrame callback's delta; useCanvasFrame passes the canvas frame step instead.",
    },
    messages: {
      rawDelta:
        "Do not read useFrame's delta `{{name}}`: on the first frame after an idle gap it carries the whole gap. Call `useCanvasFrame` from `@petepetrash/munari` instead; its delta is the canvas frame step, up to 0.1 s and at most 1/30 s after an idle gap (decisions.md #114).",
      opaqueCallback:
        "Pass useFrame an inline function, or a function or useCallback declared in this file, with its delta as a plain parameter, so this rule can see whether it reads the delta (decisions.md #114).",
    },
  },
  createOnce(context) {
    return {
      CallExpression(node) {
        if (!isUseFrame(context.sourceCode, node.callee)) return;
        const argument = node.arguments[0];
        if (argument === undefined) return;
        const callback = frameCallback(context.sourceCode, argument, new Set());
        if (callback === null) {
          context.report({ node: argument, messageId: "opaqueCallback" });
          return;
        }
        const delta = deltaParameter(callback);
        const readsArguments = (context.sourceCode.getScope(callback).set.get("arguments")?.references.length ?? 0) > 0;
        if (readsArguments || delta === "opaque") {
          context.report({ node: callback, messageId: "opaqueCallback" });
          return;
        }
        if (delta === "absent") return;
        // A named function expression also declares its own name, which may equal the parameter's.
        const variable = context.sourceCode.getDeclaredVariables(callback).find((v) => v.identifiers.includes(delta));
        for (const reference of variable?.references ?? []) {
          if (reference.identifier === delta) continue;
          context.report({ node: reference.identifier, messageId: "rawDelta", data: { name: delta.name } });
        }
      },
    };
  },
});

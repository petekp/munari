import { defineRule } from "@oxlint/plugins";
import type { ESTree, SourceCode, Variable } from "@oxlint/plugins";

import { moduleExportName, propertyName, resolveVariable, soleDefinition } from "../../shared/scope.ts";
import { isFiberExport, isFiberNamespace } from "../shared/scope.ts";

const USE_FRAME = "useFrame";
const USE_CALLBACK = "useCallback";
const FRAME_STEP = "frameStepMs";
const CORE_MODULE = "@munari/core";
/** decisions.md #87: the longest frame a useFrame animation integrates in one step. */
const MAX_DELTA_CAP = 1 / 30;

type FrameCallback = ESTree.ArrowFunctionExpression | ESTree.Function;

function isUseFrame(sourceCode: SourceCode, callee: ESTree.Expression): boolean {
  if (callee.type === "Identifier") return isFiberExport(sourceCode, callee, USE_FRAME);
  if (callee.type !== "MemberExpression" || propertyName(callee.property, callee.computed) !== USE_FRAME) return false;
  return isFiberNamespace(sourceCode, callee.object);
}

function isFunction(node: ESTree.Node | null | undefined): node is FrameCallback {
  return node?.type === "ArrowFunctionExpression" || node?.type === "FunctionExpression" || node?.type === "FunctionDeclaration";
}

function isUseCallback(callee: ESTree.Expression): boolean {
  if (callee.type === "Identifier") return callee.name === USE_CALLBACK;
  return callee.type === "MemberExpression" && propertyName(callee.property, callee.computed) === USE_CALLBACK;
}

/**
 * The function a useFrame call runs: a function, a useCallback of one, or a
 * const or function name declared in this file for either.
 */
function frameCallback(sourceCode: SourceCode, node: ESTree.Argument | null | undefined, seen: Set<Variable>): FrameCallback | null {
  if (isFunction(node)) return node;
  if (node?.type === "ParenthesizedExpression") return frameCallback(sourceCode, node.expression, seen);
  if (node?.type === "CallExpression") return isUseCallback(node.callee) ? frameCallback(sourceCode, node.arguments[0], seen) : null;
  if (node?.type !== "Identifier") return null;
  const variable = resolveVariable(sourceCode, node);
  if (variable === null || seen.has(variable)) return null;
  const def = variable.defs.length === 1 ? variable.defs[0] : undefined;
  if (def?.type === "FunctionName" && isFunction(def.node)) return def.node;
  if (def?.type !== "Variable" || def.node.type !== "VariableDeclarator") return null;
  if (def.parent?.type !== "VariableDeclaration" || def.parent.kind !== "const") return null;
  return frameCallback(sourceCode, def.node.init, new Set([...seen, variable]));
}

/** The value of a numeric expression built from literals and file-local consts, or null. */
function constantValue(sourceCode: SourceCode, node: ESTree.Argument, seen: Set<Variable>): number | null {
  if (node.type === "Literal") return typeof node.value === "number" ? node.value : null;
  if (node.type === "ParenthesizedExpression") return constantValue(sourceCode, node.expression, seen);
  if (node.type === "BinaryExpression") {
    if (node.left.type === "PrivateIdentifier") return null;
    const left = constantValue(sourceCode, node.left, seen);
    const right = constantValue(sourceCode, node.right, seen);
    if (left === null || right === null) return null;
    if (node.operator === "/") return left / right;
    if (node.operator === "*") return left * right;
    if (node.operator === "+") return left + right;
    if (node.operator === "-") return left - right;
    return null;
  }
  if (node.type !== "Identifier") return null;
  const variable = resolveVariable(sourceCode, node);
  if (variable === null || seen.has(variable)) return null;
  const def = variable.defs.length === 1 ? variable.defs[0] : undefined;
  if (def?.type !== "Variable" || def.node.type !== "VariableDeclarator" || def.node.init === null) return null;
  if (def.parent?.type !== "VariableDeclaration" || def.parent.kind !== "const") return null;
  return constantValue(sourceCode, def.node.init, new Set([...seen, variable]));
}

function isCap(sourceCode: SourceCode, node: ESTree.Argument): boolean {
  const value = constantValue(sourceCode, node, new Set());
  return value !== null && value > 0 && value <= MAX_DELTA_CAP;
}

function isMathMin(sourceCode: SourceCode, callee: ESTree.Expression): boolean {
  if (callee.type !== "MemberExpression" || callee.object.type !== "Identifier") return false;
  if (callee.object.name !== "Math" || propertyName(callee.property, callee.computed) !== "min") return false;
  const variable = resolveVariable(sourceCode, callee.object);
  return variable === null || variable.defs.length === 0;
}

/** The `Math.min` call a delta read is a direct argument of, if any. */
function enclosingMin(sourceCode: SourceCode, identifier: ESTree.Node): { call: ESTree.CallExpression; argument: ESTree.Node } | null {
  let argument: ESTree.Node = identifier;
  while (argument.parent?.type === "ParenthesizedExpression") argument = argument.parent;
  const call = argument.parent;
  if (call?.type !== "CallExpression" || !isMathMin(sourceCode, call.callee)) return null;
  return call.arguments.some((candidate) => candidate === argument) ? { call, argument } : null;
}

function isFrameStep(sourceCode: SourceCode, callee: ESTree.Expression): boolean {
  if (callee.type !== "Identifier") return false;
  const def = soleDefinition(resolveVariable(sourceCode, callee));
  if (def?.type !== "ImportBinding" || def.parent?.type !== "ImportDeclaration" || def.parent.source.value !== CORE_MODULE) return false;
  return def.node.type === "ImportSpecifier" && moduleExportName(def.node.imported) === FRAME_STEP;
}

function outsideParens(node: ESTree.Node): ESTree.Node {
  let outer = node;
  while (outer.parent?.type === "ParenthesizedExpression") outer = outer.parent;
  return outer;
}

/**
 * Whether a delta read is the first argument of core's `frameStepMs`, in
 * seconds times 1000. It caps the first frame after an idle gap (decisions.md #114).
 */
function isFrameStepArgument(sourceCode: SourceCode, identifier: ESTree.Node): boolean {
  let argument = outsideParens(identifier);
  const product = argument.parent;
  if (product?.type === "BinaryExpression" && product.operator === "*") {
    const other = product.left === argument ? product.right : product.left;
    if (constantValue(sourceCode, other, new Set()) !== 1000) return false;
    argument = outsideParens(product);
  }
  const call = argument.parent;
  return call?.type === "CallExpression" && isFrameStep(sourceCode, call.callee) && call.arguments[0] === argument;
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

/** Require every read of a useFrame callback's delta to pass through `Math.min(delta, cap)` with cap <= 1/30 s. */
export const requireDeltaCapRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require a useFrame callback to read its delta only through Math.min(delta, cap) with cap at most 1/30 s.",
    },
    messages: {
      uncapped:
        "Read useFrame's delta `{{name}}` only as `Math.min({{name}}, cap)` with cap at most 1/30 s. On a demand canvas the first frame after an idle gap carries the whole gap as delta, and an 'always' canvas gets one after a tab switch (decisions.md #87). Cap it once, as in `const dt = Math.min(delta, 1 / 30)`, and use the capped value everywhere, including in what you pass to a helper.",
      capUnproven:
        "The cap in `Math.min({{name}}, cap)` must be at most 1/30 s, written as a number or as a const declared in this file, so this rule can read it (decisions.md #87).",
      opaqueCallback:
        "Pass useFrame an inline function, or a function or useCallback declared in this file, with its delta as a plain parameter, so the delta cap can be checked (decisions.md #87).",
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
        if (readsArguments) {
          context.report({ node: callback, messageId: "opaqueCallback" });
          return;
        }
        if (delta === "absent") return;
        if (delta === "opaque") {
          context.report({ node: callback, messageId: "opaqueCallback" });
          return;
        }
        // A named function expression also declares its own name, which may equal the parameter's.
        const variable = context.sourceCode.getDeclaredVariables(callback).find((v) => v.identifiers.includes(delta));
        for (const reference of variable?.references ?? []) {
          if (reference.identifier === delta) continue;
          const data = { name: delta.name };
          if (!reference.isWrite() && isFrameStepArgument(context.sourceCode, reference.identifier)) continue;
          const min = reference.isWrite() ? null : enclosingMin(context.sourceCode, reference.identifier);
          if (min === null) {
            context.report({ node: reference.identifier, messageId: "uncapped", data });
          } else if (!min.call.arguments.some((other) => other !== min.argument && isCap(context.sourceCode, other))) {
            context.report({ node: min.call, messageId: "capUnproven", data });
          }
        }
      },
    };
  },
});

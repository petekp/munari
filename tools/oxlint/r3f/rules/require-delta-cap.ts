import { defineRule } from "@oxlint/plugins";
import type { ESTree, SourceCode, Variable } from "@oxlint/plugins";

import { moduleExportName, propertyName, resolveVariable } from "../shared/scope.ts";

const FIBER_MODULE = "@react-three/fiber";
const USE_FRAME = "useFrame";
const USE_CALLBACK = "useCallback";
/** decisions.md #87: the longest frame a useFrame animation integrates in one step. */
const MAX_DELTA_CAP = 1 / 30;

type FrameCallback = ESTree.ArrowFunctionExpression | ESTree.Function;

function isFiberImport(variable: Variable | null, imported: "named" | "namespace"): boolean {
  const def = variable?.defs.length === 1 ? variable.defs[0] : undefined;
  if (def?.type !== "ImportBinding" || def.parent?.type !== "ImportDeclaration") return false;
  if (def.parent.source.value !== FIBER_MODULE) return false;
  if (imported === "namespace") return def.node.type === "ImportNamespaceSpecifier";
  return def.node.type === "ImportSpecifier" && moduleExportName(def.node.imported) === USE_FRAME;
}

function isUseFrame(sourceCode: SourceCode, callee: ESTree.Expression): boolean {
  if (callee.type === "Identifier") return isFiberImport(resolveVariable(sourceCode, callee), "named");
  if (callee.type !== "MemberExpression" || callee.object.type !== "Identifier") return false;
  if (propertyName(callee.property, callee.computed) !== USE_FRAME) return false;
  return isFiberImport(resolveVariable(sourceCode, callee.object), "namespace");
}

function isFunction(node: ESTree.Node | null | undefined): node is FrameCallback {
  return node?.type === "ArrowFunctionExpression" || node?.type === "FunctionExpression" || node?.type === "FunctionDeclaration";
}

function isUseCallback(callee: ESTree.Expression): boolean {
  if (callee.type === "Identifier") return callee.name === USE_CALLBACK;
  return callee.type === "MemberExpression" && propertyName(callee.property, callee.computed) === USE_CALLBACK;
}

/** The function a useFrame call runs: inline, or declared in this file under a const or function name. */
function frameCallback(sourceCode: SourceCode, argument: ESTree.Argument): FrameCallback | null {
  if (isFunction(argument)) return argument;
  if (argument.type !== "Identifier") return null;
  const variable = resolveVariable(sourceCode, argument);
  const def = variable?.defs.length === 1 ? variable.defs[0] : undefined;
  if (def?.type === "FunctionName" && isFunction(def.node)) return def.node;
  if (def?.type !== "Variable" || def.node.type !== "VariableDeclarator") return null;
  if (def.parent?.type !== "VariableDeclaration" || def.parent.kind !== "const") return null;
  const init = def.node.init;
  if (isFunction(init)) return init;
  if (init?.type !== "CallExpression" || !isUseCallback(init.callee)) return null;
  const wrapped = init.arguments[0];
  return isFunction(wrapped) ? wrapped : null;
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

function deltaParameter(callback: FrameCallback): ESTree.BindingIdentifier | "absent" | "opaque" {
  const [state, delta] = callback.params;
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
        const callback = frameCallback(context.sourceCode, argument);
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
        const variable = context.sourceCode.getDeclaredVariables(callback).find((v) => v.name === delta.name);
        for (const reference of variable?.references ?? []) {
          if (reference.identifier === delta) continue;
          const data = { name: delta.name };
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

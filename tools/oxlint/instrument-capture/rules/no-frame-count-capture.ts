import { defineRule } from "@oxlint/plugins";
import type { ESTree, Scope, SourceCode, Variable } from "@oxlint/plugins";

import { methodName } from "../shared/browser-call.ts";

// A counter named for frames: frames, drawFrames, captureFrames. A singular
// name such as firstFrame is a frame index, not a count.
const FRAME_COUNT_NAME = /frames$/i;
const COMPARISONS = new Set(["<", "<=", ">", ">=", "==", "===", "!=", "!=="]);
// Calls that read a canvas's pixels in the page.
const CANVAS_READ_NAMES = new Set(["readCanvasRect", "snapshotCanvas", "readPixels", "getImageData", "toDataURL", "toBlob"]);
const COMPLETE_DRAW_NAMES = new Set(["isCompleteDraw", "drawUntilComplete"]);
const WAIT_FOR_NAME = /^waitFor[A-Z]/;

type AnyNode = ESTree.Node;
type FunctionNode = ESTree.Function | ESTree.ArrowFunctionExpression;
// A function, or the program for code at the top level of a module.
type Body = FunctionNode | ESTree.Program;

function lastName(node: ESTree.Expression | ESTree.PrivateIdentifier): string | null {
  if (node.type === "Identifier") return node.name;
  if (node.type === "MemberExpression" && !node.computed && node.property.type === "Identifier") return node.property.name;
  if (node.type === "UpdateExpression") return lastName(node.argument);
  return null;
}

function isFrameCount(node: ESTree.Expression | ESTree.PrivateIdentifier): boolean {
  const name = lastName(node);
  return name !== null && FRAME_COUNT_NAME.test(name);
}

/** Whether `node` is a frame count minus an earlier value, as in `drawFrames - start`. */
function isFramesSince(node: ESTree.Expression | ESTree.PrivateIdentifier): boolean {
  return node.type === "BinaryExpression" && node.operator === "-" && isFrameCount(node.left);
}

function isFunction(node: AnyNode): node is FunctionNode {
  return node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression";
}

function enclosingFunction(node: AnyNode): FunctionNode | null {
  for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) {
    if (isFunction(ancestor)) return ancestor;
  }
  return null;
}

/** Whether `fn` is passed straight to a call or called at once, so it runs at the moment of the code around it. */
function isInlineCallback(fn: FunctionNode): boolean {
  const parent = fn.parent;
  if (parent?.type !== "CallExpression" && parent?.type !== "NewExpression") return false;
  return parent.callee === fn || parent.arguments.some((argument) => argument === fn);
}

/** Whether `node` decides control flow: it sits in the test of an if, a loop, or a conditional expression. */
function gatesControlFlow(node: AnyNode): boolean {
  let child: AnyNode = node;
  for (let ancestor = node.parent; ancestor && !isFunction(ancestor); ancestor = ancestor.parent) {
    const isTest =
      ((ancestor.type === "IfStatement" || ancestor.type === "WhileStatement" || ancestor.type === "DoWhileStatement" || ancestor.type === "ConditionalExpression" || ancestor.type === "ForStatement") &&
        ancestor.test === child);
    if (isTest) return true;
    child = ancestor;
  }
  return false;
}

function resolveVariable(sourceCode: SourceCode, identifier: ESTree.IdentifierReference): Variable | null {
  for (let scope: Scope | null = sourceCode.getScope(identifier); scope !== null; scope = scope.upper) {
    const variable = scope.set.get(identifier.name);
    if (variable !== undefined) return variable;
  }
  return null;
}

/** Whether `node` is a fixed number: a numeric literal, or a `const` bound to one. */
function isFixedNumber(sourceCode: SourceCode, node: ESTree.Expression | ESTree.PrivateIdentifier, seen = new Set<Variable>()): boolean {
  if (node.type === "Literal") return typeof node.value === "number";
  if (node.type === "ParenthesizedExpression") return isFixedNumber(sourceCode, node.expression, seen);
  if (node.type !== "Identifier") return false;
  const variable = resolveVariable(sourceCode, node);
  if (variable === null || seen.has(variable)) return false;
  const def = variable.defs.length === 1 ? variable.defs[0] : undefined;
  if (def?.type !== "Variable" || def.node.type !== "VariableDeclarator" || def.node.init === null) return false;
  if (def.parent?.type !== "VariableDeclaration" || def.parent.kind !== "const") return false;
  return isFixedNumber(sourceCode, def.node.init, new Set([...seen, variable]));
}

/** Whether `node` is `start + N` or `N + start` for a fixed number N: a count taken earlier plus N more. */
function isCountPlusFrames(sourceCode: SourceCode, node: ESTree.Expression | ESTree.PrivateIdentifier): boolean {
  if (node.type !== "BinaryExpression" || node.operator !== "+") return false;
  return isFixedNumber(sourceCode, node.left) || isFixedNumber(sourceCode, node.right);
}

/** The waitFor* call whose predicate `fn` is, or null. */
function waitPredicateOf(fn: FunctionNode): ESTree.CallExpression | null {
  const call = fn.parent;
  if (call?.type !== "CallExpression" || call.arguments[0] !== fn) return null;
  const name = methodName(call.callee);
  return name !== null && WAIT_FOR_NAME.test(name) ? call : null;
}

function calledName(call: ESTree.CallExpression): string | null {
  if (call.callee.type === "Identifier") return call.callee.name;
  return methodName(call.callee);
}

/**
 * The scopes whose moment `node` runs at, innermost first: its own function,
 * then each enclosing one for as long as the function below it is an inline
 * callback. A helper declared inside a function runs whenever it is called.
 */
function momentScopes(node: AnyNode, program: ESTree.Program): Body[] {
  const scopes: Body[] = [];
  for (let fn = enclosingFunction(node); ; fn = enclosingFunction(fn)) {
    if (fn === null) {
      scopes.push(program);
      return scopes;
    }
    scopes.push(fn);
    if (!isInlineCallback(fn)) return scopes;
  }
}

/** Reject a canvas capture whose moment is chosen by a frame count alone. */
export const noFrameCountCaptureRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Reject a canvas capture keyed only to a frame count, because a SurfaceCanvas draws an object with nothing while its pipelines build (decisions.md #81).",
    },
    messages: {
      readAfterFrames:
        "This frame count decides when the canvas is read, but a SurfaceCanvas draws an object with nothing while its pipelines build (decisions.md #81), so the read can see an incomplete draw. Also skip any draw for which `isCompleteDraw(renderer)` from instruments/completeDraw.ts returns false, or draw with its `drawUntilComplete`.",
      waitForFrames:
        "This wait ends a fixed number of frames after an earlier count, but a SurfaceCanvas draws an object with nothing while its pipelines build (decisions.md #81), so what is read next can come from an incomplete draw. Count only draws for which `isCompleteDraw(renderer)` from instruments/completeDraw.ts returns true, and name the counter for what it counts, or wait for the state the read needs.",
    },
  },
  createOnce(context) {
    let program: ESTree.Program | null = null;
    const gates: { node: ESTree.BinaryExpression; scope: Body }[] = [];
    const reads: AnyNode[] = [];
    // The scope each completeDraw.ts call guards. A call in a waitFor*
    // predicate guards the function that waits.
    const asks = new Set<Body>();
    return {
      before() {
        program = null;
        gates.length = 0;
        reads.length = 0;
        asks.clear();
      },
      Program(node) {
        program = node;
      },
      BinaryExpression(node) {
        if (!COMPARISONS.has(node.operator) || program === null) return;
        const frameSide = [node.left, node.right].find((side) => isFrameCount(side) || isFramesSince(side));
        if (frameSide === undefined) return;
        const other = frameSide === node.left ? node.right : node.left;
        const fn = enclosingFunction(node);
        if (fn && waitPredicateOf(fn)) {
          const fixedAfterEarlier = isFramesSince(frameSide) ? isFixedNumber(context.sourceCode, other) : isCountPlusFrames(context.sourceCode, other);
          if (fixedAfterEarlier) context.report({ node, messageId: "waitForFrames" });
          return;
        }
        if (gatesControlFlow(node)) gates.push({ node, scope: fn ?? program });
      },
      CallExpression(node) {
        const name = calledName(node);
        if (name === null || program === null) return;
        if (CANVAS_READ_NAMES.has(name)) reads.push(node);
        if (!COMPLETE_DRAW_NAMES.has(name)) return;
        const fn = enclosingFunction(node);
        const guarded = fn && waitPredicateOf(fn) ? enclosingFunction(fn) : fn;
        asks.add(guarded ?? program);
      },
      "Program:exit"() {
        if (program === null) return;
        const root = program;
        for (const gate of gates) {
          const unchecked = reads.some((read) => {
            const scopes = momentScopes(read, root);
            const reach = scopes.indexOf(gate.scope);
            return reach !== -1 && !scopes.slice(0, reach + 1).some((scope) => asks.has(scope));
          });
          if (unchecked) context.report({ node: gate.node, messageId: "readAfterFrames" });
        }
      },
    };
  },
});

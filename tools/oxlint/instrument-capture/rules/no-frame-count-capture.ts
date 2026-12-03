import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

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

function isFunction(node: AnyNode): node is FunctionNode {
  return node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression";
}

function enclosingFunction(node: AnyNode): FunctionNode | null {
  for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) {
    if (isFunction(ancestor)) return ancestor;
  }
  return null;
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

/** Whether `node` is `start + N` or `N + start` for a numeric literal N: a count taken earlier plus N more. */
function isCountPlusFrames(node: ESTree.Expression): boolean {
  if (node.type !== "BinaryExpression" || node.operator !== "+") return false;
  const isNumber = (side: ESTree.Expression | ESTree.PrivateIdentifier) => side.type === "Literal" && typeof side.value === "number";
  return isNumber(node.left) || isNumber(node.right);
}

/** The waitFor* call whose predicate `fn` is, or null. */
function waitPredicateOf(fn: FunctionNode): ESTree.CallExpression | null {
  const call = fn.parent;
  if (call?.type !== "CallExpression" || call.arguments[0] !== fn) return null;
  const name = methodName(call.callee);
  return name !== null && WAIT_FOR_NAME.test(name) ? call : null;
}

/** Names of the functions each function body calls, collected as the walk goes. */
function calledName(call: ESTree.CallExpression): string | null {
  if (call.callee.type === "Identifier") return call.callee.name;
  return methodName(call.callee);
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
    // Per function: frame-count comparisons that gate it, whether it reads a canvas, whether it asks completeDraw.ts.
    const scopes = new Map<FunctionNode, { gates: ESTree.BinaryExpression[]; reads: boolean; asksComplete: boolean }>();
    const scopeOf = (fn: FunctionNode) => {
      let scope = scopes.get(fn);
      if (!scope) {
        scope = { gates: [], reads: false, asksComplete: false };
        scopes.set(fn, scope);
      }
      return scope;
    };
    // Every function a node sits in reads or asks, since a nested callback shares the gate's moment.
    const forEachEnclosing = (node: AnyNode, visit: (fn: FunctionNode) => void) => {
      for (let fn = enclosingFunction(node); fn; fn = enclosingFunction(fn)) visit(fn);
    };
    return {
      before() {
        scopes.clear();
      },
      BinaryExpression(node) {
        if (!COMPARISONS.has(node.operator)) return;
        if (!isFrameCount(node.left) && !isFrameCount(node.right)) return;
        const fn = enclosingFunction(node);
        if (fn && waitPredicateOf(fn)) {
          const counter = isFrameCount(node.left) ? node.right : node.left;
          if (isCountPlusFrames(counter)) context.report({ node, messageId: "waitForFrames" });
          return;
        }
        if (fn && gatesControlFlow(node)) scopeOf(fn).gates.push(node);
      },
      CallExpression(node) {
        const name = calledName(node);
        if (name === null) return;
        if (CANVAS_READ_NAMES.has(name)) forEachEnclosing(node, (fn) => { scopeOf(fn).reads = true; });
        if (COMPLETE_DRAW_NAMES.has(name)) forEachEnclosing(node, (fn) => { scopeOf(fn).asksComplete = true; });
      },
      "Program:exit"() {
        for (const scope of scopes.values()) {
          if (!scope.reads || scope.asksComplete) continue;
          for (const gate of scope.gates) context.report({ node: gate, messageId: "readAfterFrames" });
        }
      },
    };
  },
});

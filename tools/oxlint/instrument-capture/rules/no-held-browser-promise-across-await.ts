import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

// Puppeteer methods that start browser work and return a promise. `send` is only a
// browser call on a CDP session, so it also needs a receiver named like one.
const BROWSER_CALL_NAMES = new Set([
  "evaluate",
  "evaluateHandle",
  "evaluateOnNewDocument",
  "$eval",
  "$$eval",
  "goto",
  "reload",
  "goBack",
  "goForward",
  "click",
  "screenshot",
]);
const WAIT_FOR_NAME = /^waitFor[A-Z]/;
const CDP_RECEIVER_NAME = /(?:session|cdp|client)$/i;

type AnyNode = { type: string } & Record<string, unknown>;

function isNode(value: unknown): value is AnyNode {
  return typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string";
}

function isFunctionNode(node: AnyNode): boolean {
  return (
    node.type === "FunctionDeclaration" ||
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression"
  );
}

/** Visit `node` and its descendants, skipping the `parent` back-link. Stops when `visit` returns false. */
function walk(root: ESTree.Node, visit: (node: AnyNode) => boolean | void): boolean {
  // The generic walk reads every child property by name, which the per-node ESTree types do not expose.
  return walkAny(root as unknown as AnyNode, visit);
}

function walkAny(node: AnyNode, visit: (node: AnyNode) => boolean | void): boolean {
  if (visit(node) === false) return false;
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent") continue;
    const children = Array.isArray(value) ? value : [value];
    for (const child of children) {
      if (isNode(child) && !walkAny(child, visit)) return false;
    }
  }
  return true;
}

function receiverName(object: ESTree.Expression | ESTree.Super): string | null {
  if (object.type === "Identifier") return object.name;
  if (object.type === "MemberExpression" && !object.computed && object.property.type === "Identifier") {
    return object.property.name;
  }
  return null;
}

function methodName(callee: ESTree.CallExpression["callee"]): string | null {
  if (callee.type !== "MemberExpression" || callee.computed) return null;
  return callee.property.type === "Identifier" ? callee.property.name : null;
}

function isBrowserCall(call: ESTree.CallExpression): boolean {
  const name = methodName(call.callee);
  if (name === null) return false;
  if (BROWSER_CALL_NAMES.has(name) || WAIT_FOR_NAME.test(name)) return true;
  if (name !== "send" || call.callee.type !== "MemberExpression") return false;
  const receiver = receiverName(call.callee.object);
  return receiver !== null && CDP_RECEIVER_NAME.test(receiver);
}

/**
 * The pending browser call that `init` leaves unhandled, or null. A chain ending in
 * `.catch(...)` or `.then(onFulfilled, onRejected)` handles its rejection, so the
 * promise it returns is safe to hold. `.then(onFulfilled)` and `.finally(...)` pass the
 * rejection on, so the chain is followed to its source.
 */
function unhandledBrowserCall(init: ESTree.Expression | null | undefined): ESTree.CallExpression | null {
  let current = init;
  while (current && current.type === "CallExpression") {
    const name = methodName(current.callee);
    if (name === "catch") return null;
    if (name === "then" && current.arguments.length >= 2) return null;
    if (isBrowserCall(current)) return current;
    if ((name === "then" || name === "finally") && current.callee.type === "MemberExpression") {
      const source = current.callee.object;
      if (source.type !== "CallExpression") return null;
      current = source;
      continue;
    }
    return null;
  }
  return null;
}

/** The name and pending call a statement starts: `const p = page.evaluate()` or `p = page.evaluate()`. */
function heldPromise(statement: ESTree.Node): { name: string; call: ESTree.CallExpression } | null {
  if (statement.type === "VariableDeclaration") {
    for (const declarator of statement.declarations) {
      if (declarator.id.type !== "Identifier") continue;
      const call = unhandledBrowserCall(declarator.init);
      if (call) return { name: declarator.id.name, call };
    }
    return null;
  }
  if (statement.type !== "ExpressionStatement") return null;
  const expression = statement.expression;
  if (expression.type !== "AssignmentExpression" || expression.operator !== "=") return null;
  if (expression.left.type !== "Identifier") return null;
  const call = unhandledBrowserCall(expression.right);
  return call ? { name: expression.left.name, call } : null;
}

/** Whether `statement` reads or passes on `name`. Property names such as `obj.name` are not reads. */
function mentions(statement: ESTree.Node, name: string): boolean {
  let found = false;
  walk(statement, (node) => {
    if (node.type === "Identifier" && node.name === name) {
      const parent = node.parent as AnyNode | undefined;
      const isMemberProperty = parent?.type === "MemberExpression" && parent.property === node && parent.computed === false;
      const isPropertyKey =
        parent?.type === "Property" && parent.key === node && parent.computed === false && parent.shorthand === false;
      if (!isMemberProperty && !isPropertyKey) found = true;
    }
    return !found;
  });
  return found;
}

/** Whether `statement` awaits in its own function, not inside a function it defines. */
function awaitsHere(statement: ESTree.Node): boolean {
  let awaits = false;
  const root = statement as unknown as AnyNode;
  walk(statement, (node) => {
    if (node !== root && isFunctionNode(node)) return false;
    if (node.type === "AwaitExpression" || (node.type === "ForOfStatement" && node.await === true)) awaits = true;
    return !awaits;
  });
  return awaits;
}

function checkStatements(statements: readonly ESTree.Node[], report: (call: ESTree.CallExpression, name: string) => void): void {
  statements.forEach((statement, index) => {
    const held = heldPromise(statement);
    if (!held) return;
    for (const later of statements.slice(index + 1)) {
      if (mentions(later, held.name)) return;
      if (awaitsHere(later)) {
        report(held.call, held.name);
        return;
      }
    }
  });
}

/** Reject a pending browser-call promise held in a variable across an await that does not handle it. */
export const noHeldBrowserPromiseAcrossAwaitRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Require a browser-call promise to be awaited or handled before the next await, because closing the browser rejects a held one with TargetCloseError and node exits on it.",
    },
    messages: {
      held:
        "`{{name}}` holds a pending browser call across an await. If a step before it is awaited throws, closing the browser rejects it with TargetCloseError, nothing handles that, and node exits before the real error is logged. Await it with the later steps, as in `await Promise.all([{{name}}, step])`, attach `.catch` before the next await, or start the work in an awaited evaluate and read its result in a later one.",
    },
  },
  createOnce(context) {
    const report = (call: ESTree.CallExpression, name: string) =>
      context.report({ node: call, messageId: "held", data: { name } });
    return {
      Program(node) {
        checkStatements(node.body, report);
      },
      BlockStatement(node) {
        checkStatements(node.body, report);
      },
      StaticBlock(node) {
        checkStatements(node.body, report);
      },
    };
  },
});

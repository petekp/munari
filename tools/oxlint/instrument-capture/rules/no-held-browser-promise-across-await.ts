import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import { unhandledBrowserCall } from "../shared/browser-call.ts";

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

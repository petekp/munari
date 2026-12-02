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
  "screenshot",
]);
const WAIT_FOR_NAME = /^waitFor[A-Z]/;
// DOM elements and test helpers also have `click`, so it only counts on a page or frame.
const PAGE_RECEIVER_NAME = /(?:page|frame)$/i;
const CDP_RECEIVER_NAME = /(?:session|cdp|client)$/i;

function receiverName(object: ESTree.Expression | ESTree.Super): string | null {
  if (object.type === "Identifier") return object.name;
  if (object.type === "MemberExpression" && !object.computed && object.property.type === "Identifier") {
    return object.property.name;
  }
  return null;
}

const IN_PAGE_CALLBACK_HOSTS = new Set(["evaluate", "evaluateHandle", "evaluateOnNewDocument", "$eval", "$$eval", "waitForFunction"]);

/** Whether `node` sits inside a function that runs in the page, such as the callback of `page.evaluate`. There `element.click()` is a DOM call, not a browser call. */
export function isInsidePageCallback(node: ESTree.Node): boolean {
  for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) {
    const isFunction = ancestor.type === "ArrowFunctionExpression" || ancestor.type === "FunctionExpression";
    if (!isFunction || ancestor.parent?.type !== "CallExpression") continue;
    const name = methodName(ancestor.parent.callee);
    if (name !== null && IN_PAGE_CALLBACK_HOSTS.has(name)) return true;
  }
  return false;
}

export function methodName(callee: ESTree.CallExpression["callee"]): string | null {
  if (callee.type !== "MemberExpression" || callee.computed) return null;
  return callee.property.type === "Identifier" ? callee.property.name : null;
}

function isBrowserCall(call: ESTree.CallExpression): boolean {
  const name = methodName(call.callee);
  if (name === null) return false;
  if (BROWSER_CALL_NAMES.has(name) || WAIT_FOR_NAME.test(name)) return true;
  if ((name !== "send" && name !== "click") || call.callee.type !== "MemberExpression") return false;
  const receiver = receiverName(call.callee.object);
  if (receiver === null) return false;
  return (name === "send" ? CDP_RECEIVER_NAME : PAGE_RECEIVER_NAME).test(receiver);
}

/**
 * The pending browser call that `init` leaves unhandled, or null. A chain ending in
 * `.catch(...)` or `.then(onFulfilled, onRejected)` handles its rejection, so the
 * promise it returns is safe to hold. `.then(onFulfilled)` and `.finally(...)` pass the
 * rejection on, so the chain is followed to its source.
 */
export function unhandledBrowserCall(init: ESTree.Expression | null | undefined): ESTree.CallExpression | null {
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


import { defineRule } from "@oxlint/plugins";

import { isInsidePageCallback, unhandledBrowserCall } from "../shared/browser-call.ts";

/** Reject a browser call used as a statement without `await` or a rejection handler. */
export const noFloatingBrowserPromiseRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Require a browser call used as a statement to be awaited or given a rejection handler, because closing the browser rejects it with TargetCloseError and node exits on it.",
    },
    messages: {
      floating:
        "This browser call is neither awaited nor handled. If a later step throws, closing the browser rejects it with TargetCloseError, nothing handles that, and node exits before the real error is logged. Add `await`, or end the chain with `.catch(...)`.",
    },
  },
  createOnce(context) {
    return {
      ExpressionStatement(node) {
        const expression = node.expression;
        const started = expression.type === "UnaryExpression" && expression.operator === "void" ? expression.argument : expression;
        const call = unhandledBrowserCall(started);
        if (call && !isInsidePageCallback(node)) context.report({ node: call, messageId: "floating" });
      },
    };
  },
});

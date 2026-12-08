import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import { calledExport, TSL_MODULE, unwrap } from "../../shared/imports.ts";
import { propertyName } from "../../shared/scope.ts";

const WRAPPERS = new Set(["ParenthesizedExpression", "TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "TSTypeAssertion", "ChainExpression"]);

/** The nearest ancestor that is not a parenthesis, type assertion or optional chain around `node`. */
function outer(node: ESTree.Node): ESTree.Node | null {
  let current = node.parent ?? null;
  while (current !== null && WRAPPERS.has(current.type)) current = current.parent ?? null;
  return current;
}

/** A name that is the same for every instance: a string literal or a template with no expressions. */
function isFixedName(node: ESTree.Node | undefined): boolean {
  if (node === undefined) return false;
  const target = unwrap(node);
  if (target.type === "Literal") return typeof target.value === "string";
  return target.type === "TemplateLiteral" && target.expressions.length === 0;
}

/** Reject a `uniformArray` call that is not chained into `.setName()` with a fixed name. */
export const namedUniformArrayRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require a uniformArray call to be chained into .setName() with a fixed name.",
    },
    messages: {
      unnamed:
        "Chain `.setName('name')` on this `uniformArray`, with a string literal unique within its material. Unnamed, three names the array by a number unique to each node, so two instances of one material build different shaders and share no pipeline (docs/scene-content.md).",
    },
  },
  createOnce(context) {
    return {
      CallExpression(node) {
        if (calledExport(context.sourceCode, node.callee, (source) => source === TSL_MODULE) !== "uniformArray") return;
        const member = outer(node);
        const call = member === null ? null : outer(member);
        const named =
          member?.type === "MemberExpression" &&
          unwrap(member.object) === node &&
          propertyName(member.property, member.computed) === "setName" &&
          call?.type === "CallExpression" &&
          unwrap(call.callee) === member &&
          isFixedName(call.arguments[0]);
        if (!named) context.report({ node, messageId: "unnamed" });
      },
    };
  },
});

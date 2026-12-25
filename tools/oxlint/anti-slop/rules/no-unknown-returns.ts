import { defineRule } from "@oxlint/plugins";

import { collectTypeAliases, resolvesToKeyword } from "../shared/alias-resolution.ts";
import type { TypeAliases } from "../shared/alias-resolution.ts";
import { functionSignatureVisitors } from "../shared/function-signatures.ts";
import type { FunctionSignature } from "../shared/function-signatures.ts";
import { lexicalTypeParameterNames } from "../shared/lexical-type-parameters.ts";

/** Ban function contracts that return unknown instead of a parsed domain type. */
export const noUnknownReturnsRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow functions whose explicit return contract is unknown or Promise<unknown>.",
    },
    messages: {
      unknownReturn:
        "This function exposes `unknown` to its caller. Parse the value at its boundary and return a named domain type.",
    },
  },
  createOnce(context) {
    let aliases: TypeAliases = new Map();

    const checkReturnType = (node: FunctionSignature) => {
      const annotation = node.returnType;
      if (annotation === null || annotation === undefined) return;
      const resolution = {
        keyword: "TSUnknownKeyword",
        aliases,
        shadowed: lexicalTypeParameterNames(node, context.sourceCode.visitorKeys),
        throughPromise: true,
      } as const;
      if (!resolvesToKeyword(annotation.typeAnnotation, resolution)) return;
      context.report({ node: annotation.typeAnnotation, messageId: "unknownReturn" });
    };

    return {
      Program(node) {
        aliases = collectTypeAliases(node);
      },
      ...functionSignatureVisitors(checkReturnType),
    };
  },
});

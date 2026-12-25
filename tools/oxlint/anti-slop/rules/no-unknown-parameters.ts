import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import { collectTypeAliases, resolvesToKeyword } from "../shared/alias-resolution.ts";
import type { TypeAliases } from "../shared/alias-resolution.ts";
import { functionSignatureVisitors, parameterAnnotation } from "../shared/function-signatures.ts";
import type { FunctionSignature } from "../shared/function-signatures.ts";
import { lexicalTypeParameterNames } from "../shared/lexical-type-parameters.ts";

type Parameter = ESTree.ParamPattern;

function parameterName(parameter: Parameter, sourceText: string): string {
  if (parameter.type === "TSParameterProperty") {
    return parameterName(parameter.parameter, sourceText);
  }
  if (parameter.type === "AssignmentPattern") {
    return parameterName(parameter.left, sourceText);
  }
  if (parameter.type === "RestElement") {
    return parameterName(parameter.argument, sourceText);
  }
  return parameter.type === "Identifier"
    ? parameter.name
    : sourceText.replace(/\s*:\s*.*$/u, "");
}

/** Disallow unknown inputs except explicitly named error-cause enrichment. */
export const noUnknownParametersRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow explicitly unknown function parameters except `cause`; decode unknown input at its I/O boundary instead.",
    },
    messages: {
      unknownParameter:
        "Parameter `{{parameter}}` leaves input unparsed. Accept a named domain type; run the expected schema or parser at the I/O boundary before calling this function.",
    },
  },
  createOnce(context) {
    let aliases: TypeAliases = new Map();

    const checkParameters = (node: FunctionSignature) => {
      const resolution = {
        keyword: "TSUnknownKeyword",
        aliases,
        shadowed: lexicalTypeParameterNames(node, context.sourceCode.visitorKeys),
        throughPromise: false,
      } as const;
      for (const parameter of node.params) {
        const annotation = parameterAnnotation(parameter);
        if (!annotation || !resolvesToKeyword(annotation.typeAnnotation, resolution)) continue;
        const name = parameterName(parameter, context.sourceCode.getText(parameter));
        if (name === "cause") continue;
        context.report({
          node: annotation.typeAnnotation,
          messageId: "unknownParameter",
          data: { parameter: name },
        });
      }
    };

    return {
      Program(node) {
        aliases = collectTypeAliases(node);
      },
      ...functionSignatureVisitors(checkParameters),
    };
  },
});

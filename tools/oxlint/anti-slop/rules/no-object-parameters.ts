import { defineRule } from "@oxlint/plugins";

import type { ESTree, SourceCode } from "@oxlint/plugins";

import { collectTypeAliases, resolvesToKeyword } from "../shared/alias-resolution.ts";
import type { TypeAliases } from "../shared/alias-resolution.ts";
import { functionSignatureVisitors, parameterAnnotation } from "../shared/function-signatures.ts";
import type { FunctionSignature } from "../shared/function-signatures.ts";
import { lexicalTypeParameterNames } from "../shared/lexical-type-parameters.ts";

type Parameter = ESTree.ParamPattern;

function parameterName(parameter: Parameter, sourceCode: SourceCode): string {
	return parameter.type === "Identifier"
		? parameter.name
		: sourceCode.getText(parameter).replace(/\s*:\s*object\s*$/u, "");
}

/** Ban the broad object type on function inputs, including local aliases to object. */
export const noObjectParametersRule = defineRule({
	meta: {
		type: "problem",
		docs: {
			description:
				"Disallow object function parameters; inputs must use an owner-provided type and be parsed at their boundary.",
		},
		messages: {
			objectParameter:
				"Parameter `{{parameter}}` uses the broad `object` type. Accept a named owner type; parse external input at its boundary before calling this function.",
		},
	},
	createOnce(context) {
		let aliases: TypeAliases = new Map();

		const checkParameters = (node: FunctionSignature) => {
			const resolution = {
				keyword: "TSObjectKeyword",
				aliases,
				shadowed: lexicalTypeParameterNames(node, context.sourceCode.visitorKeys),
				throughPromise: false,
			} as const;
			for (const parameter of node.params) {
				const annotation = parameterAnnotation(parameter);
				if (annotation === null || annotation === undefined) continue;
				if (!resolvesToKeyword(annotation.typeAnnotation, resolution)) continue;
				context.report({
					node: annotation.typeAnnotation,
					messageId: "objectParameter",
					data: { parameter: parameterName(parameter, context.sourceCode) },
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

import type { ESTree } from "@oxlint/plugins";

export type FunctionSignature =
	| ESTree.ArrowFunctionExpression
	| ESTree.Function
	| ESTree.TSCallSignatureDeclaration
	| ESTree.TSConstructSignatureDeclaration
	| ESTree.TSConstructorType
	| ESTree.TSFunctionType
	| ESTree.TSMethodSignature;

export function parameterAnnotation(
	parameter: ESTree.ParamPattern,
): ESTree.TSTypeAnnotation | null | undefined {
	if (parameter.type === "TSParameterProperty") {
		return parameterAnnotation(parameter.parameter);
	}
	if (parameter.type === "RestElement") {
		return parameter.typeAnnotation ?? parameterAnnotation(parameter.argument);
	}
	if (parameter.type === "AssignmentPattern") {
		return parameter.typeAnnotation ?? parameter.left.typeAnnotation;
	}
	return parameter.typeAnnotation;
}

/** Visitors that run one check on every node that declares parameters and a return type. */
export function functionSignatureVisitors(check: (node: FunctionSignature) => void) {
	return {
		ArrowFunctionExpression: check,
		FunctionDeclaration: check,
		FunctionExpression: check,
		TSCallSignatureDeclaration: check,
		TSConstructSignatureDeclaration: check,
		TSConstructorType: check,
		TSDeclareFunction: check,
		TSEmptyBodyFunctionExpression: check,
		TSFunctionType: check,
		TSMethodSignature: check,
	};
}

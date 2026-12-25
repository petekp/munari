import type { ESTree } from "@oxlint/plugins";

export type TypeAliases = ReadonlyMap<string, ESTree.TSTypeAliasDeclaration>;

interface AliasResolution {
	readonly keyword: "TSUnknownKeyword" | "TSObjectKeyword";
	readonly aliases: TypeAliases;
	/** Names a type parameter rebinds where the type is written. */
	readonly shadowed: ReadonlySet<string>;
	readonly throughPromise: boolean;
}

export function collectTypeAliases(program: ESTree.Program): TypeAliases {
	const aliases = new Map<string, ESTree.TSTypeAliasDeclaration>();
	for (const statement of program.body) {
		const declaration =
			statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
		if (declaration?.type === "TSTypeAliasDeclaration") {
			aliases.set(declaration.id.name, declaration);
		}
	}
	return aliases;
}

/** Whether a type is the keyword, directly, as a union member, or through non-generic local aliases. */
export function resolvesToKeyword(
	type: ESTree.TSType,
	resolution: AliasResolution,
	visited: ReadonlySet<string> = new Set(),
): boolean {
	if (type.type === resolution.keyword) return true;
	if (type.type === "TSParenthesizedType") {
		return resolvesToKeyword(type.typeAnnotation, resolution, visited);
	}
	if (type.type === "TSUnionType") {
		return type.types.some((member) => resolvesToKeyword(member, resolution, visited));
	}
	if (type.type !== "TSTypeReference" || type.typeName.type !== "Identifier") return false;

	const { name } = type.typeName;
	const typeArguments = type.typeArguments?.params ?? [];
	if (resolution.throughPromise && (name === "Promise" || name === "PromiseLike")) {
		const [value] = typeArguments;
		return value !== undefined && resolvesToKeyword(value, resolution, visited);
	}
	if (typeArguments.length > 0 || visited.has(name) || resolution.shadowed.has(name)) return false;
	const alias = resolution.aliases.get(name);
	if (!alias || alias.typeParameters) return false;
	return resolvesToKeyword(alias.typeAnnotation, resolution, new Set([...visited, name]));
}

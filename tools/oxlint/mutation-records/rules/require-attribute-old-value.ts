import { defineRule } from "@oxlint/plugins";
import type { ESTree, SourceCode } from "@oxlint/plugins";

import { calledExport, unwrap } from "../../shared/imports.ts";
import { propertyName, resolveVariable, soleDefinition } from "../../shared/scope.ts";

const FILTER = "withoutRestoredWrites";
/** The published kernel entry, or the module that defines the filter, at any relative path. */
const isFilterModule = (source: string): boolean => source === "@munari/core" || /^\.\.?\/(?:.*\/)?restoredWrites$/.test(source);
const ATTRIBUTE_OPTIONS = new Set(["attributes", "attributeFilter", "attributeOldValue"]);

type Options = { readonly watchesAttributes: boolean; readonly keepsOldValue: boolean } | null;

/** The object literal an options argument is, or names through a `const` in the same file that binds it whole. */
function optionsObject(sourceCode: SourceCode, node: ESTree.Node): ESTree.ObjectExpression | null {
  const target = unwrap(node);
  if (target.type === "ObjectExpression") return target;
  if (target.type !== "Identifier") return null;
  const def = soleDefinition(resolveVariable(sourceCode, target));
  if (def?.type !== "Variable" || def.node.type !== "VariableDeclarator" || def.node.id.type !== "Identifier" || def.node.init === null) return null;
  if (def.parent?.type !== "VariableDeclaration" || def.parent.kind !== "const") return null;
  const init = unwrap(def.node.init);
  return init.type === "ObjectExpression" ? init : null;
}

/** The value of a boolean literal, or null for any other expression. */
function booleanValue(node: ESTree.Node): boolean | null {
  const value = unwrap(node);
  return value.type === "Literal" && typeof value.value === "boolean" ? value.value : null;
}

/**
 * Which attribute options a MutationObserver options literal sets, or null
 * when a spread or a value that is not a boolean literal hides some. Any
 * `attributeOldValue` or `attributeFilter` watches attributes, as `observe()`
 * defaults `attributes` to true when either is present.
 */
function readOptions(object: ESTree.ObjectExpression): Options {
  let watchesAttributes = false;
  let keepsOldValue = false;
  for (const property of object.properties) {
    if (property.type !== "Property") return null;
    const name = propertyName(property.key, property.computed);
    if (name === null) return null;
    if (!ATTRIBUTE_OPTIONS.has(name)) continue;
    if (name === "attributeFilter") {
      watchesAttributes = true;
      continue;
    }
    const value = booleanValue(property.value);
    if (value === null) return null;
    if (name === "attributes") watchesAttributes ||= value;
    else {
      watchesAttributes = true;
      keepsOldValue = value;
    }
  }
  return { watchesAttributes, keepsOldValue };
}

function calledName(callee: ESTree.Node): string | null {
  const target = unwrap(callee);
  if (target.type === "Identifier") return target.name;
  if (target.type === "MemberExpression") return propertyName(target.property, target.computed);
  return null;
}

/** Require `attributeOldValue: true` where a module's observer records go through withoutRestoredWrites. */
export const requireAttributeOldValueRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require attributeOldValue on attribute observations in a module that drops restored writes.",
    },
    messages: {
      missingOldValue:
        "This module drops restored attribute writes with `withoutRestoredWrites`, which compares each attribute with the old value of its first record. Without `attributeOldValue: true` that value is null, so a removed attribute reads as restored and a real change is dropped. Add `attributeOldValue: true`.",
      unreadOptions:
        "This module drops restored attribute writes with `withoutRestoredWrites`, which needs `attributeOldValue: true` on every observation of attributes. Pass the options as an object literal, or a `const` that names one, with no spread or destructuring, so the rule can check them.",
    },
  },
  createOnce(context) {
    let filters = false;
    const observations: { node: ESTree.CallExpression; options: ESTree.Node }[] = [];
    return {
      before() {
        filters = false;
        observations.length = 0;
      },
      CallExpression(node) {
        const name = calledName(node.callee);
        if (name === FILTER || calledExport(context.sourceCode, node.callee, isFilterModule) === FILTER) filters = true;
        if (name !== "observe") return;
        const spread = node.arguments.find((argument) => argument.type === "SpreadElement");
        const options = spread ?? node.arguments[1];
        if (options !== undefined) observations.push({ node, options });
      },
      "Program:exit"() {
        if (!filters) return;
        for (const { node, options } of observations) {
          const object = optionsObject(context.sourceCode, options);
          const read = object === null ? null : readOptions(object);
          if (read === null) context.report({ node, messageId: "unreadOptions" });
          else if (read.watchesAttributes && !read.keepsOldValue) context.report({ node, messageId: "missingOldValue" });
        }
      },
    };
  },
});

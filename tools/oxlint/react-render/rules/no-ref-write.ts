// react-render/no-ref-write — a component or hook never writes a ref's
// `current` while it renders.
//
// The law: render is a pure function of props, state and context. React may
// call it twice for one commit (StrictMode), call it and throw the result away
// (a transition that suspends or is interrupted), or render a newer value
// before an older one commits. A ref written during render holds the value of
// whichever render ran last, committed or not, and every effect, handler and
// frame callback that reads it inherits that.
//
// The fault, measured 2026-12-12: a root Surface wrote its
// onPresentationChange into a ref during render. A transition render that
// suspended left the discarded callback in the ref, and the lift that followed
// reported to it (probe:surface-status root-status-suspended). useLatest in
// packages/react now writes in an insertion effect.
//
// Ownership: this rule finds the write; the fix is the owner's. A ref that
// mirrors a prop or state for effects and frame callbacks is `useLatest`. A
// ref that a render computes from is state, or a value derived in render. The
// one write render may make is lazy initialization: assigning `current` once,
// when a null or undefined check on the same ref guards it, or with `??=`.

import { defineRule } from "@oxlint/plugins";
import type { ESTree, SourceCode } from "@oxlint/plugins";

import { unwrap } from "../../shared/imports.ts";
import { propertyName, resolveVariable, soleDefinition, type NamedNode } from "../../shared/scope.ts";

type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.Function;

const COMPONENT_NAME = /^[A-Z]/;
const HOOK_NAME = /^use[A-Z0-9]/;
const REF_NAME = /(^ref|Ref)$/;
const COMPONENT_WRAPPERS = new Set(["memo", "forwardRef"]);
const REF_FACTORIES = new Set(["createRef"]);
// The arguments, by position, that these hooks call during render.
const RENDER_CALLED_ARGUMENTS = new Map([
  ["useMemo", [0]],
  ["useState", [0]],
  ["useReducer", [0, 2]],
  ["useSyncExternalStore", [1, 2]],
]);
// Array methods that call their callback before they return.
const SYNCHRONOUS_ITERATORS = new Set(["every", "filter", "find", "findIndex", "findLast", "findLastIndex", "flatMap", "forEach", "map", "reduce", "reduceRight", "some", "sort", "toSorted"]);

function isFunction(node: ESTree.Node | null | undefined): node is FunctionNode {
  return node?.type === "ArrowFunctionExpression" || node?.type === "FunctionExpression" || node?.type === "FunctionDeclaration";
}

/** The name a call's callee ends in: `useMemo` for both `useMemo` and `React.useMemo`. */
function calleeName(callee: ESTree.Node): string | null {
  const target = unwrap(callee);
  if (target.type === "Identifier") return target.name;
  if (target.type === "MemberExpression") return propertyName(target.property, target.computed);
  return null;
}

function enclosingFunction(node: ESTree.Node): FunctionNode | null {
  let current = node.parent;
  while (current !== null && current !== undefined) {
    if (isFunction(current)) return current;
    current = current.parent;
  }
  return null;
}

/** The node a function's value lands in, past parentheses and assertions. */
function outerExpression(fn: FunctionNode): ESTree.Node {
  let current: ESTree.Node = fn;
  let parent = current.parent;
  while (
    parent?.type === "ParenthesizedExpression" ||
    parent?.type === "TSAsExpression" ||
    parent?.type === "TSSatisfiesExpression" ||
    parent?.type === "TSNonNullExpression"
  ) {
    current = parent;
    parent = current.parent;
  }
  return current;
}

/** Whether React calls `fn` during the render of the function that encloses it. */
function runsDuringRender(fn: FunctionNode): boolean {
  if (fn.type === "FunctionDeclaration") return false;
  const outer = outerExpression(fn);
  const parent = outer.parent;
  if (parent?.type !== "CallExpression") return false;
  if (parent.callee === outer) return true;
  const name = calleeName(parent.callee);
  if (name === null) return false;
  const callee = unwrap(parent.callee);
  if (callee.type === "MemberExpression" && SYNCHRONOUS_ITERATORS.has(name)) return true;
  const position = parent.arguments.findIndex((argument) => argument === outer);
  return RENDER_CALLED_ARGUMENTS.get(name)?.includes(position) ?? false;
}

/** The name a function is declared or bound under, or null. */
function functionName(fn: FunctionNode): string | null {
  if (fn.id) return fn.id.name;
  const parent = outerExpression(fn).parent;
  if (parent?.type === "VariableDeclarator" && parent.id.type === "Identifier") return parent.id.name;
  return null;
}

/** Whether `fn` is the argument of `memo(...)` or `forwardRef(...)`, possibly nested. */
function isWrappedComponent(fn: FunctionNode): boolean {
  const parent = outerExpression(fn).parent;
  if (parent?.type !== "CallExpression") return false;
  const name = calleeName(parent.callee);
  return name !== null && COMPONENT_WRAPPERS.has(name);
}

function isRenderFunction(fn: FunctionNode): boolean {
  if (isWrappedComponent(fn)) return true;
  const name = functionName(fn);
  return name !== null && (COMPONENT_NAME.test(name) || HOOK_NAME.test(name));
}

/** The component or hook whose render runs `node`, or null when a callback, effect or handler runs it. */
function renderingFunction(node: ESTree.Node): FunctionNode | null {
  let fn = enclosingFunction(node);
  while (fn !== null && runsDuringRender(fn)) fn = enclosingFunction(fn);
  return fn !== null && isRenderFunction(fn) ? fn : null;
}

/** Whether `identifier` names a parameter of `owner`: a prop, or an argument of a hook. */
function isParameterOf(sourceCode: SourceCode, identifier: NamedNode, owner: FunctionNode): boolean {
  const def = soleDefinition(resolveVariable(sourceCode, identifier));
  return def?.type === "Parameter" && def.node === owner;
}

/**
 * Whether `expression` holds a ref: a `useRef` or other hook's result,
 * `createRef()`, a name ending in `Ref`, or a value the owner received as a
 * parameter or a parameter's property, which is how a ref reaches a component.
 */
function isRef(sourceCode: SourceCode, expression: ESTree.Node, owner: FunctionNode): boolean {
  const target = unwrap(expression);
  if (target.type === "MemberExpression") {
    const name = propertyName(target.property, target.computed);
    if (name !== null && REF_NAME.test(name)) return true;
    const object = unwrap(target.object);
    return object.type === "Identifier" && isParameterOf(sourceCode, object, owner);
  }
  if (target.type !== "Identifier") return false;
  if (REF_NAME.test(target.name) || isParameterOf(sourceCode, target, owner)) return true;
  const def = soleDefinition(resolveVariable(sourceCode, target));
  if (def?.type !== "Variable" || def.node.type !== "VariableDeclarator" || def.node.id.type !== "Identifier") return false;
  const init = def.node.init === null ? null : unwrap(def.node.init);
  if (init?.type !== "CallExpression") return false;
  const name = calleeName(init.callee);
  return name !== null && (HOOK_NAME.test(name) || name === "useRef" || REF_FACTORIES.has(name));
}

/**
 * The refs whose `current` `target` writes, outermost first: `a.current` for
 * `a.current = x`, and `a.current` then `a` for `a.current.b.current = x`. The
 * second value says whether the write replaces `current` itself.
 */
function refsWritten(target: ESTree.Node): { ref: ESTree.Node; replacesCurrent: boolean }[] {
  const refs: { ref: ESTree.Node; replacesCurrent: boolean }[] = [];
  let member = unwrap(target);
  while (member.type === "MemberExpression") {
    if (propertyName(member.property, member.computed) === "current") refs.push({ ref: member.object, replacesCurrent: member === unwrap(target) });
    member = unwrap(member.object);
  }
  return refs;
}

/** The ref whose `current` `target` names, or null. */
function refOfCurrent(target: ESTree.Node): ESTree.Node | null {
  const member = unwrap(target);
  if (member.type !== "MemberExpression" || propertyName(member.property, member.computed) !== "current") return null;
  return member.object;
}

function isNullish(node: ESTree.Node): boolean {
  const target = unwrap(node);
  if (target.type === "Literal") return target.value === null;
  return target.type === "Identifier" && target.name === "undefined";
}

/** Whether `test` is `<ref>.current == null` or `=== undefined`, in either order, on the ref `source` spells. */
function isNullishCheckOf(sourceCode: SourceCode, test: ESTree.Node, refText: string): boolean {
  const check = unwrap(test);
  if (check.type !== "BinaryExpression" || (check.operator !== "==" && check.operator !== "===")) return false;
  const [value, other] = isNullish(check.right) ? [check.left, check.right] : [check.right, check.left];
  if (!isNullish(other)) return false;
  const ref = refOfCurrent(value);
  return ref !== null && sourceCode.getText(unwrap(ref)) === refText;
}

/** Whether the write is a statement of an `if` that runs only while the same ref is null or undefined. */
function isLazyInitialization(sourceCode: SourceCode, write: ESTree.Node, refText: string): boolean {
  let statement: ESTree.Node | null | undefined = write.parent;
  if (statement?.type !== "ExpressionStatement") return false;
  let parent = statement.parent;
  if (parent?.type === "BlockStatement") {
    statement = parent;
    parent = statement.parent;
  }
  return parent?.type === "IfStatement" && parent.consequent === statement && parent.alternate === null && isNullishCheckOf(sourceCode, parent.test, refText);
}

/** Reject a write to a ref's `current` during a component's or hook's render. */
export const noRefWriteRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow writing a ref's `current` during render, other than lazy initialization.",
    },
    messages: {
      renderWrite:
        "Do not write `{{ref}}.current` or through it while `{{owner}}` renders: React can render twice or discard a render, and the ref keeps the discarded value. Mirror a prop or state for effects and frame callbacks with a `useLatest` hook, which writes the ref in `useInsertionEffect`; write in an effect, event handler or frame callback; or initialize lazily under `if ({{ref}}.current == null)`.",
    },
  },
  createOnce(context) {
    function check(write: ESTree.Node, target: ESTree.Node, operator: string | null) {
      const refs = refsWritten(target);
      if (refs.length === 0) return;
      const owner = renderingFunction(write);
      if (owner === null) return;
      const written = refs.find(({ ref }) => isRef(context.sourceCode, ref, owner));
      if (written === undefined) return;
      const refText = context.sourceCode.getText(unwrap(written.ref));
      const initializes = written.replacesCurrent && (operator === "??=" || isLazyInitialization(context.sourceCode, write, refText));
      if (initializes) return;
      context.report({ node: write, messageId: "renderWrite", data: { ref: refText, owner: functionName(owner) ?? "this component" } });
    }
    return {
      AssignmentExpression(node) {
        check(node, node.left, node.operator);
      },
      UpdateExpression(node) {
        check(node, node.argument, null);
      },
    };
  },
});

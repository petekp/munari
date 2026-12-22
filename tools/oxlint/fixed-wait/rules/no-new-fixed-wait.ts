// The fixed-wait rule — a new sleep, or a new wait for a set number of frames,
// fails lint in a browser check.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

type AnyNode = ESTree.Node;
type CallNode = ESTree.CallExpression;
type FunctionNode = ESTree.Function | ESTree.ArrowFunctionExpression;
type LoopNode = ESTree.ForStatement | ESTree.WhileStatement | ESTree.DoWhileStatement;

const BASELINE_PATH = "tools/oxlint/fixed-wait/baseline.json";

// SAFETY: baseline.json is committed beside this rule and maps a path to a count.
const BASELINE = JSON.parse(readFileSync(path.join(import.meta.dirname, "..", "baseline.json"), "utf8")) as Readonly<Record<string, number>>;

/** The wait the checks are meant to copy. It waits for a drawn frame, and its timers are limits. */
const EXEMPT_FILES = new Set(["instruments/gpuSettle.mjs"]);

// Calls known by name, so that a helper imported from another file is still seen.
const WAIT_NAMES = new Set(["sleep", "delay", "frames", "nextFrame", "nextPaint", "animationFrames", "frameWait", "settleFrames", "pageFrameNow", "waitForTimeout"]);

// How many statements may stand between a poll's pause and the check it serves.
const POLL_REACH = 2;

const HOLD_COMMENT = /^\s*fixed-wait:(.*)$/s;

function repoRelativePath(filename: string): string {
  if (!path.isAbsolute(filename)) return filename.replaceAll("\\", "/");
  const real = existsSync(filename) ? realpathSync(filename) : filename;
  return path.relative(realpathSync(process.cwd()), real).replaceAll("\\", "/");
}

function isFunction(node: AnyNode): node is FunctionNode {
  return node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression";
}

function contains(outer: AnyNode, inner: AnyNode): boolean {
  return outer.range[0] <= inner.range[0] && inner.range[1] <= outer.range[1];
}

function calleeName(call: CallNode): string | null {
  const { callee } = call;
  if (callee.type === "Identifier") return callee.name;
  if (callee.type === "MemberExpression" && !callee.computed && callee.property.type === "Identifier") return callee.property.name;
  return null;
}

/** The name a function is bound to: `function f`, `const f =`, or `{ f: }`. */
function boundName(fn: FunctionNode): string | null {
  if (fn.type === "FunctionDeclaration") return fn.id?.name ?? null;
  const parent = fn.parent;
  if (parent?.type === "VariableDeclarator" && parent.id.type === "Identifier") return parent.id.name;
  if (parent?.type === "Property" && parent.key.type === "Identifier") return parent.key.name;
  return null;
}

/** Whether `node` is one of the entries of a `Promise.race`, where a timer is a limit on the others. */
function isRaced(node: AnyNode): boolean {
  let entry = node;
  // `sleep(5000).then(fail)` is still the limit.
  while (entry.parent?.type === "MemberExpression" && entry.parent.parent?.type === "CallExpression") entry = entry.parent.parent;
  const list = entry.parent;
  if (list?.type !== "ArrayExpression") return false;
  const call = list.parent;
  return call?.type === "CallExpression" && calleeName(call) === "race";
}

/**
 * The function that does nothing but this wait, or null. Its calls are the
 * waits, so the wait inside it is not counted a second time.
 */
function helperAround(wait: AnyNode): FunctionNode | null {
  let node: AnyNode = wait;
  for (;;) {
    let parent: AnyNode | null = node.parent;
    if (parent?.type === "AwaitExpression") {
      node = parent;
      continue;
    }
    if (parent?.type === "ReturnStatement" && parent.parent?.type === "BlockStatement" && parent.parent.body.length === 1) {
      node = parent.parent;
      parent = node.parent;
    }
    if (!parent || !isFunction(parent) || parent.body !== node) return null;
    const call = parent.parent;
    const runsInThePage = call?.type === "CallExpression" && calleeName(call) === "evaluate" && call.arguments[0] === parent;
    if (!runsInThePage) return parent;
    node = call;
  }
}

// ── poll loops ───────────────────────────────────────────────────────────

function programOf(node: AnyNode): AnyNode {
  let top = node;
  while (top.parent) top = top.parent;
  return top;
}

function conditionTerms(test: ESTree.Expression): ESTree.Expression[] {
  if (test.type === "ParenthesizedExpression") return conditionTerms(test.expression);
  if (test.type !== "LogicalExpression") return [test];
  return [...conditionTerms(test.left), ...conditionTerms(test.right)];
}

/** Whether a loop or branch condition asks about the product, not about a count, the clock or an abort. */
function asksForState(test: ESTree.Expression, text: (node: AnyNode) => string, counters: ReadonlySet<string>): boolean {
  // Names the file binds from the clock, such as `const end = performance.now() + 500`.
  const clocks = new Set([...text(programOf(test)).matchAll(/\b([A-Za-z_]\w*)\s*=\s*[^=;\n]*(?:performance|Date)\.now\(\)/g)].map((match) => match[1] ?? ""));
  const names = (source: string, list: ReadonlySet<string>) => [...list].some((name) => new RegExp(`(^|[^.\\w])${name}($|[^\\w])`).test(source));
  return conditionTerms(test).some((term) => {
    const source = text(term);
    const isCount = /\+\+|--/.test(source) || names(source, counters);
    const isClockOrAbort = /performance\.now|Date\.now|elapsed|duration|\.aborted\b/i.test(source) || names(source, clocks);
    return !isCount && !isClockOrAbort && term.type !== "Literal";
  });
}

function loopCounters(loop: LoopNode, text: (node: AnyNode) => string): Set<string> {
  const header = loop.type === "ForStatement" && loop.update ? `${text(loop.update)};` : "";
  const source = header + text(loop.body);
  // `i++`, `i += 1`, and a step written out, such as `y = Math.min(end, y + 20)`.
  const steps = /(?:\+\+|--)\s*([A-Za-z_]\w*)|\b([A-Za-z_]\w*)\s*(?:\+\+|--|\+=|-=)|\b([A-Za-z_]\w*)\s*=(?![=>])[^;\n]*(?<![.\w])\3(?![\w:])/g;
  return new Set([...source.matchAll(steps)].map((match) => match[1] ?? match[2] ?? match[3] ?? ""));
}

function isLoop(node: AnyNode): node is LoopNode {
  return node.type === "ForStatement" || node.type === "WhileStatement" || node.type === "DoWhileStatement";
}

function leavesLoop(node: ESTree.Statement): boolean {
  if (node.type === "BreakStatement" || node.type === "ReturnStatement") return true;
  return node.type === "BlockStatement" && node.body.some(leavesLoop);
}

/** Whether `wait` is the pause between two checks of a condition. */
function isPollInterval(wait: AnyNode, text: (node: AnyNode) => string): boolean {
  for (let node = wait.parent; node && !isFunction(node); node = node.parent) {
    // A wait behind a branch is not the loop's own pause.
    if (node.type === "IfStatement" || node.type === "ConditionalExpression") return false;
    if (!isLoop(node)) continue;
    const counters = loopCounters(node, text);
    const test = node.test;
    if (test && asksForState(test, text, counters)) return true;
    // A loop bounded by a count or a deadline polls when its body checks an answer
    // beside the wait. An exit far from the wait belongs to some other step.
    if (node.body.type !== "BlockStatement") continue;
    const statements = node.body.body;
    const at = statements.findIndex((statement) => contains(statement, wait));
    const exitsOnState = statements
      .slice(Math.max(0, at - POLL_REACH), at + POLL_REACH + 1)
      .some((statement) => statement.type === "IfStatement" && leavesLoop(statement.consequent) && asksForState(statement.test, text, counters));
    if (exitsOnState) return true;
  }
  return false;
}

// ── promises that wait ───────────────────────────────────────────────────

interface Executor {
  readonly promise: ESTree.NewExpression;
  readonly resolve: string;
  /** Every use of `resolve` inside the executor. */
  readonly settles: ESTree.IdentifierReference[];
  readonly timers: CallNode[];
  readonly frameRequests: CallNode[];
}

/** Whether an earlier `if (…) return` in `block` keeps `node` back until something is true. */
function isGuarded(block: ESTree.BlockStatement, node: AnyNode, text: (node: AnyNode) => string): boolean {
  return block.body.some(
    (statement) => statement.range[1] <= node.range[0] && statement.type === "IfStatement" && leavesLoop(statement.consequent) && asksForState(statement.test, text, new Set()),
  );
}

/** Whether `node` runs only under a condition that is more than a count of frames or a length of time. */
function isUnderCondition(node: AnyNode, root: AnyNode, text: (node: AnyNode) => string): boolean {
  for (let child = node, parent = node.parent; parent && child !== root; child = parent, parent = parent.parent) {
    if (parent.type === "BlockStatement" && isGuarded(parent, child, text)) return true;
    const isShortCircuit = parent.type === "LogicalExpression" && parent.right === child;
    if (isShortCircuit) return true;
    if (parent.type !== "IfStatement" && parent.type !== "ConditionalExpression") continue;
    if (parent.test === child) continue;
    if (asksForState(parent.test, text, new Set())) return true;
  }
  return false;
}

/** A sleep: a timer is the only thing that resolves the promise. */
function isSleep(executor: Executor): boolean {
  const { resolve, settles } = executor;
  const resolves = settles.filter((use) => use.name === resolve);
  return executor.timers.some((timer) => {
    const [callback] = timer.arguments;
    if (!callback || !resolves.every((use) => contains(timer, use))) return false;
    if (callback.type === "Identifier") return callback.name === resolve;
    if (!isFunction(callback)) return false;
    return resolves.length > 0;
  });
}

/** A frame wait: the promise resolves after a count of frames, whatever the page shows. */
function isFrameWait(executor: Executor, text: (node: AnyNode) => string): boolean {
  if (executor.frameRequests.length === 0) return false;
  return executor.settles.some((use) => use.name === executor.resolve && !isUnderCondition(use, executor.promise, text));
}

// ── the rule ─────────────────────────────────────────────────────────────

/** Reject fixed waits beyond the count a file is listed with. */
export const noNewFixedWaitRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Reject a new sleep or frame-count wait in a browser check, because it passes or fails by how fast the machine is.",
    },
    messages: {
      newWait:
        "Fixed wait: this file has {{found}} and {{list}} allows {{allowed}}. Wait for the product to say it is done, as instruments/gpuSettle.mjs does. A wait that must last a set time, such as a held press, takes a `// fixed-wait: <why>` comment on the line above.",
      noReason: "`// fixed-wait:` needs the reason after it: say why this wait has to last a set time or a set number of frames.",
      lowerCount: "This file has {{found}} fixed waits and {{list}} allows {{allowed}}. Lower its number to {{found}}, or delete the entry at 0.",
    },
  },
  createOnce(context) {
    let file = "";
    let executors: Executor[] = [];
    let open: Executor[] = [];
    let calls: CallNode[] = [];
    let bareFrames: AnyNode[] = [];
    let functions = new Map<string, FunctionNode>();
    let timerImports = new Set<string>();

    const text = (node: AnyNode) => context.sourceCode.getText(node);

    function lineText(line: number): string {
      return context.sourceCode.lines[line - 1] ?? "";
    }

    /** The `fixed-wait:` reason on the wait's line, or in the comment above it or above its statement. */
    function holdReason(wait: AnyNode): string | null {
      let statement: AnyNode = wait;
      while (statement.parent && !/(Statement|Declaration)$/.test(statement.type)) statement = statement.parent;
      const comments = context.sourceCode.getAllComments();
      for (const line of new Set([wait.loc.start.line, statement.loc.start.line])) {
        const trailing = comments.find((comment) => comment.loc.start.line === line && comment.range[0] > wait.range[0]);
        const block = trailing ? [trailing] : [];
        for (let above = line - 1; /^\s*(\/\/|\/\*|\*)/.test(lineText(above)); above -= 1) {
          block.push(...comments.filter((comment) => comment.loc.end.line === above));
        }
        for (const comment of block) {
          const match = HOLD_COMMENT.exec(comment.value);
          if (match) return (match[1] ?? "").trim();
        }
      }
      return null;
    }

    /** Whether this call is a wait by its name, or by what the file's own function of that name does. */
    function isWaitCall(call: CallNode, helpers: ReadonlySet<string>): boolean {
      const name = calleeName(call);
      if (name === null) return false;
      const bare = call.callee.type === "Identifier";
      if (bare && functions.has(name)) return helpers.has(name);
      if (bare && (helpers.has(name) || timerImports.has(name))) return true;
      const [first] = call.arguments;
      // A number, or a constant holding one, such as `SETTLE_MS`.
      if (name === "waitFor") return (first?.type === "Literal" && typeof first.value === "number") || (first?.type === "Identifier" && /^[A-Z0-9_]+$/.test(first.name));
      // `page.frames()` lists the frames of a page, and `video.pause()` stops it.
      if (name === "pause") return first !== undefined;
      if (name === "frames") return first !== undefined;
      return WAIT_NAMES.has(name) || (!bare && helpers.has(name) && name === "sleep");
    }

    function fixedWaits(): AnyNode[] {
      const waiting = executors.filter((executor) => isSleep(executor) || isFrameWait(executor, text)).map((executor) => executor.promise);
      const sleeping: AnyNode[] = [...waiting, ...bareFrames];
      const helpers = new Set<string>();
      const inside = new Map<AnyNode, string>();
      // A function that only calls another helper is a helper too, so repeat until none is added.
      for (let size = -1; size !== helpers.size; ) {
        size = helpers.size;
        for (const wait of [...sleeping, ...calls.filter((call) => isWaitCall(call, helpers))]) {
          const fn = helperAround(wait);
          const name = fn && boundName(fn);
          if (!name) continue;
          helpers.add(name);
          inside.set(wait, name);
        }
      }
      // A function named as a wait is a helper even when its body loops or does more than wait.
      for (const wait of [...sleeping, ...calls.filter((call) => isWaitCall(call, helpers))]) {
        for (let node: AnyNode | null = wait.parent; node; node = node.parent) {
          const name = isFunction(node) && boundName(node);
          if (!name || !(WAIT_NAMES.has(name) || name === "pause")) continue;
          helpers.add(name);
          inside.set(wait, name);
        }
      }
      const called = calls.filter((call) => isWaitCall(call, helpers));
      const usedHelpers = new Set(called.map((call) => calleeName(call)));
      return [...sleeping, ...called].filter((wait) => {
        const helper = inside.get(wait);
        // An unused helper under its own name may be called from another file, so it counts where it is.
        if (helper !== undefined && (WAIT_NAMES.has(helper) || usedHelpers.has(helper))) return false;
        return !isRaced(wait) && !isPollInterval(wait, text);
      });
    }

    return {
      before() {
        file = repoRelativePath(context.filename);
        executors = [];
        open = [];
        calls = [];
        bareFrames = [];
        functions = new Map();
        timerImports = new Set();
        return !EXEMPT_FILES.has(file);
      },
      ImportDeclaration(node) {
        if (!/^(node:)?timers\/promises$/.test(node.source.value)) return;
        for (const specifier of node.specifiers) {
          if (specifier.type === "ImportSpecifier" && specifier.local.name !== "setInterval") timerImports.add(specifier.local.name);
        }
      },
      FunctionDeclaration(node) {
        const name = boundName(node);
        if (name) functions.set(name, node);
      },
      VariableDeclarator(node) {
        const init = node.init;
        if (node.id.type === "Identifier" && init && isFunction(init)) functions.set(node.id.name, init);
      },
      NewExpression(node) {
        const [run] = node.arguments;
        if (node.callee.type !== "Identifier" || node.callee.name !== "Promise" || !run) return;
        if (run.type === "Identifier" && run.name === "requestAnimationFrame") bareFrames.push(node);
        if (!isFunction(run)) return;
        const [resolve] = run.params;
        if (resolve?.type !== "Identifier") return;
        const executor: Executor = {
          promise: node,
          resolve: resolve.name,
          settles: [],
          timers: [],
          frameRequests: [],
        };
        executors.push(executor);
        open.push(executor);
      },
      "NewExpression:exit"(node) {
        if (open.at(-1)?.promise === node) open.pop();
      },
      Identifier(node) {
        if (node.parent?.type === "MemberExpression" && node.parent.property === node) return;
        for (const executor of open) {
          if (node.name !== executor.resolve) continue;
          const declaration = executor.promise.arguments[0];
          const isParameter = declaration !== undefined && isFunction(declaration) && declaration.params.some((param) => param === node);
          if (!isParameter && node.type === "Identifier") executor.settles.push(node as ESTree.IdentifierReference);
        }
      },
      CallExpression(node) {
        calls.push(node);
        const name = calleeName(node);
        const innermost = open.at(-1);
        if (!innermost) return;
        if (name === "setTimeout") innermost.timers.push(node);
        if (name === "requestAnimationFrame") innermost.frameRequests.push(node);
      },
      "Program:exit"(node) {
        const found: AnyNode[] = [];
        for (const wait of fixedWaits()) {
          const reason = holdReason(wait);
          if (reason === null) found.push(wait);
          else if (!/\p{L}/u.test(reason)) context.report({ node: wait, messageId: "noReason" });
        }
        const allowed = BASELINE[file] ?? 0;
        const data = { found: String(found.length), allowed: String(allowed), list: BASELINE_PATH };
        if (found.length < allowed) context.report({ node, messageId: "lowerCount", data });
        if (found.length <= allowed) return;
        for (const wait of found) context.report({ node: wait, messageId: "newWait", data });
      },
    };
  },
});

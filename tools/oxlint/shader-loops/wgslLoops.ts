// WGSL loops — which functions in a piece of shader text hold a loop that a
// fragment shader can run.
//
// The law: a function belongs to the stages whose entry points reach it. One
// that no entry point in the text reaches counts as fragment code, because a
// shared piece of WGSL does not say who calls it.

interface WgslFunction {
  readonly name: string;
  readonly attributes: string;
  readonly body: string;
}

const HEADER = /((?:@\w+(?:\s*\([^)]*\))?\s*)*)\bfn\s+(\w+)\s*\(/g;
const LOOP = /\b(?:for|while|loop)\b/g;
const OTHER_STAGE = /@(?:vertex|compute)\b/;

function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
}

/** The text from the first brace after `start` to the one that closes it, or to the end when none does. */
function bodyFrom(text: string, start: number): string {
  const open = text.indexOf("{", start);
  if (open === -1) return "";
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    if (text[i] === "}" && --depth === 0) return text.slice(open, i + 1);
  }
  return text.slice(open);
}

function functionsIn(text: string): WgslFunction[] {
  return [...text.matchAll(HEADER)].map((match) => ({
    name: match[2] ?? "",
    attributes: match[1] ?? "",
    body: bodyFrom(text, match.index + match[0].length),
  }));
}

function reachedFrom(entries: readonly WgslFunction[], byName: ReadonlyMap<string, WgslFunction>): Set<WgslFunction> {
  const reached = new Set(entries);
  for (const fn of reached) {
    for (const [, name] of fn.body.matchAll(/\b(\w+)\s*\(/g)) {
      const called = byName.get(name ?? "");
      if (called) reached.add(called);
    }
  }
  return reached;
}

/** The name of the function around each loop a fragment shader can run, once per loop. Text that is not WGSL has none. */
export function fragmentLoops(source: string): string[] {
  const functions = functionsIn(withoutComments(source));
  const byName = new Map(functions.map((fn) => [fn.name, fn]));
  const inFragment = reachedFrom(functions.filter((fn) => fn.attributes.includes("@fragment")), byName);
  const inOtherStage = reachedFrom(functions.filter((fn) => OTHER_STAGE.test(fn.attributes)), byName);
  return functions
    .filter((fn) => inFragment.has(fn) || !inOtherStage.has(fn))
    .flatMap((fn) => Array.from(fn.body.matchAll(LOOP), () => fn.name));
}

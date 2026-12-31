// The shader-loops rule — a loop in a shader that draws a card fails lint,
// because Safari then charges several times more for a card that is turned or
// bent (platform.md #66). It reads the shader text the browser runs, so a loop
// the compiler wrote is found too. Three.js writes its text at run time, so
// there the rule finds the call that makes a loop.

import { readFileSync } from "node:fs";
import path from "node:path";

import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import { calledExport, TSL_MODULE } from "../../shared/imports.ts";
import { repoRelativePath } from "../../shared/paths.ts";
import { fragmentLoops } from "../wgslLoops.ts";

interface ListedFile {
  readonly count: number;
  readonly reason: string;
}

interface FoundLoop {
  readonly node: ESTree.Node;
  readonly where: string;
}

const BASELINE_PATH = "tools/oxlint/shader-loops/baseline.json";

// SAFETY: baseline.json is committed beside this rule and maps a path to its count and reason.
const BASELINE = JSON.parse(readFileSync(path.join(import.meta.dirname, "..", "baseline.json"), "utf8")) as Readonly<Record<string, ListedFile>>;

/** Rejects a loop in a fragment shader, beyond the ones listed in baseline.json. */
export const noFragmentLoopRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Reject a loop in a shader that draws a card, which Safari runs several times slower with four samples per pixel.",
    },
    messages: {
      loop:
        "This shader has a loop in {{where}}. In Safari it makes the whole shader cost several times more on a turned or bent card, even when the loop is skipped (docs/platform.md #66). Write its steps out: `for (const i of tgpu.unroll(std.range(COUNT)))` in a *.material.ts file, then `munari compile`; a JavaScript `for` inside a TSL `Fn`; or the steps themselves in WGSL written by hand. A loop that has to stay needs an entry with its reason in {{list}}, which allows {{allowed}} in this file, and it has {{found}}.",
      lowerCount: "This file has {{found}}, and {{list}} still allows {{allowed}}. Lower its number to {{found}}, or delete its entry at 0.",
    },
  },
  createOnce(context) {
    let file = "";
    let loops: FoundLoop[] = [];

    const readText = (node: ESTree.Node, text: string) => {
      for (const name of fragmentLoops(text)) loops.push({ node, where: `\`${name}\`` });
    };

    return {
      before() {
        file = repoRelativePath(context.filename);
        loops = [];
      },
      Literal(node) {
        if (typeof node.value === "string") readText(node, node.value);
      },
      TemplateLiteral(node) {
        readText(node, node.quasis.map((part) => part.value.cooked ?? part.value.raw).join(" "));
      },
      CallExpression(node) {
        const isLoop = calledExport(context.sourceCode, node.callee, (source) => source === TSL_MODULE) === "Loop";
        if (isLoop) loops.push({ node, where: "this TSL `Loop`" });
      },
      "Program:exit"(node) {
        const found = loops.length;
        const allowed = BASELINE[file]?.count ?? 0;
        const data = { found: String(found), allowed: String(allowed), list: BASELINE_PATH };
        if (found < allowed) context.report({ node, messageId: "lowerCount", data });
        if (found <= allowed) return;
        for (const loop of loops) context.report({ node: loop.node, messageId: "loop", data: { ...data, where: loop.where } });
      },
    };
  },
});

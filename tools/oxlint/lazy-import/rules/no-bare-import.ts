// The lazy-import rule — an import() the library runs on its own fails lint,
// because one dropped connection then switches its feature off. lazyModule
// downloads it again until it arrives.

import { readFileSync } from "node:fs";
import path from "node:path";

import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import { repoRelativePath } from "../../shared/paths.ts";

type AnyNode = ESTree.Node;

interface ListedFile {
  readonly count: number;
  readonly reason: string;
}

const BASELINE_PATH = "tools/oxlint/lazy-import/baseline.json";

// SAFETY: baseline.json is committed beside this rule and maps a path to its count and reason.
const BASELINE = JSON.parse(readFileSync(path.join(import.meta.dirname, "..", "baseline.json"), "utf8")) as Readonly<Record<string, ListedFile>>;

function isLoadedByLazyModule(node: AnyNode): boolean {
  let child: AnyNode = node;
  for (let parent = node.parent; parent; parent = parent.parent) {
    const isLoader = parent.type === "CallExpression" && parent.callee !== child
      && parent.callee.type === "Identifier" && parent.callee.name === "lazyModule";
    if (isLoader) return true;
    child = parent;
  }
  return false;
}

/** Requires that an import() is written inside a lazyModule call, beyond the uses listed in baseline.json. */
export const noBareImportRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require lazyModule around a dynamic import, so a failed download is tried again.",
    },
    messages: {
      bareImport:
        "Nothing downloads this code again after a dropped connection, so its feature stays off until the page reloads. Write the import() inside lazyModule(() => import(…), '…') from @munari/core, and ask for it with keepLoading while the feature is needed. {{list}} allows {{allowed}} in this file, and it has {{found}}.",
      lowerCount: "This file has {{found}}, and {{list}} still allows {{allowed}}. Lower its number to {{found}}, or delete its entry at 0.",
    },
  },
  createOnce(context) {
    let file = "";
    let bare: AnyNode[] = [];

    return {
      before() {
        file = repoRelativePath(context.filename);
        bare = [];
      },
      ImportExpression(node) {
        if (!isLoadedByLazyModule(node)) bare.push(node);
      },
      "Program:exit"(node) {
        const found = bare.length;
        const allowed = BASELINE[file]?.count ?? 0;
        const data = { found: String(found), allowed: String(allowed), list: BASELINE_PATH };
        if (found < allowed) context.report({ node, messageId: "lowerCount", data });
        if (found <= allowed) return;
        for (const use of bare) context.report({ node: use, messageId: "bareImport", data });
      },
    };
  },
});

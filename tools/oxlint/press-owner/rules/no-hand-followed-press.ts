// The press-owner rule — a demo that listens for a release itself fails lint,
// because the browser may never send one. followPress hears every way a press ends.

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

const BASELINE_PATH = "tools/oxlint/press-owner/baseline.json";

// SAFETY: baseline.json is committed beside this rule and maps a path to its count and reason.
const BASELINE = JSON.parse(readFileSync(path.join(import.meta.dirname, "..", "baseline.json"), "utf8")) as Readonly<Record<string, ListedFile>>;

const RELEASE_EVENTS = new Set(["pointerup", "mouseup"]);
const RELEASE_PROPS = new Set(["onPointerUp", "onPointerUpCapture", "onMouseUp", "onMouseUpCapture"]);
const MOVE_EVENTS = new Set(["pointermove", "mousemove"]);
const MOVE_PROPS = new Set(["onPointerMove", "onPointerMoveCapture", "onMouseMove", "onMouseMoveCapture"]);
const CAPTURE_PROPS = new Set(["onLostPointerCapture", "onLostPointerCaptureCapture"]);

/** Requires that a press is followed with followPress, beyond the uses listed in baseline.json. */
export const noHandFollowedPressRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require followPress instead of a hand-written wait for a press to end.",
    },
    messages: {
      followedByHand:
        "The browser may never send this release: the context menu, another tab or another window can take it, and the drag then goes on. Follow the press with followPress from @petepetrash/munari. {{list}} allows {{allowed}} in this file, and it has {{found}}.",
      lowerCount: "This file has {{found}}, and {{list}} still allows {{allowed}}. Lower its number to {{found}}, or delete its entry at 0.",
    },
  },
  createOnce(context) {
    let file = "";
    let releases: AnyNode[] = [];
    let captures: AnyNode[] = [];
    let handlesMoves = false;

    const sortProp = (name: string, node: AnyNode) => {
      if (RELEASE_PROPS.has(name)) releases.push(node);
      if (CAPTURE_PROPS.has(name)) captures.push(node);
      if (MOVE_PROPS.has(name)) handlesMoves = true;
    };

    return {
      before() {
        file = repoRelativePath(context.filename);
        releases = [];
        captures = [];
        handlesMoves = false;
      },
      CallExpression(node) {
        const { callee } = node;
        const name = callee.type === "Identifier" ? callee.name : callee.type === "MemberExpression" && callee.property.type === "Identifier" ? callee.property.name : "";
        if (name === "setPointerCapture") captures.push(node);
        const [type] = node.arguments;
        if (name !== "addEventListener" || type?.type !== "Literal" || typeof type.value !== "string") return;
        if (RELEASE_EVENTS.has(type.value)) releases.push(node);
        if (type.value === "lostpointercapture") captures.push(node);
        if (MOVE_EVENTS.has(type.value)) handlesMoves = true;
      },
      JSXAttribute(node) {
        if (node.name.type === "JSXIdentifier") sortProp(node.name.name, node);
      },
      ObjectExpression(node) {
        for (const property of node.properties) {
          if (property.type === "Property" && property.key.type === "Identifier") sortProp(property.key.name, property);
        }
      },
      "Program:exit"(node) {
        // A capture alone is no drag. Beside a move handler, it is one that waits for its own end.
        const found = handlesMoves ? [...releases, ...captures] : releases;
        const allowed = BASELINE[file]?.count ?? 0;
        const data = { found: String(found.length), allowed: String(allowed), list: BASELINE_PATH };
        if (found.length < allowed) context.report({ node, messageId: "lowerCount", data });
        if (found.length <= allowed) return;
        for (const use of found) context.report({ node: use, messageId: "followedByHand", data });
      },
    };
  },
});

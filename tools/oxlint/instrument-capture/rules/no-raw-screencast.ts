import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

import { defineRule } from "@oxlint/plugins";

const VERIFIED_RECORDER = "the verified recorder itself";
const NOT_YET_MOVED = "not yet moved to recordPageFrames.mjs";

/** Repo-relative files that may call `Page.startScreencast` directly, each with its reason. */
export const RAW_SCREENCAST_ALLOWED: ReadonlyMap<string, string> = new Map([
  ["instruments/screencastRecording.ts", VERIFIED_RECORDER],
  ["instruments/screencastRecordingCheck.mjs", VERIFIED_RECORDER],
  ["instruments/genie-drain/film-window.mjs", "samples everyNthFrame with its own capture options"],
  ["instruments/light-opening/run.mjs", "records a loading page, where the clock strip cannot be trusted yet"],
  ["instruments/genie-drain/no-duplicate-drag.mjs", "caps maxWidth and maxHeight"],
  ["instruments/postcard-paper/run.mjs", NOT_YET_MOVED],
  ["instruments/genie-drain/shadow-travels.mjs", NOT_YET_MOVED],
  ["instruments/api-all-demos/postcard-continuity.mjs", NOT_YET_MOVED],
  ["instruments/api-contracts/preparation.mjs", NOT_YET_MOVED],
  ["instruments/api-all-demos/postcard-scroll.mjs", NOT_YET_MOVED],
]);

// npm run lint runs oxlint from the repo root. Both paths are resolved, because
// macOS reports a temporary file under /var and the working directory under /private/var.
function repoRelativePath(filename: string): string {
  if (!path.isAbsolute(filename)) return filename.replaceAll("\\", "/");
  const real = existsSync(filename) ? realpathSync(filename) : filename;
  return path.relative(realpathSync(process.cwd()), real).replaceAll("\\", "/");
}

function namesScreencastStart(argument: unknown): boolean {
  if (typeof argument !== "object" || argument === null || !("type" in argument)) return false;
  if (argument.type === "Literal") return "value" in argument && argument.value === "Page.startScreencast";
  if (argument.type !== "TemplateLiteral" || !("quasis" in argument) || !Array.isArray(argument.quasis)) return false;
  const [only] = argument.quasis;
  return argument.quasis.length === 1 && only?.value?.cooked === "Page.startScreencast";
}

/** Reject a call that starts a raw CDP screencast outside the verified recorders and the listed exceptions. */
export const noRawScreencastRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Reject a Page.startScreencast call outside the allowlist, because a raw screencast does not prove every page frame was recorded.",
    },
    messages: {
      rawScreencast:
        "A raw screencast does not prove every page frame was recorded and times images by screencast timestamps. Record through instruments/recordPageFrames.mjs or handoff-fidelity/recorders.mjs instead.",
    },
  },
  createOnce(context) {
    return {
      CallExpression(node) {
        const callsSend = node.callee.type === "MemberExpression" && node.callee.property.type === "Identifier" && node.callee.property.name === "send";
        if (!callsSend || !namesScreencastStart(node.arguments[0])) return;
        if (RAW_SCREENCAST_ALLOWED.has(repoRelativePath(context.filename))) return;
        context.report({ node, messageId: "rawScreencast" });
      },
    };
  },
});

// The gpu-retire rule — rejects direct `.destroy()` calls in `/gpu` outside
// `gpuRetire.ts` (and `device.destroy()` in `webgpu.ts`), so no buffer or
// texture can be destroyed while an open frame still encodes or submits it.

import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import { repoRelativePath } from "../../shared/paths.ts";

const RETIRE_FILE = "packages/react/src/gpu/gpuRetire.ts";
const TEST_DOUBLE_FILE = "packages/react/src/gpu/gpuTestDoubles.ts";
const DEVICE_OWNER_FILE = "packages/react/src/gpu/webgpu.ts";

function isDestroyMember(callee: ESTree.Expression | ESTree.Super): ESTree.MemberExpression | null {
  const unwrapped = callee.type === "ChainExpression" ? callee.expression : callee;
  if (unwrapped.type !== "MemberExpression" || unwrapped.computed) return null;
  if (unwrapped.property.type !== "Identifier" || unwrapped.property.name !== "destroy") return null;
  return unwrapped;
}

export const noDirectGpuDestroyRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require retireGpuResource(device, resource) instead of direct .destroy() in packages/react/src/gpu/.",
    },
    messages: {
      directDestroy:
        "Direct .destroy() can free a buffer or texture while an open frame still references it. Call retireGpuResource(device, resource) from ./gpuRetire instead.",
    },
  },
  createOnce(context) {
    let file = "";

    return {
      before() {
        file = repoRelativePath(context.filename);
      },
      CallExpression(node) {
        if (file === RETIRE_FILE || file === TEST_DOUBLE_FILE) return;
        if (node.arguments.length !== 0) return;
        const member = isDestroyMember(node.callee);
        if (!member) return;
        if (file === DEVICE_OWNER_FILE && member.object.type === "Identifier" && member.object.name === "device") {
          return;
        }
        context.report({ node, messageId: "directDestroy" });
      },
    };
  },
});

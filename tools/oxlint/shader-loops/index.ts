import { eslintCompatPlugin } from "@oxlint/plugins";

import { noFragmentLoopRule } from "./rules/no-fragment-loop.ts";

/** Oxlint rules for the shaders that draw cards. */
const shaderLoopsPlugin = eslintCompatPlugin({
  meta: { name: "shader-loops" },
  rules: {
    "no-fragment-loop": noFragmentLoopRule,
  },
});

export default shaderLoopsPlugin;

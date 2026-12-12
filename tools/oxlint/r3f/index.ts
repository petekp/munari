import { eslintCompatPlugin } from "@oxlint/plugins";

import { noGlobalInvalidateRule } from "./rules/no-global-invalidate.ts";
import { requireFrameStepRule } from "./rules/require-frame-step.ts";

/** Oxlint rules for how Munari code calls into @react-three/fiber. */
const r3fPlugin = eslintCompatPlugin({
  meta: { name: "r3f" },
  rules: {
    "no-global-invalidate": noGlobalInvalidateRule,
    "require-frame-step": requireFrameStepRule,
  },
});

export default r3fPlugin;

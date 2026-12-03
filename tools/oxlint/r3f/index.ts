import { eslintCompatPlugin } from "@oxlint/plugins";

import { noGlobalInvalidateRule } from "./rules/no-global-invalidate.ts";
import { requireDeltaCapRule } from "./rules/require-delta-cap.ts";

/** Oxlint rules for how Munari code calls into @react-three/fiber. */
const r3fPlugin = eslintCompatPlugin({
  meta: { name: "r3f" },
  rules: {
    "no-global-invalidate": noGlobalInvalidateRule,
    "require-delta-cap": requireDeltaCapRule,
  },
});

export default r3fPlugin;

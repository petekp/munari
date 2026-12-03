import { eslintCompatPlugin } from "@oxlint/plugins";

import { noGlobalInvalidateRule } from "./rules/no-global-invalidate.ts";

/** Oxlint rules for how code under packages/ calls into @react-three/fiber. */
const r3fPlugin = eslintCompatPlugin({
  meta: { name: "r3f" },
  rules: {
    "no-global-invalidate": noGlobalInvalidateRule,
  },
});

export default r3fPlugin;

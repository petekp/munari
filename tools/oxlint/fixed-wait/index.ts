import { eslintCompatPlugin } from "@oxlint/plugins";

import { noNewFixedWaitRule } from "./rules/no-new-fixed-wait.ts";

/** Oxlint rules for how the browser checks wait. */
const fixedWaitPlugin = eslintCompatPlugin({
  meta: { name: "fixed-wait" },
  rules: {
    "no-new-fixed-wait": noNewFixedWaitRule,
  },
});

export default fixedWaitPlugin;

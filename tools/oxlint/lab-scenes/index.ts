import { eslintCompatPlugin } from "@oxlint/plugins";

import { noWindowSizeRule } from "./rules/no-window-size.ts";

/** Oxlint rules for how Munari lab scenes and registry behaviors measure their space. */
const labScenesPlugin = eslintCompatPlugin({
  meta: { name: "lab-scenes" },
  rules: {
    "no-window-size": noWindowSizeRule,
  },
});

export default labScenesPlugin;

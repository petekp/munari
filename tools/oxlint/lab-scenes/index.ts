import { eslintCompatPlugin } from "@oxlint/plugins";

import { noR3fSizeOffsetRule } from "./rules/no-r3f-size-offset.ts";
import { noWindowSizeRule } from "./rules/no-window-size.ts";

/** Oxlint rules for how Munari lab scenes and registry behaviors measure their space. */
const labScenesPlugin = eslintCompatPlugin({
  meta: { name: "lab-scenes" },
  rules: {
    "no-r3f-size-offset": noR3fSizeOffsetRule,
    "no-window-size": noWindowSizeRule,
  },
});

export default labScenesPlugin;

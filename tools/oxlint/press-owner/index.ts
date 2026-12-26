import { eslintCompatPlugin } from "@oxlint/plugins";

import { noHandFollowedPressRule } from "./rules/no-hand-followed-press.ts";

/** Oxlint rules for who follows a press. */
const pressOwnerPlugin = eslintCompatPlugin({
  meta: { name: "press-owner" },
  rules: {
    "no-hand-followed-press": noHandFollowedPressRule,
  },
});

export default pressOwnerPlugin;

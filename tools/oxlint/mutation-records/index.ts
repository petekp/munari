import { eslintCompatPlugin } from "@oxlint/plugins";

import { requireAttributeOldValueRule } from "./rules/require-attribute-old-value.ts";

/** Oxlint rules for how Munari code reads MutationObserver records. */
const mutationRecordsPlugin = eslintCompatPlugin({
  meta: { name: "mutation-records" },
  rules: {
    "require-attribute-old-value": requireAttributeOldValueRule,
  },
});

export default mutationRecordsPlugin;

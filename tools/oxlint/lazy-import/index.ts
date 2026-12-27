import { eslintCompatPlugin } from "@oxlint/plugins";

import { noBareImportRule } from "./rules/no-bare-import.ts";

/** Oxlint rules for code the library downloads on demand. */
const lazyImportPlugin = eslintCompatPlugin({
  meta: { name: "lazy-import" },
  rules: {
    "no-bare-import": noBareImportRule,
  },
});

export default lazyImportPlugin;

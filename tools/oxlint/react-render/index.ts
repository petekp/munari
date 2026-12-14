import { eslintCompatPlugin } from "@oxlint/plugins";

import { noRefWriteRule } from "./rules/no-ref-write.ts";

/** Oxlint rules for what a React component or hook may do while it renders. */
const reactRenderPlugin = eslintCompatPlugin({
  meta: { name: "react-render" },
  rules: {
    "no-ref-write": noRefWriteRule,
  },
});

export default reactRenderPlugin;

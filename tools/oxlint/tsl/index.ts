import { eslintCompatPlugin } from "@oxlint/plugins";

import { namedUniformArrayRule } from "./rules/named-uniform-array.ts";

/** Oxlint rules for how Munari code builds three's TSL nodes. */
const tslPlugin = eslintCompatPlugin({
  meta: { name: "tsl" },
  rules: {
    "named-uniform-array": namedUniformArrayRule,
  },
});

export default tslPlugin;

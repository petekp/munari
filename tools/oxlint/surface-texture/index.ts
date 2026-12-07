import { eslintCompatPlugin } from "@oxlint/plugins";

import { noStoreReadRule } from "./rules/no-store-read.ts";

/** Oxlint rules for how Munari code reads a Surface's capture texture. */
const surfaceTexturePlugin = eslintCompatPlugin({
  meta: { name: "surface-texture" },
  rules: {
    "no-store-read": noStoreReadRule,
  },
});

export default surfaceTexturePlugin;

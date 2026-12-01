import { eslintCompatPlugin } from "@oxlint/plugins";

import { noClippedScreenshotBeyondViewportRule } from "./rules/no-clipped-screenshot-beyond-viewport.ts";

/** Oxlint rules for the browser instruments under instruments/. */
const instrumentCapturePlugin = eslintCompatPlugin({
  meta: { name: "instrument-capture" },
  rules: {
    "no-clipped-screenshot-beyond-viewport": noClippedScreenshotBeyondViewportRule,
  },
});

export default instrumentCapturePlugin;

import { eslintCompatPlugin } from "@oxlint/plugins";

import { noClippedScreenshotBeyondViewportRule } from "./rules/no-clipped-screenshot-beyond-viewport.ts";
import { noFloatingBrowserPromiseRule } from "./rules/no-floating-browser-promise.ts";
import { noHeldBrowserPromiseAcrossAwaitRule } from "./rules/no-held-browser-promise-across-await.ts";

/** Oxlint rules for the browser instruments under instruments/. */
const instrumentCapturePlugin = eslintCompatPlugin({
  meta: { name: "instrument-capture" },
  rules: {
    "no-clipped-screenshot-beyond-viewport": noClippedScreenshotBeyondViewportRule,
    "no-floating-browser-promise": noFloatingBrowserPromiseRule,
    "no-held-browser-promise-across-await": noHeldBrowserPromiseAcrossAwaitRule,
  },
});

export default instrumentCapturePlugin;

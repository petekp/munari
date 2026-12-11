import { eslintCompatPlugin } from "@oxlint/plugins";

import { noClippedScreenshotBeyondViewportRule } from "./rules/no-clipped-screenshot-beyond-viewport.ts";
import { noFloatingBrowserPromiseRule } from "./rules/no-floating-browser-promise.ts";
import { noFrameCountCaptureRule } from "./rules/no-frame-count-capture.ts";
import { noHeldBrowserPromiseAcrossAwaitRule } from "./rules/no-held-browser-promise-across-await.ts";
import { noRawScreencastRule } from "./rules/no-raw-screencast.ts";

/** Oxlint rules for the browser instruments under instruments/. */
const instrumentCapturePlugin = eslintCompatPlugin({
  meta: { name: "instrument-capture" },
  rules: {
    "no-clipped-screenshot-beyond-viewport": noClippedScreenshotBeyondViewportRule,
    "no-floating-browser-promise": noFloatingBrowserPromiseRule,
    "no-frame-count-capture": noFrameCountCaptureRule,
    "no-held-browser-promise-across-await": noHeldBrowserPromiseAcrossAwaitRule,
    "no-raw-screencast": noRawScreencastRule,
  },
});

export default instrumentCapturePlugin;

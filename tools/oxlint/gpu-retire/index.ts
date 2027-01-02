import { eslintCompatPlugin } from "@oxlint/plugins";

import { noDirectGpuDestroyRule } from "./rules/no-direct-gpu-destroy.ts";

/** Oxlint rules keeping WebGPU resource destruction behind the frame retirement queue. */
const gpuRetirePlugin = eslintCompatPlugin({
  meta: { name: "gpu-retire" },
  rules: {
    "no-direct-gpu-destroy": noDirectGpuDestroyRule,
  },
});

export default gpuRetirePlugin;

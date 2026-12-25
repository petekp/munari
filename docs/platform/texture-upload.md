# The platform, as measured: `texElementImage2D`

`texElementImage2D` uploaded an element straight into a WebGL texture. Chrome 158 removed it. Munari draws into a parked 2D canvas instead. It is part of [the platform measurements](../platform.md).

| # | What the platform does | How it was measured |
|---|------|---------|
| <a id="item-14"></a>14 | **The element had to be an immediate child of the canvas whose WebGL context uploaded it.** Every source would then sit in the one visible renderer canvas. The upload was no faster than the 2D canvas path: both took 0.1–0.2 ms of main thread at the median, from 640 × 480 to 2048 × 1536. | 2026-09-02, Chrome 151 |
| <a id="item-15"></a>15 | **It rasterized at the canvas's backing size divided by its CSS size.** All children shared that one density, so a Surface could not choose its own. | The same |
| <a id="item-16"></a>16 | It uploaded straight alpha unless `UNPACK_PREMULTIPLY_ALPHA_WEBGL` was set. | The same |

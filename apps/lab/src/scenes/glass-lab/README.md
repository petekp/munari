# Glass lab

Open `?scene=glass-lab` to drag a glass capsule across a live world clock. Hold a letter at the rim, then scroll underneath it. Switch to Reading to check smaller type or Grid to follow a straight line through the curve.

Liquid has a clear center and a narrow bend. Optical enlarges the type. Satin softens it. Adjust glass keeps a separate set of values for each profile until you reload. Its Reset button restores only that profile.

| Control | Action |
| --- | --- |
| 1, 2, 3 | Switch profiles in place |
| Arrow keys with the capsule focused | Move the glass. Hold Shift for larger steps |
| Escape during a drag | Return to the starting position |
| Double-click the glass | Recenter it without scrolling |
| R | Recenter the glass and reset the current specimen’s scroll position |
| L | Cycle through dark, light and blue backgrounds |
| T | Toggle adjustments |
| H | Hide or show the tools |
| Play | Scroll the specimen. Use the speed control on wider screens to slow it down or speed it up |

[Specimens](GlassLabSpecimens.tsx) supplies the HTML in the first canvas pass. [The material](glassLabMaterial.ts) samples that pass in linear light and bends the image along the curved edge. It can refract what the canvas drew behind it, including the clock hands. HTML outside the canvas is unavailable to the shader.

[Motion](glassLabMotion.ts) places the glass and the pointer target from one pose. The page owns the drag and native scrolling. Reduced motion keeps direct manipulation and skips the extra movement on release. Without WebGPU or capture support, the specimens stay readable on the page.

To measure a drag and reversal, build the lab with `npm run build -w @munari/lab` from the repository root. Then run `node instruments/glass-lab/run.mjs`. The [probe](../../../../../instruments/glass-lab/run.mjs) describes what the timers cover.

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

## Compare with iOS

Open the iOS tab or `?scene=glass-lab&compare=ios`. It shows matched stills from an iPhone 17 simulator running iOS 27.2 and from Chrome running Munari on WebGPU. Adjustments in the live lab leave these captures unchanged.

| Example | Native SwiftUI material | Munari profile |
| --- | --- | --- |
| Capsule over type | Clear | Liquid |
| Add button over a grid | Clear, interactive at rest | Liquid |
| Toolbar over a wave | Regular | Satin |

Click or tap the image, or press Space to switch renderers. Use 1–3 to change examples, Z to zoom and drag, and B to see the shared backdrop. Press Escape to return to the live specimen.

Difference (D) shows the absolute difference in each sRGB channel before the browser scales the image. Matching pixels appear black. The captures compare appearance at rest. They cannot establish how a physical iPhone responds during a gesture.

Use the [capture tool](../../../../../instruments/glass-lab/ios/README.md) when changing the material or profiles. The toolbar uses the [Pacific photograph from Quick Settings](../quick-settings/README.md#wallpaper-sources).

## How the live lab draws

[Specimens](GlassLabSpecimens.tsx) supplies the HTML in the first canvas pass. [The material](glassLabMaterial.ts) samples that pass in linear light and bends the image along the curved edge. It can refract what the canvas drew behind it, including the clock hands. HTML outside the canvas is unavailable to the shader.

[Motion](glassLabMotion.ts) places the glass and the pointer target from one pose. The page owns the drag and native scrolling. Reduced motion keeps direct manipulation and skips the extra movement on release. Without WebGPU or capture support, the specimens stay readable on the page.

To measure a drag and reversal, build the lab with `npm run build -w @munari/lab` from the repository root. Then run `node instruments/glass-lab/run.mjs`. The [probe](../../../../../instruments/glass-lab/run.mjs) describes what the timers cover.

## Optical controls

The bend follows a circular profile measured on diagonal waves. Its width and displacement grow with radius until they reach independent limits. Edge width and Thickness scale those dimensions after the limits, so the sliders keep working on large shapes. Magnification adjusts the face separately.

Frost controls the spread of transmitted light. Diffusion mixes refracted detail with a soft image anchored to the backdrop. Satin uses both to limit how much detail moves under the glass. Fill light adjusts the opposing highlight. Light spread changes the angular reach of both highlights. The clear and frosted profiles share the same path. The [calibration plates](../../../../../instruments/glass-lab/ios/README.md#assess-a-material-change) separate refraction from scattering and tint.

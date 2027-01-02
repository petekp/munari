# Glass lab

## Live controls

Open `?scene=glass-controls` to try the segmented control, switch and slider. The [study page](GlassControls.tsx) mounts one [GlassControl](GlassControl.tsx) at a time. The lab routes are unlisted. They leave the landing page and its demo lineup unchanged.

The [working example](GlassControls.tsx) imports `GlassControl` from this folder. To open on Week, pass `kind="segments"`, `labels={['Day', 'Week', 'Month']}` and `start={0.5}`.

The control owns its value. A switch starts at 0 or 1. A slider starts between 0 and 1. The three segment positions are 0, 0.5 and 1. Mount a fresh instance when changing kind or initial value. Supply three accessible names with `labels` when using three custom `symbols`. Give each canvas a unique identity. The component generates one unless you supply `canvasId`.

- [GlassControlPasses](GlassControlPasses.tsx) renders the rail and the lens on one WebGPU canvas. Both call `ctx.sample` with the same reader. A pointer or keyboard event requests the next frame. Active motion keeps drawing until it settles.
- [Motion](glassControlMotion.ts) carries the shape into the next contact. Try grabbing the lens during a slide or press Escape mid-drag. A canceled tap away from the lens leaves the selected destination intact.
- [Press response](glassControlPress.ts) preserves the input clock and takes the first animation timestamp into account once for a pending lift. The app owns the spring profiles. Keep the latest pose available at draw time.
- [Control material](glassControlMaterial.ts) uses the [capsule shader](glassLabMaterial.ts). During transfer it composites overlapping coverage masks. They follow the same reveal for text and shapes. The cutout reached full strength near a quarter reveal in the Simulator layer observations. Average the overlap across consecutive draws so a brief change survives frame sampling. Apply dimming only during foreground transfer.

The control is a lab study with a dark backdrop and fixed internal drawing dimensions. The switch and slider accept pointer drags. The segmented control also travels when tapping another segment. Use arrow keys to adjust a focused control and Space to toggle the switch. The study requires WebGPU. The package does not expose an iOS control API.

## Showcase handoff

Keep the study controls separate from the landing page’s final composition. Use the live component to exercise the gesture and replace the surrounding presentation to suit the page. Keep the canvas identity stable through a press. A new mount loses the in-flight gesture.

[Build both offline comparisons](../../../../../instruments/glass-lab/motion/README.md) to inspect the reference frames. The recordings and comparison UI stay out of the site bundle. Use the current coverage transfer as the starting point. The **Frame clock** experiment lowered mean brightness error on the original first presses and raised it on later ones. Avoid special treatment based on launch order.

## Draggable capsule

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

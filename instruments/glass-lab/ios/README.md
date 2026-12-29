# Capture the iOS comparisons

This local tool renders the fixtures from the [Glass lab](../../../apps/lab/src/scenes/glass-lab/README.md#compare-with-ios) in SwiftUI and in Chrome. It needs Apple silicon, Xcode with the matching iOS runtime, and Chrome with HTML-in-canvas and WebGPU. The [specimens](../../../apps/lab/src/scenes/glass-lab/ios/specimens.json) set the device, scale, crop, shapes and presets.

Choose a dedicated, booted iPhone 17 simulator running iOS 27.2 with Reduce Transparency off. The tool installs a temporary app there, brings it to the foreground and captures the simulator display. It uninstalls its own app afterward.

Run from the repository root after installing dependencies.

```sh
xcrun simctl list devices booted
node instruments/glass-lab/ios/capture.mjs "$SIMULATOR_UDID"
```

Set `SIMULATOR_UDID` to the UUID of that simulator. The output folder is under `instruments/glass-lab/ios/out/`. Review its `crops` directory before replacing the matching PNGs under `apps/lab/src/scenes/glass-lab/ios/`. Only these crops belong in the lab. Discard the temporary build and uncropped screenshots after inspection.

## What changes between captures

[The inputs](specimens.mjs) use the lab’s Archivo typeface, a line grid, the Pacific photo from Quick Settings, and simple hand-drawn symbols. Both renderers receive the same background and transparent foreground. [SwiftUI](Native.swift) draws the system glass with `glassEffect`. [Munari](Overlay.jsx) uses the live lab’s material, geometry and default profile settings. The images compare the glass under shared symbols, not the platform’s stock symbols or hit targets.

The tool captures each full viewport with neither layer, symbols alone, material alone, then both layers. The native app reports its active scene before capture. Consecutive identical simulator screenshots establish a still frame within one launch. Native pixels can vary slightly between launches.

[The verifier](Verify.swift) decodes to sRGB and checks each crop at capture resolution. It rejects a different backdrop, different foreground controls, or a missing material. It does not grade optical fidelity. The viewer calculates absolute channel differences from the captured pair without tinting, blending or sharpening either image.

If the input check fails, inspect the uncropped images for a status overlay, a moved frame, a missing font, or a different color profile. Do not update the references from a failed run.

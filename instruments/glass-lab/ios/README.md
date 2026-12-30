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

## Assess a material change

Use the same reference for both versions. The live lab and the comparison draw with the same shader and profile values. A capture passes no information about which background is present to the material.

Run the capture command with a plate name after the simulator UUID to use diagnostic inputs instead of the gallery. Each plate contains clear and frosted shapes of different sizes. There are no symbols over the material.

| Plate | What it isolates |
| --- | --- |
| `phase` | Displacement along a straight edge. A diagonal sinusoid turns vertical displacement into a phase shift. |
| `steps` | Spread and contrast across hard boundaries. |
| `tones` | Tone response and variation with glass thickness. |
| `discs` | The curved edge of round controls over a ramp. |
| `frequency` | Contrast retained at four stripe spacings. |
| `lighting` | Rim highlights and shadows on uniform gray backgrounds. |
| `exterior` | How far bright and dark bars outside the boundary affect the glass. |
| `validation` | Other sizes, positions, type, a photo and asymmetric rules. |
| `novel` | Timetable type, angled stripes and a shoreline. Stripes extend into adjacent rows. |
| `transfer` | Individually clipped backgrounds with different combinations of sizes, patterns, type and crops. |

[phase.py](phase.py) estimates effective shoulder width and ray travel from the native and web wave images. It follows the phase from the center toward the top rim and omits the outer highlight. These are parameters of an approximate model, not claims about Apple's implementation.

With the original material, capture the gallery and diagnostic plates. Record the printed output paths. With the revised material, replay each saved directory. This step reuses the full input images and iOS frames, requires no running simulator, and writes a new directory. The Python analysis tools use NumPy, Pillow and SciPy.

```sh
node instruments/glass-lab/ios/capture.mjs --replay "$BEFORE"
python3 instruments/glass-lab/ios/compare.py "$BEFORE/specimens.json" "$BEFORE/crops" "$AFTER/crops"
python3 instruments/glass-lab/ios/phase.py "$PHASE_DIRECTORY"
```

Set `AFTER` to the directory the replay printed. `PHASE_DIRECTORY` must contain a phase capture. All listed plates have been inspected. To test generalization, reserve a new plate and freeze the candidate before inspecting it. Keep prior plates for regression checks.

[compare.py](compare.py) checks matching backgrounds and identical native references. For each shape it reports mean absolute sRGB channel differences on a 0–255 scale. In order, the first four values cover the nominal interior, the inner 80% of the radius, the remaining inner rim, and the visible portion of a quarter-radius band just outside. The last value compares gradient magnitudes inside the shape. Shared foreground pixels dilute the gallery error. The blur control gives the earlier renderer its lowest interior error across several Gaussian widths. Inspect the captures too. A lower average can hide a missing fine line.

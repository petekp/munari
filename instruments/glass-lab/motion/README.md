# Glass motion comparisons

Run this from the repository root after installing the workspace dependencies.

```sh
node instruments/glass-lab/motion/build.mjs
```

Open the HTML files in `.scratch/glass-players/`. They run offline. The recorded comparisons need no GPU. **Try live** needs WebGPU and a supported capture engine.

- **Reentry.html** shows interrupted motion and the foreground transfer. Choose **Just before**, then press the right arrow to deliver the next press at the same timestamp. Space switches versions. F opens the iOS foreground comparison. V compares the two web versions. **Try live** loads the [current lab component](../../../apps/lab/src/scenes/glass-lab/GlassControl.tsx).
- **FirstContact.html** holds the web frames fixed while R swaps the original iOS launch with a repeat from a fresh session. Space switches renderers. V toggles the web material. Pick a different browser schedule to see how sampling and submission times affect a brief change.

## What the recordings establish

The gzip files contain lossless WebP control crops, frame indices, clocks and measurements. The builder embeds them in the local players. They are fixed reference data. Changing the lab’s live code does not rerender them.

The interruption clips use synthetic inputs and two consecutive draws at the same time. They test the exact handoff. The later foreground clips compare iPhone 17 Simulator recordings on iOS 27.2 with a web replay on a 60 Hz schedule. The chart follows changes in the brightest 1% of a central 56 × 16 point patch. Error averages absolute brightness differences across the first 200 ms of each press. No per-contact time shift is applied.

The earlier first contacts were slow to show a change on iOS. On new launches the same web frames scored differently. A profile showed selection updates and layout work in native event dispatch. It cannot attribute that delay to any single UIKit initializer. The measured browser schedules begin with a ready page and end at GPU submission. Neither source establishes physical display timing.

## Record the native order test

The [Simulator app](ios/App/Scene.swift) logs window delivery, dispatch, layer observations and frame markers. The [gesture tests](ios/Tests/Gesture.swift) vary the first control touched and then repeat a selection. They use the same positions and controls within the app. These captures are independent of the bundled player data.

Use a dedicated booted iPhone 17 Simulator with iOS 27.2, Xcode, XcodeGen and a Python environment containing PyAV, NumPy and Pillow. The script installs the local test app and drives the Simulator. Pass its UDID and a sequence number from 1 to 5. Run one sequence at a time.

```sh
bash instruments/glass-lab/motion/ios/record.sh "$SIMULATOR_UDID" 1
```

Each run writes the video, raw observations and decoded images to a new folder under `ios/out/`. The [decoder](ios/decode.py) refuses missing updates and excessive clock residuals. Treat a run without `cases.json` as incomplete. The layer lookup uses an implementation name observed on this build. Check the logged widths before using that observation on another OS version.

For a live check, build the lab and run `node instruments/glass-lab/run.mjs`. The probe checks both capture engines and reports the first observed scene readiness, page task time and GPU pass times. Main-thread task time includes unrelated page work. Overlapping render passes can count twice. The probe does not time the display.

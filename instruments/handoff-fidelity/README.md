# Handoff fidelity

`npm run gate:handoff-fidelity` fails when a handoff between the page and the scene changes a pixel the user sees. It records every page frame, then compares the last frame before each change with the next 6, over the Surface's box and its shadow.

`cases.mjs` lists what it drives: a form in many layouts on both entries and both capture engines, at device scale 1 and 2, and the lab scenes through their own controls. [fidelity-tolerances.md](../../docs/decisions/fidelity-tolerances.md) gives the differences it accepts. `npm run probe:arc-reach` measures the one for rounded edges.

## Where to run it

Run the whole gate on the M2 before landing a change to handoffs. Only a hardware GPU gets a pixel verdict. On a software renderer, such as CI's, the gate checks only that each recording was made ([#112](../../docs/decisions/project.md#112)). CI records only the form, in four shards.

## Settings

- `HANDOFF_FIDELITY_ONLY=<regular expression>` runs matching cases, such as `'^fixture/root/whole native dpr1'`.
- `HANDOFF_FIDELITY_SHARD=<k>/<n>` runs every nth recording, starting at the kth.
- `HANDOFF_FIDELITY_OUT=<folder>` sets where `report.json` and the images of failing handoffs go.
- `HANDOFF_FIDELITY_CPU_THROTTLE=<rate>` slows the page, on macOS only. It makes work that lands a frame late do so every time.
- `HANDOFF_FIDELITY_PREVIOUS=<report.json>` names the report to compare with. The default is this checkout's baseline in the system temp folder, which each run without a fault updates. A handoff that passed there and fails now, or is missing, fails the run, and stays listed until it passes again. `/dev/null` compares with none.
- `STRICT_CAPABILITY=1` fails a native case when Chrome lacks HTML-in-canvas.

## Faults

`HANDOFF_FIDELITY_FAULT=<name>` plants a fault from `faults.mjs`, which says what each breaks and must fail. A fault run needs a hardware GPU, and `HANDOFF_FIDELITY_CLEAN=<report.json>` from a run of the same cases without the fault. Choose cases that pass clean, because a handoff that already fails proves nothing.

## Limits

- It judges pixels, not focus, selection ownership or input.
- CSS animations, video and the compositor keep running while the page's clock is held.
- A scene that hands off only on load, or only during a drag, is not covered.
- Genie is recorded with its figures and pulse stilled.

# Lab interactions

`npm run gate:lab-interactions` uses the public lab routes with a real pointer, touch and keyboard. `parts.mjs` lists the cases. `other scenes` is one case for Workspace, Glass, Optics, Explode, Logo and Genie.

- `LAB_PART=flight` runs the Flight cases and `LAB_PART=rest` the others. CI runs each on its own machine.
- `npm run gate:fault -- lab-interactions <fault>` breaks one behavior (`sourcePatches.mjs`). It passes only when the case `faults.mjs` names catches it. CI runs five of the Flight faults and every tweak panel fault. `ci/localOnly.ts` lists the rest.

## Limits

- `gate:gpu-flight-handoff` checks Flight's liftoff, landing and crumple shadow.
- The Explode case shows that the camera moves, not that every layer is drawn.
- No case loses a pointer release outside the page, because headless Chrome always delivers it.

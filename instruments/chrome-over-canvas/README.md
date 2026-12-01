# chrome-over-canvas

`npm run gate:chrome-over-canvas` — page UI painted above a
`pointerMode="surfaces"` canvas must still receive clicks where it
overlaps Surface content.

The gate parks the refraction crossing at `t = 0.5`, which is the only
state where the scene holds a mesh, and clicks three headers in the lab's
tuning panel. `crossing` sits above the mesh and is the control: it must
open in every build, and a failure there means the probe is broken rather
than the kernel. Before `aperture` and `room`, the gate raycasts the rows
under the header's aim point and moves the panel so the header sits over
the middle of the mesh, then asserts the ray hits it. The overlap is the
fixture, so it does not depend on how tall the panel's sections draw.

The aim is the header's left end, 20px in, not its centre. At the gate's
1280x900 viewport the panel's own centre sits on the mesh's far edge,
where the raycast grazes and the fault does not reproduce.

What it caught: `CanvasPointerGate` decided a press belonged to the glass
from a raycast alone. A raycast answers in scene coordinates and knows
nothing about what the browser paints on top at the same point, so presses
on the panel were claimed, stopped in the document capture phase, and their
clicks swallowed by the 8px suppressor. Hover kept working the whole time,
because hover never consults the raycast — the buttons highlighted and
would not activate, which reads as a React state fault (2026-08-23).

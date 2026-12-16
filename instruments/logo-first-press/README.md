# logo-first-press

Checks that the logo's first press of 3D builds no letter material.
`npm run gate:logo-first-press`. CI does not run it.

Each load opens `?scene=logo&framed` at DPR 2 in headless Chrome, waits for
the letters' shader, rests for two seconds and presses 3D. It fails when:

- three runs any node build between the press and one second after the
  scene takes over, counted with V8's precise coverage of three's
  `buildNodeBuilder`. It also fails when that function cannot be found, so a
  renamed function cannot pass by counting nothing.
- the page builds other than one vertex and one fragment shader for the
  letters before the press. The letters' shaders are the ones that contain
  `letterRipples`, the name the letter material gives its ripple buffer.
- three runs any node build in the second after Extrude is turned on,
  after the press, or fewer than six more meshes write depth after it.
  Extrude makes the letters write depth.

It also prints, without judging them: the press-to-scene time, the longest
frame gap and the Long Animation Frames at the press, the same during load,
and the longest gap in the second before the press, which includes starting
coverage. Timings come from the machine's CPU and GPU. Coverage lengthens
them: at the commit before the fix, the press gap was 233-250 ms under the
gate and 150-167 ms without coverage.

`LOADS` (2) sets the number of fresh browsers.

Removing `<LogoPrewarm>` from `logoScene.tsx` failed it with 12 node builds
at the press. Removing the buffer's `setName` failed it with no letter
shader at load, and naming the buffer differently for each letter failed it
with 6 vertex and 6 fragment letter shaders (2026-12-08). Setting
`needsUpdate` with the depth flip again failed it with 12 node builds at
Extrude, and never writing depth failed it with 0 meshes added (2026-12-16).

It exists because the first press dropped one frame for 150-167 ms. A new
material instance builds again, and the six letters mount when the Surface
lifts, so that frame ran twelve node builds, two per letter (2026-12-08).
The letters' materials are now made at load and built by `Surface.Prewarm`. Turning
Extrude on stalled one frame for 103-119 ms, 49-67 ms of it blocking, while
the form switch set `needsUpdate` to make each letter write depth
(2026-12-16). Write flags are pipeline state, so it now flips `depthWrite`
alone.

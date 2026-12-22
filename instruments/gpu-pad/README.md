# gpu-pad

`npm run probe:gpu-pad` checks that a `/gpu` card on the default material,
a custom material or a finish draws its outline and CSS shadow from its
padded store, flat and bent (decisions.md #97), and that `fadeCssShadow`
drops the CSS shadow from a lifted card and keeps the outline (decisions.md
#103). It prices both against a card without them. Its method and limits
open `run.mjs`. Local only.

`npm run probe:gpu-pad-transitions` records every page frame while a
padded card switches to a custom material, grows its shadow at rest, and
changes its chrome while lifted with `fadeCssShadow`, on both engines. Every
page frame from before the change to the end must be recorded (a skipped one
refuses the recording, which is made again up to three times, then the probe
fails), and every frame after the change must match the picture before or
after it. `GPT_FAULT=drop-frame` drops one page frame to check that.
`GPT_STEPPER=3` runs the `/gpu` cases on `frameloop="manual"`, stepped
three times in each page frame (decisions.md #60). Its slide
cases check that a moving shadow never clips, on both bindings, and that a
live native card moves on every page frame, while the shadow grows, turns
back halfway, overshoots its last keyframe, and follows a custom property
an ancestor transitions. `GPT_FAULT=static-reach`, `shrink-hold`, `overshoot`
and `custom` each break one part of the reach, which must fail those cases.
Its method and limits open `transitions.mjs`, and
`transitionFaults.mjs` lists each `GPT_FAULT`. CI runs it in the
knobs-pad-input-regions job, then runs its `reverse-still` fault on snapDOM.

`npm run probe:chrome-measure-cost` prices `measureSurfaceChrome` on a card
at rest, during a box-shadow transition, an overshooting one, and a
custom-property transition on an ancestor, against a card without chrome.
It reports the time of a repeated call, of the first call on each new
transition, and of a call beside each page frame, as medians with 95%
bootstrap intervals, and checks that each outset covers its motion. It
first reports how long the reach that `measureSurfaceChrome` loads on
demand took to land. It needs a cross-origin isolated page for fine timers. It leaves out
pages with many animations and the Safari engine. Its method opens
`measureCost.mjs`. Local only.

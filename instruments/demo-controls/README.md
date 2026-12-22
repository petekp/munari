# demo-controls

Run `npm run gate:demo-controls` to check the main controls of each public
demo, listed in [controls.mjs](controls.mjs), on both capture
engines at 1280 x 800 and on a 390 x 844 touch phone. Each control must take
the pointer at its centre and across at least 24 px each way (WCAG 2.5.8),
found by moving a real pointer to the ends of a 24 px window around the centre,
and Tab must reach it. A demo in the catalogue with no entry fails.
`npm run gate:fault -- demo-controls small-grip`, `grip-23`, `handle-20`, `untabbable`
and `opening-never-lands` are its deliberate faults. Before locating controls,
it waits up to 30 s for each one to be shown and for a demo's opening to
finish, such as Review notes' pinned notes reaching the teapot.
[demo-controls.yml](../../.github/workflows/demo-controls.yml) runs it on four
runners, one per engine and size. It does not check that a key operates the
control.

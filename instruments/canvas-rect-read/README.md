# canvas-rect-read

What a scene pays to read its canvas's client rect once a frame, the read
`getCanvasViewport` makes, measured in Knobs, Genie, Gallery, Candidates,
Plume, Crystal and Marble Hand while the pointer moves. Run
`npm run probe:canvas-rect-read`; `RECT_READ_SCENES` picks scenes. It prints
the mean, 95% interval, p99 and maximum in µs and asserts nothing. On m2
(2026-12-12, Chrome 159) the read after the frame cost 1 to 8 µs per frame, with
the upper end of the 95% interval at 11 µs. Chrome coarsens
`performance.now` to 100 µs on a page that is not cross-origin isolated, so
single reads are 0 or 100 µs and only the means carry information.

# element-surface-cost

`npm run probe:element-surface-cost` prices an `ElementSurface` (decisions.md
#124) on the fixture page `gate:gpu` checks it on. It measures the time from
attaching the Surface to its first drawn frame over 10 loads at DPR 2. It also
measures the main-thread time an attached Surface adds per frame against the
same page with it detached, in alternating blocks, while the page is idle,
scrolls inside the canvas's window, and moves the element with an animation.
`ELEMENT_SURFACE_COST_ENGINE=snapdom` measures the snapDOM engine. It leaves
out GPU time and a page with more than one Surface. Local only.

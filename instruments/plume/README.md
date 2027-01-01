# Plume

`npm run gate:plume` checks Plume on the real route, then in a Chrome without HTML-in-canvas: typing, text layout, particles, colors, focus, undo, the panel and phones. Run it on a GPU machine such as the M2, where its limits were measured.

CI runs the shorter `npm run gate:plume-flow` on WebGPU and WebGL 2. It types a sentence, waits for every particle to go, and restores the text. Then it runs the swap check.

- `SLOWCPU=<n>` throttles the page, and `GL=swiftshader` draws in software, as CI does.
- `MUNARI_BACKEND=webgl2` checks the fallback.
- `PLUME_ARTIFACT_DIR` saves images, and `HEADED=1` shows Chrome.

The swap check holds every letter at the moment its particles replace it, and compares the two pictures at 3 pixels per CSS pixel, once with HTML-in-canvas and once with snapDOM. The letter-sheet check counts changes to the captured letters while the text is typed: a letter that was already captured must cause none.

The particle checks read the canvas's own pixels, so they do not see a page style that hides the canvas. Neither gate has a planted fault.

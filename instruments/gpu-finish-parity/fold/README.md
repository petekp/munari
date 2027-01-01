# Bent finish lighting

This probe checks that a folded or curled finish is lit like flat sheets turned to the same angles, on `/gpu` and on three.js. It also checks that `detail.angle` turns the grain. It needs a GPU and HTML-in-canvas.

```sh
npm run build
node instruments/gpu-finish-parity/fold/run.mjs packages/react/dist <output folder> [other dist]
```

The fold covers opaque polymer, layered paper, brushed aluminum under a softbox, glass, and a fold seen from behind. A face may differ by less than 1 level on average and by at most 3 at any channel. The two turned flat sheets must differ from each other by more than 4 on average in at least one patch; glass looks alike turned either way, so its sheet is compared with an unturned one. A three.js mesh matched to a page element is checked too, against flat sheets that the scene places. The cases with 12 × 8 cells read the cells beside the crease, so they fail if the crease is blended.

The curl bends a sheet of 12 cells through 120°. At seven points, a patch 3 px wide is compared with a flat sheet laid against the curl there, under three lamps. It fails when the two differ by 10 levels or more on average, as they do when a highlight is lit per triangle or as if the sheet were flat. It also fails when the light jumps by 3 levels or more between neighbouring pixel columns at a cell's edge, beyond the slope on either side. The flat sheets have no edges there, so a smooth difference from them and a smooth curl are the same thing. The flat sheet's light must change by more than 20 levels between points, so the highlight does cross them.

The curled glass has roughness 0.2, so very smooth glass is not compared. A finish widens its highlight where the surface turns within a pixel, which stops it from shimmering. That takes cobalt glass, roughness 0.03, from the floor of 0.0525 to about 0.071 on this curl, and leaves the flat sheet at the floor. Their highlights then differ in width on purpose. A highlight that narrow also changes too much within 3 px: with the widening off, three.js was 13.8 levels off in a patch, and at most 3 in the pixel column where the flat sheet touches the curl. The same cobalt curl drawn with four times the columns differed by at most 3.06 levels (m2, 2026-12-26).

The probe also checks that a three.js card is lit by its bend from the first frame that shows it. It bends a sheet twice through the same angles, over 30 drawn frames, and compares the two frame by frame along one line of the canvas. Some sheets bend after they settle, some bend as they mount, and some mount bent. `firstBends` in `fold.json` gives the number of frames that differed, the time until the light was right, and the difference in the last of them. It fails when any frame was lit as if the card were flat, or lost the card.

The grain check gives a flat sheet's relief an angle and compares its middle with the same sheet turned on the page by that angle. They must match within 0.5 of a level on average, and the angle must change the middle by more than 1.

With a second build as the last argument, it also compares the two builds. The flat image must be identical. The flat sheets turned to each angle must match within 1 level, and 0.001 on average. It does not compare the folded images. A failed check does not stop the run: `fold.json` lists every failure. It saves the second build's curl and the GPU pass times for both in `fold.json`. GPU pass times come from `passTimer.mjs`, which takes the active-interval union of each frame's render passes (leaving out idle gaps between passes, uploads, copies, CPU work, and presentation).

It reads patches inside each face, so it does not check the crease's own pixels or the outline.

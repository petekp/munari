# Sparkle on smooth finishes

This probe checks whether very smooth finishes blink or glint as a card tilts, on `/gpu` and on three.js. It covers the presets whose body or coat is smoother than roughness 0.1, because highlights that narrow can fall between pixels. It needs a GPU and HTML-in-canvas.

```sh
npm run build
node instruments/gpu-finish-parity/sparkle/run.mjs packages/react/dist <output folder> [other dist]
```

It uses the [fold probe's](../fold/README.md) pages, with a point key 480 px above the page and one and two device px a CSS px. A point key gives the narrowest highlight. Each card goes through four sweeps:

- `flat` and `steep` turn a flat card about 0° and 30°, and `bent` moves the key over a card bent to a 300 px radius. The highlight moves a quarter of a device px a frame, for four device px.
- `wide` turns a flat card from -12° to 12° in steps of 2°, which takes the highlight across its relief and edge.

`blink` is the most any 5 × 5 patch departs from its own average over one device px of travel, in levels of 255. `lone` is the most any single pixel outshines the brightest of its eight neighbours. The probe fails when a card on `/gpu` exceeds the same card on three.js by 2 levels of `blink` or 10 of `lone`. With a second build, it also fails when a card on either renderer exceeds the second build's by as much. `sparkle.json` has every row, and `worse` lists the failures.

The limits come from a model of a GGX highlight on flat, bent and rounded cards. Lowering the least roughness from 0.1 to 0.0525, which both renderers use, raised `blink` by at most 1.1 levels where the finish widens its highlight with the bend. Without that widening, a lone pixel on a ball of 40 px radius stood out by 134 levels at 0.0525, and by none at 0.1.

A sweep fails when no pixel changes by more than 2 levels, because the highlight then never moved. The probe leaves out the card's outline and label. It does not measure an area light, which gives a wider highlight than a point.

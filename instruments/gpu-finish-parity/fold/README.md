# Folded finish lighting

This probe checks that each face of a folded finish is lit like a flat sheet turned to the same angle. It needs a GPU and HTML-in-canvas.

```sh
npm run build
node instruments/gpu-finish-parity/fold/run.mjs packages/react/dist <output folder> [other dist]
```

It covers opaque polymer, layered paper, brushed aluminum under a softbox, and a fold seen from behind. A face may differ by less than 1 level on average and by at most 3 at any channel. The two turned flat sheets must differ from each other by more than 4 on average in at least one patch.

With a second build as the last argument, it also compares the two builds. The flat image must be identical. The flat sheets turned to each angle must match within 1 level, and 0.001 on average. It does not compare the folded images. It saves GPU pass times for both in `fold.json`.

It reads 40 × 32 px patches inside each face, so it does not check creases or outlines.

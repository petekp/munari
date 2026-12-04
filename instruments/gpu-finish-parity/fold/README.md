# Folded finish lighting

Run on hardware Chrome with HTML-in-canvas. Build the package with `npm run build`, then run:

```sh
node instruments/gpu-finish-parity/fold/run.mjs packages/react/dist /tmp/munari-fold
```

Each facet must match the interior of an independently rotated full sheet at the same position, under both light directions. The reference uses a rigid pose, so the texture coordinates, material relief, light and camera are shared. The probe covers simple opaque polymer, layered fiber paper, obliquely rotated brushed aluminum under a softbox, and a back-facing double-sided fold. The aluminum also twists its geometry in the plane of the sheet using a direct position-buffer update. Its grain must turn with the texture. Unfolding must recover the flat image. With a front-only finish the back-facing fold must expose the background.

The probe compares RGB values in 40 × 32 pixel interior patches. A facet may differ by less than one channel level on average and at most three at any sampled channel. At each light position the rigid controls must differ by more than four levels on average in at least one patch. This checks faceted shading at the tested poses. It excludes crease and silhouette coverage.

Pass a second staged package as the last argument to compare revisions. The full flat image must match byte for byte. Across each full rigid-reference image, channel values must stay within one 8-bit step, with a mean absolute difference under 0.001. It alternates build order over three pairs for both flat and folded opaque polymer and fiber paper. Each fresh page records navigation to the first accepted Surface callback, then sweeps the shared light after the scene settles. Raw GPU pass timestamps and draw, source-paint, and upload counts are saved in `fold.json`. These timings describe one sheet in one hardware browser. They exclude display presentation.

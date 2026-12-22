# lens-mesh-cost

Run `npm run probe:lens-mesh-cost` to measure the main-thread ms per frame that
the fisheye, slider and gpu-studio lens scenes spend while their lens sweeps,
and the main-thread ms before each scene's first presented frame. `ROUNDS` and
`DPR` set the repeats and device scale. It asserts nothing and reads no GPU
time.

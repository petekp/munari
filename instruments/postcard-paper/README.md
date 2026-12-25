# Postcard edge, paper and shadow

- `npm run probe:postcard-edges` compares the curled card's outline with a supersampled one. Its error must be below 65% of the error at half density.
- `npm run probe:postcard-paper` checks the paper mesh, its outline, the stamp, typing in the field and the return to the page.
- `npm run probe:postcard-paper-shadows` checks that a curl changes the cast shadow and shades the card itself. It does not need HTML-in-canvas. With `MUNARI_BACKEND=webgl2` it needs `EXT_color_buffer_float`.

CI runs none of them. [Decision #51](../../docs/decisions/lab.md#51) gives the rules.

- `PAPER_OUTPUT` sets the output folder for all three.
- `HEADED=1` shows Chrome for the edge and shadow checks.
- `EDGE_BASELINE_ONLY=1` saves an image without judging it.
- `PAPER_RECORD=1` records a video, and needs ffmpeg.

`PAPER_FLAT=1` is the control: the paper must stay flat, with straight edges. `POSTCARD_PAPER_FAULT=drop-frame` must fail a recording. The paper check's times are for diagnosis. `probe:postcard` judges frame gaps.

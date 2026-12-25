# Surface textures and scene details

CI runs none of these. They need HTML-in-canvas, and `HEADED=1` shows Chrome.

- `npm run probe:surface-textures` resizes a capture late and checks its colors, and checks that lit materials keep their transparency. `OBSERVE_ONLY=1` turns off the pixel checks.
- `npm run probe:surface-parts` checks that a Surface recovers from duplicate part names.
- `npm run probe:detail-focus` checks the editor's Tab order, the first camera drag, and panel poses after hover and focus. `DETAIL_CASES=35,40,52,55` picks cases.
- `npm run probe:detail-motion` checks a cancelled Unroll and Genie's restore by mouse and keyboard. `DETAIL_MOTION_CASES=unroll,genie` picks cases.
- `npm run probe:detail-tuning` checks that Gallery's sliders reach the running scene, that Glass's blob count can be set and restored, and that holding P in Crystal toggles it once.

`API_PROOF_OUTPUT` sets the output folder of the first, second and last. `DETAIL_OUTPUT` and `DETAIL_MOTION_OUTPUT` set the others.

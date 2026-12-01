# Ink masks

`npm run probe:ink-masks` compares the canvas-drawn ink behind Light's shadow
and the lamp's headline shadow with the native heading it stands for. It loads
each scene at device pixel ratio 1, calls the real mask builder
(`buildInkMask` in `lightRelief.ts`, `buildHeadlineMask` in `lampMask.ts`),
and photographs the heading with every other element hidden, drawn black on white.

The ink's alpha sum and its edge energy (the summed horizontal and vertical
alpha steps) must each be within 0.95–1.05 of the native text, the range of the
other sharpness checks (decision #56). Alpha sums catch weight; edge energy
catches contrast. The lamp case reads the sharp (red) channel.

Canvas text takes its optical size and variation settings from the canvas
element's computed style. A mask drawn on a detached canvas measured 1.16 and
1.21 of native on Light, 1.11 and 1.19 on the lamp, at commit 9f7d501. That is
the deliberate fault: the probe fails there and passes with the canvases
attached (`apps/lab/src/lib/textCanvas.ts`).

Limits: one device pixel ratio, and the bitmap reference is Chrome's own text
rasterization on this machine. `INK_OUTPUT` chooses the Vite cache directory;
`HEADED=1` shows Chrome. The probe runs locally; CI membership is unchanged.

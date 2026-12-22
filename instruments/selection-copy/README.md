# selection-copy

Run `npm run probe:selection-copy` to compare the selection that the /gpu
lifting copy draws with Chrome's native selection of the same characters,
across fonts, colours, sub-pixel phases, blocks at sub-pixel offsets inside
their layer, and DPR 1 and 2. Any differing pixel fails, except up to four
levels on a selected line's first and last device column, as
gate:handoff-fidelity accepts (decisions.md #98), and glyph ink that Chrome
itself clips on the live block under a Custom Highlight over the same range
(decisions.md #120). `SELECTION_COPY_FAULT=no-highlight-clip` and
`SELECTION_COPY_FAULT=copy-clip` are its deliberate faults. It compares page
paint, not the canvas capture.

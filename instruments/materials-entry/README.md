# materials-entry

Run `npm run probe:materials-entry` to record every page frame of the switch to
gpu-studio's materials tab, cold and warm, on both engines at DPR 1 and 2, for
each `SurfaceReveal` entry (decisions.md #108). With the default entry a card
may show only the previous tab, the empty background or its settled look. With
`keepPrevious` it may show only the previous tab or its settled look, and so
may the whole stage. With `maxWaitMs={0}` its first look after the press must
be its page look, then its settled one, and no third. The page look is recorded
first, on each engine and scale, in a page where no materials card lifts. Each
page load also clicks the materials tab and then the flight tab at once. That
switch must end on the flight tab, and with `keepPrevious` never leave it. Each
deliberate fault must fail every switch it targets, by the rule it names.
`reveal-early`, `previous-draws`, `page-body-lift` and `page-hidden-lift` must
fail on pixels. `bounce-hides` must fail on React's duplicate-key error,
because the Stage images miss the content it hides; `SurfaceReveal.test.tsx`
checks that content. It prints, without asserting, how many frames and ms the
switch takes to settle. Cards are judged on their page boxes, so a card drawn
outside its box is not seen.

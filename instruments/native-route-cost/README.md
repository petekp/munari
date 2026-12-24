# native-route-cost

Run `npm run probe:native-route-cost` to measure what twelve moving cards on the
`/gpu` native pointer route cost the main thread
([#39](../../docs/decisions/input.md#39)). It compares two orders in one page
load: read the page for every card and then write, and read and write each card
in turn. It fails when a frame recalculates style more than once or a card does not
ride. `FAULT=1` runs the second order everywhere and must fail. The opening
comment in [run.mjs](run.mjs) explains the method and its limits.

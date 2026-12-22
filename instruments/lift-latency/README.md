# lift-latency

`npm run probe:lift-latency` times a lift from the request to the scene on
the handoff fixture, with its bar's animation and without it, in paired
lifts on one page, on both entries, both capture engines and DPR 1 and 2.
It fails when the median paired difference, animated minus not, exceeds one
frame: the frame a snapDOM capture waits for pending pauses to land
(decisions.md #66). The first pair on each page is a warm-up and is not
measured. Under `LL_FAULT=settle-late` a snapDOM
row must fail and every native row pass. Method and limits open `run.mjs`.
Local only.

# perf-120hz

Pure statistics, independent-clock input scheduling, and roster coverage checks for evaluating Munari against an explicit 120 Hz (`8.33 ms`) presentation budget.

## Three independent properties

A single FPS average hides dropped or stale interactions. `evaluate120HzRun()` is pinned to 120 Hz and evaluates three properties separately:

1. **Motion smoothness** — strictly positive steady intervals (no fallback to startup samples) judged against `1.05 * targetMs` empirical exceedance (`<= 1%`) and `1.5 * targetMs` long-interval / estimated lost-refresh counts, plus `warmupMax`.
2. **Interaction latency** — `inputAgeMs`, `firstResponseExtraFrames`, and optional `representedInputId === latestEligibleInputId` checks across every steady frame record.
3. **Content freshness** — `freshnessAgeMs` from the represented source read to presentation, catching smooth motion over stale captures.

Missing or malformed evidence (`actualRefreshMs` absent or slower than 120 Hz, too few steady samples, zero deltas, missing/NaN/negative records or limits, `untimed > 0`, `missingFrames > 0`, or page errors) returns `invalid`, never `pass`. Properties may be skipped only via explicit `exclude: ['interaction' | 'freshness']`.

## Paired comparisons

`comparePairedBlocks()` reuses `instruments/meanInterval.mjs` (`meanInterval` and `median`) and returns `improved`, `regressed`, `within-noise` (interval wholly inside `±thresholdMs`), `inconclusive` (interval overlaps a boundary), or `invalid`, handling zero-variance equal differences explicitly.

## Workload roster

`roster.mjs` discovers demos from `DEMOS` in `apps/lab/src/components/sceneCatalog.ts`, compiled manifests from `registry/materials/catalog.json`, and presets from `FinishPreset` in `registry/finishes/finishes.ts`. `checkLedgerCoverage()` fails if any discovered item is missing.

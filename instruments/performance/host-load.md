# Host load limit

The limit comes from a measurement on m2 (Apple M2 Pro, 12 cores, headless
Chrome 159, 2026-12-03). The resident OrbStack and StorageManagement processes
use about 1.7 cores there, and the whole host reads 2.8 busy cores at rest. The
runner itself adds 1 to 2 cores, and up to 5 while Vite starts. A smoke run
(`PERF_TRIALS=1 PERF_ENGINES=html-in-canvas`) repeated three times beside 0, 4,
8 and 12 extra `yes` processes at CPU rate 1 gave the same frame interval p95
(16.7 to 16.8 ms) and input-to-upload p95 (33 to 34 ms) in every case. At CPU
rate 4, two runs with no extra processes and two with 12 gave an input-phase
elapsed time of 2284 to 2314 ms against 2523 to 2611 ms, and one run with 12
had a 33 ms frame. Rate 4 was not run with 4 or 8 extra processes. The old
limit of two busy cores refused every run on m2 and was tighter than any load
that moved a timing.

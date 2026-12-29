# API and rendering checks

These checks drive the public API and the real lab routes. They need Google Chrome; `CHROME_PATH` picks another build. Run them one at a time. CI runs `probe:api-regressions` and the `placed-parts` case of `probe:api-composition-check`; run the rest by hand.

| Command | What it checks |
| --- | --- |
| `probe:api-routes` | Every lab route loads, then loads again in a second tab and stays alive for 3 s |
| `probe:api-gestures` | Explode and Candidates take real browser input |
| `probe:api-targets` | Focus, input identity and state survive a move between page parents |
| `probe:api-composition-check` | Grouped parts, capture resize and replacement, and sampled pixels |
| `probe:api-contracts` | A form's motion and focus through lifts, and one capture shared by several readers |
| `probe:api-native-pointer` | Native and relayed clicks reach the same target of one source |
| `probe:api-render-passes` | Two cameras and two targets, and the cost of the matrix pass |
| `probe:api-preparation` | A form keeps its focus and selection pixels while a lift prepares |
| `probe:api-capture-cost` | The number of copies a capture takes, and the longest time one holds the main thread, for a form, html, body and a long page |
| `probe:sharpness` | A flat Surface's text edges are 0.95 to 1.05 as strong as native text ([#44](../../docs/decisions/density.md#44)) |
| `probe:scene-sharpness` | The same for a `SceneSurface` label |
| `probe:display-density` | A capture follows a change of display density |
| `probe:api-regressions` | Past API failures, on HTML-in-canvas, on snapDOM and with no capture engine |

`probe:api-composition` and `probe:api-capture` only serve a page. Start `probe:api-capture` and set `API_CAPTURE_URL` before `probe:display-density`.

## Settings

- `API_CASES` runs a comma-separated list of cases. An unknown name fails.
- `API_ENGINES` narrows `probe:api-regressions` to some of `html-in-canvas`, `snapdom` and `null`.
- `API_PROOF_OUTPUT` sets the output folder. The default is a folder in `munari-api/`, in the system temp folder.
- `API_SOURCE_ROOT` makes `probe:api-regressions` and `probe:api-native-pointer` serve another checkout, to compare with an older revision.
- `API_LAB_URL` and `API_COMPOSITION_URL` use a server that is already running, and so does `FORM_PAGE_URL` for `../form-page`.
- `HEADED=1` shows Chrome at the display's own density, in most checks. `TEST_DPR` emulates another density; use it headless. `probe:sharpness` always opens a window unless `TEST_DPR` is set.
- `QUALITY_LAYOUT=inset|scaled` and `QUALITY_CAMERA=orthographic` change the fixture of `probe:sharpness`.

## Faults

Each of these must fail:

- `npm run gate:fault -- api-regressions <fault>`, with a name from `api-regressions/faults.mjs`
- `API_CASES=logo ROUTE_FORCE_HOME=1` for `probe:api-routes`
- `API_CASES=sampled-parts API_INVERT_SAMPLES=1` for `probe:api-composition-check`
- `CAPTURE_COST_ONE_SLICE=1` for `probe:api-capture-cost`
- `API_PREPARATION_FAULT=drop-frame` for `probe:api-preparation`

`QUALITY_NEGATIVE=1` turns off pixel alignment in `probe:sharpness`. That run passes only if the edges fall below 0.9 of native strength.

## Limits

- `probe:api-routes` checks that a route loads, not how it looks.
- The sharpness checks compare still text. They say nothing about text in motion or under perspective.
- A run that exits non-zero while closing Chrome still failed. Read its result files, then run it again.

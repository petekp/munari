# apps/lab

The site and demo app. From the repository root, `npm run lab` starts Vite and a Chrome
with HTML-in-canvas turned on. `npm run dev` starts Vite alone.

The lab uses Munari as an outside app would, through its published entries only.
`tests/boundary.test.ts` fails on any other import.

The [Why Munari examples](src/examples/) are TypeScript files. Vite reads
them as text for the copy buttons. The lab type-checks the files and
`tests/docsIntegrity.test.ts` checks the examples the page actually offers.

## URLs

The demos are in `DEMOS` in `src/components/sceneCatalog.ts`, and the other scenes in
`LAB_SCENES` in `src/App.tsx`. Open one with `?scene=<id>`, and a candidate study with
`?scene=candidates&candidate=<id>`.

| Parameter | Effect |
| --- | --- |
| `capture=snapdom` | captures with snapDOM, even where Chrome has HTML-in-canvas |
| `capture=none` | leaves snapDOM out, so a browser without HTML-in-canvas shows the native page |
| `bare` | hides the navigation, notices, tuning panels and printed instructions |
| `framed` | shows the scene without the site around it, as the overview's frame does |

Without `capture`, the lab uses HTML-in-canvas where Chrome has it and snapDOM elsewhere.
`window.__munari.engine()` says which one is running.

## Add a demo

1. Build the scene in `src/scenes/<id>/`.
2. Add an entry to `DEMOS` in `src/components/sceneCatalog.ts`. The overview, the demo bar
   and the routes read that list.
3. Add its page to `DEMO_PAGES` in `src/demoPages.ts`. Typecheck fails until it exists.
4. Save a 1280×720 capture of `?scene=<id>&bare` as `public/thumbs/<id>.jpg`.
   `npm run thumbs -w @munari/lab` stops at the first `/gpu` demo, because it waits for a
   Three.js canvas.

A scene that is not a demo goes in `LAB_SCENES` and `PAGE_SCENES` in `src/App.tsx` instead.
Any page without Three.js, demo or not, also goes in `ZERO_THREE_PAGE_SCENES` there.

`?scene=style` shows the design tokens and every shared component class in each state.

## Files with a registry twin

Some files here must stay byte-identical to their copies in `registry/`: the glass files in
`src/scenes/glass/`, `src/scenes/workspace/recipe/`, `src/behaviors/`, the finishes and the
materials. The tests in `tests/registry/` name each pair. Edit both copies in one change.

## Assets

- `public/fonts/` holds Google Fonts faces, served from this origin. Their licenses are in
  `public/licenses/`. Keep `font-display: block`, because captured text needs the real font.
- The site wordmark is drawn from [generated outlines](src/components/wordmark/README.md).
- The [film](src/scenes/genie/film.provenance.md) and the
  [hand model](public/models/marble-hand/PROVENANCE.md) record their sources and licenses.

# Decisions: lab and demos

Rules for the lab app: its design tokens, the demo catalog, the overview page, and the Light demo. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file. The probes named here are run by hand.

<a id="23"></a>

## #23 — Tokens a lifted Surface reads live on `:root`

A lifted Surface's DOM sits in a capture canvas outside its scene's ancestors. Class rules still match there, but only custom properties on `:root` reach it, and inherited properties do not. So declare each token a Surface reads on `:root`, and give a lifted component its own `font` and pixel size. Preload webfonts with `font-display: block`, so a first capture never holds a fallback face.

<a id="50"></a>

## #50 — One light shades native type

The Light demo keeps the page's 2D look. Glyphs cast shadows as thin surfaces at their own heights (`lightLaw.ts`). One visibility result stands for the one light, so overlapping casters never darken twice. Selecting text raises it and lengthens its shadow, and only the selected line's glyphs rise. Blocked light stays a subtle cool tint on the chartreuse wash.

Shadow fields are signed distance fields over ±256 CSS px, rebuilt only when the layout changes. The lit area of a glyph sits 1.5 CSS px inside its ink, so no bright fringe shows. The light's idle drift, 12 by 3 CSS px, stays in the gap above the headline. A cheaper shadow field never justifies a blurrier content texture (#44).

`lightShadowField.test.ts`, `probe:light` and `probe:heading-edges` check this.

<a id="52"></a>

## #52 — The lamp refracts the page through a hollow glass shell

The lamp ray-marches a pear-shaped signed distance field with a 1.15 px wall. The shader supplies the silhouette's coverage, because antialiasing the bounding box cannot smooth it. The glass refracts a capture of an inert copy of the page that leaves out the lamp and lighting canvases, so it never shows itself. Without HTML-in-canvas the lamp keeps its reflections and glow, and a capture that fails or is unsupported never holds up the opening.

The lamp follows the visual viewport and its zoom. It renders only the visible part, and crops to the viewport before it spends pixels on zoom. The cord has 28 points at 120 Hz, pinned at both ends.

`lightLampCordLaw.test.ts`, `probe:light-lamp` and `probe:lamp-quality` check this.

<a id="56"></a>

## #56 — The headline demonstrates HTML, 3D and shaders

The visible heading shows `<html>` in native monospace, `3D` as beveled geometry and `Shaders` through a thin-film shader. The accessible heading keeps the exact tagline, and native text owns layout and selection. One transparent canvas beneath it draws the two enhanced words. It needs a GPU canvas but not HTML-in-canvas.

Native text stays until the enhanced frame is ready, and returns if the renderer is lost. Reduced motion freezes the material and removes ripple and tilt. An offscreen heading draws nothing. The shadow mask draws on a canvas attached to the document, because canvas text reads its optical size from the element's style.

`probe:light-headline` holds edge contrast within 0.95 to 1.05 of native, and `probe:ink-masks` checks the mask.

<a id="57"></a>

## #57 — The Light demo reveals together and falls back to native after four visible seconds

The demo appears once fonts have settled and the shadow, headline and lamp have each drawn for the current layout. A second check one frame later catches a layout change in between. There is no minimum wait.

If graphics are not ready after 4 s of visible time (`GRAPHICS_DEADLINE_MS`), the page shows native content for the visit and disposes the effects. The deadline pauses while the document is hidden. Software rendering cannot meet 4 s, so checks pass a longer one in `?lampDeadlineMs=`. The lab's own 4 s start before the scene's code loads, so they pass first. If the code arrives in time, the lab's notice still waits for the page's and comes a frame after it (#82).

A headline whose glyphs have not changed keeps its shadow mask. `instruments/light-opening/mask-reuse.mjs` checks that, and `probe:light-opening` checks the reveal.

<a id="75"></a>

## #75 — The overview leads with a running demo, and one catalog lists the demos

A lab scene exists to prove a claim that no other scene proves, as a demo a reader can follow, using only the published entries. Delete a scene that proves nothing new, or whose claim a cheaper check covers.

`DEMOS` in `sceneCatalog.ts` lists the promoted demos. The overview, the previous and next links and the `App.tsx` routes all read it. Studies reached only by URL stay in `LAB_SCENES`. A new demo needs one catalog entry, one `DEMO_PAGES` entry and `public/thumbs/<id>.jpg`.

The overview (`?scene=home`) opens with the tagline and an interactive form in the page. The selected catalog demo runs in an iframe. On a narrow stage it uses the available width and its phone layout. On a wide stage it uses at least the desktop width and scales down as needed. [homeStageFrame](../../apps/lab/src/scenes/home/homeStageLaw.ts) sets the dimensions.

`tests/boundary.test.ts` and `homeStageLaw.test.ts` check this.

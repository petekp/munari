# Decisions: the rows gate:handoff-fidelity allows

An allowance accepts a residual difference on the handoffs of one case's step, where Pete has accepted a measured difference no fix removes. Unlike the exceptions in [fidelity-tolerances.md](fidelity-tolerances.md), it does not find its pixels from the page's geometry. It bounds how many pixels may differ and by how many levels, on the rows it names. A case declares it in `allowed` (`instruments/handoff-fidelity/cases.mjs`), and `allowance.ts` judges it. A handoff it names passes when no recorded frame has more differing pixels than its count and no pixel moves a channel more than its levels. A shade fault that moves every covered pixel by no more than an allowance's levels, on a step whose allowance has no pixel count, is not asked to fail there. Code cites each rule as `decisions.md #N`; the [index](../decisions.md) maps every number to its file.

<a id="106"></a>

## #106 — gate:handoff-fidelity allows one pixel on genie's snapDOM landing at DPR 2

genie's minimize step, on the snapDOM engine at device scale 2, on its second landing from scene to page, may differ at one pixel by up to 19 levels per channel. Pete accepted it on 2026-12-09. Every other genie handoff, and every other row, keeps the gate's rules.

The pixel is device (484, 215) on quadrato's pattern stroke: the scene shows 177,201,241 where the page shows 158,188,239. snapDOM's capture holds that value from mount, and Chrome's raster of snapDOM's SVG as an image produces it ([platform.md #48](../platform/snapdom.md#item-48)). Munari decodes snapDOM's SVG as an image (`snapdom.ts`), and the native engine paints the live DOM, so it passes. The gate failed this handoff on the second landing at 1 px, Δ19 (m2, 2026-12-08, Chrome 159).

The step lands twice. The first landing puts the window in the dock, where the scene hides the window's mesh before it renders (`Genie.tsx`), so no frame of that landing or of the lift from the dock draws the window. The allowance names only the second landing, on the desk, through `occurrence`.

`allowance.test.ts` fails a second differing pixel, a twentieth level and the dock landing. `interior-shade` moves every covered pixel one level, so it differs at far more than one pixel and must still fail this handoff.

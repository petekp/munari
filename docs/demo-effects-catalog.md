# Demo effects & shaders catalog

Working catalog of the effects and shaders used across the 12 keep-forward demos on `pkp/munari-gpu`, followed by a preset promotion proposal.

- **Status:** 9 demos run on `@petepetrash/munari/gpu` (`zero Three.js`); 3 (`Genie`, `Logo`, `Plume`) remain on Three/TSL pending CI-gate updates or instanced rendering. Section 2 is an unbuilt preset proposal, not a claim of shipped registry entries.
- **Registry baseline:** [`registry/materials/catalog.json`](../registry/materials/catalog.json) currently lists 11 TypeGPU manifests (`flight-card`, `fisheye-lens`, `foil`, `vignette`, `bleed-glow`, `tilt-shadow`, `glass-refract`, `lacquer-ltc`, `finish-opaque`, `finish-layered`, `finish-transmissive`) plus 4 tool entries (`finishes`, `behaviors`, `glass`, `focus-orbit`).

---

## 1. Effects & shaders across the 12 demos

| Demo | Runtime | Primary shader (`WGSL` / uniforms) | Bindings | Registry overlap |
| --- | --- | --- | --- | --- |
| Material Finishes | `/gpu` | `finish-opaque` (`26,163 B` / `160 B`), `finish-layered` (`32,024 B` / `160 B`), `finish-transmissive` (`28,137 B` / `160 B`) | `@group(0)` + `@group(2)` backdrop | Built-in finishes (`17` presets) |
| Fisheye | `/gpu` | `fisheye-lens` (`3,182 B` / `0 B`) | `@group(0)` + `@location(2..3)` vertex attribs | `fisheye-lens` in `registry/materials/` |
| Flight | `/gpu` | `flight-card-aero` (`6,607 B` / `48 B`) | `@group(0)` | `flight-card` (`4,720 B`, no crumple wad) |
| Candidates/Copy | `/gpu` | `candidate-copy` (`4,648 B` / `48 B`) | `@group(0)` | None |
| Selection | `/gpu` | `selection-bead` (`9,429 B` / `672 B`) | `@group(0)` | Partial (`glassSdf` in Three only) |
| Veil | `/gpu` | `veil-band` (`2,231 B` / `48 B`) | `@group(0)` (`rgba8unorm-srgb`) | None |
| Frontier/Bounce | `/gpu` | `frontier-bounce` (`10,738 B` / `176 B`) | `@group(0)` + `@group(1)` sibling DOM mipmap | None |
| Distortion Wave | `/gpu` | `distortion-wave` (`11,225 B` / `272 B`) | `@group(0)` + optional `@group(1)` incoming DOM | None |
| Refraction | `/gpu` | `refraction-sheet` (`8,044 B` / `128 B`) | `@group(0)` + 3 `@group(1)` textures | None |
| Genie | Three/TSL | `genieNodes` (uncompiled TSL) | Vertex position + `squeeze` attr | Referenced in `gpuStudioGenie` |
| Logo | Three/TSL | `logoNodes` (uncompiled TSL) | 2-level blur pyramid + extruded slab | None |
| Plume | Three/TSL | `plumeNodes` (uncompiled TSL) | Instanced quads + capture texture | None |

### Converted demos on `@petepetrash/munari/gpu`

1. **Material Finishes** — [`MaterialFinishes.tsx`](../apps/lab/src/scenes/material-finishes/MaterialFinishes.tsx), [`MaterialFinishesGlass.tsx`](../apps/lab/src/scenes/material-finishes/MaterialFinishesGlass.tsx)
   - *Shaders & lighting:* Uses Munari's built-in `finish-opaque` (`26,163 B` WGSL), `finish-layered` (`32,024 B`, thin-film Belcour–Barla + Voronoi crackle + paper fiber + crumple), and `finish-transmissive` (`28,137 B`, Beer–Lambert glass + chromatic dispersion over `@group(2)` blurred backdrop), each with `160 B` uniforms and Heitz 2016 LTC rectangular softbox LUTs.
   - *CPU / behavior:* 17 tuned material finishes ([`registry/finishes/finishes.ts`](../registry/finishes/finishes.ts)), pointer-tracking `createSurfaceLight()` handles, and pointer-driven card tilt without React re-renders.

2. **Fisheye** — [`Fisheye.tsx`](../apps/lab/src/scenes/fisheye/Fisheye.tsx), [`fisheyeLaw.ts`](../apps/lab/src/scenes/fisheye/fisheyeLaw.ts)
   - *Shaders:* `fisheye-lens` ([`fisheyeLens.material.ts`](../registry/materials/fisheyeLens.material.ts), `3,182 B` WGSL, `0 B` uniforms), consuming auto-inferred per-vertex `@location(2) aSlope` and `@location(3) aLens` highlight attributes.
   - *CPU / behavior:* Locally uniform 2D vertex deformation (`z = 0`, [`fisheyeLaw.ts`](../apps/lab/src/scenes/fisheye/fisheyeLaw.ts)) so WebGPU eye-ray picking aligns 1:1 with magnified HTML controls at every focus position.

3. **Flight** — [`Flight.tsx`](../apps/lab/src/scenes/flight/Flight.tsx), [`flightCard.material.ts`](../apps/lab/src/scenes/flight/flightCard.material.ts), [`flightPhysicsLaw.ts`](../apps/lab/src/scenes/flight/flightPhysicsLaw.ts), [`flightGestures.ts`](../apps/lab/src/scenes/flight/flightGestures.ts)
   - *Shaders:* `flight-card-aero` (`6,607 B` WGSL, `48 B` uniforms, `@group(0)` only). Vertex displacement computes directional aerodynamic bow + hash-based paper crumple wad folding toward the pointer; fragment applies dual-normal directional gloss band + `dpdx/dpdy` screen-derivative facet shading + grounded `Surface` shadow (`shadow`).
   - *CPU / behavior:* Velocity-driven drag, throw trajectory, destination slot reversal, and portal persistence across Kanban columns.

4. **Candidates/Copy** — [`CandidateCopy.tsx`](../apps/lab/src/scenes/candidates/CandidateCopy.tsx), [`suckCopy.material.ts`](../apps/lab/src/scenes/candidates/suckCopy.material.ts)
   - *Shaders:* `candidate-copy` (`4,648 B` WGSL, `48 B` uniforms, `@group(0)` only). Vertex pulls vertices into a radially lagged, twisted parabolic arc toward the copy trigger with analytical tangent normals; fragment lights specular/diffuse against those normals and fades premultiplied output cleanly after sRGB encode.

5. **Selection** — [`Selection.tsx`](../apps/lab/src/scenes/selection/Selection.tsx), [`selectionBead.material.ts`](../apps/lab/src/scenes/selection/selectionBead.material.ts)
   - *Shaders:* `selection-bead` (`9,429 B` WGSL, `672 B` uniforms, `@group(0)` only). Fragment evaluates a C-infinity log-sum-exp smooth-min SDF over up to 32 line rects (`rects`, looped to the live count) with weld radius, 12-tap jittered Snell chromatic dispersion + frost, Beer–Lambert tinting, Blinn specular/sheen/Fresnel rim, and single-pass directional shadow + caustic gleam.

6. **Veil** — [`Veil.tsx`](../apps/lab/src/scenes/veil/Veil.tsx), [`veilBand.material.ts`](../apps/lab/src/scenes/veil/veilBand.material.ts), [`veilLaw.ts`](../apps/lab/src/scenes/veil/veilLaw.ts)
   - *Shaders:* `veil-band` (`2,231 B` WGSL, `48 B` uniforms, `@group(0)` only, `rgba8unorm-srgb`). Samples a mip-assisted 25-tap Vogel Gaussian kernel whose radius ramps monotonically with vertical band depth and fades cleanly past the sharp scroll seam after sRGB encode.

7. **Frontier/Bounce** — [`FrontierBounce.tsx`](../apps/lab/src/scenes/frontier-prototype/FrontierBounce.tsx), [`frontierBounce.material.ts`](../apps/lab/src/scenes/frontier-prototype/frontierBounce.material.ts), [`frontierBounceLaw.ts`](../apps/lab/src/scenes/frontier-prototype/frontierBounceLaw.ts)
   - *Shaders:* `frontier-bounce` (`10,738 B` WGSL, `176 B` uniforms, `@group(1)` emitter texture + sampler). Reads a live `0.25x` mipmapped capture of a sibling DOM emitter via `useGpuDomTexture`, integrates chroma-weighted 12-tap anisotropic Vogel scatter, 4-tap quadrant ambient fill, 1.25 px directional bevel catchlight, brushed micro-modulation, and Reinhard tone-shoulder compression over satin/obsidian/frost pane bases.

8. **Distortion Wave** — [`DistortionWave.tsx`](../apps/lab/src/scenes/distortion-wave/DistortionWave.tsx), [`distortionWaveEffect.tsx`](../apps/lab/src/scenes/distortion-wave/distortionWaveEffect.tsx), [`distortionWave.material.ts`](../apps/lab/src/scenes/distortion-wave/distortionWave.material.ts), [`distortionWaveLaw.ts`](../apps/lab/src/scenes/distortion-wave/distortionWaveLaw.ts), [`distortionWavePalettes.ts`](../apps/lab/src/scenes/distortion-wave/distortionWavePalettes.ts)
   - *Shaders:* `distortion-wave` (`11,225 B` WGSL, `272 B` uniforms, optional `@group(1)` paired incoming DOM capture). Renders outgoing capture under a squashed/tilted wave-front lens with RGB chromatic aberration, rounded-edge pull deformation, 6-stop OKLab pearl/iridescent wave band, and trailing rim + hairline light while synchronizing DOM state commit on first GPU draw.

9. **Refraction** — [`Refraction.tsx`](../apps/lab/src/scenes/refraction/Refraction.tsx), [`refraction.material.ts`](../apps/lab/src/scenes/refraction/refraction.material.ts), [`refractionCpuField.ts`](../apps/lab/src/scenes/refraction/refractionCpuField.ts), [`refractionLaw.ts`](../apps/lab/src/scenes/refraction/refractionLaw.ts)
   - *Shaders:* `refraction-sheet` (`8,044 B` WGSL, `128 B` uniforms, three `@group(1)` textures via `createDynamicManifestDriver`). Pairs the live arriving document, a `Surface` with `drawInScene={false}` sampled through its `textureRef`, with dual-resolution CPU-computed ink & signed outward/inward grassfire spread maps (`createGpuDataTexture`), using C1 Hermite field rounding, `fwidth` pixel-constant seam width, Snell refraction + dispersion, Schlick Fresnel room reflections, grazing rim, and landing back onto selectable page DOM at `t = 1`.

### Held back for review (still on Three/TSL)

10. **Genie** — [`Genie.tsx`](../apps/lab/src/scenes/genie/Genie.tsx), [`genieNodes.ts`](../apps/lab/src/scenes/genie/genieNodes.ts), [`genieLaw.ts`](../apps/lab/src/scenes/genie/genieLaw.ts)
    - *Effects:* Non-folding analytical Bezier funnel warp on vertices + per-vertex `squeeze` attribute fading baked CSS shadow texels as rows minify, plus `<video>` `FrameSurface`. (`/gpu` funnel math is already exercised in [`gpuStudioGenie.tsx`](../apps/lab/src/scenes/gpu-studio/gpuStudioGenie.tsx).)

11. **Logo** — [`Logo.tsx`](../apps/lab/src/scenes/logo/Logo.tsx), [`logoNodes.ts`](../apps/lab/src/scenes/logo/logoNodes.ts), [`logoFields.ts`](../apps/lab/src/scenes/logo/logoFields.ts), [`logoLaw.ts`](../apps/lab/src/scenes/logo/logoLaw.ts)
    - *Effects:* 10-finish parametric glyph suite (`balloon`, `foil`, `gummy`, `neon`, `chrome`, `pearl`, `velvet`, `holo`, `plasma`, `enamel`) combining 2-level blur-pyramid height fields, extruded side slabs, GGX + 4-softbox analytic studio + ACES filmic roll-off, velocity prism fringe, two-lobe bloom halo, weave waves, and tap strike rings.

12. **Plume** — [`Plume.tsx`](../apps/lab/src/scenes/plume/Plume.tsx), [`plumeNodes.ts`](../apps/lab/src/scenes/plume/plumeNodes.ts), [`plumeLaw.ts`](../apps/lab/src/scenes/plume/plumeLaw.ts)
    - *Effects:* Stateless GPU instanced particle grid sampling captured text cells along a divergence-free curl-noise flow field with volumetric puff noise, billow self-shading, spark embers, and depth fog.

---

## 2. Preset viability & rollout proposal

### Evaluation by promotion fit

- **Already in `registry/materials/`:** `finish-opaque`, `finish-layered`, `finish-transmissive` (and `registry/finishes`), `fisheye-lens`, `flight-card`. One clean decision for `flight-card`: either add the hash crumple wad as an optional `wad` term or ship it beside `flight-card` as `flight-card-aero`.
- **Tier 1 — High-leverage standalone `@petepetrash/munari/gpu` material presets (promote first):**
  1. **`veil-band`** (`2.2 KB` WGSL, `@group(0)` only) — Drop-in progressive header/footer/drawer scrim blur; minimal surface area, huge day-to-day UI applicability.
  2. **`selection-bead`** (`9.4 KB` WGSL, `@group(0)` only) — Liquid glass highlight / merging indicator for multi-pill toolbars, segmented controls, and text selections up to 32 rects.
  3. **`suck-copy`** (`4.6 KB` WGSL, `@group(0)` only) — Compact radial-lag funnel effect for copy-to-clipboard, archive, and minimize micro-interactions.
  4. **`lateral-bounce`** (from `frontierBounce`, `10.7 KB` WGSL, `@group(1)` emitter texture) — Strong flagship showcase for `useGpuDomTexture` + `createDynamicManifestDriver`: real sibling DOM light bleed onto navigation chrome.
  5. **`distortion-wave`** (`11.2 KB` WGSL + `distortionWaveLaw.ts` helper, optional `@group(1)` paired capture) — Reusable state-change pulse across toggles, cards, or theme switches.
- **Tier 2 — Compound transition / behavior recipes (bundle shader + JS law):**
  - **`refraction-crossing`** (`refraction.material.ts` + `refractionCpuField.ts` + `refractionLaw.ts`) — Valuable once two-document transitions settle on a single clean React wrapper; needs field parameterization outside scene-specific `.refraction-*` selectors.
  - **`genie-warp`** (`genieLaw.ts` + compact `genieShade.material.ts` reading `@location(2) aSqueeze`) — High demand for dock/tray minimizes once standalone `Genie` leaves Three/TSL.
  - **Pair `fisheyeLaw.ts` beside `fisheye-lens`** in `registry/behaviors/` so consumers do not have to re-derive uniform 2D magnification math.
- **Tier 3 — Defer / mine for parts later:**
  - **`Logo`:** Heavily coupled to glyph-contour extrusion (`logoSlab`) and render-target pyramids (`logoFields`). Better to harvest standalone pieces (e.g., the two-lobe bloom halo or analytic studio ACES curve) into existing finish shaders.
  - **`Plume`:** Blocked until `webgpu.ts` supports instanced quads cleanly.

### Succinct rollout proposal

1. **Wave P1 (`@group(0)`-only materials):** Add `veil-band`, `selection-bead`, and `suck-copy` to `registry/materials/` (and decide whether `flight-card` absorbs `crumple` or adds `flight-card-aero`), wiring weld tests + `munari add` coverage.
2. **Wave P2 (`@group(1)` dynamic-texture presets):** Promote `lateral-bounce` and `distortion-wave` (plus `fisheyeLaw` in `registry/behaviors/`) once `useGpuDomTexture` / `createDynamicManifestDriver` API naming is locked.
3. **Wave P3 (compound transitions & Three leftovers):** Extract a selector-agnostic field builder for `refraction-crossing`, port `Genie` to unlock `genie-warp`, and defer `Logo`/`Plume` until instancing lands.

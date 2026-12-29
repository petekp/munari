# Glass

Glass panels over live HTML, for the Three.js entry. Each panel is drawn over the
finished result of the ones behind it, so it bends the glass, the text and the scene
behind it. Run `npx munari add glass`, or copy all five files:

- `glassSdf.tsx` draws the panels and handles pointer ripples.
- `glassSdfNodes.ts` holds the shaders, in Three Shading Language.
- `glassSdfContact.ts` gives the distance and direction to a panel's edge on the CPU, so
  your scene can detect a touch.
- `glassSdfTuning.ts` holds every parameter and its default.
- `glassSdfUploads.ts` puts each panel's shapes, ripples and glows into the shader's uniforms.

They need Three's `WebGPURenderer`, which `SurfaceCanvas` creates. Each panel costs one
full-screen pass, so the cost grows with the number of panels.

`npm run gate:glass-effects` checks the ripples and the drawing order in this repository.
It does not cover every ripple parameter, the end of a ripple, the glow, or input and focus
across overlapping panels.

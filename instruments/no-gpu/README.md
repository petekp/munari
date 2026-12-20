# no-gpu

`npm run gate:no-gpu` opens every public demo, through the site's shell, in
a Chrome started with `--disable-gpu --disable-software-rasterizer`. That
Chrome has no WebGPU adapter and no WebGL 2, as on a machine with no usable
GPU. The gate first checks that both are gone, and fails if Chrome ignored
the flags.

Each demo must:

- finish loading: its `<Loading>` boundary reports the scene loaded before
  the lab's 4 s late notice. The lab records which came first as
  `data-scene-reveal` on the frame's root, and a late reveal fails as
  "stayed on Loading". The /gpu demos have no `<Loading>`, so this does not
  apply to them.
- show its page HTML: at least a quarter of its own laid-out page text must
  sit in boxes that show ink in a screenshot, read after the shell's cover
  has finished fading. The lab's notice and Tweaks controls are hidden for
  that screenshot. Text inside a Surface's source host is left out, since
  that copy sits at the same place as the page's.
- offer no control for a renderer that cannot start: Logo's HTML and 3D
  buttons must not show.
- explain the missing effect: the lab's "Effect unavailable" notice with
  `renderer-unavailable` (three.js) or `adapter-unavailable` (/gpu), or,
  for Postcard, its own note that the form still works.

Run one fault with `npm run gate:fault -- no-gpu <fault>`:

- `start-refusal-unreported` makes a three.js canvas whose renderer could
  not start report nothing. The six three.js demos must fail.
- `canvas-refusal-unregistered` keeps a three.js canvas's refusal from the
  page. Plume, Marble Hand and Knobs must fail.
- `refused-canvas-covers-page` draws an opaque layer over the frame in place
  of a three.js canvas that could not start. The three.js demos must fail,
  except Logo, whose wordmark stacks above its canvas.
- `renderer-picker-shown` shows Logo's HTML and 3D buttons whenever capture
  is supported. Logo must fail.

The quarter counts the whole frame, so a blank stage covering most of a
demo's text, beside a quarter of it inked elsewhere, would pass.

The gate does not cover software rendering. With SwiftShader every demo
draws (`--use-webgpu-adapter=swiftshader --use-angle=swiftshader`, M2,
2026-12-19). It does not check the preview in Postcard, or that Logo's
sliders for the 3D letters are disabled.

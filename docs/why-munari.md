# Why Munari

Munari adds lighting, shaders and 3D to HTML you already have. You build a component
once, in ordinary HTML and CSS, and it stays selectable, focusable and readable by a
screen reader while the effect draws it. Where effects cannot run, the page shows the
plain component with its state intact. There is no second version to keep in sync.

The [lab's Why page](https://munari.vercel.app/?scene=why) shows each point below
running, with code.

## What it takes care of

- **The handoff.** The page keeps showing your element until the scene has drawn it, so
  there is no blank frame. The element keeps its focus, selection and scroll position
  when it moves.
- **Input on bent and tilted surfaces.** A click lands on the control you see, even on
  a curved mesh. The page beside the effect stays clickable.
- **3D parts that follow the layout.** `Surface.Anchor` places a mesh over a named HTML
  element and moves it in the same frame as the pixels.
- **Sharpness and cost.** Text is captured again at the right density when it changes
  size, and a page at rest draws nothing.
- **Pages that stay HTML.** `useElementCapture` gives a lens or a reflection a picture of
  an element that never leaves the page.

## Choose the right tool

| You need | Use |
| --- | --- |
| Flat, tilted panels with no shaders | CSS `perspective()`, or Drei's `<Html transform>` |
| One flat element that always lives in a canvas, in Chrome only | HTML-in-canvas directly |
| Shaders, light or finishes on page elements | Munari's `/gpu` entry |
| Page elements in a 3D scene with your own meshes | Munari's root entry, with Three.js |

## What it costs

- **Download.** The [README](../README.md#requirements) has the size of each entry. The
  root entry brings Three.js, so load it with a dynamic import on the routes that use it.
- **Browsers.** HTML-in-canvas is in Chrome. Safari, Firefox and iOS need
  [snapDOM](capture-engines.md), which is slower, and holds a live Surface still while
  the scene shows it.
- **Shaders.** The root entry takes TSL node materials. GLSL materials, and Drei helpers
  built on them, such as `Text`, do not work.
- **Markup.** Content follows a few [authoring rules](authoring.md), such as no
  `mask-image`. Content that cannot be captured, such as an iframe, stays on the page.

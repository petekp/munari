# Why Munari

On a computer, move the pointer along the [slider](https://munari.vercel.app/?scene=slider).
The lens magnifies the ruler. Grab the thumb where you see it and drag.

A shader alone can move the image of the thumb while leaving its hit area
behind. Munari lets the app bend the mesh used for both drawing and input.
The [example](../apps/lab/src/scenes/slider/Slider.tsx) decides how the lens
follows the drag. On a phone, the ruler moves beneath the thumb.

## When to use it

Start with an existing React component. Use a Surface when the result needs
the component's pixels, the positions of its controls or the light it shares
with other components.

| Goal | Start with |
| --- | --- |
| Position, fade or tilt a flat element | CSS transforms and transitions, or your preferred animation library |
| Animate a change between ordinary page states | The browser's View Transition API where available |
| Draw a decorative pattern independent of the page | A standalone shader or canvas |
| Draw an HTML element directly in a canvas on a browser you control | [HTML-in-canvas](https://developer.chrome.com/blog/html-in-canvas) |
| Light or refract HTML, or bend a form that still accepts input | [Munari on WebGPU](gpu-runtime.md) |
| Place HTML among models and lights in an existing Three.js scene | [Munari with Three.js](scene-content.md) |
| Build a scene without HTML | Your scene renderer, such as Three.js |

## What it takes care of

- Munari captures HTML and tracks its place in the layout. On Three.js, `Surface.Anchor` places a mesh using the latest usable measurement from a drawn capture. A tilted Surface with native input can [hold the previous position during resize](decisions/anchors.md#136).
- The original control owns its state and handlers. Where direct browser input cannot follow the geometry, Munari maps the pointer back to the HTML. A vertex shader alone does not supply that mapping.
- A page-backed Surface keeps showing the page while the scene prepares. The renderer checks that the scene drew the content before it takes over. An interrupted lift can return to the page.
- The canvas can rest between changes. A moving light, a blinking caret or a continuous animation can still require work.

For a reflection of text that should stay on the page, use [element capture](element-capture.md). For a persistent material, the Surface can stay in the scene. The [live walkthrough](https://munari.vercel.app/?scene=why) shows both uses.

## What you keep

Keep your markup, state, gestures and animation library. Your app supplies
values such as the bend or the distance above the page. Munari uses those
values to draw. The [Effects demo](../apps/lab/src/scenes/effects/Effects.tsx)
imports a spring from the lab and uses the public `onFrame` callback. See
[how to drive a Surface](observing-a-surface.md#drive-the-motion-yourself).

A visible effect can outlive the gesture that started it. Use the Surface's
reported [presentation](observing-a-surface.md#read-the-status) to tell when
the page or the scene is showing.

## What it costs

- The WebGPU entry can run without Three.js. Load the Three.js entry only on routes that need it. Capture, texture uploads and shader preparation also have a cost.
- [Capture engines](capture-engines.md) differ. Enabling snapDOM provides another way to capture HTML. It cannot provide WebGPU or guarantee that every frame of changing content is shown.
- Captured markup follows [authoring rules](authoring.md). Native top-layer UI still draws on the page. Some controls require relayed events. Check keyboard focus, text editing and assistive technology with your component.
- Decide what the user can do [without the effect](native-fallback.md). A page-backed Surface can show its original HTML. A scene-only label needs its own fallback.

[Start with one component](../README.md#your-first-surface) or read the [product principles](product.md) for contributions.

# Munari glossary

The terms the docs, code and issues use. Each has one meaning.

## Content and ownership

**Retained content**: The live DOM content, with its state and input, which stays the same while another renderer draws it. A captured image is one picture of it.

**Surface**: One piece of retained content with a stable identity. It can have named parts. Do not call a mesh, a texture or a canvas a Surface.

**Part**: One named source within a Surface, and what draws it. An exclusive Surface hands off all its declared parts together.

**Source**: The content that supplies pixels. A source can feed another material without being shown itself.

**Presentation**: One renderer's version of the content. Having one does not mean the user can see it.

**Presenter**: What draws a Surface's content and reports that it did.

**Page presentation**: The content as ordinary DOM. It owns layout, accessibility, focus and the browser's own input.

**Scene presentation**: The content drawn in the scene. It owns geometry, material and placement, and does not own the source.

**Scene boundary**: `Surface.Scene`, which keeps a Surface's custom scene children alive through preparation, reversal, return and cleanup. It does not keep the canvas alive.

**Canvas host**: The `SurfaceCanvas` that Surfaces share. It outlives any one Surface.

**Renderer hold**: The right to show an exclusive Surface and receive its input at a given moment. A request, progress or readiness is not a hold.

**Destination**: The renderer the app asks for. It differs from the hold while a handoff waits or moves.

**Handoff**: The move of a hold from one renderer to the other. The outgoing renderer keeps showing the content until the incoming one has proved its draw.

**Release**: The end of a presenter's duty to show or receive input. Cleanup and the last clearing draw can come later.

## What changes the appearance

**Surface effect**: A draw around or over a Surface in the scene. `effects` lists these draws. Each entry point has its own factories. See [Surface effects](docs/surface-effects.md).

**Finish**: Parameters for a built-in physical material, such as roughness or a clear coat. The app can share these values between the two entry points.

**Material**: The program that shades the Surface itself. The WebGPU entry accepts a compiled Material Manifest. The Three.js entry uses node materials.

**App animation**: How a value changes over time, chosen by the app. Munari schedules rendering and coordinates the handoff independently of that value.

## Kinds of relationship

**Exclusive Surface**: A Surface whose page and scene presentations take turns, with one hold between them.

**SceneSurface**: HTML written for a scene, with no place on the page.

**Element capture**: A copy of a page element, kept beside it, whose picture is a texture for scene code. The copy is made without writing to the element, which stays on the page.

**ElementSurface**: The `/gpu` component that draws such a copy where the element stands. By default it is exclusive: the element keeps its layout but is hidden and inert while the scene draws the copy. With `exclusive={false}` the element stays visible and interactive.

**Element footprint**: The device pixels an element paints: its border box rounded out to whole device pixels.

**Placement refusal**: A status code that says the canvas cannot draw the copy where the page draws the element: `placement-scroll`, `placement-transform` or `placement-effect`.

**Capture content**: React content written only to be captured, or a detached element. It has frames and readiness, and no hold.

**Capture transition**: An app update that waits behind a capture of the content it changes. The canvas draws the cover, the update runs, and the live page shows when the effect ends. No hold moves.

**Cover**: The canvas draw of the captured old state, over the element. Its first draw to the screen lets the update run.

**Page target**: The layout slot where a retained component's page content belongs. It can change without remounting the component.

## Evidence and motion

**Progress**: How far a Surface has moved between page and scene, from 0 to 1. It does not say who holds the content.

**Paint generation**: One successful capture of a source. The number means nothing for another source.

**Paint-matched anchor**: A named region measured in the same paint that supplies its pixels.

**Loading boundary**: A `<Loading>` element and what it waits for. It has loaded once every entry is complete.

**Readiness**: Every declared part has a presenter that made its first eligible draw. It does not prove that anything reached the screen.

**Presentation receipt**: Proof that a particular draw met a particular requirement. It says nothing about how the result looks.

**Perceptual floor**: A measured minimum below which a correct effect cannot be seen or felt.

**Browser gate**: A script that checks one browser behavior against a stated limit. A run that skips has checked nothing.

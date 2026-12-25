# marble-hand

Local gate: the anatomical cursor keeps its real index vertex on the
browser hotspot. Run `npm run gate:marble-hand`.

The gate opens the real `?scene=marble-hand` route in its own Vite
server and Chrome with HTML-in-canvas enabled. It requires one visible native
sheet plus one hidden inert capture, no main-scene page presenter, a clear
canvas, direct native click/focus, and real H1 text selection. It verifies
that the removed header, descriptions, page status, notice and footer are
absent from both native and captured content. While STL is held, the
page and OS pointer must remain usable. Trusted moves then require a
projected tip within 1 CSS px, a wrist that trails down/right, and stone
above the page. Press heights come from `marbleHandTuning.ts`, not the
rendered hand. The native page hides its cursor only while the hand is ready.

It reads the existing `window.__r3f`, named sculpture, and native DOM;
it adds no scene probe fields. The standard Chrome/capability skip policy and
`STRICT_CAPABILITY=1` apply. A separate no-flag browser checks native input
and the full-reflection-unavailable notice inside the tweak panel. The
panel's background pause control must also work before the hand loads.

A second page opens the normal route, which the public site embeds. The panel
must arrive closed, and the first pointer move must hand the cursor to the
hand. It then tests the native tweak panel: opening it parks the preview, live degree inputs, scale, material and lighting updates,
typed-value precision, copied values, reset, hold-press, and close/reopen.
Editing the panel must leave the preview still and add no theme-button clicks.
Click accounting is owned by the probe; the page has no contact counter.
With page lights disabled, recoloring the native H1's ink must reach the
page copy, advance the environment's generation and capture revision, and
change opaque hand pixels in the overlay framebuffer.
This isolates the reflection term from the page's direct colored light.
The decisive full-page clause hides only the native H1: its actual captured
ink must disappear, the capture must advance, and opaque hand pixels must
change. The old color-field approximation cannot pass that clause.
The finish switch must install a vein-free metallic Chrome material without
replacing the hand or its pose. Its pixels must change, while a return to
Marble restores the edited stone settings. Copy and reset also preserve the
selected material mode correctly.
Mirror reflection must change opaque hand pixels from zero to nonzero
strength without rebuilding an unchanged reflection map. This checks the
scene-level intensity used by Three for inherited environments, not only
the material property. Switching back restores Marble's reflection strength.
The idle tap gets its own section, and it is the one place the gate reads the
overlay's pixels twice with nothing touched in between. After 1.2 seconds of
rest the drum must start, at least two of three frames a third of a period
apart must differ, and at least 300 overlay pixels must move across the cycle
while the projected index fingertip stays within 0.5 CSS px. A 40 px pointer
move must flatten all three bends within 500 ms, after which repeated moves to
one point hold the pose still and the overlay must stop changing. The
panel's Idle tapping switch must leave the fingers flat.
Pose, height and every projected vertex stay correct when the vertex patch is
missing, so only the pixel clause can see that failure.

Stroke checks compare the actual hand and outline at two heights and DPR 1/2.
The body must grow while a 6px outline keeps its CSS-pixel width. Width,
color, opacity, toggle, material switch, copy and reset are also checked.
Reflection pixel checks disable the stroke so it cannot supply false evidence.
The moving poster is a second renderer's canvas inside the page, so the checks
are about two renderers agreeing rather than about CSS animations. The
canvas must exist in the native sheet with a live context (never the CSS
gradient fallback), and it must be the page's only field canvas: the capture
leaves the atmosphere out.
While running, the field's frame counter and a pixel hash read back from a
freshly drawn frame must both advance, the reflection must keep baking, and
the page must not reclone itself per frame. The environment's copy of the
field must sit within 1ms of the page canvas's published second — it
measures 0.00ms, because both read the same number. Pause color must stop
the frame counter, hold the second, bake once and stop, hold that second
against a full wall second, then resume from it rather than from wall time.
The demos ignore prefers-reduced-motion, so the field must still move
under it. Theme changes must move the page canvas and the reflected plane
to the same shader together. Mouse and keyboard input must activate the
actual theme buttons. Each theme pair must change the captured page and
opaque hand pixels without changing the hand's mesh, geometry, or pose.
The H1 optical check selects and pauses Waves, so unrelated motion cannot
fake a reflection change. The 390px layout must retain the heading and theme
controls in view. Pause checks open the tweak panel and use its real
background control.

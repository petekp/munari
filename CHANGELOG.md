# Changelog

## Unreleased

### Fixed

- On `/gpu`, a `Surface` without `size` follows its container's width while the
  scene shows it. It kept its first width when the window was resized or a phone
  turned. [A Surface adds one element to its parent](docs/authoring.md#a-surface-adds-one-element-to-its-parent)
  lists the layouts where it still keeps a width.

## 0.11.0 — 2027-01-01

**Sliders and search, number and date fields now work with the mouse on bent cards
and with snapDOM, as in Safari. On `/gpu`, `effects` replaces the `shadow` prop, and
you must compile your own materials again.**

### Upgrading from 0.10.x

Update `@petepetrash/munari` and `@petepetrash/munari-cli` together.

- On `/gpu`, the `shadow` prop of a `Surface` is gone. List `pageShadow()` in
  `effects`. It takes the same options:

  ```tsx
  // Before
  <Surface shadow>
  <Surface shadow={{ opacity: 0.4 }}>

  // After
  import { pageShadow, Surface } from '@petepetrash/munari/gpu'

  <Surface effects={[pageShadow()]}>
  <Surface effects={[pageShadow({ opacity: 0.4 })]}>
  ```

- Before you compile, copy `finish-opaque`, `finish-layered`, `finish-transmissive`
  and `lacquer-ltc` again if you have them, with `npx munari add <name> --force`.
  The old copies don't work with 0.11. This replaces your own edits.
- Then compile your own `/gpu` materials again, once:

  ```sh
  npx munari compile
  ```

  A file compiled by an earlier version is refused. Its Surface stays on the
  page, and an error names the material. If you copied a shader with
  `--no-source`, copy it again with `npx munari add <name> --no-source --force`.
- If your own finish calls `evalFinishStudioLighting` from
  `@petepetrash/munari-cli/finish-author`, pass `frame.keyColor`,
  `frame.rimColor` and `frame.panel` after `frame.rimDir`. If it uses
  `FinishUniforms`, add `grain: [1, 0]` to its defaults.
- If your own material works out the direction to the viewer, start at the
  camera's new place. On a long page, the camera no longer stands over the middle
  of the canvas:

  ```ts
  // Before
  const viewer = std.normalize(d.vec3f(0, 0, frame.camera.x).sub(worldPos))

  // After
  const viewer = std.normalize(frame.cameraPos.xyz.sub(worldPos))
  ```

- A three.js `SurfaceCanvas` starts with a field of view of 42 degrees, as on
  `/gpu`. It was 75, so your 3D objects look larger. Cards matched to the page
  keep their size. To keep the old view, set the angle yourself:

  ```tsx
  <SurfaceCanvas camera={{ fov: 75 }} />
  ```

- `carryToPlane` takes the canvas's viewport in place of the camera's distance:

  ```ts
  // Before
  carryToPlane(point, viewport.cameraZ, z)

  // After
  carryToPlane(point, viewport, z)
  ```

  `getCanvasViewport()` and `ctx.viewport` now include `cameraX` and `cameraY`.
  If you build a viewport by hand for `screenToPlane` or `planeToScreen`, add
  both. On three.js they are 0.
- On three.js, `onClick` on a group around a Surface no longer fires in
  `pointerMode="scene"`, as was already so in `"surfaces"`. Use `onPointerUp` on
  `Surface.Mesh`.
- On three.js, a mesh with `visible={false}` on a card no longer takes presses. If
  you used one as a wider press target, show it with opacity 0.
- A change to an `aria-*` or `data-*` attribute captures the content again only
  when a style rule or the capture reads that attribute. Ask for a new capture
  yourself after you edit a style rule in place, or when a script draws into a
  canvas in answer to the attribute. Call the function from `useSurfaceRefresh()`
  on three.js, or change `refreshKey` on `/gpu`.
- If you call `bakeEnvironment` or `useBakedEnvironment` from `/advanced`,
  reflections of your scene or texture look blurrier, mostly at a `roughness` of
  0.1 to 0.8. Lower the `roughness` to get the old look back.
- Finishes look different, most of all near-black and matte ones. Changed, below, says
  how. Check yours.
- `lastGpuPassMs()` is gone from the `/gpu` renderer. `/gpu` pages no longer ask for
  GPU timestamps.

Files you copied stay as they are until you copy them again:

- `npx munari add finishes --force` brings two new presets and new settings for
  eight others. It replaces your edits to `finishes.ts` and adds `inks.ts`. Import
  `inks` from `./inks` after that.
- `npx munari add glass --force` brings a glass recipe that builds its shaders
  before the first draw. It has a fifth file, `glassSdfUploads.ts`.

### Added

- `edgeLight()` draws a bright line on a card's rounded outline and a soft glow
  around it, lit by the canvas's key light. List it in `effects` on either entry.
  The corners come from your CSS `border-radius`.
- `defineSurfaceEffect` makes an effect of your own for the `effects` list. See
  [the guide](https://github.com/petekp/munari/blob/main/docs/surface-effects.md).
- On `/gpu`, `Surface.View` shows a live control in a second place, such as a
  settings slider in a toolbar. Put the content in `Surface.HTML` inside a
  `Surface.Root`, and name the control with `data-munari-anchor`. Both places use
  the same HTML control, so its value and focus stay one.
- `lighting.panel` gives glossy finishes a bright rectangle to reflect, like a
  window. Place it by angle or at a light from `createSurfaceLight()`. Matte cards
  are slightly darker while a panel is set, because it replaces the gray one that
  also lit them.
- `lighting.rim.direction` aims the rim light. `lighting.key.color` and
  `lighting.rim.color` color the two lights. `createSurfaceLight()` takes `color`
  too, and `set({ color })` changes it without a React render.
- `detail.angle` turns a finish's relief, in degrees clockwise. Brushed grooves
  can now run up and down. Glass on `/gpu` draws no `detail`, so it ignores the
  angle.
- The finish presets have `lacquer-black` and `titanium-brushed`.
- On `/gpu`, a `Surface` that holds only a plain `<img>` can show in the scene
  without a capture engine, as in Safari without snapDOM. One that holds only a
  plain `<video>` can too, also with snapDOM. The status that
  `onStatusChange` gets then has the `engine` `"direct-media"`. An animated image
  stands still in the scene.
- On `/gpu`, `Surface.Prewarm` compiles the shaders of a card that is not on the
  page yet, such as one that mounts when it is pressed. Cards on the page need no
  prop (see Changed).
- `followPress` follows a drag and ends it once, also when the context menu or
  another window takes the release. Both entries export it.
- On `/advanced`, `withHandTime` gives an event you copy the time of the user's
  own event. `createFrameStepClock` gives the time step of each frame.
- An `ElementRasterizer` can have `release(image)`, called once Munari is done
  with an image, and `leavesOut(element)`, which says which canvases its image
  leaves out.

### Changed

- Finishes look nearly the same on three.js and `/gpu`, apart from Frosted glass.
  Check yours after you update:
  - Near-black colors are lighter, and close to the color you ask for.
  - On `/gpu`, matte finishes are darker. Clear coats and glass reflect the light
    more sharply.
  - On three.js, brushed metal is less bright under a point light, and tinted
    glass is lighter. The rounded edge of a flat card with `placement="manual"` is
    half as strong, because it used to be drawn twice.
  - On a curved card, the highlight slides along the curve as one smooth shape.
  - Smooth light on a dark card shows no color bands.
- On `/gpu`, text and pictures behind Frosted glass blur smoothly. They used to
  show a pattern of dots, and dark text came out too dark.
- On `/gpu`, a card that rests on the page compiles its shaders while its canvas
  draws nothing, so the first press no longer freezes Safari. A press in the first
  seconds of a visit still can. A page whose cards never lift now downloads their
  drawing code too, once it is idle: 54 kB gzipped for a card with a finish, a
  shadow and an edge light.
- On `/gpu`, turned and bent cards have smooth edges, and text on a card tilted
  far away is sharper.
- On `/gpu`, a folded card with a finish hides its own far side. A finish with
  `color: null` still shows it, and glass can. Of two cards, the one drawn later
  lies on top as a whole. `renderOrder` decides first, then the height of each
  card's center. Cards whose materials write depth used to cut through each other.
- On `/gpu`, a raised card or a reflection on a long page no longer jumps while
  the page scrolls. A long canvas with raised or tilted cards now draws during the
  scroll to do this.
- On `/gpu`, a page shadow added to a card in the scene fades in. A landing card
  keeps its shadow until the page shows it again, also when the same render
  removes it.
- A canvas at rest draws for a scroll only when the scroll can change the scene.
  One with an `onFrame` draws while the page scrolls, so content you place by a
  scroll offset keeps up. A box that scrolls beside the canvas no longer makes it
  draw.
- On `/gpu`, a canvas that draws during a scroll draws only the part near the
  window.
- With snapDOM on `/gpu`, a canvas captures more cards while the page rests, so a
  scroll stops less often.
- With snapDOM, a slider thumb or anything else you drag on a card follows the
  hand more closely. The wait between captures depends on how long the last one
  took. It was always 150 ms.
- With snapDOM, a capture waits for the browser's next frame, so a press shows its
  effect on the page sooner. A typed letter shows in the scene about 14 ms later.
- With snapDOM, a lift no longer captures content again when it looks as it did,
  unless it holds focus, a selection or a `<canvas>`.
- In the scene, a button looks pressed once a finger has rested on it for 100 ms,
  and for a moment after a quicker tap. A touch that scrolls shows no press.
- On three.js, hovering, pressing, typing and scrolling in a large card take less
  main-thread time. Moving the mouse to the next row of a 1,000-element card went
  from 27.3 to 15.1 ms (M5, Chrome 159).
- On three.js, changing the key light between a point and a softbox, or adding a
  panel, no longer freezes the page. The new light appears a little later, on all
  cards at once.
- On `/gpu`, a bent card at rest takes less GPU time, and its move to the canvas
  is spread over several frames. With `exclusive={false}` and a finish, it can
  appear up to half a second later. In `onFrame`, `geometry.indexBuffer` and
  `geometry.indexCount` can change between frames.
- On three.js, the `finishes` prop of `Surface.Prewarm` covers only meshes of one
  cell. A mesh with more cells builds its finish at its first draw.
- An error in your `onPresentationChange`, `onStatusChange` or `onRendererLost`
  goes to `reportError`, and Munari keeps drawing. On `/gpu`, a draw that throws
  in every frame now reports it in every frame. The canvas used to stop.
- When code that Munari loads on demand fails to download, Munari tries again
  until it arrives. Each outage reaches `reportError` once, in production too. A
  `/gpu` canvas whose engine fails to download keeps its cards on the page, and
  starts once the code arrives.

### Fixed

Controls in the scene:

- A range slider moves when you press or drag it on a bent card or with snapDOM,
  as in Safari. It used to take focus and keep its value.
- On those cards, the mouse now works on the clear button of a search field, the
  arrows of a number field and the icon of a date or time field. A tap on a date
  or time field opens its picker, and Safari no longer opens it off screen. A
  finger still can't use the clear button or the arrows. A mouse press on a
  number, date or time field no longer reaches `onPointerDown` on the mesh.
- On three.js, a 3D object with a pointer handler on a card takes its own click,
  tap and drag. The HTML behind it used to get them. A finger that drags it keeps
  the page still, and it gets `onPointerCancel` when the browser ends the press.
- On `/gpu`, a form field keeps its value, focus and selection while its card
  lifts and when the GPU recovers from a loss.
- A drag that starts on a label selects what the page selects, also when a
  `::before` or `::after` covers the label's text. A press on a picture leaves the
  selection alone.
- `data-pointer-focus` is set before your focus handlers run, so they can tell a
  press from the keyboard.

Presses, drags and hover:

- A long press, or a tap on a busy page, no longer also clicks the page behind the
  card.
- A press reaches only the thing you pressed. A Close button that removes its card
  no longer clicks the object behind it.
- A finger that drags content with `touch-action: none` no longer scrolls the
  page.
- On `/gpu`, a drag stays with its content past the edge of the card, until the
  finger lifts. On both entries, content that captures the pointer itself keeps
  it.
- A second finger no longer presses what is behind a Surface that another finger
  holds.
- A control that you throw moves at the hand's real speed on a busy page.
- The page beside a Surface scrolls at once in Chrome, even while scripts are
  busy. A page with draggable content or a slider in the scene can still wait on a
  touch screen.
- On `/gpu`, content gets one `wheel` event for each turn of the wheel that it
  does not use. It used to get two.
- On `/gpu`, an iPhone could drop a tap made while the page still scrolled. The
  canvas now waits for that tap's click. This has not been tried on a real iPhone.
- With snapDOM, as in Safari, a finger held still on a card in the scene no longer
  selects the text behind it.
- A card that moves under a still mouse shows its hover at once, and loses it when
  it leaves. On three.js, a card that bends when hovered no longer flickers.
- A lifted card stops looking pressed when the tap that touched it ends.
- With HTML-in-canvas, a click on an empty part of the page no longer presses a
  card's hidden HTML.
- A click on the part of a button that sticks out of its parent reaches that
  button.
- A `Dial` settles when the browser cancels a finger that turns it.

Captures in Safari and with snapDOM:

- In Safari, a page used more memory with every capture and never gave it back.
  Munari now loads its captures in an empty, hidden `<iframe>` that it replaces
  from time to time. You will see it in DevTools beside `<body>` while a Surface
  is mounted. It takes no space or focus. Content with a `<canvas>` that keeps
  changing still adds to Safari's memory.
- In Safari, box, inset and text shadows in a captured card match the page. They
  were the wrong size, upside down and cut off. A box with an `opacity` below 1 no
  longer shows its shadow through itself. On iOS, a card with both a `box-shadow`
  and a `drop-shadow()` still draws the `drop-shadow()` upside down.
- In Safari, a field listed in `isolatedTextInputs` keeps its background and text
  while you type.
- A slider you styled with `appearance: none` keeps its look in Safari and
  Firefox, and a styled color button keeps its frame in Safari.
- Capturing one field alone no longer logs a false `munari-input-height-unpaired`
  warning.

Drawing:

- On 1.5x and 3x screens, content no longer loses a row of pixels or goes soft as
  it moves between the page and the scene. With snapDOM at 1.5x, selected text can
  still differ by a few pixels.
- Text no longer moves by a fraction of a pixel when a card lifts beside a style
  sheet that scripts can't read, such as Google Fonts. Large cards on such a page
  copy faster.
- An element copy takes `::before` and other pseudo-element styles from `@import`
  sheets.
- On three.js, a rounded card with a CSS shadow or outline no longer shows it
  inside its corners.
- On three.js, a card no longer goes blank for a frame during a lift when the
  canvas and the display have different pixel ratios.
- On three.js, a Surface under an orthographic camera is captured at the size it
  has on screen, also after the camera zooms.
- On three.js, a double-sided card stays on screen while its finish changes.
- On three.js, several canvases on one page can draw glass. `text: 'lit'` on glass
  over an empty canvas no longer washes out the page behind it.
- On three.js, lifting a card whose material keeps textures in `userData` no
  longer freezes the page.
- On `/gpu`, a Surface that changes its own size in `onFrame` with `flushSync` no
  longer costs the whole canvas a frame.
- On `/gpu`, a renderer that lost its GPU device is disposed, so its `onDispose`
  hooks run.
- An animation that starts on an idle canvas begins with a step of one display
  frame. It used to jump by up to 33.3 ms.

Release 0.10.0 is in [docs/changelog-0.10.md](https://github.com/petekp/munari/blob/main/docs/changelog-0.10.md), release 0.9.0 is in [docs/changelog-0.9.md](https://github.com/petekp/munari/blob/main/docs/changelog-0.9.md), releases 0.8.0 and 0.8.1 are in [docs/changelog-0.8.md](https://github.com/petekp/munari/blob/main/docs/changelog-0.8.md), releases 0.7.0 and 0.7.1 are in [docs/changelog-0.7.md](https://github.com/petekp/munari/blob/main/docs/changelog-0.7.md), releases 0.6.0 to 0.6.2 are in [docs/changelog-0.6.md](https://github.com/petekp/munari/blob/main/docs/changelog-0.6.md), release 0.5.0 is in [docs/changelog-0.5.md](https://github.com/petekp/munari/blob/main/docs/changelog-0.5.md), and releases 0.4.1 and earlier are in [docs/changelog-0.4-and-earlier.md](https://github.com/petekp/munari/blob/main/docs/changelog-0.4-and-earlier.md).

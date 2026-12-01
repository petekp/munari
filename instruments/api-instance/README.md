# api-instance lifecycle

`npm run probe:api-lifecycle` checks initial scene entry, late hosts, renderer
loss, unmount, and native fallback while retaining editable content and focus.
Its refresh fixture uses both capture engines to check canvas pixels whose HTML
did not change, stable presentation state, and source cleanup after unmount.
Those refresh samples come from source canvases, not the final framebuffer.

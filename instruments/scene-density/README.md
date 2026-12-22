# scene-density

Whether Genie's minimized window captures and Flight's floating card follow a
device pixel ratio change from 1 to 2 without an unrelated re-render
(decisions.md #44). Run `npm run probe:scene-density`. It fails when a scene
keeps the old scale. With `SCENE_DENSITY_FAULT=render-read` it serves both
scenes reading `window.devicePixelRatio` at render and passes only if both
keep the old scale. Chrome's emulated scale fires no media-query change, so
the probe dispatches a resize event instead; a real move between displays is
not exercised.

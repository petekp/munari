# First tap and touch scrolling

These checks load eighteen `/gpu` cards, seven with playing video, on a slow connection. They tap a checkbox while the page loads, then scroll by touch. CI runs none of them. Run `npm run build` first.

```sh
node instruments/gpu-mobile-touch/run.mjs --emulated
node instruments/gpu-mobile-touch/run.mjs --android
```

`--emulated` uses desktop Chrome with a phone's viewport, 4x CPU throttling and a slow network. `--android` uses a phone connected by ADB with Chrome open. `MUNARI_ANDROID_SERIAL` picks the phone.

The tap must check the original checkbox, and that element and its value must survive the run. The cards must stay with the page to within 3 px, show no blank, and show HTML no more than 300 ms old.

- `--hold-adapter` delays the GPU until after the tap, which tests input without a renderer.
- `--blur-before-enhanced` clears the focus before the second scroll.
- `--visible-media` loads distant videos only as they come near. `MUNARI_MOBILE_NATIVE_LAZY=1` uses the browser's `loading="lazy"` for that. Set only one.
- `MUNARI_MOBILE_DIST` picks another build, and `MUNARI_MOBILE_TRACE=1` saves a timeline.
- `MUNARI_MOBILE_PAUSED_MEDIA=1` pauses the videos. The run then fails if a paused video counts as playing.

## By hand on a phone

Each server prints its address and results folder.

- `MUNARI_MOBILE_BIND_ADDRESS=<private address> node instruments/gpu-mobile-touch/manual.mjs` serves a page with instructions. Plain HTTP shows the native fallback.
- `node instruments/gpu-mobile-touch/graphics/serve.mjs` serves video cards with a shader. It needs FFmpeg and an HTTPS proxy the phone trusts. `MUNARI_GRAPHICS_HOST` names the proxy, and `MUNARI_GRAPHICS_PORT` and `MUNARI_GRAPHICS_RESULTS` set the port and folder. `graphics/report.mjs <trial.json>` judges a run.
- On that server, `/comparison.html` compares native video with two shaders, and `pairedResults.mjs comparison <result.json>` reports it. `/voiceover.html` is a VoiceOver task. Write down what VoiceOver says, because the page cannot record it.
- `coldOrigin.mjs` serves the first-load page on `127.0.0.1`, at `MUNARI_COLD_PORT` or a free port. It needs FFmpeg, and an HTTPS proxy with HTTP/2 that the browsers trust. `coldStart.mjs <https origin> <folder>` loads it in fresh browsers, and `pairedResults.mjs cold <folder>` reports the result.

## Limits

- One run is one trial on one device. It gives no range for other users.
- Emulation says nothing about a phone's GPU, video decoder or display.
- Browser timestamps do not say when the display showed a frame.
- A recording with a missing frame cannot show the worst drift.

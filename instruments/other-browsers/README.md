# other-browsers

CI gate: a Surface works in Firefox and WebKit. `npm run gate:other-browsers`.
Every other browser gate runs in Chrome.

`playwright-core` is pinned at 1.61.0, whose Firefox is 151, the last one it
ships without CSS Typed OM. That is the browser munari 0.8.0 crashed in.
A newer Firefox would not notice that crash.

It needs Playwright's own builds, at the versions `playwright-core` names:
`npx --no -- playwright-core install firefox webkit`, with `--with-deps` on
Linux. It drives them with `playwright-core` because puppeteer-core, which the
other gates use, cannot drive WebKit.

In each browser one Surface mounts, lifts into a three.js scene through
snapDOM, counts one click on its button there, takes typing in its field and
lands on the page, then unmounts. Anything thrown or logged as an error fails the case it
happened in. The click is a trusted mouse click on the canvas; the button gets
the relay's synthetic one. A `/gpu` Surface, asked to show in the scene with no
WebGPU adapter, stays on the page and takes a click. The gate takes the
adapter away where the browser has one, as WebKit does on macOS.

In the scene and again after landing, screenshots must show the card's colour
and something else where the button and the field are. In the scene they must
also show the typed text. The gate compares no other pixels and says nothing
about capture sharpness, placement or timing. It does not see an error raised
after a page has unmounted, or a library warning.

`npm run gate:fault -- other-browsers typed-om-assumed` restores the munari
0.8.0 crash, which must fail Firefox at mount. `relay-loses-click` drops the
relayed click, which must fail the click case in both browsers.

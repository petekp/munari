# Payload budget

`npm run gate:payload` measures what each public import costs a consumer, in
gzip bytes. Run `npm run build` first: it measures `packages/react/dist`, the
package that is published. Eight small apps in `instruments/payload/entries/`
import it through the published specifiers and Vite builds each in production
mode. The size is the entry chunk plus every chunk it imports statically. A
chunk reached only through a dynamic `import()` is listed as deferred and not
counted, which is how `/snapdom` shows that it leaves the input-region
rasterizer out until `isolatedTextInputs` content is captured.

`lazyCanvas` renders a `Surface` and loads `SurfaceCanvas` through
`React.lazy`, from `entries/deferred/`. Its size is the first page of an app
that mounts the canvas later, so it fails when page-side Surface code imports
three's renderer, TSL or R3F again. Before Surface's scene components moved
behind `surfaceSceneLookup.tsx`, that first page measured 529.0 kB of the
531.6 kB the `surface` entry ships. With the split, it measures 189.6 kB. A static import of `SurfacePrewarm` in
`Surface.tsx` measures 519.5 kB; that fault was run on 2026-11-25 and the check
failed on `lazyCanvas`.

`dynamicDriver` and `dynamicVideo` call `createDynamicManifestDriver` with a 2D slot and
with a `video-copy` slot. The video draw code (`videoDrawCoordinator` and `videoCopy`)
loads through a dynamic `import()` when a material with a video slot is created, so
neither entry counts it: 82,937 and 82,943 B against 83,575 and 83,580 B when it was
imported statically. A static import of `videoDrawCoordinator` in `dynamicTextures.ts`
measured 84,750 and 84,756 B on 2026-12-05, 838 and 836 B above the entries'
sizes that day, and the check failed on both. Each limit sits 300 B above those
sizes, and `tests/boundary.test.ts` fails on the same import without a build.

The gate refuses to run on a Node major other than the one the `payload-budget` job
of `ci.yml` sets up (Node 24). gzip output depends on the zlib in Node: at one commit
Node 25 read 172 B lower on the two dynamic driver entries and 1,441 B lower on `surface`
than CI does, and a budget that passed there failed in CI. Where the default Node is
another major, run `npx -y -p node@24 npm run gate:payload`; `.nvmrc` names the version.

Each entry passes while it stays at or under its recorded size plus its margin
in `budgets.json`. A failure names the entry. The margins are 1 kB for the two
small entries (`advancedKernel`, `snapdomDefault`), 950 B for the two dynamic driver
entries, 2.6 kB for `surface` and 2 kB for the others. The dynamic driver margins
started at 400 B and took 250 B for three fixes: keeping the text selection across a
handoff, keeping a held bend deformed, and cutting the backing store exact at rest.
On 2026-12-05 the recorded sizes of `dynamicDriver`, `dynamicVideo` and `surface`
rose by their measured overage (325, 327 and 642 B), and their margins by 300 B of
headroom for the handoff fixes still to land. On 2026-12-06 `surface` rose again
by the corner-mask fix's overage (12 B), and its margin by another 300 B of headroom.
The margins absorb a dependency patch release and are far below what a change of
imports costs: a kernel entry that also imports `Surface` measures 224 kB, and
an eager rasterizer import adds 7.4 kB to `snapdomDefault`. Both faults were
run on 2026-11-22 and the check failed on the named entry each time.

The sizes are gzip over the tsdown output staged by `stage-manifest.mjs`, with
Vite 8.2.0, `three` 0.186.1, `@react-three/fiber` 9.8.1 and snapDOM 3.8.2 from
the lockfile. After a dependency upgrade or an intended change of imports,
re-measure and update `budgets.json` in the same commit. The check has no
browser, so it says nothing about whether a page behaves. CI runs it as the
`payload-budget` job after `checks`.

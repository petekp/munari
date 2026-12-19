# Payload budget

`npm run gate:payload` measures what each public import costs a consumer, in
gzip bytes. Run `npm run build` first: it measures `packages/react/dist`, the
package that is published. Each small app in `instruments/payload/entries/`
imports it through the published specifiers and Vite builds each in production
mode. Each entry has two sizes. The loaded size is the entry chunk plus every
chunk it imports statically. The deferred size is the sum of the chunks reached
only through a dynamic `import()`, which a page downloads when it first uses
that feature. Keeping them apart is how `/snapdom` shows that it leaves the
input-region rasterizer out until `isolatedTextInputs` content is captured, and
it keeps a deferred growth from hiding in a loaded saving.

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
it counts in each entry's deferred size, not its loaded size. A static import of `videoDrawCoordinator` in `dynamicTextures.ts`
added 838 and 836 B to the two entries on 2026-12-05, and the check failed on both.
`tests/boundary.test.ts` fails on the same import without a build.

The gate refuses to run on a Node major other than the one the `payload-budget` job
of `checks-and-capture.yml` sets up (Node 24). gzip output depends on the zlib in Node: at one commit
Node 25 read 172 B lower on the two dynamic driver entries and 1,441 B lower on `surface`
than CI does, and a budget that passed there failed in CI. Where the default Node is
another major, run `npx -y -p node@24 npm run gate:payload`; `.nvmrc` names the version.

`budgets.json` records, for each entry's `loaded` and `deferred` size, the
measured size (`recordedBytes`) and its headroom (`headroomBytes`); the limit is
their sum. The gate prints one row per entry and size: the size it measured, the
recorded size, the headroom, the limit and the bytes left under it. A size fails
above its limit, and the failure names the entry and the size. A size also fails
when it measures more than 100 B under its recorded size
(`SHRINK_SLACK_BYTES` in `budget.ts` says why that number). Run
`npm run gate:payload -- --record` and commit `budgets.json`: it lowers each
recorded size that measured more than 100 B under it, so the saving lowers the
limit. It never raises one, and it writes nothing while any size is over.
Raising a recorded size or a headroom is a hand edit that needs the owner's yes.

The headrooms are far below what a change of imports costs: a kernel entry that
also imports `Surface` measures 224 kB, and an eager rasterizer import adds 7.4 kB
to `snapdomDefault`. Both faults were run on 2026-11-22 and the check failed on
the named entry each time.

The sizes are gzip over the tsdown output staged by `stage-manifest.mjs`, with
Vite 8.2.0, `three` 0.186.1, `@react-three/fiber` 9.8.1 and snapDOM 3.10.0 from
the lockfile. After a dependency upgrade or an intended change of imports,
re-measure and update `budgets.json` in the same commit. The check has no
browser, so it says nothing about whether a page behaves. CI runs it as the
`payload-budget` job after `checks`.

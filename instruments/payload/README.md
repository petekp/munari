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

## The two checks

Each size is judged twice, and fails on either check.

The growth check compares each size with the same size at the base commit. A
size fails when it grew more than 512 B over the base (`GROWTH_ALLOWANCE_BYTES`
in `budget.ts` says why that number). A change that means to grow a size by
more says so in a commit message, on a line of its own:

```
payload-growth: gpuSurface loaded +900
```

The line names the entry, the size (`loaded` or `deferred`) and the growth it
accepts in bytes. The gate reads such lines from every commit between the base
and the measured commit. A line raises that one size's allowance to its number.
A line that does not parse, or that names no entry, fails the gate. A saving
needs no line and no edit: it lowers main's sizes, and every later change is
compared with those.

The ceiling check compares each size with its ceiling in `budgets.json`. A
size over its ceiling fails, whatever the growth lines say. Raising a ceiling
is a hand edit of `budgets.json` with a measured reason, and a rise of more
than 10 KB needs the owner's yes.

## The base

On a pull request, CI compares the merge commit GitHub builds with the main
commit it sits on, so a pull request is charged only with its own change, and
landing another pull request moves both sides of the comparison. On a push to
main, CI compares the new main commit with the one it replaced, which covers
every commit the push added.

Every CI run saves its measured sizes as the artifact `payload-sizes-<sha>`
for 90 days, and CI's gate reads the base's sizes from that artifact through
`gh`: it downloads the artifact's zip by id and reads it with `unzip`. When
no saved sizes serve, the gate checks out the base in a temporary worktree, installs and builds it, and measures it. That happens when the
base's own run has not finished, was made before CI saved sizes, or measured
on another Node major. When neither gives sizes, the gate fails. The first
line of its output names the base and where its sizes came from.

Run without `--base`, the gate compares with the merge base of `HEAD` and
`origin/main`, so a branch is judged on its own commits, as CI judges it.
Fetch `origin/main` first. Pass `--base <commit>` to compare with another
commit. Growth lines count only once they are committed.

A local run finds its base the same way (`--base-sizes saved-or-built`, the
default), so it needs `gh` signed in to read the saved sizes. A Mac gives CI's
bytes: at c10776ce, 9f7891b5 and 903bd630, every size matched CI's Linux run
(2026-12-23). Install from the lockfile with `npm ci` first, because another
version of a dependency changes the sizes. `--base-sizes saved` reads only saved
sizes, and fails when none serve.

## Ceilings

Each ceiling is the CI measurement at 2cfe050f plus a margin that follows the
entry's role, rounded up:

| Sizes | Margin | Why |
|---|---|---|
| Deferred sizes of `advancedKernel`, `bakedEnvironment` and `encodedOutput` | 0 B | These entries load nothing on demand, so any deferred chunk is a new split. |
| Sizes under 40 kB: `advancedKernel` loaded, and the deferred sizes of `elementCapture` and `snapdomDefault` (the input-region rasterizer and the selection code) and `surface` | 512 B, rounded up to 500 B | The kernel without a renderer, or a small chunk that loads for one feature. |
| Feature entries from 80 to 210 kB | 1 kB, rounded up to 500 B | Each holds one binding or capture path, which most library changes touch. |
| `surface` loaded, `bakedEnvironment` loaded, `lazyCanvas` deferred (300 to 570 kB) | 1.5 kB, rounded up to 500 B | Each holds nearly the whole library, so every change lands in it. |

A change of imports moves a size by far more than these margins: a kernel
entry that also imports `Surface` measures 224 kB, and an eager rasterizer
import adds 7.4 kB to `snapdomDefault` (both run on 2026-11-22).

## Entries

`lazyCanvas` renders a `Surface` and loads `SurfaceCanvas` through
`React.lazy`, from `entries/deferred/`. Its size is the first page of an app
that mounts the canvas later, so it fails when page-side Surface code imports
three's renderer, TSL or R3F again. Before Surface's scene components moved
behind `surfaceSceneLookup.tsx`, that first page measured 529.0 kB of the
531.6 kB the `surface` entry ships. With the split, it measures 189.6 kB. A static import of `SurfacePrewarm` in
`Surface.tsx` measures 519.5 kB; that fault was run on 2026-11-25 and the check
failed on `lazyCanvas`.

Do not alias `three` to `three/webgpu` to shrink these sizes. R3F imports bare
`three` and passes all of it to `extend`, so an app ships three's
`WebGLRenderer` too. `three/webgpu` exports no `WebGLRenderer`, so a global alias
breaks builds that use drei, and an alias for R3F alone breaks a `<Canvas>`
without a `gl` factory at run time.

`dynamicDriver` and `dynamicVideo` call `createDynamicManifestDriver` with a 2D slot and
with a `video-copy` slot. The video draw code (`videoDrawCoordinator` and `videoCopy`)
loads through a dynamic `import()` when a material with a video slot is created, so
it counts in each entry's deferred size, not its loaded size.
`tests/boundary.test.ts` fails on a static import of it without a build.

## Faults

CI runs three faults after the gate, each with `npm run gate:fault -- payload
<fault>` (`faults.mjs`). Each builds the library with the video draw code
imported statically, in a temporary worktree of `HEAD`, and commits that
change there with its growth lines. In CI at 2cfe050f, that grew the loaded
size of `dynamicDriver` by 993 B and of `dynamicVideo` by 994 B. Each ceiling
the fault build passes is raised to its size, so only
`video-static-over-ceiling` depends on a ceiling.

- `video-static` has no growth line and a base no CI run saved. The gate must
  build that base and fail both sizes on growth.
- `video-static-wrong-lines` has a line that misspells the entry and a line
  that accepts 700 B. The gate must fail the misspelled line and both sizes.
- `video-static-over-ceiling` accepts both growths and sets one ceiling 1 B
  under its size. That size must fail on its ceiling, and the other must pass.

A fault runs on the committed `HEAD`, so commit a change before running one
locally.

## Node version

The gate runs only on the Node major the `payload-budget` job of
`checks-and-capture.yml` sets up (Node 24), and only with the zlib that ships
inside Node, because gzip output depends on the zlib. Homebrew builds its Node
against the system's zlib, which on macOS is 1.2.12. At 9f7891b5, Homebrew's Node
24 read `surface` 1,753 B lower loaded and 361 B higher deferred than CI
(2026-12-23). Where the default Node is another major or comes from Homebrew, run
`npx -y -p node@24 npm run gate:payload`.

The sizes are gzip over the tsdown output staged by `stage-manifest.mjs`, with
the Vite, `three`, `@react-three/fiber` and snapDOM versions in the lockfile.
The check has no browser, so it says nothing about whether a page behaves. CI
runs it as the `payload-budget` job after `checks`.

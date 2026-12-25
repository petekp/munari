# Payload budget

`npm run gate:payload` measures the gzip bytes each public import costs an app. Run `npm ci` and `npm run build` first, because it bundles `packages/react/dist` with the versions in the lockfile.

Each file in `entries/` is a small app that Vite builds for production. Each has two sizes. The loaded size is the first chunk and everything it imports statically. The deferred size is everything behind a dynamic `import()`.

## The two checks

**Growth.** A size fails when it is more than 512 B over the same size at the base commit. To grow it by more, say so in a commit message, on a line of its own:

```
payload-growth: gpuSurface loaded +900
```

The line names the entry, the size and the bytes it may grow. Only committed lines count, and a line that does not parse fails the gate.

**Ceiling.** A size over its number in `budgets.json` fails, whatever the growth lines say. Raise a ceiling by hand, with a measured reason. A rise of more than 10 KB needs the owner's yes.

Give a new ceiling a small margin over the measured size: about 500 B under 40 kB, 1 kB for one feature and 1.5 kB for an entry that holds most of the library. Give none to an entry that should load nothing on demand.

## The base

CI compares a pull request with the main commit it merges into, and a push with the commit it replaced. A local run uses the merge base with `origin/main`, so fetch first, or pass `--base <commit>`.

The base's sizes come from the artifact its CI run saved, which needs `gh` signed in. If there is none, the gate builds the base in a temporary worktree. `--base-sizes saved` skips that build and fails instead.

Use the Node major CI uses, with its own zlib. Homebrew's Node uses the system's zlib and gives other sizes, so run `npx -y -p node@24 npm run gate:payload` there.

## Entries that guard a split

- `lazyCanvas` loads `SurfaceCanvas` later. It grows when page-side Surface code imports three's renderer, TSL or React Three Fiber statically.
- `dynamicDriver` and `dynamicVideo` grow when the video draw code stops loading on demand.

Do not alias `three` to `three/webgpu` to shrink a size. React Three Fiber passes all of `three` to `extend`, and `three/webgpu` has no `WebGLRenderer`, so drei or a plain `<Canvas>` breaks.

## Faults

`npm run gate:fault -- payload <fault>` runs `video-static`, `video-static-wrong-lines` or `video-static-over-ceiling` (`faults.mjs`). A fault builds the committed `HEAD`, so commit first.

No browser runs, so a pass does not show that a page works.

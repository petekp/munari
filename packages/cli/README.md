# @petepetrash/munari-cli

The `munari` command copies recipes into your app and compiles TypeGPU shaders for
[`@petepetrash/munari/gpu`](https://github.com/petekp/munari#readme).
For a built-in finish, shadow or edge light, install just `@petepetrash/munari`.
Add the matching CLI version when you need editable recipes or a custom shader.

You write a shader in TypeScript with [TypeGPU](https://docs.swmansion.com/TypeGPU/),
in a `*.material.ts` file. The compiler writes a `*.material.gen.ts` file beside
it that holds the finished WGSL. Import that generated file at runtime to keep
TypeGPU out of the browser bundle.

```sh
npm install @petepetrash/munari
npm install --save-dev @petepetrash/munari-cli
npx munari init
npx munari add foil
```

It needs Node 22.18 or later. [SKILL.md](SKILL.md) shows how to write a material.

## Commands

- `munari init` creates `munari.json`, which says where copied files go.
- `munari list [--json]` lists the shader presets and the other files you can copy.
- `munari add <names...> [--dir <path>] [--no-source]` copies presets into your project. `--no-source` copies only the compiled file.
- `munari compile [files...]` compiles `*.material.ts` files.
- `munari check [files...] [--deep]` fails when a compiled file is missing, was edited by hand, or does not match its source and compiler version. `--deep` compiles again and compares the result.
- `munari info [--json]` shows the CLI version, your configured paths and the state of each local material. `frameUniforms` gives the frame size in bytes, field order and types. For a field of type `struct`, look up its members in `structFields`.

Without file names, `compile` and `check` search the current folder and its
subfolders for `*.material.ts`. The search skips `node_modules` and, in a Git
repository, everything Git ignores. Elsewhere it skips `dist` and `.git`. A file
you name is always used.

## TypeScript

Keep `"skipLibCheck": true`, because the type declarations of `typegpu` 0.12.12
have errors of their own. With pnpm, also install `typegpu` as a dev dependency if
you edit `*.material.ts` files, so the editor can find its types.

## Imports for materials

- `@petepetrash/munari-cli/author` provides `defineGpuMaterial` to shade the captured HTML. Its `shades` array composes color functions in order at compile time. Use `defineManifestMaterial` for custom vertex and fragment stages.
- For a separate draw around the card, use `defineEffectMaterial` from the same entry. Pass its compiled manifest to a `defineSurfaceEffect` factory on `/gpu`. See [Surface effects](https://github.com/petekp/munari/blob/v0.11.0/docs/gpu-runtime.md#effects).
- `@petepetrash/munari-cli/finish-author` has the lighting that Munari's own finishes use.

## Frame uniforms

Import `surfaceLayout` from `@petepetrash/munari-cli/author` to read `surfaceLayout.$.frame` in a shader.
`npx munari info --json` reports the full layout. These fields cover common inputs.

| Field | Value |
|---|---|
| `mvp`, `modelWorld` | matrices |
| `size`, `viewport` | the card and the canvas, in CSS px |
| `radii` | corner radii in CSS px: top left, top right, bottom right, bottom left |
| `camera` | camera z, device pixel ratio, time in seconds, frame step in seconds |
| `cameraPos` | camera x, y, z in scene units. Start a direction to the viewer here: x and y change as a long page scrolls |
| `keyPos` | key light x, y, z in scene units, and brightness |
| `keySize` | key width and height, environment intensity, rim brightness |
| `rimDir`, `keyColor`, `rimColor` | rim light direction, and each light's color in linear rgb |
| `uvRect` | the bleed on each side, then the whole drawn size, as fractions of the card. `[0, 0, 1, 1]` without bleed |

A material that reads the time needs frames. Return `true` from the Surface's `onFrame`, or set `frameloop="always"`.

To read the capture yourself, use `sampleSurface(uv)`, or pass the uv through `surfaceTextureUv` first. The texture
can hold a margin around the card, so `munari check` rejects a raw read of `tex`.

## Sample the backdrop

Set `needsBackdrop: true` on the material. To sample what the canvas drew behind the card, convert `screenPos` to texture coordinates.

```ts
import tgpu from 'typegpu'
import * as d from 'typegpu/data'
import * as std from 'typegpu/std'
import { backdropLayout, sampleBackdropLinearLod, SurfaceFragmentIn } from '@petepetrash/munari-cli/author'

const sampleBehind = tgpu.fn([SurfaceFragmentIn], d.vec4f)((ctx) => {
  'use gpu'
  const pixels = std.textureDimensions(backdropLayout.$.tex)
  return sampleBackdropLinearLod(ctx.screenPos.xy.div(d.vec2f(pixels)), 0)
})
```

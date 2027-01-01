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

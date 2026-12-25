# Materials

Material presets for `@petepetrash/munari/gpu`, written in TypeGPU. Add one to your app by
name:

```sh
npx munari init
npx munari list
npx munari add foil
```

You get the source, `foil.material.ts`, and the compiled `foil.material.gen.ts` that you
pass to a Surface. After you edit the source, run `npx munari compile`. The
[CLI README](https://github.com/petekp/munari/blob/main/packages/cli/README.md) has the rest.

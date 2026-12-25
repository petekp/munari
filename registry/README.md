# Registry

Code you copy into your own app and edit. It is not a package you import. The `munari` CLI
carries a copy and adds an entry to your app:

```sh
npm install --save-dev @petepetrash/munari-cli
npx munari init
npx munari add glass
```

| Entry | What it is |
| --- | --- |
| [`materials/`](materials/README.md) | material presets for `/gpu`, each added by its own name |
| `behaviors` | springs, and `onFrame` helpers for `/gpu` Surfaces, such as a lift and a pointer tilt |
| [`finishes`](finishes/README.md) | tuned values for the `finish` prop, with text colors |
| [`glass`](glass/README.md) | glass panels for the Three.js entry |
| [`focus-orbit`](focus-orbit/README.md) | a camera rig for `FocusScene` on the Three.js entry |

Registry code imports only the published entries of `@petepetrash/munari` and
`@petepetrash/munari-cli`, their peer dependencies and, in materials, `typegpu`.

## Working on it in this repository

Most files have a twin in `apps/lab` that must stay byte-identical. The tests in
`tests/registry/` fail when the two differ, so edit both in one change.

# Consumer install check

Packs `@petepetrash/munari` and `@petepetrash/munari-cli`, installs them in projects outside this repo, and checks that they build and run. The opening comments of `run.mjs` and `faults.mjs` say what each stage and fault does.

```sh
npm run build
STRICT_CAPABILITY=1 npm run gate:consumer
```

- `gate:consumer:pack` skips the browser stage.
- Without `STRICT_CAPABILITY=1`, a browser with no HTML-in-canvas passes the browser stage without lifting a Surface.
- `KEEP_TMP=1` keeps the work folder.
- `CONSUMER_SMOKE_VERSIONS=newest` installs the newest released dependencies.

# Input regions

`npm run gate:input-regions` checks that a snapDOM capture that reuses cached parts of the form board in `../form-page` matches a fresh full capture, pixel for pixel. It runs with `REGION_STORAGE=gpu`, then `cpu`. Images go to `REGION_OUTPUT`, by default `/tmp/munari-input-regions`.

A field under an ancestor with opacity below 1 may differ by one level ([#105](../../docs/decisions/capture.md#105)).

Since Chrome 156, reading a GPU canvas with `getImageData` shifts its later translucent pixels by one level. So the probe reads a copy of the canvas.

## Faults

Set one to 1 with the storage shown, and the check must fail. The npm script sets the storage itself, so run the file:

```sh
REGION_STORAGE=cpu REGION_FREEZE_STYLES=1 node instruments/input-regions/run.mjs
```

| Setting | Storage | What it breaks |
| --- | --- | --- |
| `REGION_FREEZE_BACKGROUND` | cpu | Reuses an old background |
| `REGION_FREEZE_STYLES` | cpu | Reuses old styles |
| `REGION_SHIFT_PATCH` | gpu | Draws the changed part one pixel off |
| `REGION_REUSE_FAILED_CACHE` | gpu | Reuses a cache that failed |
| `REGION_LEGACY_VIEWPORT` | cpu | Restores the old viewport |
| `REGION_LOCAL_ORIGIN` | cpu | Draws each part from its own corner |
| `REGION_GPU_CARRY` | cpu | Carries pixels through a GPU canvas when the density changes |
| `REGION_IGNORE_INPUT_VERSION` | cpu | Shows an old frame |
| `REGION_AUTO_KERNING` | cpu | Changes the text's kerning |
| `REGION_KEEP_CARET` | gpu | Leaves the caret in the capture |
| `REGION_KEEP_SELECTION` | gpu | Leaves the selection in the capture |

`REGION_UNRECORDED_CASE=blur-typing` must also fail, and CI runs it. Two more settings need `cpu` storage and must pass. `REGION_UNKNOWN_VIEWPORT=1` is a short run that falls back to full captures. `REGION_NO_SCHEDULER=1` falls back to timers.

## Limits

- It checks the captured pixels, not the scene, input or a handoff.
- `REGION_STORAGE` picks where the canvas is stored. It does not imitate another GPU.
- A passing font case does not show that a font used only by the input is embedded.

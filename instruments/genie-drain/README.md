# Genie checks

| Command | What it checks |
| --- | --- |
| `gate:genie-film` | One video decoder and one canvas stay current through two minimize and restore cycles, then through a lost GPU device. A minimize must leave at the speed it goes on with |
| `gate:genie-film-context` | One cycle at 4x CPU throttle, then a lost device. The page must show the right picture from its first frame back |
| `probe:genie-film-soak` | The same over 24 cycles |
| `gate:genie-film-reorder` | A page change that swaps the title bar and the film moves the film's texture coordinates in the same handoff |
| `gate:genie-duplicate` | A restored window dragged at once leaves no copy behind, and can be minimized again |
| `gate:genie-shadow` | The window's shadow keeps its opacity through both handoffs |
| `gate:genie-pose-flash` | The first scene frame, and every later one, matches the window on the page |
| `gate:genie-restore-flash` | A restore shows nothing at the desk until the sheet arrives, and the sheet shows the window as it was minimized |

`gate:genie-film` and `gate:genie-film-context` run only by hand.

Every check but `gate:genie-film-reorder` records each page frame. A recording that misses one is made again, up to three times, and then the check fails. `gate:genie-restore-flash` allows three times `ROUNDS` recordings in all. On Linux, the film, duplicate and shadow checks need `CHROME_HEADLESS_SHELL`.

The context check uses 4x because at 6x all 6 recordings missed a frame (m2, 2026-12-12).

## Settings

- `gate:genie-pose-flash`: `POSE_MODES`, `POSE_WINDOWS` and `ROUNDS` pick and repeat cases, and `POSE_OUTPUT` sets the output folder.
- `gate:genie-restore-flash`: `ROUNDS`, `SLOWCPU` and `RESTORE_CAPTURE_FORMAT=jpeg|png`.

## Faults

Each must fail its check:

- `GENIE_FILM_FAULT=drop-frame` and `hole-at-wall`
- `GENIE_DUPLICATE_FAULT=drop-frame` and `left-behind-copy`. The second adds a copy to the page; it does not break the library.
- `GENIE_SHADOW_FAULT=drop-flight-frame` and `drop-reverse-frame`

The pose and restore checks also run their own controls on every run: an old pose, a blank texture, a late blank frame, and a window shown early.

## Limits

- The film checks sample 45 points of the picture, not every pixel.
- The pose check holds the window still, so it says nothing about motion or speed. Up to 2% of pixels may differ.
- The restore check judges the sheet only once it covers 95% of the desk.

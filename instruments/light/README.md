# Light

These checks load the Light demo, and `probe:room-opening` the room pages. CI runs none of them.

| Command | What it checks |
| --- | --- |
| `probe:light` | Light's shadows, selection and scrolling, narrow screens, a scaled frame, and Chrome without capture or without a GPU |
| `probe:heading-edges` | The edges of Light's heading |
| `probe:light-headline` | The headline against native text, its geometry and zoom |
| `probe:light-lamp` | The lamp's glass, filament and cord |
| `probe:lamp-quality` | The lamp's edges in a page zoomed to 3x |
| `probe:light-opening` | Light reveals on time, then stays still |
| `probe:room-opening` | The same for the room pages |

`node instruments/light-opening/profile.mjs` profiles the opening, and `mask-reuse.mjs` beside it checks that the headline's mask is rebuilt only when its glyphs change. [lab.md](../../docs/decisions/lab.md) gives the rules behind these checks.

## Settings

- `HEADED=1` shows Chrome at the display's density. `TEST_DPR` emulates another.
- `MUNARI_BACKEND=webgl2` checks the fallback.
- `STARTUP_CASES` picks opening cases. `PROFILE_BASELINE` and `PROFILE_PAIRS` compare two profiles.
- Output folders: `LIGHT_PROOF_OUTPUT`, `HEADLINE_OUTPUT`, `LAMP_OUTPUT`, `STARTUP_OUTPUT`, `MASK_OUTPUT`, `PROFILE_OUTPUT` and `ROOM_OUTPUT`.

`profile.mjs` refuses to run while the machine's one-minute load is above 75% of its cores.

## Limits

- Frame and GPU times describe one machine. On WebGPU the lamp's GPU time is not reported.
- The opening check reads recorded frames. It sets no speed limit.
- Nothing compares the shadows with a path tracer.

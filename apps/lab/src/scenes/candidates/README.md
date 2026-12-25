# Candidates

Seven interaction studies at `?scene=candidates&candidate=<id>`. They are lab examples, not
package API or registry entries.

| ID | What happens |
| --- | --- |
| `ripple` | a button press deforms its sheet |
| `billow` | the ripple effect on a single button |
| `unroll` | a dropdown rolls open and closed |
| `dissolve` | a card dissolves into particles and reassembles elsewhere |
| `analyze` | a read head moves across a code block |
| `copy` | a captured code block flies toward the cursor |
| `delete` | a row melts, shatters or peels away |

`candidateStage.tsx` holds the camera, the page measurements and the clocks that the Three.js
studies share. `copy` runs on `/gpu` and has its own canvas. Tuned values are in
`candidateTuning.ts`.

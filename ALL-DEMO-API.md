# Demo source map

Each demo below is a complete example of one feature. Run `npm run lab` and open
`?scene=<id>`, using the folder name as the id. For setup, start with the
[first Surface example](README.md#your-first-surface).

| To learn how to | Read | Entry |
| --- | --- | --- |
| Lift a card off the page, drag it and land it somewhere else | [flight](apps/lab/src/scenes/flight/Flight.tsx) | `/gpu` |
| Bend and tear a sheet of HTML | [tear-planner](apps/lab/src/scenes/tear-planner/TearPlanner.tsx) | `/gpu` |
| Deform HTML under a lens and keep its controls clickable | [fisheye](apps/lab/src/scenes/fisheye/Fisheye.tsx), [slider](apps/lab/src/scenes/slider/Slider.tsx) | `/gpu` |
| Draw an effect over text that stays selectable | [selection](apps/lab/src/scenes/selection/Selection.tsx) | `/gpu` |
| Change between two pieces of HTML through a shader | [refraction](apps/lab/src/scenes/refraction/Refraction.tsx) | `/gpu` |
| Use materials added by the CLI | [gpu-studio](apps/lab/src/scenes/gpu-studio/GpuStudio.tsx) | `/gpu` |
| Apply and adjust finishes | [finish-demo](apps/lab/src/scenes/finish-demo/FinishDemo.tsx) | `/gpu` |
| Line up 3D objects with HTML controls | [controls](apps/lab/src/scenes/controls/Controls.tsx), [knobs](apps/lab/src/scenes/knobs/Knobs.tsx) | Three.js |
| Keep a form's state while it bends as paper | [postcard](apps/lab/src/scenes/postcard/Postcard.tsx) | Three.js |
| Stick HTML notes to a 3D model | [review-notes](apps/lab/src/scenes/review-notes/ReviewNotes.tsx) | Three.js |
| Place many panels in a scene and move the camera between them | [workspace](apps/lab/src/scenes/workspace/Workspace.tsx) | Three.js |
| Use HTML as a texture while the page stays native | [marble-hand](apps/lab/src/scenes/marble-hand/MarbleHand.tsx), [plume](apps/lab/src/scenes/plume/Plume.tsx) | Three.js |
| Read captured HTML in your own render passes | [glass](apps/lab/src/scenes/glass/Glass.tsx) | Three.js |
| Put video on part of a Surface | [genie](apps/lab/src/scenes/genie/Genie.tsx) | Three.js |

The other scenes are in `LAB_SCENES` in [`App.tsx`](apps/lab/src/App.tsx).

# Demo source map

The lab is an application built with the public packages. Its demos include
local shaders, gestures and motion code. Follow their imports to see what you
can use directly and what the app supplies.

Run `npm run lab` and open `?scene=<id>` with a linked scene name below.
For setup, start with the [first Surface example](README.md#your-first-surface).

| To learn how to | Read | Entry |
| --- | --- | --- |
| Shade the words of an editable HTML heading | [home](apps/lab/src/scenes/home/HomeWords.tsx) | `/gpu` |
| Light a control panel from its brightness slider | [console](apps/lab/src/scenes/console/Console.tsx) | `/gpu` |
| Keep HTML buttons above a moving glass layer | [liquid-calendar](apps/lab/src/scenes/liquid-calendar/LiquidCalendar.tsx) | `/gpu` |
| Combine a page shadow, edge light and custom ring with app-driven motion | [effects](apps/lab/src/scenes/effects/Effects.tsx) | `/gpu` |
| Lift a card off the page, drag it and land it somewhere else | [flight](apps/lab/src/scenes/flight/Flight.tsx) | `/gpu` |
| Bend and tear a sheet of HTML | [tear-planner](apps/lab/src/scenes/tear-planner/TearPlanner.tsx) | `/gpu` |
| Deform HTML under a lens and keep its controls clickable | [fisheye](apps/lab/src/scenes/fisheye/Fisheye.tsx), [slider](apps/lab/src/scenes/slider/Slider.tsx) | `/gpu` |
| Draw an effect over text that stays selectable | [selection](apps/lab/src/scenes/selection/Selection.tsx) | `/gpu` |
| Change between two pieces of HTML through a shader | [refraction](apps/lab/src/scenes/refraction/Refraction.tsx) | `/gpu` |
| Use materials added by the CLI | [gpu-studio](apps/lab/src/scenes/gpu-studio/GpuStudio.tsx) | `/gpu` |
| Apply and adjust finishes | [finish-demo](apps/lab/src/scenes/finish-demo/FinishDemo.tsx) | `/gpu` |
| Line up 3D objects with HTML controls | [knobs](apps/lab/src/scenes/knobs/Knobs.tsx) | Three.js |
| Place many panels in a scene and move the camera between them | [workspace](apps/lab/src/scenes/workspace/Workspace.tsx) | Three.js |
| Use HTML as a texture while the page stays native | [marble-hand](apps/lab/src/scenes/marble-hand/MarbleHand.tsx), [plume](apps/lab/src/scenes/plume/Plume.tsx) | Three.js |
| Read captured HTML in your own render passes | [glass](apps/lab/src/scenes/glass/Glass.tsx) | Three.js |
| Put video on part of a Surface | [genie](apps/lab/src/scenes/genie/Genie.tsx) | Three.js |

The other scenes are in `LAB_SCENES` in [`App.tsx`](apps/lab/src/App.tsx).

# Focus orbit

A camera rig for a wall of panels in a `FocusScene`. It moves in when the reader engages a
panel, goes home on Escape, and turns when an arrow key finds nothing in view. Run
`npx munari add focus-orbit`, or copy `FocusOrbitRig.tsx`, `cameraPose.ts` and
`arcLayout.ts` together. The scene needs `<OrbitControls makeDefault />`. The
[focus guide](https://github.com/petekp/munari/blob/main/docs/focus.md) covers the focus API it uses.

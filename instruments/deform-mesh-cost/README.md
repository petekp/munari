# deform-mesh-cost

Run `npm run probe:deform-mesh-cost` to measure, in Node, the ms each
CPU-deformed scene mesh (genie, gpu-studio genie, tear planner, frontier peel,
postcard paper, review notes wrapped and peeling) spends per deform at the
segment counts its scene declares, at rest (a pose that moves no vertex) and
moving. `REPEATS` sets the runs. It asserts nothing and leaves out the
browser's upload of the positions.

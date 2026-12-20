// stress-page faults — the lab served with one library behavior broken, so
// gate:stress-page shows it catches that behavior's failure.
//
// Each fault names the section that must catch it (faults.mjs). Every other
// section must still pass under it, which is the evidence that one section's
// failure does not fail its neighbours.

export const faults = {}

export const sourcePatches = []

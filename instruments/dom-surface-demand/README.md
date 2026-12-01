# dom-surface-demand

`npm run gate:dom-surface-demand` changes and resizes a real Workspace panel
on a demand renderer. It locates an opaque patch in that panel's captured
source and projects it through the actual mesh to the screenshot. The displayed
pixel must match the changed source. Target paints must then settle in two
600 ms observation windows.

`DOM_DEMAND_STALE_UPLOAD=1` holds only that source's uploads after a verified
baseline. The source repaints while the display retains its old pixel; the
ordinary pixel assertions must fail. `DOM_DEMAND_OUTPUT` selects artifacts.
Other Workspace feeds can wake the shared renderer. This check proves the
target's displayed update, not that its paint is the only cause of a wakeup.
HTML-in-canvas capability is required for this evidence.

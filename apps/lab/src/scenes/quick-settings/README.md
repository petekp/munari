# Quick settings

Open `?scene=quick-settings` in the lab. Drag any setting by its icon or name
outside the panel. Keep using it while you search. Drag the floating icon
back into the panel or press × to put it away. Clicking a row icon also
toggles its pin. Clicking the name opens its group.

Only one control floats at a time. The settings affect this demo alone.

- Drag Brightness horizontally to adjust it. Move up while dragging for
  smaller steps. The lens compares the starting and current brightness.
- Pull Output volume down to zero to mute. The mark shows the level from
  before the drag. Click Muted to restore it, or drag away from the stop
  to set a new level.
- Drag a wallpaper thumbnail to reframe the photo behind the glass.
  Each photo remembers its crop until you reset the demo.
- Pin the focus timer and start it. Search for Sound, then pause the timer
  from its floating view.

The bottom handle closes the panel around the last setting you used.
Reverse the drag at any point. With no selection, or one result, closing
leaves just the search field.

Press ⌘K or Ctrl+K to search. Use the arrow keys to select a result and
Enter to focus its control. Tab to an icon and press Space to toggle its
pin. Escape cancels a drag or toggles the panel when idle.

## How it draws

[QuickSettings.tsx](QuickSettings.tsx) keeps the search field on the page.
One `Surface.HTML` holds the rows. Each row gets a `Surface.View`. The pin
is a second view of the widget inside a row. Its original HTML stays
mounted when the row leaves the results.

[The panel](quickSettingsMotion.ts) and [the pin](quickSettingsPin.ts)
supply the bounds for [one glass material](quickSettingsGlass.ts). The
material combines their outlines and samples the live controls from the
backdrop. The pin contracts around the icon when it crosses the panel.
The controls keep their original input targets.

[The adjustment gestures](quickSettingsAdjust.ts) drive the lens, crop and
volume stop. Without WebGPU or capture support the page keeps its HTML
controls, search and folding. Pinning and optical previews need the renderer.

## Wallpaper sources

The photographs and thumbnails are stored locally under the
[Unsplash License](https://unsplash.com/license).

| Wallpaper | Original |
| --- | --- |
| Pacific | [Ocean surface](https://images.unsplash.com/photo-1518837695005-2083093ee35b) |
| Highlands | [Mountain sunrise](https://images.unsplash.com/photo-1469474968028-56623f02e42e) |
| Breakwater | [Aerial shoreline by Balazs Busznyak](https://unsplash.com/photos/aerial-view-of-beach-shore-T5MCCh70zYE) |

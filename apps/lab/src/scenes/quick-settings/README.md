# Quick settings

Open `?scene=quick-settings` in the lab. Adjust Brightness and drag the lower
edge up. The panel closes around the last control you used. Stop halfway,
reverse, or adjust that same control in the compact panel. With no selection,
or a single result, closing leaves just the search field.

The chevron opens and closes the panel. Press ⌘K or Ctrl+K to search, use
the arrow keys to choose a result, and press Enter to focus its control.
Escape toggles the panel without clearing the query. The demo changes only
this page.

## How it draws

The search input stays on the page. [QuickSettings.tsx](QuickSettings.tsx)
gives each result a `Surface.View` into one `Surface.HTML`. Changing a view’s
position preserves the original control and its value.
[SettingsControls.tsx](SettingsControls.tsx) owns the controls and their
keyboard behavior.

[The motion](quickSettingsMotion.ts) uses the same height and scroll position
for the layout and the glass. [The glass material](quickSettingsGlass.ts)
samples the views from the first pass. It curves the departing pixels at
the lower edge and keeps the selected row flat. A change of direction during
the spring starts from its current position and velocity.

Without capture or WebGPU, the same HTML controls work on the page.
The native version clips the list with the panel and omits the optics.

## Wallpaper sources

The photographs and thumbnails are stored locally under the
[Unsplash License](https://unsplash.com/license).

| Wallpaper | Original |
| --- | --- |
| Pacific | [Ocean surface](https://images.unsplash.com/photo-1518837695005-2083093ee35b) |
| Highlands | [Mountain sunrise](https://images.unsplash.com/photo-1469474968028-56623f02e42e) |
| Breakwater | [Aerial shoreline by Balazs Busznyak](https://unsplash.com/photos/aerial-view-of-beach-shore-T5MCCh70zYE) |

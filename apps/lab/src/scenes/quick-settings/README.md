# Quick settings

Open `?scene=quick-settings` in the lab. Pull the volume slider down to open
Sound. Keep holding it and pull back up. Pin the slider and search for
“wallpaper” to keep using it from the pin. The demo changes only this page.

The search field lives on the page. [QuickSettings.tsx](QuickSettings.tsx)
puts the controls in one `Surface.HTML`. Each search result uses
`Surface.View` to show a named row. The pin shows the widget inside that
row. [SettingsControls.tsx](SettingsControls.tsx) owns the original inputs,
including their keyboard behavior.

The browser keeps the HTML on the page until the views can draw it. With
no WebGPU or no capture engine, the same controls work in the panel. Pinning
requires a second view.

## Wallpaper sources

The three photographs and their thumbnails come from Unsplash under the
[Unsplash License](https://unsplash.com/license). The photos load locally.

| Wallpaper | Original |
| --- | --- |
| Highlands | [Mountain sunrise](https://images.unsplash.com/photo-1469474968028-56623f02e42e) |
| Starlight | [Night sky](https://images.unsplash.com/photo-1475274047050-1d0c0975c63e) |
| Monument Valley | [Desert landscape](https://images.unsplash.com/photo-1509316785289-025f5b846b35) |

# API instance checks

- `npm run probe:api-instance` serves the fixture and prints its URL. `/surface.html` uses the public Surface API.
- `npm run probe:api-instance-check` makes real clicks and checks four-corner alignment, state, resize and scroll across six canvas and camera cases. `LAYOUT_MOVE=1` adds a sibling-only move with no draw.
- `npm run probe:api-lifecycle` checks a late host, GPU loss and replacement, a host removed and remounted, a renderer that cannot be created, and a Chrome without the capture flag. Content and focus must survive each.

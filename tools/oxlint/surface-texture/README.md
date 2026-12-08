# surface-texture lint rules

Custom oxlint rules for how Munari code reads a Surface's capture texture,
loaded from `.oxlintrc.json` (`jsPlugins` →
`./tools/oxlint/surface-texture/index.ts`). `npm run lint` runs with
`--deny-warnings`, so every enabled rule is an error. The rule checks every
linted file. The plugin's own source is in `ignorePatterns` and is
typechecked by `tools/tsconfig.json`.

## The rules

- **`no-store-read`**: a read of a Surface capture that skips the texture's
  `repeat` and `offset`. Those select the box's paint inside the store,
  which can hold a pad around the box for the root's outer chrome, or a
  paint a re-cut carried at its own size (decisions.md #15, #97, #99). A read that skips them shows the pad inside the card
  and shrinks the content. The rule rejects:
  - `texture(capture, uv)` from `three/tsl`, called with a uv;
  - `textureLoad` and `textureSize` of the capture or its map node;
  - `.load()` and `.size()` on the map node.

  Write `surface.map.sample(uv)`, or `texture(textureNode, uv)` on a
  TextureNode. Both apply the transform. Take the box's size from the
  Surface's `size` node, or multiply the store's pixel size by `repeat`.

  The capture is the result of `useSurfaceTexture()`,
  `useSurfaceTextureOf()` or `useSurfaceTextureFor()`, or the `.value` of
  the map node. The map node is `.map` of `useSurfaceNodes()` or of a value
  typed `SurfaceNodes`. The rule follows a `const` alias in the same file, a
  `map` destructured from the nodes, and a namespace import of `three/tsl`
  or the `TSL` export of `three/webgpu`, optional chains, and either side
  of `??` and `||`. It does not follow a capture passed as a parameter
  typed `TextureNode` or `THREE.Texture`, held in an object, or passed
  through another module.

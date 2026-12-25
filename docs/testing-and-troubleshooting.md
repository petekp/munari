# Next.js, testing and troubleshooting

## Next.js and server rendering

A server component can import `Surface` and `SurfaceCanvas`. The page's HTML renders on the
server and hydrates in place. The canvas starts in the browser. A component of yours that
calls a hook still needs `'use client'`.

`useCaptureSupport()` is `false` on the server and in the first client render, so markup
that depends on it matches. It reports the browser after that.

Turn on [snapDOM](capture-engines.md#turn-on-snapdom) in a client module that loads before
the first `Surface` mounts. The call is safe during a server render:

```tsx
'use client'
import { enableSnapdomCapture } from '@petepetrash/munari/snapdom'
import { Example } from './Example'

enableSnapdomCapture()

export function ExampleWithSnapdom() {
  return <Example />
}
```

## Find the live content in a test

A root-entry Surface can put two copies of its content in the DOM. One is live. The other
is `inert` and `aria-hidden`, and holds the layout or feeds the capture. Role queries,
such as Testing Library's `getByRole`, find the live one. With a CSS selector, leave out the
copy:

```ts
const live = [...document.querySelectorAll('[data-testid="count"]')]
  .filter(element => !element.closest('[inert]'))
```

Under `/gpu`, a `Surface` moves its one live node into the canvas and leaves an empty box of
the same size on the page.

## Draw in headless CI

A headless browser often has only a software GPU, and Surfaces stay on the page there.
Pass `softwareRendering="allow"` to `SurfaceCanvas` in a test that has to draw.

## Known console output

These root-entry messages come from its dependencies and are harmless:

- `THREE.Clock: This module has been deprecated. Please use THREE.Timer instead.` comes
  from `@react-three/fiber`.
- Where the browser has no WebGPU adapter, Three warns that it is using its WebGL 2
  backend.

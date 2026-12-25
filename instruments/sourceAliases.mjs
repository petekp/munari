// Source aliases — the Vite table that points each published name at this
// checkout's source.
//
// Vite takes the first alias that matches a name or one of its subpaths, so the
// plain package name stays last. `repoRoot` is the checkout to load from.

import path from 'node:path'

export function sourceAliases(repoRoot) {
  const react = path.join(repoRoot, 'packages', 'react', 'src')
  return {
    '@munari/core': path.join(repoRoot, 'packages', 'core', 'src', 'index.ts'),
    '@petepetrash/munari/style.css': path.join(react, 'style.css'),
    '@petepetrash/munari/advanced': path.join(react, 'advanced.ts'),
    '@petepetrash/munari/gpu': path.join(react, 'gpu.ts'),
    '@petepetrash/munari/snapdom': path.join(react, 'snapdom.ts'),
    '@petepetrash/munari': path.join(react, 'index.ts'),
  }
}

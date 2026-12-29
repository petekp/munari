// Form page server — the settings every check that serves this page shares.
//
// The page uses the lab's web fonts, because snapDOM draws a field's text itself
// only in a font it has loaded, and a system font would skip that path.
import { defineConfig } from 'vite'

export default defineConfig({
  publicDir: '../../apps/lab/public',
  esbuild: { jsx: 'automatic' },
  server: { fs: { allow: ['../..'] } },
})

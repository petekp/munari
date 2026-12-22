import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { architectureExportMap } from './src/scenes/architecture/architectureExportMapPlugin.ts'
import { stressResults } from './src/scenes/stress/stressResultsPlugin.ts'

// The lab is a CONSUMER. `@petepetrash/munari`, its `/advanced` entry, and
// `@petepetrash/munari/style.css` resolve through the workspace exactly as
// they would from npm — no aliases standing in for the library, so anything
// missing from a published entry fails the build instead of quietly slipping
// past it on a relative path (tests/boundary.test.ts enforces the same rule
// statically).
export default defineConfig({
  plugins: [react(), tailwindcss(), architectureExportMap(path.resolve(import.meta.dirname, '../..')), stressResults()],
  resolve: {
    // `@/…` resolves to apps/lab/src.
    alias: [{ find: '@', replacement: path.resolve(import.meta.dirname, 'src') }],
  },
})

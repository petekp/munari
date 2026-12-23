import path from 'node:path'
import { defineConfig, type LightningCSSOptions } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { rejectBrokenFontRules } from './src/lib/brokenFontRules.ts'
import { architectureExportMap } from './src/scenes/architecture/architectureExportMapPlugin.ts'
import { stressResults } from './src/scenes/stress/stressResultsPlugin.ts'

// Keeps `font-stretch` out of the `font` shorthand in the built CSS. Lightning CSS
// minifies `font: 900 232px/0.8 Archivo; font-stretch: 62%` to `font: 900 62%
// 232px/.8 Archivo`. The shorthand takes no percentage, so the browser drops the
// whole declaration. The tear-off planner's 232 px date showed at 16 px on the
// deployed site (2026-12-23, Lightning CSS 1.33.0), while the dev server, which
// does not minify, showed it correctly. The minifier merges only values it has
// parsed, so the visitor hands it the same value as plain tokens. Remove this once
// https://github.com/parcel-bundler/lightningcss/issues/1140 is fixed in the
// version Vite installs.
const separateFontStretch: LightningCSSOptions['visitor'] = {
  Declaration: {
    'font-stretch': (declaration) => {
      // `inherit` and `var()` arrive as plain tokens already.
      if (declaration.property === 'unparsed') return undefined
      const stretch = declaration.value
      return {
        property: 'unparsed',
        value: {
          propertyId: { property: 'font-stretch' },
          value: [{ type: 'token', value: stretch.type === 'percentage' ? { type: 'percentage', value: stretch.value } : { type: 'ident', value: stretch.value } }],
        },
      }
    },
  },
}

// The lab is a CONSUMER. `@petepetrash/munari`, its `/advanced` entry, and
// `@petepetrash/munari/style.css` resolve through the workspace exactly as
// they would from npm — no aliases standing in for the library, so anything
// missing from a published entry fails the build instead of quietly slipping
// past it on a relative path (tests/boundary.test.ts enforces the same rule
// statically).
export default defineConfig({
  plugins: [react(), tailwindcss(), architectureExportMap(path.resolve(import.meta.dirname, '../..')), stressResults(), rejectBrokenFontRules()],
  css: { lightningcss: { visitor: separateFontStretch } },
  resolve: {
    // `@/…` resolves to apps/lab/src.
    alias: [{ find: '@', replacement: path.resolve(import.meta.dirname, 'src') }],
  },
})

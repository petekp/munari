import { defineConfig } from 'tsdown'
import typegpu from 'unplugin-typegpu/rolldown'

// Build the published `@petepetrash/munari-cli/author` and `/finish-author`
// modules with TypeGPU transforms already applied so Node 22+ and external
// consumer projects load `'use gpu'` metadata cleanly inside `node_modules/`.
export default defineConfig({
  entry: ['src/author.ts', 'src/finishAuthor.ts'],
  outDir: 'dist',
  format: ['esm'],
  fixedExtension: false,
  dts: true,
  // typegpu and typed-binary declarations name `Float16Array`, which only this
  // lib declares. Remove once neither needs it from the consumer.
  banner: { dts: '/// <reference lib="esnext.float16" />' },
  clean: true,
  platform: 'node',
  target: 'node22',
  tsconfig: './tsconfig.json',
  plugins: [typegpu({ exclude: [/\.d\.[cm]?ts$/] })],
  deps: {
    alwaysBundle: ['@munari/core'],
    neverBundle: ['typegpu', /^typegpu\//],
  },
})

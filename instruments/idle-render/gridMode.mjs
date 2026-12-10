// Grid mode — the idle cost of the page slot's device-grid hook
// (surfacePageSlotDeviceGrid.ts), on both entries, with the Surfaces in the
// scene and on the page, under an ancestor at a whole pixel and one at a
// quarter pixel.
//
// The hook keeps a frame watch only while an ancestor has a transform, so
// with `shift=0` it should add no animation-frame callbacks, and with
// `shift=0.25` it adds its share of the shared placement watch. Each
// configuration loads once with the hook and once without (`grid=off`,
// sourcePatches.mjs), in alternating order across rounds, each in a new
// browser context. Each load also records how long the first render's
// synchronous commit took, which includes the hook's first read, and the time
// from that commit to the second animation frame after it.

import path from 'node:path'
import { here, repoRoot, ROUNDS, SETTLE_MS, WINDOW_MS, HEADLESS, sleep } from './probeConfig.mjs'
import { transformed, startServer } from './idleModeTransform.mjs'
import { readAll, totalFrames, launch, openPage, processCpu, mainThread } from './pageProbe.mjs'

const fixtureState = (page) => page.evaluate(() => ({ slots: window.__grid.slots(), hidden: window.__grid.hidden(), offset: window.__grid.offset(), mountMs: window.__grid.mountMs(), firstFrameMs: window.__grid.firstFrameMs() }))

export async function gridMode() {
  const source = path.join(repoRoot, 'packages', 'react', 'src')
  const { server, url } = await startServer(path.join(here, 'grid'), {
    resolve: {
      alias: {
        '@munari/core': path.join(repoRoot, 'packages', 'core', 'src', 'index.ts'),
        '@petepetrash/munari/style.css': path.join(source, 'style.css'),
        '@petepetrash/munari/gpu': path.join(source, 'gpu.ts'),
        '@petepetrash/munari': path.join(source, 'index.ts'),
      },
    },
  })
  const browser = await launch()
  const browserSession = await browser.target().createCDPSession()
  const rows = []
  try {
    for (let round = 0; round < ROUNDS; round++) {
      for (const entry of ['root', 'gpu']) {
        for (const inScene of ['1', '0']) {
          for (const shift of ['0', '0.25']) {
            for (const grid of round % 2 === 0 ? ['on', 'off'] : ['off', 'on']) {
              const context = await browser.createBrowserContext()
              const config = { round, entry, inScene: inScene === '1', shift: Number(shift), grid }
              try {
                const search = new URLSearchParams({ entry, inScene, shift, grid })
                const { page, errors } = await openPage(context, url + '/?' + search, 'authored', { width: 1440, height: 900, deviceScaleFactor: 2 })
                const session = await page.createCDPSession()
                await session.send('Performance.enable')
                await sleep(SETTLE_MS)
                const before = { idle: await readAll(page), cpu: await processCpu(browserSession), main: await mainThread(session), at: performance.now() }
                await sleep(WINDOW_MS)
                const after = { idle: await readAll(page), cpu: await processCpu(browserSession), main: await mainThread(session), at: performance.now() }
                const seconds = (after.at - before.at) / 1000
                const perSecond = (value) => value / seconds
                const row = {
                  ...config,
                  ...(await fixtureState(page)),
                  rafPerSecond: perSecond(after.idle.rafCallbacks - before.idle.rafCallbacks),
                  framesPerSecond: perSecond(totalFrames(after.idle) - totalFrames(before.idle)),
                  mainTaskMsPerSecond: perSecond(after.main.task - before.main.task) * 1000,
                  rendererCpuMsPerSecond: perSecond((after.cpu.renderer ?? 0) - (before.cpu.renderer ?? 0)) * 1000,
                  errors,
                }
                rows.push(row)
                console.log([round, entry, 'inScene=' + inScene, 'shift=' + shift, 'grid=' + grid, row.slots + ' slots', row.hidden + ' hidden', row.offset + ' offset', row.mountMs.toFixed(2) + ' mount ms', row.firstFrameMs.toFixed(2) + ' first frame ms', row.rafPerSecond.toFixed(1) + ' raf/s', row.framesPerSecond.toFixed(1) + ' fps', row.mainTaskMsPerSecond.toFixed(2) + ' main ms/s', row.rendererCpuMsPerSecond.toFixed(1) + ' renderer ms/s', errors.length ? 'errors=' + errors.length : ''].join('  '))
              } catch (error) {
                rows.push({ ...config, failed: String(error) })
                console.log(JSON.stringify(config) + ' FAILED ' + error)
              } finally {
                await context.close()
              }
            }
          }
        }
      }
    }
    return { chrome: await browser.version(), headless: HEADLESS, transformed, rows }
  } finally {
    await browser.close()
    await server.close()
  }
}

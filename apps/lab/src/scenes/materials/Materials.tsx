// Materials — every Munari finish on one page, each a live Surface with its
// name (?scene=materials).
//
// The law: a name is real text that shows with the first paint. A sample holds
// its size and its flat body color on the page, so nothing moves or goes blank
// while its finish loads, or where WebGPU is missing.
//
// Ownership: `@petepetrash/munari/gpu` draws the finishes and the light, all
// through public options. materialsTable.tsx owns the layout and the light.

import { useReadyAfterFonts } from '../../components/siteOpening'
import { MaterialsTable } from './materialsTable'
import './materials.css'

export function MaterialsApp({ onReady }: { readonly onReady?: () => void }) {
  useReadyAfterFonts(onReady)
  return (
    <main className="materials-page" aria-label="Materials">
      <MaterialsTable />
    </main>
  )
}

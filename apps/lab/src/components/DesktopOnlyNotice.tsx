// Desktop-only notice — what a phone shows at the link of a demo it does not
// run (sceneCatalog.ts), in place of the demo's frame, so none of the demo's
// code downloads.

import { sceneUrl } from '../captureMode'
import { revealSite, useReadyAfterFonts } from './siteOpening'

export function DesktopOnlyNotice({ title }: { readonly title: string }) {
  useReadyAfterFonts(revealSite)
  return (
    <div className="site-desktop-only">
      <p className="m-lead">Open this page on a computer to try {title}.</p>
      <a className="m-link m-touch-target" href={sceneUrl('home')}>See the other demos</a>
    </div>
  )
}

// Framed demo container — mounts the scene iframe and reveals it once the
// inner document posts `munari-lab:page-ready`. Kept separate from
// `SceneLoading` so the top shell (`App.tsx`) carries zero Three.js imports.

import { useRef } from 'react'
import { revealSite, useFramePageReady } from './siteOpening'

export function DemoFrame({ src, title }: { readonly src: string; readonly title: string }) {
  const frame = useRef<HTMLIFrameElement>(null)
  useFramePageReady(frame, revealSite)
  return <iframe ref={frame} src={src} title={title} className="site-frame" />
}

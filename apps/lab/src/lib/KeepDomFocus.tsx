// Focus guard — a press on the canvas does not take focus away from the page.
import { useEffect } from 'react'
import { useThree } from '@react-three/fiber'

export function KeepDomFocus() {
  const gl = useThree((s) => s.gl)
  useEffect(() => {
    const el = gl.domElement
    const noSteal = (event: MouseEvent) => event.preventDefault()
    el.addEventListener('mousedown', noSteal)
    return () => el.removeEventListener('mousedown', noSteal)
  }, [gl])
  return null
}

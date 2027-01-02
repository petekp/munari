import { FocusGroup, FocusScene, SceneSurface, SurfaceCanvas } from '@petepetrash/munari'

export function SpatialBoard() {
  return (
    <SurfaceCanvas frameloop="demand" lighting="none" camera={{ position: [0, 0, 5], fov: 45 }}>
      <ambientLight intensity={0.5} />
      <directionalLight position={[2, 3, 4]} intensity={2} />
      <FocusScene>
        <group position={[-1.2, 0, 0]}>
          <FocusGroup id="metrics">
            <SceneSurface.Root finish={{ color: null, roughness: 0.4 }}>
              <SceneSurface.HTML size={[320, 200]}>
                <div style={{ width: 320, height: 200, boxSizing: 'border-box', padding: 16, background: '#fff' }}>
                  <h3>Latency</h3>
                  <p>Tab to focus this panel. Meshes in front of it hide it.</p>
                </div>
              </SceneSurface.HTML>
              <SceneSurface.Mesh scale={[1.6, 1, 1]} />
            </SceneSurface.Root>
          </FocusGroup>
        </group>
      </FocusScene>
    </SurfaceCanvas>
  )
}

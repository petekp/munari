// effects-list source patches — the library without each rule this probe checks.

export const faults = {
  'drops-at-once': 'a landing card loses its effects in the render that takes them off its list',
  'waits-forever': 'an effect whose code never arrives keeps its card on the page',
  'no-wait': 'a card lifts without waiting for its effects',
  'no-fade': 'an effect shows and goes at full strength',
  'covers-card': 'three.js draws an effect whose shader threw as a plain plane',
  'load-order': 'two effects over a three.js card lie in the order of their downloads',
}

const patch = (file, fault, marker, replacement) => ({ probe: 'effects-list', file, edits: [{ marker, replacement, when: (context) => context.fault === fault }] })

export const sourcePatches = [
  patch('packages/react/src/lib/landingEffects.ts', 'drops-at-once', '  return drew.map((effect) => listed.find(({ kind }) => kind === effect.kind) ?? effect)\n', '  return listed\n'),
  patch('packages/react/src/gpu/surfaceEffects.ts', 'waits-forever', 'const LONGEST_HOLD_MS = CURRENT_CAPTURE_WAIT_MS\n', 'const LONGEST_HOLD_MS = 1e6\n'),
  patch('packages/react/src/gpu/surfaceEffects.ts', 'no-wait', 'const LONGEST_HOLD_MS = CURRENT_CAPTURE_WAIT_MS\n', 'const LONGEST_HOLD_MS = 0\n'),
  patch('packages/react/src/primitives/surface/surfaceMeshMaterial.ts', 'waits-forever', 'const LONGEST_EFFECT_HOLD_MS = CURRENT_CAPTURE_WAIT_MS\n', 'const LONGEST_EFFECT_HOLD_MS = 1e6\n'),
  patch('packages/react/src/primitives/surface/surfaceMeshMaterial.ts', 'no-wait', 'const LONGEST_EFFECT_HOLD_MS = CURRENT_CAPTURE_WAIT_MS\n', 'const LONGEST_EFFECT_HOLD_MS = 0\n'),
  patch('packages/react/src/primitives/surface/CustomEffect.tsx', 'covers-card', '  if (shaderError) throw shaderError\n', '  useEffect(() => { if (shaderError) globalThis.reportError(effectError(definition.name, shaderError)) }, [shaderError, definition])\n'),
  patch('packages/react/src/primitives/surface/surfaceEffectLoader.tsx', 'load-order', '    return (made[place] ??= new THREE.Mesh())\n', '    return new THREE.Mesh()\n'),
  patch('packages/react/src/primitives/surface/edgeLightLaw.ts', 'no-fade', 'LONGEST_STEP_MS) / FADE_MS\n', 'LONGEST_STEP_MS) / 1\n'),
]

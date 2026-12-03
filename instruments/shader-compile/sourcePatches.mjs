// Shader-compile source patches — the wrapper the gate serves around the letter material factory.
// sourcePatches.test.ts checks each marker against its file.
export const sourcePatches = [
  {
    probe: 'shader-compile',
    file: 'apps/lab/src/scenes/logo/logoNodes.ts',
    edits: [{
      // The letter material's live uniform values, for the walk's state checks.
      // Node uniforms live on the material, not on a GL program, so the gate
      // wraps the factory and keeps each live material with its values.
      marker: 'export function createLetterMaterial(',
      replacement: `export function createLetterMaterial(t: LetterTextures, u: LetterUniforms): MeshBasicNodeMaterial {
  const material = __createLetterMaterial(t, u)
  const letters = (window.__letterMaterials ??= new Set())
  const entry = { material, u }
  letters.add(entry)
  material.addEventListener('dispose', () => letters.delete(entry))
  return material
}
function __createLetterMaterial(`,
    }],
  },
]

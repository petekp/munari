export const sampleLightPositions = [[0.18, 0.22], [0.78, 0.42], [0.18, 0.22]] as const

interface MaterialSweep {
  mode: string
  visible: string[]
  accepted: string[]
  errors: (string | undefined)[]
  stayedVisible: boolean
  quiet: boolean
  fallback: boolean | null
  stampSupport: boolean
  gpu: { resolved: number; values: number[] }
  work: { draws: number; paints: number; uploads: number }
  idle: { draws: number }
}

export function checkMaterialSweep(sweep: MaterialSweep): void {
  if (!sweep.stayedVisible || !sweep.quiet) throw Error('Material sweep was interrupted or did not settle')
  if (sweep.errors.length) throw Error(sweep.errors.join('\n'))
  if (sweep.work.paints || sweep.work.uploads || sweep.idle.draws) throw Error('Unexpected capture or idle work')
  if (sweep.mode === 'native') return
  const visible = sweep.visible.length > 0 && sweep.visible.every(id => sweep.accepted.includes(id))
  if (!sweep.work.draws || sweep.fallback !== false || !visible) throw Error('Missing a visible hardware-rendered material')
  if (!sweep.stampSupport) return
  const { resolved, values } = sweep.gpu
  const complete = resolved > 0 && values.length === resolved && Math.abs(resolved - sweep.work.draws) <= 1
  if (!complete) throw Error('Incomplete GPU observations during the material sweep')
}

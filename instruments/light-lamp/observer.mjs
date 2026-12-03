// Read lamp frames and apply optical controls to the served copy only.
import {sourcePatchPlugin} from '../sourcePatches.mjs'
import {sourcePatches} from './sourcePatches.mjs'

export const lampObserver=sourcePatchPlugin('lamp-observer',sourcePatches)

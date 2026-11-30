import { useEffect, useLayoutEffect } from 'react'

/** `useLayoutEffect` in a browser, `useEffect` during server rendering, where layout effects warn. */
export const useIsoLayoutEffect = 'document' in globalThis ? useLayoutEffect : useEffect

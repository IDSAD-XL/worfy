// The camera a Project's Canvas opens at (Canvas.tsx), and the one each Project was left at in this window.
import { useEffect, useState } from 'react'
import type { Layout, Viewport } from '../../shared/layout/types'
import { invoke, windowMachine } from '../ipc'
import { isListed, onListed } from '../kept-copies'

/**
 * The camera each Project was left at in this window, as main has it saved; null: none of this machine yet. It goes
 * with the Project (../kept-copies.ts).
 */
const cameras = new Map<string, Viewport | null>()
onListed(() => {
  for (const projectId of cameras.keys()) if (!isListed(projectId)) cameras.delete(projectId)
})
export function keepCamera(projectId: string, viewport: Viewport | null): void {
  if (isListed(projectId)) cameras.set(projectId, viewport)
}

/**
 * The camera this screen opens the Project's Canvas at (worfy-link ticket 06): the one the window left it at, else
 * main's saved one for this machine, or the Layout's old `viewport` while there is none. Undefined until main answers;
 * when it cannot, the Canvas opens at the Layout's `viewport`, as before there was a camera apart.
 */
export function useOpeningCamera(projectId: string, layout: Layout | undefined): Viewport | undefined {
  const [answer, setAnswer] = useState<{ viewport: Viewport | null } | { failed: true } | undefined>(() => {
    const viewport = cameras.get(projectId)
    return viewport === undefined ? undefined : { viewport }
  })
  useEffect(() => {
    if (cameras.has(projectId)) return
    let active = true
    void invoke('viewport.get', { projectId, ...onMachine() }).then((result) => {
      if (!active) return
      if (result.ok) {
        keepCamera(projectId, result.value)
        setAnswer({ viewport: result.value })
      }
      else {
        console.error('viewport.get failed:', result.error)
        setAnswer({ failed: true })
      }
    })
    return () => {
      active = false
    }
  }, [projectId])
  if (answer === undefined) return undefined
  // null: a Project of a Linked machine with no camera saved here yet.
  return ('viewport' in answer ? answer.viewport : null) ?? layout?.viewport
}

/**
 * The camera is this machine's state (`viewport.*` are `local`), kept apart for each Machine whose
 * Project the window shows: one folder on two Machines is two Projects with one id (worfy-link 09).
 */
export function onMachine(): { machine?: string } {
  const machine = windowMachine()
  return machine === null ? {} : { machine }
}

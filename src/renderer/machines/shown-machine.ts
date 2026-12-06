// The Linked machine a window shows (worfy-link ticket 09) and why its Projects cannot be reached now. The line over
// the Canvas (main.tsx) and, since worfy-project-panel ticket 11, over the Session view (session/SessionView.tsx) says
// it: WithMachineNotice.tsx.
import { windowMachine } from '../ipc'
import { useLinked } from '../projects/useProjects'
import { useMachines } from './useMachines'

/**
 * The Linked machine this window shows: its name, and why its Projects cannot be reached now — null when they can.
 * Undefined in a window on this Machine.
 */
export function useShownMachine(): { name: string; problem: string | null } | undefined {
  const machine = windowMachine()
  const link = useMachines()
  const linked = useLinked()
  if (machine === null) return undefined
  const record = link?.linked.find((candidate) => candidate.id === machine)
  const info = linked?.machines.find((candidate) => candidate.id === machine)
  const name = record?.name ?? 'The Linked machine'
  if (link !== undefined && record === undefined) return { name, problem: `${name} is no longer linked to this Machine` }
  if (record !== undefined && record.state !== 'online') return { name, problem: `${name} is unreachable` }
  if (info?.sharing === 'no') return { name, problem: `${name} stopped sharing its Projects` }
  return { name, problem: null }
}

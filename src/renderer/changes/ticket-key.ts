import { windowMachine } from '../ipc'

/**
 * The key of what the Changes view keeps per Ticket in this window's localStorage (sent-lines.ts, seen-heads.ts):
 * `<Project>/<epic>/<number>` in a window on this Machine, `<machine>/<Project>/<epic>/<number>` in a window on a Linked
 * one, as the saved camera's (cameraKey in src/main/layout/viewports.ts). One folder at one path on two Machines is one
 * Project id. What was kept before the keys named a Machine reads as this Machine's.
 */
export function ticketKey(projectId: string, epic: string, num: number): string {
  const machine = windowMachine()
  const key = `${projectId}/${epic}/${num}`
  return machine === null ? key : `${machine}/${key}`
}

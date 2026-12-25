// The `projectPulse` domain (worfy-polish ticket 99): the live and busy Sessions of every Project of a Machine
// in one answer, for the sidebar under «All Projects»: the Sessions grouped by Project, «N busy» on the cards of
// the Projects section and the busy badge of the Sessions rail button. main keeps one reader for all of it,
// whatever the number of windows and Projects (src/main/claude-home/pulse.ts): the registry of live Sessions is
// one folder for every Project. «N need you» on a card is not here: it is the count of the Project's Asks, from
// main's hub of Asks (src/main/asks/hub.ts, worfy-project-panel ticket 09). Read-only (ADR-0002, ADR-0005); the
// main process side is src/main/ipc/project-pulse.ts.
import { z } from 'zod'
import { whoWaits } from '../asks/who-waits'
import { liveSessionSchema } from './claude-home'
import { eventChannel, invokeChannel } from './channels'

export const projectPulseSchema = z.object({
  projectId: z.string().min(1),
  /** The Sessions of the registry whose cwd lies in the Project's root or one of its worktrees, by pid. */
  live: z.array(liveSessionSchema),
  /** How many of `live` are busy, as Claude Code writes it, and the busy Codex Sessions worfy runs there, which `live` never holds. */
  busy: z.number().int().nonnegative(),
})
export type ProjectPulse = z.infer<typeof projectPulseSchema>

export const projectPulseStateSchema = z.object({
  /** Every Project of the Machine, in the order of its Project list. */
  projects: z.array(projectPulseSchema),
})
export type ProjectPulseState = z.infer<typeof projectPulseStateSchema>

/**
 * The live state of every Project of the Machine, and from now on `projectPulse.changed` to the calling
 * window whenever any of it changes, until the window is gone. There is no call that ends it: a window
 * subscribes once and keeps it, so a Linked machine — which serves every window of a Machine with one
 * client (src/main/ipc/linked.ts) — never has one window's leave end the others'.
 */
export const projectPulseGet = invokeChannel('projectPulse.get', z.void(), projectPulseStateSchema, 'project', 'read')

/** The whole state again, after a change of any Project's part of it. */
export const projectPulseChanged = eventChannel('projectPulse.changed', projectPulseStateSchema, 'project', 'read')

/**
 * Whether a Ticket counts in the dot of the Pipeline: in work (neither queued nor done), and blocked or waiting for
 * someone other than an agent — the one rule of who a Ticket waits for (whoWaits, ADR-0119) answers anyone but
 * `agent`. The cards of the Projects section counted it as «N waits» until worfy-project-panel ticket 09.
 */
export function waitsForPerson(ticket: { kind: string; blocked: unknown; waits: string | null }): boolean {
  const who = whoWaits({ kind: ticket.kind, blocked: ticket.blocked !== null, waits: ticket.waits })
  return who !== null && who !== 'agent'
}

declare module './channels' {
  interface IpcContract {
    'projectPulse.get': typeof projectPulseGet
    'projectPulse.changed': typeof projectPulseChanged
  }
}

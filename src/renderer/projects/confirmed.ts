// Why an action waits while the window shows what an earlier visit of the Project left (../kept-copies.ts): the copy is
// on screen at once, and a new read follows behind it. Until that read has answered, an action that starts or writes
// something by the Tickets or the Sessions it names is inactive with this reason, in place where a read-only screen
// gives its own (`readOnly ?? waits`). What only shows or opens something does not wait.
import { useClaudeHome } from '../claude-home/useClaudeHome'
import { useWorkflow } from '../workflow/useWorkflow'

export const TICKETS_WAIT = 'Reading the Tickets again…'
export const SESSIONS_WAIT = 'Reading the Sessions again…'

/** Why an action over the Tickets of the Project at `root` waits; null when it does not. */
export function useTicketsWait(root: string | undefined): string | null {
  return useWorkflow(root).unconfirmed === true ? TICKETS_WAIT : null
}

/** Why an action over the Sessions of the Project at `root` waits; null when it does not. */
export function useSessionsWait(root: string | undefined): string | null {
  return useClaudeHome(root).unconfirmed === true ? SESSIONS_WAIT : null
}

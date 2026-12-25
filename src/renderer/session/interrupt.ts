import { failureReason } from '../../shared/ipc/channels'
import { invoke, readableReason } from '../ipc'

/** What a press of Interrupt says when main found no turn to stop: it ended as the button was pressed (worfy-polish ticket 443). */
export const NOTHING_TO_INTERRUPT = 'Nothing to interrupt: no turn runs any more'

/** Interrupts the turn of the Session; answers why nothing was interrupted, null when the turn was. */
export async function interruptTurn(sessionId: string): Promise<string | null> {
  const result = await invoke('agent.interrupt', { sessionId })
  if (!result.ok) return `Interrupt did not go through: ${readableReason(failureReason('agent.interrupt', result.error))}`
  return result.value.interrupted ? null : NOTHING_TO_INTERRUPT
}

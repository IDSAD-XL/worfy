// Who hears each change of the app's Autopilot state besides the windows (worfy-project-panel ticket 04): the hub of
// Asks (src/main/asks/sources.ts) learns of a Run a restart cut off, or one let go of, which writes no journal line.
// The app's Autopilot (src/main/ipc/autopilot.ts, its onChange) tells every state it publishes here; a listener added
// before the Autopilot is made hears it from its first state on.
import type { AutopilotState } from '../../shared/ipc/autopilot'

const listeners = new Set<(state: AutopilotState) => void>()

/** Hears every Autopilot state the app publishes; answers the unsubscribe. */
export function onAutopilotState(listener: (state: AutopilotState) => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Tells every listener a state the app's Autopilot published; a listener that throws costs only its own call. */
export function tellAutopilotState(state: AutopilotState): void {
  for (const listener of [...listeners]) {
    try {
      listener(state)
    } catch (error) {
      console.warn('[autopilot] a state listener failed', error)
    }
  }
}

// The `memory` domain: how much memory worfy's own processes use (src/shared/memory.ts). A window
// that shows the figure opens it and then receives `memory.changed` about every 5 s until it closes
// it or is gone; main samples only while some window has it open and the `memoryIndicator` setting
// is on (src/main/diagnostics/memory.ts). Every channel is `local`: the figure is of this Machine's
// own app, and a Linked machine never reaches it.
//
// The memory of the whole computer (src/main/diagnostics/memory-watch.ts, worfy-polish ticket 550) comes through
// `memory.pressure` and `memory.pressureChanged`: the warning that a Session uses so much that it runs out.
import { z } from 'zod'
import { endTasksSchema } from '../agent/events'
import { memoryUsageSchema, memoryWarningSchema } from '../memory'
import { eventChannel, invokeChannel } from './channels'

/** Starts the samples for the calling window; answers the latest one, null while there is none. */
export const memoryOpen = invokeChannel('memory.open', z.void(), memoryUsageSchema.nullable(), 'local')

/** Stops the samples for the calling window: it no longer shows the figure. */
export const memoryClose = invokeChannel('memory.close', z.void(), z.void(), 'local')

/** A new sample. */
export const memoryChanged = eventChannel('memory.changed', memoryUsageSchema, 'local')

/** The warning that stands, for a window that has just opened; null while the memory is enough. */
export const memoryPressure = invokeChannel('memory.pressure', z.void(), memoryWarningSchema.nullable(), 'local')

/** A warning came, or went (null). */
export const memoryPressureChanged = eventChannel('memory.pressureChanged', memoryWarningSchema.nullable(), 'local')

/**
 * Ends the work of the Session a warning names: its turn, and its background tasks. False: nothing of it ran. Refused while
 * more background tasks live than `endTasks`, the number the person agreed to end (worfy-polish ticket 561).
 */
export const memoryInterrupt = invokeChannel('memory.interrupt', z.object({ sessionId: z.string().min(1), endTasks: endTasksSchema.optional() }), z.object({ interrupted: z.boolean() }), 'local')

declare module './channels' {
  interface IpcContract {
    'memory.open': typeof memoryOpen
    'memory.close': typeof memoryClose
    'memory.changed': typeof memoryChanged
    'memory.pressure': typeof memoryPressure
    'memory.pressureChanged': typeof memoryPressureChanged
    'memory.interrupt': typeof memoryInterrupt
  }
}

// What the Canvas's gestures send their Layout operations through; useLayout.ts provides it to the
// Canvas. A module of its own, without React, so that code the Node test program checks
// (archive-list.ts, tsconfig.test.node.json) can name the type: useLayout.ts brings React's DOM
// types along, and they break the e2e specs' types there.
import type { LayoutOpInput } from '../../shared/layout/types'
import type { Group, RecordOptions } from './history'

/** How an operation is sent: how the history records it, and who says that main refused it. */
export interface GestureOptions extends RecordOptions {
  /**
   * The caller shows a refusal in its own place, or the change is worfy's own and nobody waits for it: the Canvas shows no
   * toast of it (worfy-polish ticket 542).
   */
  said?: boolean
}

/**
 * What the user's gestures on the Canvas use to change the Layout, the gestures on an Epic frame
 * too (its drag and its collapse button, sources/epics.ts). Every operation sent here is a step of
 * the user's undo history (history.ts); code that changes the Layout on its own (the Session Nodes
 * sync, the Subagent source) calls applyLayoutOp() instead.
 */
export interface LayoutOps {
  /** The Project whose Canvas this is; absent outside one. */
  readonly projectId?: string
  /**
   * Resolves once main has answered: to the reason when it refused the operation, which the Canvas has shown as a toast
   * by then (said-refusal.ts) unless `options.said`. `group` makes
   * the operation part of one gesture's step (history.ts grouped()); `options` say how it is
   * recorded (a `patchData` is a step only with `data`).
   */
  apply(op: LayoutOpInput, group?: Group, options?: GestureOptions): Promise<string | void>
}

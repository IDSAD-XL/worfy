// The `limits` domain: the last known Limits, the same for every Project — Claude's subscription windows
// and those of every other Vendor signed in to (LimitsView) — and the stream of their changes
// (src/main/agent/limits.ts keeps them).
//
// Both are `project` and `read` (worfy-mobile ticket 21; ADR-0066, Amendment 2026-12-31): a Linked machine sees the
// Limits of this one, with a number in place of an account's label (linkedLimitsView), and no channel lets it write them.
import { z } from 'zod'
import { limitsViewSchema } from '../agent/limits'
import { eventChannel, invokeChannel } from './channels'

/** The Limits known now; the calling client then receives `limits.changed` until it is gone. */
export const limitsOpen = invokeChannel('limits.open', z.void(), limitsViewSchema, 'project', 'read')

/** The whole new view after a change of Claude's state or of another Vendor's windows. */
export const limitsChanged = eventChannel('limits.changed', limitsViewSchema, 'project', 'read')

declare module './channels' {
  interface IpcContract {
    'limits.open': typeof limitsOpen
    'limits.changed': typeof limitsChanged
  }
}

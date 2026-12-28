// The `quitGrace` domain (worfy-continuity ticket 04): the window «Quitting worfy». When worfy quits, restarts for
// an Update or the system shuts down, the quit's coordinator (src/main/quit-grace.ts) waits up to 60 s for the
// external calls of the Sessions that have no result yet (`git push`, `gh pr merge`); while it waits, every window
// shows them with the time left and Quit now. Before any of it, the same window asks when a Canvas could not be written
// to the disk and its last changes would be lost (`asking`, worfy-polish ticket 472), or the chat of the Assistant is at work
// and would be cut off (ticket 556). The channels are `local`: the quit
// is this Machine's.
import { z } from 'zod'
import { eventChannel, invokeChannel } from './channels'

/** Longest list of calls the window gets: the rest are counted, not named. */
export const QUIT_GRACE_CALLS_MAX = 20

/** The question before a quit, "Restart now" of an Update or its roll back that would lose something: `canvases`, `chat` or both; `quitGrace.answer` answers it. */
export const quitQuestionSchema = z.object({
  stage: z.literal('asking'),
  /** What the person asked for, and what goes on after a yes. */
  action: z.enum(['quit', 'restart', 'rollback']),
  /** The Projects whose Canvas could not be written, each with the reason in words. */
  canvases: z.array(z.object({ projectId: z.string().min(1), name: z.string(), reason: z.string().min(1) })),
  /** The Assistant's chat is working, and its answer would be cut off. */
  chat: z.literal(true).optional(),
})
export type QuitQuestion = z.infer<typeof quitQuestionSchema>

/** The quit under way: its wait for the external calls, then the stop of the agents. */
export const quitProgressSchema = z.object({
  /** `waiting`: for the calls below, Quit now cuts the wait; `stopping`: the wait is over, the agents are being stopped. */
  stage: z.enum(['waiting', 'stopping']),
  /** The calls without a result, at most QUIT_GRACE_CALLS_MAX: the call's id and what it does, in short. */
  calls: z.array(z.object({ id: z.string().min(1), description: z.string() })).max(QUIT_GRACE_CALLS_MAX),
  /** How many calls are without a result in all, those named included. */
  total: z.number().int().nonnegative(),
  /** How long the wait may still last, in ms, as of the moment main sent the view. */
  leftMs: z.number().int().nonnegative(),
})
export type QuitProgress = z.infer<typeof quitProgressSchema>

export const quitGraceViewSchema = z.discriminatedUnion('stage', [quitQuestionSchema, quitProgressSchema]).nullable()
/** What the window shows; null: no window (no quit, or a quit without external calls that loses nothing). */
export type QuitGraceView = z.infer<typeof quitGraceViewSchema>

/** The view now: a window loaded during the wait shows it too. */
export const quitGraceState = invokeChannel('quitGrace.state', z.void(), quitGraceViewSchema, 'local')

/** Quit now: the wait ends at once, and the quit goes on to stop the agents. */
export const quitGraceQuitNow = invokeChannel('quitGrace.quitNow', z.void(), z.void(), 'local')

/**
 * The answer to the question: `lose` — quit or restart all the same; else worfy stays open. `seen` — the Projects the window
 * listed as the person answered: a yes is to these, and with another Canvas unsaved by then the question stays, with the
 * new list. Without a question, nothing.
 */
export const quitGraceAnswer = invokeChannel('quitGrace.answer', z.object({ lose: z.boolean(), seen: z.array(z.string().min(1)) }), z.void(), 'local')

/** The whole view after a change; null when the window closes. */
export const quitGraceChanged = eventChannel('quitGrace.changed', quitGraceViewSchema, 'local')

declare module './channels' {
  interface IpcContract {
    'quitGrace.state': typeof quitGraceState
    'quitGrace.quitNow': typeof quitGraceQuitNow
    'quitGrace.answer': typeof quitGraceAnswer
    'quitGrace.changed': typeof quitGraceChanged
  }
}

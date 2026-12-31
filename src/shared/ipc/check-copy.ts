// The `checkCopy` domain (worfy-guided-acceptance ticket 06): a check of a screen of worfy opens in a second worfy on made-up
// data, the Check copy. The channels are of two sides, and each worfy is one of them:
// - the worfy of the person (src/main/acceptance/check-copy-driver.ts): opens the copy for a check of the Sitting, says what became
//   of it, and closes it;
// - the copy itself (src/main/acceptance/check-copy-side.ts): what to show, and what the person answered there. In any other
//   worfy these answer null, and refuse an answer.
// Every channel is `local`: the window opens on the computer the person sits at.
//
// The two talk by two files in the folder of the copy, each with one writer: the first writes `ask.json`, the copy
// `answer.json`. Files, not a port: a port would open the copy to every program of the computer.
import { z } from 'zod'
import { RECIPE_VIEWS } from '../acceptance/recipe'
import { SITTING_WORDS_MAX } from './acceptance'
import { eventChannel, invokeChannel } from './channels'

/** What the copy shows for one check, and what stands in its strip. */
export const checkAskSchema = z.object({
  /** Counts the asks of one copy: an answer names the one it is for. */
  n: z.number().int().positive(),
  title: z.string(),
  /** The Project and the check, as the Sitting names it. */
  ref: z.string(),
  at: z.number().int().positive(),
  of: z.number().int().positive(),
  /** `node`: the Node of the Session to open; null for every other view. */
  open: z.object({ view: z.enum(RECIPE_VIEWS), node: z.string().nullable() }),
  look: z.array(z.object({ do: z.string(), see: z.string() })),
  prepared: z.array(z.string()),
  notReal: z.string(),
  /** Why the answer `seq` was not taken: the check stands, with the words. Null when none was refused. */
  refused: z.object({ seq: z.number().int().positive(), text: z.string() }).nullable(),
})
export type CheckAsk = z.infer<typeof checkAskSchema>

/** `ask.json`. `ask` null: the copy ends. `parent`: the pid of the worfy that started it. */
export const checkAskFileSchema = z.object({ version: z.literal(1), parent: z.number().int().positive(), ask: checkAskSchema.nullable() })
export type CheckAskFile = z.infer<typeof checkAskFileSchema>

const stepSchema = z.number().int().min(1).max(3).nullable()
const answerShapes = [
  /** The view stands on the screen. */
  z.object({ kind: z.literal('shown') }),
  /** It could not be opened, and why. */
  z.object({ kind: z.literal('failed'), error: z.string().min(1).max(1000) }),
  z.object({ kind: z.literal('yes') }),
  /** `picture`: the picture of the window goes with the words. */
  z.object({ kind: z.literal('wrong'), words: z.string().max(SITTING_WORDS_MAX).refine((words) => words.trim() !== ''), step: stepSchema, picture: z.boolean() }),
  z.object({ kind: z.literal('skip') }),
] as const
export const checkAnswerSchema = z.discriminatedUnion('kind', answerShapes)
export type CheckAnswer = z.infer<typeof checkAnswerSchema>

/** `answer.json`: the last thing the copy said. `seq` counts them, `n` is the ask it is for. */
export const checkAnswerFileSchema = z.object({ version: z.literal(1), seq: z.number().int().positive(), n: z.number().int().positive(), answer: checkAnswerSchema })
export type CheckAnswerFile = z.infer<typeof checkAnswerFileSchema>

// ── the worfy of the person ──────────────────────────────────────────────────

/** The Check copy as the Acceptance view shows it. */
export const checkCopyStateSchema = z.object({
  /** The check of the Sitting the copy is open for; null without a copy. */
  check: z.string().nullable(),
  /**
   * `opening`: on its way; `shown`: the view stands on its screen, and the check can be answered in either window; `closed`: the
   * person closed the window without an answer.
   */
  state: z.enum(['opening', 'shown', 'closed']).nullable(),
  /** The commit of the worfy that runs, which is the one the copy shows; '' when it names none. */
  build: z.string(),
  /** The check that got its answer in the copy, or could not be prepared: a window that stands on it goes on. */
  left: z.string().nullable(),
})
export type CheckCopyState = z.infer<typeof checkCopyStateSchema>

export const checkCopyGet = invokeChannel('checkCopy.get', z.void(), checkCopyStateSchema, 'local')
/** Opens the copy for a check of the Sitting; one that runs takes the check when it has the data of it. */
export const checkCopyOpen = invokeChannel('checkCopy.open', z.object({ check: z.string().min(1) }), checkCopyStateSchema, 'local')
export const checkCopyClose = invokeChannel('checkCopy.close', z.void(), z.void(), 'local')
export const checkCopyChanged = eventChannel('checkCopy.changed', checkCopyStateSchema, 'local')

// ── the copy ─────────────────────────────────────────────────────────────────

/** What this worfy is to show: null in every worfy but a Check copy. */
export const checkCopyAsk = invokeChannel('checkCopy.ask', z.void(), checkAskSchema.nullable(), 'local')
export const checkCopyAsked = eventChannel('checkCopy.asked', checkAskSchema, 'local')
/** "Something is wrong" was pressed: the picture of the window is taken now, before the words cover it. False: there is none. */
export const checkCopyLook = invokeChannel('checkCopy.look', z.void(), z.boolean(), 'local')
export const checkCopySay = invokeChannel('checkCopy.say', z.object({ n: z.number().int().positive(), answer: checkAnswerSchema }), z.void(), 'local')

declare module './channels' {
  interface IpcContract {
    'checkCopy.get': typeof checkCopyGet
    'checkCopy.open': typeof checkCopyOpen
    'checkCopy.close': typeof checkCopyClose
    'checkCopy.changed': typeof checkCopyChanged
    'checkCopy.ask': typeof checkCopyAsk
    'checkCopy.asked': typeof checkCopyAsked
    'checkCopy.look': typeof checkCopyLook
    'checkCopy.say': typeof checkCopySay
  }
}

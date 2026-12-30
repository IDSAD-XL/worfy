// One screen of the Assistant on both Machines of a pair (worfy-assistant-home ticket 03; ADR-0129). The window of the
// Machine where the Assistant does not work calls `assistant.*` of its own main as ever; that main passes the calls on to
// the home of the Assistant by the channels here (src/main/assistant/home/forward.ts), and the home answers the
// other Machine of its pair alone (src/main/ipc/assistant-home-view.ts), whatever access another Linked machine has.
import { z } from 'zod'
import { assistantViewSchema, windowProposalSchema } from '../assistant/window'
// It also brings the channels of `assistant.*` into the contract that HOME_ROUTES is held to.
import { assistantSteps } from './assistant'
import { eventChannel, invokeChannel, type IpcContract } from './channels'

export type AssistantChannel = Extract<keyof IpcContract, `assistant.${string}`>

/**
 * What becomes of a channel on the Machine where the Assistant does not work. `do`: passed on to the home. `view`: the
 * screen, which comes by `assistantHome.open` and `.changed`. `here`: answered by this Machine. `refused`: «Change this on
 * <Machine>».
 */
export type HomeRoute = 'do' | 'view' | 'here' | 'refused'

/** Every channel of `assistant.*`: one that is not here does not compile. */
export const HOME_ROUTES = {
  'assistant.item': 'do',
  'assistant.snooze': 'do',
  'assistant.rate': 'do',
  'assistant.forgetRule': 'do',
  'assistant.dismissProposal': 'do',
  'assistant.start': 'do',
  'assistant.send': 'do',
  'assistant.newChat': 'do',
  'assistant.stop': 'do',
  'assistant.unsend': 'do',
  'assistant.shown': 'do',
  'assistant.cardClosed': 'do',
  'assistant.apply': 'do',
  'assistant.undo': 'do',
  'assistant.summary': 'do',
  // By `assistantHome.steps`: seen with read-only access too, as the answers they are of.
  'assistant.steps': 'view',
  'assistant.open': 'view',
  'assistant.changed': 'view',
  'assistant.reveal': 'here',
  'assistant.waiting': 'here',
  // What the chat may do is allowed on the Machine it does it on (worfy-polish ticket 556); the view says so in `asks`.
  'assistant.answer': 'refused',
  // The settings of the home, which this Machine asks for itself (worfy-assistant-home ticket 05).
  'assistant.settings': 'here',
  'assistant.pair': 'here',
  'assistant.pairChange': 'here',
  'assistant.pairNotes': 'here',
  'assistant.configureDuty': 'refused',
  'assistant.resumeDuty': 'refused',
  'assistant.pauseAfter': 'refused',
  'assistant.checkNow': 'refused',
  'assistant.jiraSite': 'refused',
  'assistant.offer': 'refused',
} as const satisfies Record<AssistantChannel, HomeRoute>

type Routes = typeof HOME_ROUTES
/** An operation `assistantHome.do` carries: the channel `assistant.<op>`. */
export type HomeOp = { [K in keyof Routes]: Routes[K] extends 'do' ? (K extends `assistant.${infer Op}` ? Op : never) : never }[keyof Routes]

export const HOME_OPS = Object.entries(HOME_ROUTES).flatMap(([channel, route]) => (route === 'do' ? [channel.slice('assistant.'.length) as HomeOp] : [])) as [HomeOp, ...HomeOp[]]

/**
 * The Assistant's screen as the home gives it to the other Machine: without what is each Machine's own — what waits on its
 * other Linked machines, the offer to turn the Assistant on, and `home`. `conversation` is absent while it is as it was
 * sent last. A card of a Schedule comes without its fields: it is set up where the Assistant works. Of the questions of
 * the chat only their number comes, `asks`.
 */
export const homeScreenSchema = assistantViewSchema.omit({ linked: true, offer: true, home: true, offFor: true, questions: true }).extend({
  proposals: z.array(windowProposalSchema.omit({ schedule: true })),
  conversation: assistantViewSchema.shape.conversation.optional(),
})
export type HomeScreen = z.output<typeof homeScreenSchema>

/**
 * `screen` is a HomeScreen, typed loosely: one of a worfy with something this build does not know must reach the Machine
 * that asked, which then says what to update, and not be dropped by the link. `n` grows with each one sent to a client: one
 * that comes late does not undo a later one.
 */
const sentScreenSchema = z.object({ n: z.number().int().positive(), screen: z.unknown() })
export type SentScreen = z.output<typeof sentScreenSchema>

/** The whole screen now; the Machine that asked then gets `assistantHome.changed` until its connection, or its access, is gone. */
export const assistantHomeOpen = invokeChannel('assistantHome.open', z.void(), sentScreenSchema, 'project', 'read')

/** The screen after a change, once a second at most: the last one counts. */
export const assistantHomeChanged = eventChannel('assistantHome.changed', sentScreenSchema, 'project', 'read')

/** The steps of answers in the chat, asked as `assistant.steps`; each with its name, its state and its time alone (ChatStrip.bare). */
export const assistantHomeSteps = invokeChannel('assistantHome.steps', assistantSteps.input, assistantSteps.output, 'project', 'read')

/** One operation of the window there: `input` and `value` are those of the channel `assistant.<op>`, whose schemas hold them. */
export const assistantHomeDo = invokeChannel('assistantHome.do', z.object({ op: z.enum(HOME_OPS), input: z.unknown().optional() }), z.object({ value: z.unknown() }), 'project', 'write')

const toldNoteSchema = z.object({
  /** The seconds since the person last used the home. */
  idleSeconds: z.number().nonnegative(),
  title: z.string().min(1).max(200),
  body: z.string().max(1_000),
  itemId: z.string().min(1).max(500),
})
export type ToldNote = z.output<typeof toldNoteSchema>
/** `inFront`: not shown, for worfy is in front there and the person used that Machine later. Neither: the home goes on by its own rules. */
const toldAnswerSchema = z.object({ shown: z.boolean(), inFront: z.boolean() })
export type ToldAnswer = z.output<typeof toldAnswerSchema>

/**
 * A system notification of an urgent item, shown there when the person used that Machine later than the home (ticket 07).
 * `read`: as the notifications of Sessions, it comes with read-only access too (src/main/link/notes.ts).
 */
export const assistantHomeTell = invokeChannel('assistantHome.tell', toldNoteSchema, toldAnswerSchema, 'project', 'read')

declare module './channels' {
  interface IpcContract {
    'assistantHome.tell': typeof assistantHomeTell
    'assistantHome.open': typeof assistantHomeOpen
    'assistantHome.changed': typeof assistantHomeChanged
    'assistantHome.steps': typeof assistantHomeSteps
    'assistantHome.do': typeof assistantHomeDo
  }
}

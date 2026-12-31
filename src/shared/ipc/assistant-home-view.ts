// One screen of the Assistant on both Machines of a pair (worfy-assistant-home ticket 03; ADR-0129). The window of the
// Machine where the Assistant does not work calls `assistant.*` of its own main as ever; that main passes the calls on to
// the home of the Assistant by the channels here (src/main/assistant/home/forward.ts), and the home answers the
// other Machine of its pair (src/main/ipc/assistant-home-view.ts), whatever access another Linked machine has.
//
// A phone with Full access is a screen of the Assistant beside the pair, with a pair or without one (worfy-mobile ticket 07;
// ADR-0129, Amendment of 2026-12-31): `open`, `changed`, `steps` and the operations of SCREEN_OPS are open to it, and no other
// channel of `assistantHome.*`.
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
 * What a phone does by `assistantHome.do`, written out: an operation the pair gets later is closed to a phone until it stands
 * here. `answer` is the phone's alone: the other Machine of a pair has the number of the questions (HOME_ROUTES). Not here is
 * `cardClosed`, of the speech card over the Canvas, which a phone does not have.
 */
export const SCREEN_OPS = [
  'item',
  'snooze',
  'rate',
  'forgetRule',
  'dismissProposal',
  'start',
  'send',
  'newChat',
  'stop',
  'unsend',
  'shown',
  'apply',
  'undo',
  'summary',
  'answer',
] as const satisfies readonly (HomeOp | 'answer')[]
export type ScreenOp = (typeof SCREEN_OPS)[number]

/** What an answer to a question of the chat gets when the question has its answer already, or is over: nothing was done. */
export const ALREADY_ANSWERED = 'Already answered'
/** What a phone is refused with on a Machine where the Assistant does not work; `name`: the one where it does. */
export const worksOn = (name: string): string => `The Assistant works on ${name}`
/** The same while it is on its way there and works nowhere; `reason`: why the last try failed. */
export const movesTo = (name: string, reason?: string): string => `The Assistant is moving to ${name}${reason === undefined ? '' : `. Last try: ${reason}`}`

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
 * The screen as a phone gets it: with the questions of the chat themselves, whole, their hidden values out, in place of their
 * number. Projects and items have the names the other Machine of a pair gets: `<id of this Machine>/<its id here>`.
 */
export const phoneScreenSchema = homeScreenSchema.extend({ questions: assistantViewSchema.shape.questions })
export type PhoneScreen = z.output<typeof phoneScreenSchema>

/**
 * `screen` is a HomeScreen, a PhoneScreen for a phone, typed loosely: one of a worfy with something this build does not know
 * must reach the Machine that asked, which then says what to update, and not be dropped by the link. `n` grows with each one
 * sent to a client: one that comes late does not undo a later one.
 */
const sentScreenSchema = z.object({
  n: z.number().int().positive(),
  screen: z.unknown(),
  /** To a phone alone, and `screen` is null then: the Assistant works on the Machine of this name from now on. It is said once. */
  elsewhere: z.string().optional(),
  /** Beside `elsewhere`: it is only on its way there, and works nowhere yet; `reason`: why the last try failed. Said again when that changes. */
  moving: z.object({ reason: z.string().optional() }).optional(),
})
export type SentScreen = z.output<typeof sentScreenSchema>

/**
 * The whole screen now; the Machine that asked then gets `assistantHome.changed` until its connection, or its access, is
 * gone. The mark `read` is the pair's: a phone needs Full access for it.
 */
export const assistantHomeOpen = invokeChannel('assistantHome.open', z.void(), sentScreenSchema, 'project', 'read')

/** The screen after a change, once a second at most: the last one counts. */
export const assistantHomeChanged = eventChannel('assistantHome.changed', sentScreenSchema, 'project', 'read')

/** The steps of answers in the chat, asked as `assistant.steps`; each with its name, its state and its time alone (ChatStrip.bare). */
export const assistantHomeSteps = invokeChannel('assistantHome.steps', assistantSteps.input, assistantSteps.output, 'project', 'read')

/** One operation of the window there, or of a phone (SCREEN_OPS): `input` and `value` are those of the channel `assistant.<op>`, whose schemas hold them. */
export const assistantHomeDo = invokeChannel('assistantHome.do', z.object({ op: z.enum([...HOME_OPS, 'answer']), input: z.unknown().optional() }), z.object({ value: z.unknown() }), 'project', 'write')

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

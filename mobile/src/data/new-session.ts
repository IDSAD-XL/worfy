// A new chat: what the computer offers for it, and the three calls that begin it: make the Session, set its model and effort, send
// the first message. No React Native here.
//
// Each call may be refused or stay without an answer, and no second chat may come of it. So the text and the choice lie in the file
// of the drafts (drafts.ts), with the Node of the chat once there is one: the next press goes on with that chat, unless something was said in it meanwhile. The file says before
// the first call that a chat is being made: when no answer comes, or the app is ended, nobody knows whether there is one. Then
// nothing is made until the person, who can look in the Project, says so. The last call is that of the chat itself: its page shows
// what became of the message.
import { z } from 'zod'
import { modelChange } from '../../../src/shared/agent/settings'
import { agentConfigure } from '../../../src/shared/ipc/agent'
import { type SessionModels, sessionsModels, sessionsNew, sessionsStart, sessionsViews } from '../../../src/shared/ipc/sessions'
import { NotConnected } from '../link/computers'
import { ContractError, MaybeDone, type Transport } from '../link/transport'
import type { ChatPlace, Chats } from './chats'
import { type Drafts, newPlace, NOT_SENT, type Plan } from './drafts'

/** `unknown`: nobody knows whether the computer made the chat. */
export type Step = 'idle' | 'making' | 'setting' | 'unknown'
export interface NewChat {
  text: string
  plan: Plan
  step: Step
  /** Why the last press did not get through; else empty. */
  problem: string
  /** What the next Start goes on with; else empty. */
  note: string
}

export const MADE_ALREADY = 'The chat for this is made already: Start goes on with it. If somebody wrote there meanwhile, Start makes a new one'
export const MAYBE_MADE = 'The connection was lost. The chat may have been made, without your message. Look in the Project: a new chat without words is the one. Your text stays here'
export const MADE_IS_GONE = 'The chat that was made for this is not on the computer any more. Start makes a new one'

/** Only what is needed here: a Vendor of a newer worfy is no reason to call the chat unknown. */
const made = z.object({ nodeId: z.string().min(1), sessionId: z.string().min(1), sdkSessionId: z.string().min(1).nullable(), vendor: z.string().optional().catch(undefined), state: z.string().optional().catch(undefined) })
type Made = z.output<typeof made>
const makes = { ...sessionsNew, output: made }
const starts = { ...sessionsStart, output: made }
const views = { ...sessionsViews, output: z.object({ views: z.array(z.unknown()).transform((all) => all.flatMap((one) => made.safeParse(one).data ?? [])) }) }
/** Something was said in the chat: a Session has no id of its own before its first turn, and that turn runs before the id is known. */
const used = ({ sdkSessionId, state }: Made): boolean => sdkSessionId !== null || state === 'busy' || state === 'needs_permission'

const why = (error: unknown): string => (error instanceof NotConnected ? NOT_SENT : error instanceof Error ? error.message : String(error))

/** What a new chat can run on; null: this worfy is older than the question, and the chat starts on its default. */
export async function readOffer(transport: Pick<Transport, 'call'>, computer: string, project: string): Promise<SessionModels | null> {
  try {
    return await transport.call(computer, sessionsModels, { projectId: project })
  } catch (error) {
    if (/not open to Linked machines$/.test(why(error))) return null
    throw error
  }
}

export function createNewChats({ drafts, transport, chats }: { drafts: Drafts; transport: Pick<Transport, 'call'>; chats: Pick<Chats, 'began'> }) {
  /** What goes on now, or why it did not get through. An app that was ended knows neither. */
  const now = new Map<string, Pick<NewChat, 'problem'> & { step: 'idle' | 'making' | 'setting' }>()
  const shown = new Map<string, NewChat>()
  const listeners = new Set<() => void>()
  const keyOf = (computer: string, project: string): string => `${computer} ${project}`

  function get(computer: string, project: string): NewChat {
    const key = keyOf(computer, project)
    const at = newPlace(computer, project)
    const { text } = drafts.get(at)
    const plan = drafts.plan(at)
    const { step, problem } = now.get(key) ?? { step: 'idle', problem: '' }
    // `note` follows from the plan and the step, which are compared below.
    const note = step === 'idle' && plan.made !== null ? MADE_ALREADY : ''
    const next: NewChat = step === 'idle' && plan.making ? { text, plan, step: 'unknown', problem: MAYBE_MADE, note: '' } : { text, plan, step, problem, note }
    const last = shown.get(key)
    if (last !== undefined && last.text === next.text && last.plan === next.plan && last.step === next.step && last.problem === next.problem) return last
    shown.set(key, next)
    return next
  }
  function say(computer: string, project: string, step: 'idle' | 'making' | 'setting', problem = ''): void {
    now.set(keyOf(computer, project), { step, problem })
    for (const listener of listeners) listener()
  }

  /** The chat for the text: a new one, or the one made before, which worfy may have to start again. null: there is none, and the page says why. */
  async function chatFor(computer: string, project: string): Promise<Made | null> {
    const at = newPlace(computer, project)
    const { made: node, vendor } = drafts.plan(at)
    // The computer may be forgotten while it answers: then nothing of it is written down again.
    const keep = async (next: Partial<Plan>): Promise<void> => void (drafts.get(at).text !== '' && (await drafts.change(at, next)))
    if (node !== null) {
      try {
        // Looked at first: a chat in which the person went on and which they closed is not started again. After a new start of
        // worfy the list does not have it, and the call below says it.
        const all = await transport.call(computer, views, { projectId: project }).catch(() => null)
        const there = all?.views.find(({ nodeId }) => nodeId === node)
        // A Node whose Session runs only answers which one it is.
        const chat = there !== undefined && used(there) ? there : await transport.call(computer, starts, { projectId: project, nodeId: node })
        if (!used(chat)) return chat
        // Another conversation by now: this text is not for it, and neither is the model.
        await keep({ made: null })
        if (drafts.get(at).text === '') return (say(computer, project, 'idle'), null)
      } catch (error) {
        const gone = /is not a Session Node of worfy/.test(why(error))
        if (gone) await keep({ made: null })
        say(computer, project, 'idle', gone ? MADE_IS_GONE : why(error))
        return null
      }
    }
    await drafts.change(at, { making: true })
    try {
      const chat = await transport.call(computer, makes, { projectId: project, ...(vendor === null ? {} : { vendor }) })
      await keep({ making: false, made: chat.nodeId, vendor: chat.vendor ?? vendor })
      return chat
    } catch (error) {
      // An answer nobody understands says that there is a chat, and not which one.
      const unknown = error instanceof MaybeDone || error instanceof ContractError
      if (!unknown) await keep({ making: false })
      say(computer, project, 'idle', unknown ? '' : why(error))
      return null
    }
  }

  return {
    get,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      const stop = drafts.subscribe(listener)
      return () => {
        listeners.delete(listener)
        stop()
      }
    },
    type: (computer: string, project: string, text: string): void => drafts.type(newPlace(computer, project), text),
    /** The person chose a model. A chat that was made stays with its Vendor. */
    pickModel(computer: string, project: string, vendor: string, model: string | null, models: SessionModels['vendors'][number]['models']): void {
      const at = newPlace(computer, project)
      const { made: node, effort, vendor: old } = drafts.plan(at)
      if (node !== null && old !== null && old !== vendor) return
      void drafts.change(at, { vendor, effort: old !== null && old !== vendor ? null : effort, ...(old !== null && old !== vendor ? { model } : modelChange(models, effort, model)) })
    },
    /** An effort of `vendor`, also when the person chose no model: the default of the computer may become another Vendor. */
    pickEffort: (computer: string, project: string, vendor: string, effort: string | null): void => void drafts.change(newPlace(computer, project), { vendor, effort }),
    /** The person looked in the Project, and there is no chat; or the one that was made does not go on. The next press makes one. */
    settle(computer: string, project: string): void {
      const { step, plan } = get(computer, project)
      if (step === 'unknown' || (step === 'idle' && plan.made !== null)) void drafts.change(newPlace(computer, project), { making: false, made: null })
    },
    /** Begins the chat. Answers where it is once its message is on its way; null: it did not get that far, and `get` says why. */
    async start(computer: string, project: string): Promise<ChatPlace | null> {
      const { step, text } = get(computer, project)
      if (step !== 'idle' || text.trim() === '') return null
      const at = newPlace(computer, project)
      const again = drafts.plan(at).made !== null
      say(computer, project, 'making')
      const chat = await chatFor(computer, project)
      if (chat === null) return null
      const { model, effort } = drafts.plan(at)
      if (again || model !== null || effort !== null) {
        say(computer, project, 'setting')
        try {
          await transport.call(computer, agentConfigure, { sessionId: chat.sessionId, change: { model, effort } })
        } catch (error) {
          // Setting it twice is setting it once: the next press does it again, in the same chat.
          const set = error instanceof ContractError
          if (!set) say(computer, project, 'idle', error instanceof MaybeDone ? 'The chat is made. Nobody knows whether its model was set' : `The chat is made, and its model was not set: ${why(error)}`)
          if (!set) return null
        }
      }
      const to: ChatPlace = { computer, project, node: chat.nodeId, session: chat.sdkSessionId }
      // Forgotten, or the access is gone, while the calls were on their way.
      const words = drafts.get(at).text
      if (words === '') return (say(computer, project, 'idle'), null)
      chats.began(to, chat.sessionId)
      drafts.move(at, to)
      say(computer, project, 'idle')
      // Nothing was said in it: the first words of the person there are these. What else stands in its field was not sent off.
      void drafts.send(to, chat.sessionId, { after: null, times: 0 }, words)
      return to
    },
  }
}
export type NewChats = ReturnType<typeof createNewChats>

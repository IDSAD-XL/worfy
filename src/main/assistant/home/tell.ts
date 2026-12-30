// One system notification of an item for the two Machines of a pair (worfy-assistant-home ticket 07; ADR-0129). What to tell
// of is the home's to decide, as ever (../window/notices.ts). It then asks the other Machine over `assistantHome.tell`, and
// that one shows the notification when the person used it later than the home; else the home goes on by its own rules.
//
// Never twice: the home notes the item as told before it asks, the call goes out once at most, and when its answer is lost
// nobody shows anything more, for the other Machine may have. The item is in the list all the same.
import { ASSISTANT_NOTE_TITLE, type WindowItem } from '../../../shared/assistant/window'
import type { ToldAnswer, ToldNote } from '../../../shared/ipc/assistant-home-view'
import type { IpcResult } from '../../../shared/ipc/channels'
import { LINK_LOST_ANSWER, OUTSIDE_CONTRACT } from '../../../shared/ipc/linked'
import { linkedAnswer, type MaskedSessions } from '../../agent/client-events'
import { assistantNoteBody } from '../window/notices'
import type { AssistantWindow } from '../window/view'
import { outward } from './ids'
import { homeScreen } from './screen'

export interface TellThereDeps {
  /** The other Machine of the pair while the Assistant works on this one; null otherwise. */
  partner(): string | null
  /** The seconds since the person last used this computer. */
  idleSeconds(): number
  /** The item as the other Machine may know it, its text masked; null: it may not. */
  noteFor(item: WindowItem): Pick<ToldNote, 'itemId' | 'body'> | null
  /** `assistantHome.tell` there; never rejects, and tells `goes` right before the call goes out (RemoteCalls.call, `once`). */
  call(machine: string, note: ToldNote, goes: () => void): Promise<IpcResult<unknown>>
}

/** `item` as the screen of the other Machine has it (homeScreen): its text masked, its id named by Machine `self`; null: it is not there. */
export function noteForOther(section: AssistantWindow, sessions: MaskedSessions, self: string, item: WindowItem): ReturnType<TellThereDeps['noteFor']> {
  const shown = linkedAnswer(sessions, (textsOf) => homeScreen(section, textsOf)).items.find((each) => each.id === item.id)
  const itemId = outward(self).item(item.id)
  return shown === undefined || itemId === null ? null : { itemId, body: assistantNoteBody(shown) }
}

/**
 * Asks the other Machine to show the notification of an item. Null: there is none to ask, or it may not know of the item.
 * True: nothing is left to show here. Never rejects.
 */
export const tellThere =
  (deps: TellThereDeps) =>
  (item: WindowItem): Promise<boolean> | null => {
    const partner = deps.partner()
    if (partner === null) return null
    try {
      const note = deps.noteFor(item)
      return note === null ? null : ask(deps, partner, { ...note, idleSeconds: deps.idleSeconds(), title: ASSISTANT_NOTE_TITLE })
    } catch (error) {
      console.warn('[assistant] a notification for the other Machine was not made', error)
      return null
    }
  }

async function ask(deps: TellThereDeps, partner: string, note: ToldNote): Promise<boolean> {
  let gone = false
  const answer = await deps.call(partner, note, () => (gone = true))
  if (answer.ok) {
    const { shown, inFront } = answer.value as ToldAnswer
    return shown || inFront
  }
  // Any other failure is a refusal from before anything was shown: access Off, a worfy without the channel, no pair there.
  return gone && (LINK_LOST_ANSWER.test(answer.error) || OUTSIDE_CONTRACT.test(answer.error))
}

export interface ToldHereDeps {
  idleSeconds(): number
  /** This and the rest: as in AssistantNoticeDeps. */
  focused(): boolean | Promise<boolean>
  allowed(): boolean
  show(note: { title: string; body: string }, onClick: () => void): void
  reveal(): void
}

/** What the other Machine, the home, asks this one to tell of. */
export class ToldHere {
  /** The items shown by this process: a home that could not keep what it told of asks again after its restart. */
  private readonly shown = new Set<string>()

  constructor(private readonly deps: ToldHereDeps) {}

  /** `inFront`: worfy is in front here, where the person is, so the list is seen. Throws only before anything was shown. */
  async tell({ idleSeconds, title, body, itemId }: ToldNote): Promise<ToldAnswer> {
    const { deps, shown } = this
    if (shown.has(itemId)) return { shown: true, inFront: false }
    if (deps.idleSeconds() >= idleSeconds) return { shown: false, inFront: false }
    if (await deps.focused()) return { shown: false, inFront: true }
    if (!deps.allowed()) return { shown: false, inFront: false }
    deps.show({ title, body }, () => deps.reveal())
    shown.add(itemId)
    return { shown: true, inFront: false }
  }
}

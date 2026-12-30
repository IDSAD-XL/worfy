// One system notification of an item for the two Machines of a pair (worfy-assistant-home ticket 07; ADR-0129). What to tell
// of is the home's to decide, as ever (../window/notices.ts). It then asks the other Machine over `assistantHome.tell`, and
// that one shows the notification when the person used it later than the home; else the home goes on by its own rules.
//
// Never twice: the home notes the item as told before it asks, the call goes out once at most, and when its answer is lost
// nobody shows anything more, for the other Machine may have. The item is in the list all the same. So that this is rare,
// the home first looks whether the other Machine answers at all: one that sleeps has an open connection for a while yet.
import { ASSISTANT_NOTE_TITLE, type WindowItem } from '../../../shared/assistant/window'
import type { ToldAnswer, ToldNote } from '../../../shared/ipc/assistant-home-view'
import type { IpcResult } from '../../../shared/ipc/channels'
import { linkPing } from '../../../shared/ipc/link'
import { LINK_LOST_ANSWER, OUTSIDE_CONTRACT } from '../../../shared/ipc/linked'
import { linkedAnswer, type MaskedSessions } from '../../agent/client-events'
import type { LinkService } from '../../link/service'
import { assistantNoteBody } from '../window/notices'
import type { AssistantWindow } from '../window/view'
import { outward } from './ids'
import { homeScreen } from './screen'

/** How long the home waits for the other Machine to answer at all, in ms: as after a change of network (LinkService.checkConnections). */
export const REACH_WITHIN_MS = 3_000

/** Whether `machine` answers now, over the connection it has: `link.ping`, which shows and changes nothing there. Never rejects. */
export async function reaches(service: Pick<LinkService, 'connectionTo'> | undefined, machine: string, withinMs = REACH_WITHIN_MS): Promise<boolean> {
  return (await service?.connectionTo(machine)?.call(linkPing.name, undefined, withinMs))?.ok === true
}

export interface TellThereDeps {
  /** The other Machine of the pair while the Assistant works on this one; null otherwise. */
  partner(): string | null
  /** The seconds since the person last used this computer. */
  idleSeconds(): number
  /** Whether the other Machine answers now (reaches); never rejects. */
  reached(machine: string): Promise<boolean>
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
 * Asks the other Machine to show the notification of an item. Null: there is none to ask, it may not know of the
 * item, or the person is at this one this second, and none was used later. True: nothing is left to show here. Never rejects.
 */
export const tellThere =
  (deps: TellThereDeps) =>
  (item: WindowItem): Promise<boolean> | null => {
    const partner = deps.partner()
    if (partner === null || deps.idleSeconds() === 0) return null
    try {
      const note = deps.noteFor(item)
      return note === null ? null : ask(deps, partner, note)
    } catch (error) {
      console.warn('[assistant] a notification for the other Machine was not made', error)
      return null
    }
  }

async function ask(deps: TellThereDeps, partner: string, note: Pick<ToldNote, 'itemId' | 'body'>): Promise<boolean> {
  if (!(await deps.reached(partner))) return false
  const idleSeconds = deps.idleSeconds()
  if (idleSeconds === 0) return false
  let gone = false
  const answer = await deps.call(partner, { ...note, idleSeconds, title: ASSISTANT_NOTE_TITLE }, () => (gone = true))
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

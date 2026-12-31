// The Assistant's view in the window (worfy-assistant ticket 14): what main answers to `assistant.open`, kept current through
// `assistant.changed`, and what the section itself remembers while the window lives — the tab, the item to bring into
// sight, the speech cards the user closed, the item whose dislike just hid it. Every click goes to main through the
// functions at the end of this file; an error says why in a toast.
import { create } from 'zustand'
import type { OfferAnswer } from '../../shared/assistant/intro'
import type { AssistantView, Rating, SnoozeChoice, WindowItem } from '../../shared/assistant/window'
import type { RatingTarget } from '../../shared/ipc/assistant'
import { hasPreloadBridge, invoke, readableReason, subscribe } from '../ipc'
import type { ScheduleDraft } from '../schedules/schedule-form'
import { setAppSettings } from '../settings/useAppSettings'
import { showSidebarSection } from '../shell/sidebar-scope'
import { openSidebar } from '../shell/sidebar-visibility'
import { showToast } from '../toast/toasts'
import { stillClosed } from './speech'

/** The id of the Assistant's section (its file, src/renderer/shell/sidebar/AssistantSection.tsx). */
export const ASSISTANT_SECTION = 'AssistantSection'

export type AssistantTab = 'waits' | 'summary' | 'journal' | 'chat'

/** An item a dislike just took off the list: its card says what rule hides it, with Undo. */
export interface GoneItem {
  item: WindowItem
  rule: { id: string; text: string }
}

/** A Session to prepare: the text the user reads, and edits, before Start. */
export interface PrepareRequest {
  title: string
  projectId: string
  projectName: string | null
  text: string
  by: 'assistant' | 'worfy'
  itemId: string | null
  proposalId: string | null
}

interface AssistantStore {
  view: AssistantView | null
  /** Why the view did not come; null while it is asked for and once it is here. */
  failed: string | null
  tab: AssistantTab
  /** The item a click on a journal line brings into sight. */
  focus: string | null
  /**
   * The items the speech card stopped telling of after a click, until main's view does the same (speech.ts, stillClosed):
   * their items stay in the list.
   */
  closed: readonly string[]
  gone: readonly GoneItem[]
  prepare: PrepareRequest | null
  /**
   * What the person made of the fields on the card of a new Schedule, by its proposal while that waits: Waits and Chat
   * draw the card anew, each on its own, and Accept takes what is on the screen (worfy-polish ticket 448).
   */
  filled: Readonly<Record<string, FilledCard>>
  /** The items and cards whose change main has not answered yet: their buttons wait, for the other Machine of a pair may take its time. */
  busy: readonly string[]
}

type FilledCard = NonNullable<ScheduleDraft['filled']>

export const useAssistant = create<AssistantStore>(() => ({ view: null, failed: null, tab: 'waits', focus: null, closed: [], gone: [], prepare: null, filled: {}, busy: [] }))

/** A fresh view of main: the card keeps off only what main's view does not take off already; a proposal gone takes its form along. */
function takeView(view: AssistantView): void {
  useAssistant.setState((state) => ({
    view,
    failed: null,
    closed: stillClosed(state.closed, view),
    filled: Object.fromEntries(Object.entries(state.filled).filter(([id]) => view.proposals.some((proposal) => proposal.id === id))),
  }))
}

/** What stands on the card of the new Schedule `proposalId` now. */
export function keepFilled(proposalId: string, filled: FilledCard): void {
  useAssistant.setState((state) => ({ filled: { ...state.filled, [proposalId]: filled } }))
}

let summaryShown = false

function tellSummary(op: 'open' | 'close'): void {
  void invoke('assistant.summary', { op }).then((result) => {
    if (!result.ok) console.warn('assistant.summary failed:', result.error)
  })
}

/** Whether the tab Summary is on the screen of this window: its text is written only while it is (worfy-polish 370). */
export function showSummary(shown: boolean): void {
  if (shown === summaryShown) return
  summaryShown = shown
  tellSummary(shown ? 'open' : 'close')
}

/** «Update now» of a text of Summary that could not be written. */
export async function updateSummary(): Promise<void> {
  const result = await once('summary', () => invoke('assistant.summary', { op: 'again' }))
  if (result?.ok === false) refused('Update now', result.error)
}

let followers = 0
let stop: (() => void) | null = null
let openAgain: (() => void) | null = null

/** Asks main for the view once more after it did not come (`failed`); nothing while no part of the window needs it. */
export const readAssistantAgain = (): void => openAgain?.()

/** Follows main's view while a part of the window needs it; answers the function that stops following. */
export function followAssistant(): () => void {
  followers += 1
  if (followers === 1 && hasPreloadBridge()) {
    let heard = false
    let live = true
    const stops: (() => void)[] = []
    try {
      stops.push(
        subscribe('assistant.changed', (view) => {
          heard = true
          takeView(view)
        }),
      )
      stops.push(subscribe('assistant.reveal', () => revealAssistant()))
    } catch (error) {
      console.error('assistant: cannot subscribe', error)
    }
    const open = (): void => {
      useAssistant.setState({ failed: null })
      void invoke('assistant.open').then((result) => {
        if (!live) return
        if (!result.ok) {
          console.error('assistant.open failed:', result.error)
          if (!heard) useAssistant.setState({ failed: readableReason(result.error) })
          return
        }
        if (!heard) takeView(result.value.view)
        // Main counts only a window that follows the view, so a tab shown before this answer is told of now.
        if (summaryShown) tellSummary('open')
        if (result.value.reveal) revealAssistant()
      })
    }
    open()
    openAgain = open
    stop = () => {
      live = false
      openAgain = null
      for (const each of stops) each()
    }
  }
  return () => {
    followers -= 1
    if (followers === 0) {
      stop?.()
      stop = null
    }
  }
}

/** Shows the Assistant's section on its list, and opens the sidebar for it (a clicked notification, «Meet Assistant», «N more in Assistant»). */
export function revealAssistant(tab: AssistantTab = 'waits'): void {
  showSidebarSection(ASSISTANT_SECTION)
  openSidebar()
  useAssistant.setState({ tab })
}

function refused(what: string, error: string): void {
  showToast({ kind: 'error', key: `assistant:${what}`, text: `${what}: ${readableReason(error)}` })
}

/** Runs `call`, a change of `id`, unless one is on its way; null then. */
async function once<T>(id: string, call: () => Promise<T>): Promise<T | null> {
  if (useAssistant.getState().busy.includes(id)) return null
  useAssistant.setState((state) => ({ busy: [...state.busy, id] }))
  try {
    return await call()
  } finally {
    useAssistant.setState((state) => ({ busy: state.busy.filter((each) => each !== id) }))
  }
}

export async function itemAction(itemId: string, op: 'open' | 'dismiss' | 'wake'): Promise<void> {
  // An Open waits for nothing: what it opens is here already.
  const call = () => invoke('assistant.item', { itemId, op })
  const result = op === 'open' ? await call() : await once(itemId, call)
  if (result === null) return
  if (!result.ok) refused(op === 'open' ? 'Open' : op === 'dismiss' ? 'Dismiss' : 'Wake now', result.error)
}

export async function snoozeItem(itemId: string, choice: SnoozeChoice): Promise<void> {
  const result = await once(itemId, () => invoke('assistant.snooze', { itemId, choice }))
  if (result?.ok === false) refused('Snooze', result.error)
}

/** Like or dislike (or take it back); a dislike of an item leaves its card saying what rule hides it now. */
export async function rate(target: RatingTarget, rating: Rating | null, item?: WindowItem): Promise<void> {
  const result = await once(target.id, () => invoke('assistant.rate', { target, rating }))
  if (result === null) return
  if (!result.ok) return refused(rating === 'dislike' ? 'Dislike' : 'Like', result.error)
  const rule = result.value.rule
  if (item !== undefined && rating === 'dislike' && rule !== null) useAssistant.setState((state) => ({ gone: [...state.gone.filter((each) => each.item.id !== item.id), { item, rule }] }))
}

/** Undo of a dislike: its rule is deleted, and the item waits again. */
export async function undoDislike(gone: GoneItem): Promise<void> {
  const result = await once(gone.item.id, async () => {
    const taken = await invoke('assistant.rate', { target: { kind: 'item', id: gone.item.id }, rating: null })
    return taken.ok ? taken : invoke('assistant.forgetRule', { ruleId: gone.rule.id })
  })
  if (result === null) return
  if (!result.ok) return refused('Undo', result.error)
  useAssistant.setState((state) => ({ gone: state.gone.filter((each) => each.item.id !== gone.item.id) }))
}

export async function forgetRule(ruleId: string): Promise<void> {
  const result = await once(ruleId, () => invoke('assistant.forgetRule', { ruleId }))
  if (result?.ok === false) refused('Show again', result.error)
}

export async function dismissProposal(proposalId: string): Promise<void> {
  const result = await once(proposalId, () => invoke('assistant.dismissProposal', { proposalId }))
  if (result?.ok === false) refused('Dismiss', result.error)
}

/** Apply under a card «before → after» (ticket 15): main applies the change; the card then says when. */
export async function applyChange(proposalId: string): Promise<void> {
  const result = await once(proposalId, () => invoke('assistant.apply', { proposalId }))
  if (result?.ok === false) refused('Apply', result.error)
}

/**
 * Undo under an applied card «before → after» (ticket 25): main puts the settings back as they were, and the card shows
 * Apply again; refused, with the settings that changed since the Apply, when one did.
 */
export async function undoChange(proposalId: string): Promise<void> {
  const result = await once(proposalId, () => invoke('assistant.undo', { proposalId }))
  if (result?.ok === false) refused('Undo', result.error)
}

/**
 * Start of the prepared Session with exactly the text the user read; answers whether it `started`. `textless`: the Session is
 * on the Canvas of the other Machine of a pair and its text may not be in it, so the text stays, and nothing starts another.
 * `machine`: the name of the other Machine, for a Project of it, as the window that showed the text knew it.
 */
export async function startPrepared(request: PrepareRequest, text: string, machine: string | null): Promise<'started' | 'refused' | 'textless'> {
  const there = machine === null ? '' : ` on ${machine}`
  const result = await invoke('assistant.start', { projectId: request.projectId, text, itemId: request.itemId, proposalId: request.proposalId })
  if (!result.ok) {
    // A pair that ended meanwhile leaves main without a name for the Project: it says its id. An id elsewhere, in a path, stays.
    refused('Start Session', machine === null ? result.error : result.error.replace(`${request.projectId} is not one`, () => `${request.projectName ?? 'the Project'}${there} is not one`))
    return 'refused'
  }
  if (result.value.problem !== undefined) {
    refused('Start Session', result.value.problem)
    return 'textless'
  }
  showToast({ kind: 'success', key: `assistant:started:${result.value.sessionId}`, text: `Session started in ${request.projectName ?? 'the Project'}${there}.` })
  return 'started'
}

/**
 * The person's answer to the one offer to turn the Assistant on (worfy-assistant ticket 16): `accepted` turns it on, and
 * the section shows the conversation, where it introduces itself; `declined` ends the offer; `seen` notes its message
 * for an updated user was shown. Answers whether main took it.
 */
export async function answerOffer(answer: OfferAnswer): Promise<boolean> {
  const result = await invoke('assistant.offer', { answer })
  if (!result.ok) {
    if (answer === 'seen') console.warn('assistant.offer failed:', result.error)
    else refused(answer === 'accepted' ? 'Turn on' : 'Not now', result.error)
    return false
  }
  if (answer === 'accepted') useAssistant.setState({ tab: 'chat', focus: null })
  return true
}

/** Turns the Assistant on here, as its switch in Settings does, where a pair that was not made turned it off (`offFor`). Answers whether main did. */
export async function turnOnHere(): Promise<boolean> {
  const problem = await setAppSettings({ assistant: { on: true } })
  if (problem !== undefined) refused('Turn on', problem)
  return problem === undefined
}

/** The user writes to the Assistant; answers whether main took the message. */
export async function sendMessage(text: string): Promise<boolean> {
  const result = await invoke('assistant.send', { text })
  if (!result.ok) refused('Send', result.error)
  return result.ok
}

/** The answers to a round of questions in the chat, as one message; the poll itself says why one was not taken. */
export async function sendAnswers(text: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await invoke('assistant.send', { text })
  return result.ok ? { ok: true } : { ok: false, error: readableReason(result.error) }
}

/** Stop: the answer `messageId` ends as it is (worfy-polish ticket 558). One that ended meanwhile is no refusal. */
export async function stopAnswer(messageId: string): Promise<void> {
  const result = await once(messageId, () => invoke('assistant.stop', { messageId }))
  if (result?.ok === false) refused('Stop', result.error)
}

/** Takes back the person's message that waits for its turn; one whose turn came goes on, and the chat shows it. */
export async function unsendMessage(messageId: string): Promise<void> {
  const result = await once(messageId, () => invoke('assistant.unsend', { messageId }))
  if (result?.ok === false) refused('Remove', result.error)
}

/** New chat: the user's next message begins a new conversation (worfy-polish 371). */
export async function newChat(): Promise<void> {
  const result = await once('chat', () => invoke('assistant.newChat'))
  if (result?.ok === false) refused('New chat', result.error)
}

let lastShown = ''

/**
 * Tells main which items the window shows the user now (`assistant.shown`), so their duties count them as shown; the
 * same list twice in a row is told once.
 */
export function reportShown(itemIds: readonly string[]): void {
  const key = itemIds.join('\n')
  if (key === lastShown) return
  lastShown = key
  if (itemIds.length === 0) return
  void invoke('assistant.shown', { itemIds: [...itemIds] }).then((result) => {
    if (!result.ok) console.warn('assistant.shown failed:', result.error)
  })
}

/**
 * The speech card stops telling of these items, as it showed them; they stay in the list as they are. Main keeps them as
 * told by the card (`assistant.cardClosed`, worfy-polish 161) with the count of events the card showed, so the card is
 * not shown for them again, after a restart too, until something new comes on one. This window keeps them off the card
 * at once, until main's view does the same.
 */
export function closeCard(items: readonly Pick<WindowItem, 'id' | 'events'>[]): void {
  if (items.length === 0) return
  useAssistant.setState((state) => ({ closed: [...new Set([...state.closed, ...items.map((each) => each.id)])] }))
  const told = items.map((each) => (each.events === undefined ? { id: each.id } : { id: each.id, events: each.events }))
  void invoke('assistant.cardClosed', { items: told }).then((result) => {
    if (!result.ok) refused('Close', result.error)
  })
}

/** Whether the card has Prepare: not while the Session of the very text is on the Canvas, and main would refuse another. */
export const canPrepare = ({ prepare, started }: Pick<WindowItem, 'prepare' | 'started'>): boolean => prepare !== null && started?.again !== false

/** Opens Prepare: the exact text of the Session, read before Start. */
export function prepareItem(item: WindowItem): void {
  if (item.prepare === null) return
  useAssistant.setState({
    prepare: { title: item.title, projectId: item.prepare.projectId, projectName: item.prepare.projectName, text: item.prepare.text, by: item.prepare.by, itemId: item.id, proposalId: item.proposalId },
  })
}

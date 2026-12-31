// The Acceptance queue in the window (worfy-acceptance ticket 05): main's `acceptance.get`, then every
// `acceptance.changed` (src/shared/ipc/acceptance.ts). main computes the groups, the Stable copy line and the Sent
// marks; the window keeps only what is its own: the selected row, the groups opened or closed, the words typed for a
// decision, and the decisions it is sending now. AcceptanceView.tsx draws it; the toolbar tab reads the count of Ready to check from here.
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { failureReason } from '../../shared/ipc/channels'
import type { AcceptanceGroupName, AcceptanceItemRow, AcceptanceRow, AcceptanceSent, AcceptanceState } from '../../shared/ipc/acceptance'
import { LINK_LOST_ANSWER, MAY_HAVE_BEEN_SENT } from '../../shared/ipc/linked'
import type { OwnerCheckCopy, OwnerCheckPlatform, OwnerCheckVerdict } from '../../shared/projects/action-templates'
import { invoke, readableReason, subscribe } from '../ipc'
import { leaveForRow } from './useSitting'

/** Something this window keeps for one item: the item is its text; `index` is the number it had then. */
interface Kept {
  index: number
  text: string
  /** Another item of the Ticket had the same text: the text does not tell the two apart, so this stays with the number. */
  shared: boolean
}

/** The comment typed for one item and not sent yet. */
export interface TypedWords extends Kept {
  words: string
}

/** Why main did not take the last decision on one item, or that it may have (MAY_HAVE_BEEN_SENT: the link lost the answer). */
export interface Refusal extends Kept {
  reason: string
}

/** The decisions on one item whose answer the link lost, with their words: each may have gone. */
export interface Lost extends Kept {
  tries: readonly { verdict: OwnerCheckVerdict; words: string }[]
}

/** What is kept for the items of each Ticket, by ticketKey. */
type KeptBy<T extends Kept> = Readonly<Record<string, readonly T[]>>

export interface AcceptanceStore {
  /** main's queue; null until it has answered once. */
  state: AcceptanceState | null
  /** Why the queue could not be read; null when it was. */
  error: string | null
  /** The key of the selected row (rowKey); null before there is one. */
  selected: string | null
  /** The owner chose the row (a click, an arrow, focusAcceptance) or came to it by a decision, and the view has not scrolled to it yet. A row selected in place of one that went is not chosen. */
  jump: boolean
  /** The groups the owner opened (In work, Older) or closed. */
  open: Readonly<Record<AcceptanceGroupName, boolean>>
  /** Rows whose decision main has not answered yet: their Pass and Fail are inactive, so no second one goes. */
  sending: Readonly<Record<string, OwnerCheckVerdict>>
  /** Decisions sent from this window that the queue does not mark Sent yet: the row reads "Sent" meanwhile. */
  sentHere: Readonly<Record<string, OwnerCheckVerdict>>
  /** main's refusal of the last decision on an item ("reload the Acceptance view", Autopilot), or that its answer was lost. */
  refused: KeptBy<Refusal>
  /** Kept until main's mark on the item comes or goes, or a decision on it is answered as sent. */
  lost: KeptBy<Lost>
  /**
   * The words typed for a decision, until main takes the decision: they outlive another row selected, a folded group
   * and a row that left its group (worfy-polish ticket 448). Only in this window's memory.
   */
  typed: KeptBy<TypedWords>
}

/** The name of each group, as the view and the sidebar section say it. */
export const GROUP_TITLES: Readonly<Record<AcceptanceGroupName, string>> = {
  ready: 'Ready to check',
  update: 'Update first',
  waits: 'Waits for you',
  failed: 'Failed',
  work: 'In work',
  older: 'Older',
}

/** In work and Older stay closed until the owner opens them (spec, "Groups"). */
const OPEN: Readonly<Record<AcceptanceGroupName, boolean>> = { ready: true, update: true, waits: true, failed: true, work: false, older: false }

export const useAcceptanceStore = create<AcceptanceStore>(() => ({ state: null, error: null, selected: null, jump: false, open: OPEN, sending: {}, sentHere: {}, refused: {}, lost: {}, typed: {} }))

const ticketKey = ({ projectId, epic, num }: AcceptanceRow['ticket']): string => `${projectId}\n${epic}\n${num}`

/** One row of the queue: an item of a Ticket, or a Ticket that waits for the owner (Waits for you). */
export function rowKey(row: AcceptanceRow): string {
  return row.kind === 'item' ? `${ticketKey(row.ticket)}\n${row.item.index}` : ticketKey(row.ticket)
}

/** The row at `key` in any group, open or closed. */
function rowAt(state: AcceptanceState | null, key: string): AcceptanceRow | undefined {
  return state?.groups.flatMap((group) => group.rows).find((row) => rowKey(row) === key)
}

/** The numbers of the items of the Ticket `key` that have the text `text`. */
function numbersOf(state: AcceptanceState | null, key: string, text: string): number[] {
  return (state?.groups ?? []).flatMap((group) => group.rows).flatMap((row) => (row.kind === 'item' && ticketKey(row.ticket) === key && row.item.text === text ? [row.item.index] : []))
}

/**
 * What is kept for the item of `row`: under its number, else of an item with its text that no longer has the number it
 * was kept under (the Ticket file changed). It goes by the text of the item, never by the number alone (worfy-polish
 * ticket 457), and to no other number when two items had the text.
 */
function keptFor<T extends Kept>(state: AcceptanceState | null, by: KeptBy<T>, row: AcceptanceItemRow): T | undefined {
  const same = (by[ticketKey(row.ticket)] ?? []).filter((each) => each.text === row.item.text)
  const moved = (each: T): boolean => {
    const there = rowAt(state, `${ticketKey(row.ticket)}\n${each.index}`)
    return !each.shared && (there?.kind !== 'item' || there.item.text !== each.text)
  }
  return same.find((each) => each.index === row.item.index) ?? same.find(moved)
}

/** `next` for the item of `row` in place of what was kept for it before; null leaves nothing. */
function withKept<T extends Kept>(state: AcceptanceState | null, by: KeptBy<T>, row: AcceptanceItemRow, next: T | null): KeptBy<T> {
  const key = ticketKey(row.ticket)
  const before = keptFor(state, by, row)
  const rest = (by[key] ?? []).filter((each) => each !== before)
  const all = next === null ? rest : [...rest, next]
  return all.length === 0 ? without(by, key) : { ...by, [key]: all }
}

/** `by` over the queue `after`: what now has a second item with its text stays from here on with the number its item had in `before`. */
function withShared<T extends Kept>(before: AcceptanceState | null, after: AcceptanceState, by: KeptBy<T>): KeptBy<T> {
  const over = (key: string, each: T): T => (each.shared || numbersOf(after, key, each.text).length < 2 ? each : { ...each, shared: true, index: numbersOf(before, key, each.text)[0] ?? each.index })
  return Object.fromEntries(Object.entries(by).map(([key, all]) => [key, all.map((each) => over(key, each))]))
}

/**
 * What `store` keeps of the decisions once main's "Sent" on an item came or went since the queue `before`: what was said
 * of an earlier decision there is out of date, and the words of one that has gone with a lost answer are gone. The item
 * of a decision on its way is left to its answer (sendDecision).
 */
function afterMarks(before: AcceptanceState | null, store: AcceptanceStore): Pick<AcceptanceStore, 'refused' | 'lost' | 'typed'> {
  let { refused, lost, typed } = store
  if (Object.keys(refused).length === 0 && Object.keys(lost).length === 0) return { refused, lost, typed }
  for (const row of (store.state?.groups ?? []).flatMap((group) => group.rows)) {
    const was = rowAt(before, rowKey(row))
    if (row.kind !== 'item' || was?.kind !== 'item' || was.item.text !== row.item.text) continue
    if ((was.sent?.state === 'sent') === (row.sent?.state === 'sent')) continue
    refused = withKept(store.state, refused, row, null)
    if (store.sending[rowKey(row)] !== undefined) continue
    if (row.sent?.state === 'sent') typed = withoutSentWords({ state: store.state, typed }, row, keptFor(store.state, lost, row)?.tries ?? [], row.sent.verdict)
    lost = withKept(store.state, lost, row, null)
  }
  return { refused, lost, typed }
}

/** The item of `row` as something is kept for it now. */
const itemOf = (state: AcceptanceState | null, row: AcceptanceItemRow): Kept => ({ index: row.item.index, text: row.item.text, shared: numbersOf(state, ticketKey(row.ticket), row.item.text).length > 1 })

/** The words typed for the item of `row`. */
export const typedFor = (store: Pick<AcceptanceStore, 'state' | 'typed'>, row: AcceptanceItemRow): TypedWords | undefined => keptFor(store.state, store.typed, row)

/** Why main did not take the last decision on the item of `row`; undefined when it did, or none was sent. */
export const refusalOf = (store: Pick<AcceptanceStore, 'state' | 'refused'>, row: AcceptanceRow): string | undefined => (row.kind === 'item' ? keptFor(store.state, store.refused, row)?.reason : undefined)

/** The words typed under the number of `row` for an item that is not there any more: read and copied, never sent with it. */
export function keptWords(store: Pick<AcceptanceStore, 'typed'>, row: AcceptanceItemRow): TypedWords[] {
  return (store.typed[ticketKey(row.ticket)] ?? []).filter((each) => each.index === row.item.index && each.text !== row.item.text)
}

/** `words` as the comment of the item of `row`; empty words leave nothing. */
const withWords = ({ state, typed }: Pick<AcceptanceStore, 'state' | 'typed'>, row: AcceptanceItemRow, words: string): AcceptanceStore['typed'] =>
  withKept(state, typed, row, words === '' ? null : { ...itemOf(state, row), words })

/**
 * The words typed once main has marked a decision `verdict` on the item of `row`, one of `tries`: without those of the
 * item when they went with it. The mark names no words: where tries of the verdict had others, nothing is taken out.
 */
function withoutSentWords(store: Pick<AcceptanceStore, 'state' | 'typed'>, row: AcceptanceItemRow, tries: Lost['tries'], verdict: OwnerCheckVerdict): AcceptanceStore['typed'] {
  const words = typedFor(store, row)?.words.trim()
  const could = tries.filter((each) => each.verdict === verdict)
  return could.length > 0 && could.every((each) => each.words === words) ? withWords(store, row, '') : store.typed
}

export function typeWords(row: AcceptanceItemRow, words: string): void {
  useAcceptanceStore.setState((store) => ({ typed: withWords(store, row, words) }))
}

/** The rows ↑ and ↓ move along: those of the open groups, in the order the list shows them. */
export function shownRows(state: AcceptanceState | null, open: Readonly<Record<AcceptanceGroupName, boolean>>): AcceptanceRow[] {
  return (state?.groups ?? []).flatMap((group) => (open[group.group] ? group.rows : []))
}

/**
 * The number on the tab: the items of Ready to check not Sent yet, by main's mark or by this window. An item whose
 * decision was not recorded in time ("Not recorded yet") counts again: the owner has to send it again.
 */
export function readyCount(state: AcceptanceState | null, sentHere: Readonly<Record<string, OwnerCheckVerdict>>): number {
  const rows = state?.groups.find((group) => group.group === 'ready')?.rows ?? []
  return rows.filter((row) => waitsForOwner(row, sentHere)).length
}

/** Whether a row of Ready to check is counted on the tab and in the sidebar section: not Sent and waiting for the line. */
export function waitsForOwner(row: AcceptanceRow, sentHere: Readonly<Record<string, OwnerCheckVerdict>>): boolean {
  return row.kind !== 'item' || sentOf(row, sentHere)?.state !== 'sent'
}

/** The Sent mark a row shows: main's, else one this window has just sent. */
export function sentOf(row: AcceptanceItemRow, sentHere: Readonly<Record<string, OwnerCheckVerdict>>): AcceptanceSent | null {
  if (row.sent !== null) return row.sent
  const verdict = sentHere[rowKey(row)]
  return verdict === undefined ? null : { verdict, at: new Date().toISOString(), state: 'sent' }
}

/**
 * The row to select in `state`: the one selected while it is still shown; when it went (a decision recorded, its group
 * closed), the row that now stands where it stood; with none chosen yet, the first of Ready to check, else the first.
 */
function reselect(before: readonly AcceptanceRow[], after: readonly AcceptanceRow[], selected: string | null): string | null {
  if (after.length === 0) return null
  if (selected !== null && after.some((row) => rowKey(row) === selected)) return selected
  const at = selected === null ? -1 : before.findIndex((row) => rowKey(row) === selected)
  if (at >= 0) return rowKey(after[Math.min(at, after.length - 1)]!)
  return rowKey(after[0]!)
}

/** The `owner-check` lines of a row's item. */
const ownerLines = (row: AcceptanceItemRow): number => row.item.evidence.filter((line) => line.kind === 'owner-check').length

/**
 * Whether the row now at a key, `after`, still takes the "Sent" of this window for a decision made on `before`: main has
 * no mark on it, it is the same item by its text (another one may have its number), and no `owner-check` line has come.
 */
function stillUnmarked(before: AcceptanceRow | undefined, after: AcceptanceRow | undefined): boolean {
  if (before?.kind !== 'item' || after?.kind !== 'item' || after.sent !== null) return false
  return before.item.text === after.item.text && ownerLines(before) === ownerLines(after)
}

function accept(state: AcceptanceState): void {
  useAcceptanceStore.setState((store) => {
    const before = shownRows(store.state, store.open)
    const after = shownRows(state, store.open)
    // A decision sent from here stays "Sent" until main marks the row, the row goes, or it is no longer the row decided.
    const sentHere = Object.fromEntries(Object.entries(store.sentHere).filter(([key]) => stillUnmarked(rowAt(store.state, key), rowAt(state, key))))
    const kept = { typed: withShared(store.state, state, store.typed), refused: withShared(store.state, state, store.refused), lost: withShared(store.state, state, store.lost) }
    return { state, error: null, sentHere, ...afterMarks(store.state, { ...store, ...kept, state }), selected: reselect(before, after, store.selected) }
  })
}

let started = false

/** Subscribes to the changes and reads the queue, once per window load: the tab's count needs it before the view opens. */
function start(): void {
  if (started) return
  started = true
  let changed = false
  try {
    subscribe('acceptance.changed', (state) => {
      changed = true
      accept(state)
    })
  } catch (error) {
    console.error('acceptance.changed: cannot subscribe', error)
  }
  void invoke('acceptance.get').then((result) => {
    if (!result.ok) useAcceptanceStore.setState({ error: readableReason(result.error) })
    // A change that came first is newer than this answer.
    else if (!changed) accept(result.value)
  })
}

/** The queue and the window's own state; the first call starts the reading. */
export function useAcceptance(): AcceptanceStore {
  useEffect(start, [])
  return useAcceptanceStore()
}

/** The count of Ready to check, for the tab; starts the reading too. */
export function useReadyCount(): number {
  useEffect(start, [])
  return useAcceptanceStore((store) => readyCount(store.state, store.sentHere))
}

/**
 * Whether main has answered the queue once, with it or with why it could not be read; starts the reading too. A click
 * on an "is waiting for you" notification waits for it before it chooses between this view and the Pipeline board.
 */
export function useAcceptanceKnown(): boolean {
  useEffect(start, [])
  return useAcceptanceStore((store) => store.state !== null || store.error !== null)
}

export function selectRow(key: string): void {
  useAcceptanceStore.setState({ selected: key, jump: true })
}

/** ↑ (-1) or ↓ (1) along the shown rows; stops at the ends. */
export function moveSelection(step: 1 | -1): void {
  const { state, open, selected } = useAcceptanceStore.getState()
  const rows = shownRows(state, open)
  const at = rows.findIndex((row) => rowKey(row) === selected)
  const next = rows[at < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, at + step))]
  if (next !== undefined) selectRow(rowKey(next))
}

export function toggleGroup(group: AcceptanceGroupName): void {
  useAcceptanceStore.setState((store) => {
    const open = { ...store.open, [group]: !store.open[group] }
    const rows = shownRows(store.state, open)
    // A group closed over the selected row hands the selection to the row now in its place.
    return { open, selected: reselect(shownRows(store.state, store.open), rows, store.selected) }
  })
}

/**
 * Selects the row of `target` and opens its group: its item; without one, the Ticket's own row in Waits for you, else its
 * first item. A check of a Sitting or its summary on the screen gives way to the list. False when the queue has none.
 */
export function focusAcceptance(target: { projectId: string; epic: string; num: number; item?: number }): boolean {
  const { state } = useAcceptanceStore.getState()
  const rows = (state?.groups ?? []).flatMap(({ group, rows: all }) =>
    all.filter(({ ticket }) => ticket.projectId === target.projectId && ticket.epic === target.epic && ticket.num === target.num).map((row) => ({ group, row })),
  )
  const found = target.item === undefined ? (rows.find(({ row }) => row.kind === 'ticket') ?? rows[0]) : rows.find(({ row }) => row.kind === 'item' && row.item.index === target.item)
  if (found === undefined) return false
  leaveForRow()
  useAcceptanceStore.setState((store) => ({ open: { ...store.open, [found.group]: true }, selected: rowKey(found.row), jump: true }))
  return true
}

/** The view has shown the row the owner chose. */
export function jumped(): void {
  useAcceptanceStore.setState({ jump: false })
}

/** Where the owner checked: the platform, the copy and its commit (`-` when not known). */
export interface CheckedIn {
  platform: OwnerCheckPlatform
  copy: OwnerCheckCopy
  sha: string
}

/**
 * Pass or Fail of an item: `actions.ownerCheck` with the item's text as the owner saw it, so main refuses a decision on
 * an item rewritten meanwhile. While main answers, the row's buttons are inactive; once sent, the row reads "Sent" and
 * the next row is selected and the words are gone, unless they were changed meanwhile; a refusal stays under the row's
 * buttons and in the list, with the words in the field. So does "May have been sent" when the link lost the answer: the
 * decision may go on there. It may be sent again: main refuses a second one while the first waits for its line. Once
 * main's mark says that such a decision has gone, its words go too.
 */
export async function sendDecision(row: AcceptanceItemRow, verdict: OwnerCheckVerdict, where: CheckedIn, words: string): Promise<void> {
  const key = rowKey(row)
  const { sending, state: asked } = useAcceptanceStore.getState()
  if (sending[key] !== undefined) return
  const decided = itemOf(asked, row)
  useAcceptanceStore.setState((store) => ({ sending: { ...store.sending, [key]: verdict }, refused: withKept(store.state, store.refused, row, null) }))
  const { projectId, epic, num } = row.ticket
  // main sends the queue with its mark before it answers, and the mark may even be gone by then (the line came): a mark
  // of this window made after that would stay with nothing to take it away.
  let marked = null as OwnerCheckVerdict | null
  const off = useAcceptanceStore.subscribe(({ state }) => {
    const now = rowAt(state, key)
    if (now?.kind === 'item' && now.sent?.state === 'sent') marked = now.sent.verdict
  })
  const result = await invoke('actions.ownerCheck', { projectId, epic, num, item: row.item.index, itemText: row.item.text, verdict, ...where, words })
  off()
  useAcceptanceStore.setState((store) => {
    const lost = !result.ok && LINK_LOST_ANSWER.test(result.error)
    const tries = [...(keptFor(store.state, store.lost, row)?.tries ?? []), ...(lost ? [{ verdict, words }] : [])]
    const settled = result.ok || marked !== null || tries.length === 0
    const rest = { sending: without(store.sending, key), lost: withKept(store.state, store.lost, row, settled ? null : { ...decided, tries }) }
    const unsent = marked === null ? store.typed : withoutSentWords(store, row, tries, marked)
    // A lost answer to a decision main has marked by then: it has gone.
    if (!result.ok && !(lost && marked === verdict)) {
      const reason = lost ? MAY_HAVE_BEEN_SENT : failureReason('actions.ownerCheck', result.error)
      return { ...rest, typed: unsent, refused: withKept(store.state, store.refused, row, { ...decided, reason }) }
    }
    const rows = shownRows(store.state, store.open)
    const at = rows.findIndex((each) => rowKey(each) === key)
    const next = at >= 0 && at + 1 < rows.length ? rowKey(rows[at + 1]!) : store.selected
    const sentHere = marked === null && stillUnmarked(row, rowAt(store.state, key)) ? { ...store.sentHere, [key]: verdict } : store.sentHere
    const typed = !result.ok ? unsent : typedFor(store, row)?.words.trim() === words ? withWords(store, row, '') : store.typed
    return { ...rest, sentHere, typed, ...(store.selected === key ? { selected: next, jump: true } : {}) }
  })
}

function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const rest = { ...record }
  delete rest[key]
  return rest
}

/**
 * Whether Autopilot runs in Project `projectId` now: then Pass and Fail are inactive with the reason (spec Q6 (a)), as
 * main would refuse them. Asks nothing while `projectId` is null.
 */
export function useAutopilotRuns(projectId: string | null): boolean {
  const [state, setState] = useState<{ projectId: string; revision: number; runs: boolean } | null>(null)
  useEffect(() => {
    if (projectId === null) return
    let current = true
    const take = (next: { projectId: string; revision: number; status: string }): void => {
      if (!current || next.projectId !== projectId) return
      setState((known) => (known !== null && known.projectId === projectId && known.revision > next.revision ? known : { projectId, revision: next.revision, runs: next.status !== 'stopped' }))
    }
    const off = subscribe('autopilot.changed', take)
    void invoke('autopilot.state', { projectId }).then((result) => {
      if (result.ok) take(result.value)
    })
    return () => {
      current = false
      off()
    }
  }, [projectId])
  return state !== null && state.projectId === projectId && state.runs
}

/** The mode of the Project at `root` (`checks.repos`): in Full mode the owner's words go into the repository. */
export function useProjectMode(root: string | undefined): 'full' | 'silent' | null {
  const [mode, setMode] = useState<{ root: string; mode: 'full' | 'silent' } | null>(null)
  useEffect(() => {
    if (root === undefined) return
    let current = true
    void invoke('checks.repos', { root }).then((result) => {
      if (current && result.ok) setMode({ root, mode: result.value.mode })
    })
    return () => {
      current = false
    }
  }, [root])
  return mode !== null && mode.root === root ? mode.mode : null
}

// A Sitting (worfy-guided-acceptance ticket 03): which checks worfy opens one after another, in which order, and the words
// both sides say about one. Pure: no Node, no DOM. main keeps the Sitting (src/main/acceptance/sitting.ts), the
// Acceptance view shows it (src/renderer/acceptance/Sitting.tsx).
import type { AcceptanceItemRow, AcceptanceReady, AcceptanceRecipe, AcceptanceState, RecipeReason, SittingCheck, SittingState } from '../ipc/acceptance'
import { isEpicLine } from './epic-line'

/** The most checks of one Sitting. */
export const SITTING_MAX = 10

/** What an answer says that did not go, or that the view says over the place, once the item has other words. */
export const CHECK_CHANGED = 'This check changed: look again'
export const CHECK_GONE = 'This check does not wait for you any more'
export const CHECK_DECIDED = 'This check has a Pass or a Fail already: skip it here'

/** A check by its Project, Ticket and number. */
export interface CheckKey {
  projectId: string
  epic: string
  num: number
  item: number
}

export const checkKeyOf = ({ projectId, epic, num, item }: CheckKey): string => `${projectId}\n${epic}\n${num}\n${item}`
export const rowCheckKey = (row: AcceptanceItemRow): CheckKey => ({ projectId: row.ticket.projectId, epic: row.ticket.epic, num: row.ticket.num, item: row.item.index })
export const sameCheck = (a: CheckKey, b: CheckKey): boolean => a.projectId === b.projectId && a.epic === b.epic && a.num === b.num && a.item === b.item

export type RowWith<R extends AcceptanceRecipe['state']> = AcceptanceItemRow & { recipe: Extract<AcceptanceRecipe, { state: R }> }

/** The items of every group, in the order of the groups. */
export const itemRows = (state: AcceptanceState | null): AcceptanceItemRow[] => (state?.groups ?? []).flatMap((group) => group.rows).filter((row): row is AcceptanceItemRow => row.kind === 'item')

/**
 * An item as a person saw it. An answer and the words typed for it go by the text: the number is where the item stood
 * then, and an item added above moves it (worfy-polish ticket 457 says the same of a decision in the panes).
 */
export interface SeenItem extends CheckKey {
  text: string
  /** The numbers of the items of its Ticket that had this text then (twinsOf); absent for a text of its own. */
  twins?: number[] | undefined
}

const sameTicket = (a: Omit<CheckKey, 'item'>, b: Omit<CheckKey, 'item'>): boolean => a.projectId === b.projectId && a.epic === b.epic && a.num === b.num
export const sameItem = (a: SeenItem, b: SeenItem): boolean => sameTicket(a, b) && a.text === b.text

const withText = (rows: readonly AcceptanceItemRow[], seen: SeenItem): AcceptanceItemRow[] => rows.filter((row) => row.item.text === seen.text && sameTicket(rowCheckKey(row), seen))
const numbersOf = (rows: readonly AcceptanceItemRow[]): number[] => rows.map(({ item }) => item.index).sort((a, b) => a - b)

/** The numbers of the items with the text of `seen`; undefined when it is the only one. */
export function twinsOf(rows: readonly AcceptanceItemRow[], seen: SeenItem): number[] | undefined {
  const same = withText(rows, seen)
  return same.length < 2 ? undefined : numbersOf(same)
}

/**
 * The row of the item `seen`: the one with its text, wherever it stands. Of several with one text it is the one at its number, and
 * only while they all have the numbers they had: nothing else tells them apart, so after that none is guessed.
 */
export function rowOf(rows: readonly AcceptanceItemRow[], seen: SeenItem): AcceptanceItemRow | undefined {
  const same = withText(rows, seen)
  if (same.length < 2 && seen.twins === undefined) return same[0]
  if (seen.twins !== undefined && seen.twins.join() !== numbersOf(same).join()) return undefined
  return same.find(({ item }) => item.index === seen.item)
}

/** The row that has the number of `seen` and other words, when it is the item of none of `all`: the check as it was changed. */
export function changedRowOf(rows: readonly AcceptanceItemRow[], seen: SeenItem, all: readonly SeenItem[]): AcceptanceItemRow | undefined {
  const there = rows.find((row) => sameCheck(rowCheckKey(row), seen))
  return there === undefined || there.item.text === seen.text || all.some((each) => rowOf(rows, each) === there) ? undefined : there
}

/** Why the item `seen` has no row: other words stand at its number, its text no longer tells which it is, or nothing waits. */
export const whyNoRow = (rows: readonly AcceptanceItemRow[], seen: SeenItem): string => (rows.some((row) => sameCheck(rowCheckKey(row), seen)) || withText(rows, seen).length > 0 ? CHECK_CHANGED : CHECK_GONE)

/** Whether the person passed or failed the item in the panes: the queue gives its recipe no more, and no answer of a Sitting goes over that. */
export const isDecided = ({ sent, item }: AcceptanceItemRow): boolean => sent?.state === 'sent' || item.state === 'failed'

/** Whether the check is the Epic as a whole: the line that the owner accepted it, or a place that shows its other checks. */
export const isWholeEpic = ({ recipe, item }: AcceptanceItemRow): boolean => isEpicLine(item.text) || (recipe?.state === 'ready' && recipe.place === 'text' && recipe.open.from === 'epic')

/**
 * The other checks of the Epic that keep `row`, the Epic as a whole, from a Yes: they wait for the owner, no Pass of them is on
 * its way, and none of `yes` is on them. Another line of this kind does not count, as in the skill owner-check (record.cjs),
 * which refuses the Pass for the same reason.
 */
export function openOthers(rows: readonly AcceptanceItemRow[], row: AcceptanceItemRow, yes: readonly SeenItem[] = []): AcceptanceItemRow[] {
  const line = isEpicLine(row.item.text)
  const given = new Set(yes.map((each) => rowOf(rows, each)))
  return rows.filter(
    (each) =>
      each !== row &&
      each.ticket.projectId === row.ticket.projectId &&
      each.ticket.epic === row.ticket.epic &&
      !isEpicLine(each.item.text) &&
      (line || !isWholeEpic(each)) &&
      !(each.sent?.state === 'sent' && each.sent.verdict === 'pass') &&
      !given.has(each),
  )
}
export const openOthersText = (count: number): string => `${countOf(count, 'other check')} of this Epic ${count === 1 ? 'is' : 'are'} still open`

type Answers = Pick<SittingState, 'checks' | 'held'>

/** The items of the Epic's checks with a Yes that goes before the Epic as a whole does. */
export const yesOf = ({ checks, held }: Answers): SittingCheck[] => [...checks, ...held].filter(({ answer }) => answer === 'yes')

/** Why the answer would not go if it were sent now, as far as the queue tells; null when it goes, and for a check without an answer. */
export function whyStays(state: AcceptanceState | null, sitting: Answers, check: SittingCheck): string | null {
  if (state === null || (check.answer !== 'yes' && check.answer !== 'wrong') || (state.unread ?? []).some(({ projectId }) => projectId === check.projectId)) return null
  const rows = itemRows(state)
  const row = rowOf(rows, check)
  if (row === undefined) return whyNoRow(rows, check)
  if (isDecided(row)) return CHECK_DECIDED
  const open = check.answer === 'yes' && isWholeEpic(row) ? openOthers(rows, row, yesOf(sitting)).length : 0
  return open > 0 ? openOthersText(open) : null
}

const PLACE_GONE = 'Its place does not open any more: '
/** What stands beside a Yes or a "Something is wrong" whose place does not open any more. */
export const placeGone = (error: string): string => `${PLACE_GONE}${error}`

/** What is wrong with the check, for the person: `problem`, unless it is a fault of a place that can be opened again; `row`: its item now. */
export const problemOf = ({ answer, problem }: SittingCheck, row: AcceptanceItemRow | undefined): string | null =>
  row?.recipe?.state === 'ready' && (answer === 'broken' || problem?.startsWith(PLACE_GONE) === true) ? null : problem

const PLACES = { text: 0, pictures: 1, app: 2 } as const
/** Inside an Epic: sections, then pictures, then screens of worfy, then the Epic as a whole, the line that the owner accepted it last. */
function rank(row: AcceptanceItemRow): number {
  if (isEpicLine(row.item.text)) return 4
  if (isWholeEpic(row)) return 3
  return row.recipe?.state === 'ready' ? PLACES[row.recipe.place] : 0
}

/** The check a window goes on to from the one at `at`: the first without an answer after it, round the end. */
export const nextOpen = (checks: readonly SittingCheck[], at: number): SittingCheck | undefined => [...checks.slice(at + 1), ...checks.slice(0, at + 1)].find(({ answer }) => answer === null)

/** The rows whose recipe is in `state`, by Project (in the order of `projectIds`), Epic, place, Ticket and item. */
export function rowsWith<R extends AcceptanceRecipe['state']>(state: AcceptanceState | null, recipe: R, projectIds: readonly string[]): RowWith<R>[] {
  const at = (row: AcceptanceItemRow): number => {
    const found = projectIds.indexOf(row.ticket.projectId)
    return found < 0 ? projectIds.length : found
  }
  return itemRows(state)
    .filter((row): row is RowWith<R> => row.recipe?.state === recipe)
    .sort((a, b) => at(a) - at(b) || (a.ticket.epic < b.ticket.epic ? -1 : a.ticket.epic > b.ticket.epic ? 1 : 0) || rank(a) - rank(b) || a.ticket.num - b.ticket.num || a.item.index - b.item.index)
}

/**
 * The checks an agent can be asked to prepare: they wait for the owner, can be looked at now and have no Check recipe. Those of an
 * acceptance Ticket (it holds the line that the owner accepted the Epic) come first, and `acceptance` says which they are.
 */
export function toPrepare(state: AcceptanceState | null): { row: AcceptanceItemRow; acceptance: boolean }[] {
  const rows = itemRows(state)
  const lines = rows.filter(({ item }) => isEpicLine(item.text)).map(rowCheckKey)
  const all = rows
    .filter((row) => row.item.check === undefined && row.recipe === undefined && !isDecided(row))
    .map((row) => ({ row, acceptance: lines.some((line) => sameTicket(line, rowCheckKey(row))) }))
  return [...all.filter(({ acceptance }) => acceptance), ...all.filter(({ acceptance }) => !acceptance)]
}

const nn = (num: number): string => String(num).padStart(2, '0')
export const refText = ({ epic, num, item }: CheckKey): string => `${epic} ${nn(num)} · ${item}`

/** The document a `text` place reads, as a person names it. */
export function documentOf(open: Extract<AcceptanceReady, { place: 'text' }>['open']): string {
  if (open.from === 'spec') return 'spec.md'
  if (open.from === 'ticket') return `Ticket ${nn(open.ticket)}`
  return open.from === 'adr' ? `ADR-${String(open.adr).padStart(4, '0')}` : 'the checks of this Epic'
}

/** What worfy shows for the check, in one line without " · ", which parts the fields of an Evidence line. */
export function shownText(recipe: AcceptanceReady): string {
  if (recipe.place === 'app') return recipe.data === null ? 'an empty Project' : recipe.data.slice(recipe.data.lastIndexOf('/') + 1)
  if (recipe.place === 'pictures') return recipe.pictures.map(({ file }) => file.slice(file.lastIndexOf('/') + 1)).join(', ')
  const { open } = recipe
  return open.from === 'epic' ? 'the other checks of the Epic' : `${documentOf(open)}, "${open.section.replace(/^\s*#+\s*/u, '').trim()}"`
}

/** The kind of place, as the list and the bar over a check say it. */
export function placeText(recipe: AcceptanceReady): string {
  if (recipe.place === 'app') return 'A screen of worfy'
  if (recipe.place === 'pictures') return recipe.pictures.length === 1 ? 'A picture' : `${recipe.pictures.length} pictures`
  return recipe.open.from === 'epic' ? 'The whole Epic' : 'Text to read'
}

const SYSTEMS: Readonly<Record<string, string>> = { mac: 'macOS', windows: 'Windows', linux: 'Linux' }
const MACHINES: Readonly<Record<string, string>> = { mac: 'the Mac', windows: 'the PC', linux: 'the Linux machine' }

/** Why a check needs more than a screen. `platform`: the machine the item's `needs:` line names; `here`: the one the person sits at. */
export function reasonText(reason: RecipeReason, platform: string | undefined, here?: string): string {
  switch (reason) {
    case 'machine':
      // The line names the machine to sit at: when it is this one, the check needs a second beside it.
      return `Needs ${(platform === undefined || platform === here ? undefined : MACHINES[platform]) ?? 'another machine'}`
    case 'account':
      return 'Needs your sign-in'
    case 'time':
      return 'Needs time'
    case 'system':
      return `Needs ${(platform === undefined ? undefined : SYSTEMS[platform]) ?? 'the system'} itself`
    case 'live':
      return 'Needs a real Session'
    case 'newer':
      return 'Needs a newer worfy'
  }
}

export const countOf = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`

/** What the answers do once they are sent: "4 checks are closed, 1 rework Ticket is made from your words, 1 check stays in the list". */
export function afterSending(yes: number, wrong: number, left: number): string {
  return [
    ...(yes > 0 ? [`${countOf(yes, 'check is', 'checks are')} closed`] : []),
    ...(wrong > 0 ? [`${countOf(wrong, 'rework Ticket is', 'rework Tickets are')} made from your words`] : []),
    ...(left > 0 ? [`${countOf(left, 'check stays', 'checks stay')} in the list`] : []),
  ].join(', ')
}

/** "3 answers of Demo shop go when Autopilot stops", one line per Project. */
export function heldTexts(held: readonly { projectId: string; projectName: string }[]): string[] {
  const counts = new Map<string, { name: string; count: number }>()
  for (const { projectId, projectName } of held) counts.set(projectId, { name: projectName, count: (counts.get(projectId)?.count ?? 0) + 1 })
  return [...counts.values()].map(({ name, count }) => `${countOf(count, 'answer')} of ${name} ${count === 1 ? 'goes' : 'go'} when Autopilot stops`)
}

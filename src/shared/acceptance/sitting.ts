// A Sitting (worfy-guided-acceptance ticket 03): which checks worfy opens one after another, in which order, and the words
// both sides say about one. Pure: no Node, no DOM. main keeps the Sitting (src/main/acceptance/sitting.ts), the
// Acceptance view shows it (src/renderer/acceptance/Sitting.tsx).
import type { AcceptanceItemRow, AcceptanceReady, AcceptanceRecipe, AcceptanceState, RecipeReason } from '../ipc/acceptance'
import { isEpicLine } from './epic-line'

/** The most checks of one Sitting. */
export const SITTING_MAX = 10

/** What an answer says that did not go, or that the view says over the place, once the item has other words. */
export const CHECK_CHANGED = 'This check changed: look again'
export const CHECK_GONE = 'This check does not wait for you any more'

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

/** Inside an Epic: sections, then pictures, and the line that the owner accepted the Epic after every other check. */
function rank(row: AcceptanceItemRow): number {
  const { recipe, item } = row
  if (isEpicLine(item.text) || (recipe?.state === 'ready' && recipe.place === 'text' && recipe.open.from === 'epic')) return 2
  return recipe?.state === 'ready' && recipe.place === 'pictures' ? 1 : 0
}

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
  if (recipe.place === 'pictures') return recipe.pictures.map(({ file }) => file.slice(file.lastIndexOf('/') + 1)).join(', ')
  const { open } = recipe
  return open.from === 'epic' ? 'the other checks of the Epic' : `${documentOf(open)}, "${open.section.replace(/^\s*#+\s*/u, '').trim()}"`
}

/** The kind of place, as the list and the bar over a check say it. */
export function placeText(recipe: AcceptanceReady): string {
  if (recipe.place === 'pictures') return recipe.pictures.length === 1 ? 'A picture' : `${recipe.pictures.length} pictures`
  return recipe.open.from === 'epic' ? 'The whole Epic' : 'Text to read'
}

const SYSTEMS: Readonly<Record<string, string>> = { mac: 'macOS', windows: 'Windows', linux: 'Linux' }
const MACHINES: Readonly<Record<string, string>> = { mac: 'the Mac', windows: 'the PC', linux: 'the Linux machine' }

/** Why a check needs more than a screen. `platform`: the machine the item's `needs:` line names. */
export function reasonText(reason: RecipeReason, platform: string | undefined): string {
  switch (reason) {
    case 'machine':
      return `Needs ${(platform === undefined ? undefined : MACHINES[platform]) ?? 'another machine'}`
    case 'account':
      return 'Needs your sign-in'
    case 'time':
      return 'Needs a week'
    case 'system':
      return `Needs ${(platform === undefined ? undefined : SYSTEMS[platform]) ?? 'the system'} itself`
    case 'live':
      return 'Needs a real Session'
    case 'app':
      return 'A screen of worfy'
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

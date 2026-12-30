// What of the Assistant's data belongs to some Projects (worfy-assistant-home ticket 05; ADR-0129): those of the other
// Machine once there is no pair (FOREIGN), and those that no Linked machine sees, as the Demo project (ofLocal). `without`
// answers the data less that portion, leftIn() names what is in it, and `with` puts what was named so beside what came from
// the other Machine.
//
// So what is of a Project that no Linked machine sees never leaves its Machine. It lies in its files, out of use while the
// Assistant works on the other one, and is in use again once it is back or the pair ends. What that is was noted when the
// Assistant left (left.ts): by the list of Projects as it is at its return more would be taken from the old files, or less.
import type { AssistantProposal } from '../../../shared/assistant/proposals'
import { scopeName } from '../core/attention-core'
import type { AssistantMemory } from '../duties/memory'
import type { WakeState } from '../wake/planner'
import type { WindowState } from '../window/store'
import { isForeign, journalIdWith, projectOfDuty } from './ids'
import type { Left } from './left'

export interface Portion {
  /** Whether the Project `id` is one of them. */
  project(id: string): boolean
  /** Whether the item `id` is of one of them. */
  item(id: string): boolean
  /** The same of a Schedule; absent: of none. */
  schedule?(id: string): boolean
  /** Every card that grew from an item of them is theirs, for its words come from there; absent: one of the settings or of a Schedule stands without its item. */
  words?: true
}

/** The Projects of another Machine. */
export const FOREIGN: Portion = { project: isForeign, item: isForeign }

/** Whether the Project `id` of this Machine is one that no Linked machine sees. */
export type IsLocal = (id: string) => boolean

/** By the list of this Machine's Projects. One that is not in it was removed: nobody can say any more that it was not local. */
export function localAmong(projects: readonly { id: string; localOnly?: boolean }[]): IsLocal {
  const shared = new Set(projects.flatMap((project) => (project.localOnly === true ? [] : [project.id])))
  return (id) => !isForeign(id) && !shared.has(id)
}

/** Those of the list alone: of one that was removed from it nothing is said. */
export function localIn(projects: readonly { id: string; localOnly?: boolean }[]): IsLocal {
  const local = new Set(projects.flatMap((project) => (project.localOnly === true ? [project.id] : [])))
  return (id) => local.has(id)
}

/** The Projects `isLocal` of this Machine; `projectOf` answers that of a Schedule. */
export function ofLocal(isLocal: IsLocal, projectOf: (scheduleId: string) => string | null = () => null): Portion {
  return {
    project: isLocal,
    item: (id) => {
      const scope = id.slice(0, Math.max(id.indexOf('|'), 0))
      return scope !== '' && scope !== scopeName(null) && isLocal(scope)
    },
    schedule: (id) => {
      const project = projectOf(id)
      return project !== null && isLocal(project)
    },
    words: true,
  }
}

const dutyIn = ({ project }: Portion, duty: string): boolean => {
  const of = projectOfDuty(duty)
  return of !== null && project(of)
}

const ruleIn = (portion: Portion, { duty, projectId }: AssistantMemory['rules'][number]): boolean => dutyIn(portion, duty) || (projectId !== null && portion.project(projectId))

/** `duties`: those of the memory the card is in. */
function cardIn(portion: Portion, duties: AssistantMemory['duties'], { item, prepare, schedule, change }: AssistantProposal): boolean {
  const project = (id: string | undefined): boolean => id !== undefined && portion.project(id)
  if (project(prepare?.projectId) || project(schedule?.fields?.projectId)) return true
  if (schedule?.kind === 'change' && portion.schedule?.(schedule.scheduleId) === true) return true
  if (item !== null && portion.item(item) && (portion.words === true || (change == null && schedule == null))) return true
  // Applied without them, a card of a duty chosen for these Projects alone would turn it on for All Projects.
  const theirs = (duty: string): boolean => {
    const projects = duties[duty]?.projects ?? []
    return dutyIn(portion, duty) || (projects.length > 0 && projects.every(portion.project))
  }
  return Object.keys(change?.duties ?? {}).some(theirs)
}

/** `came`, and of `own` what is not in it yet: the same set may be taken twice, over what the first time left here. */
function beside<T>(came: readonly T[], own: readonly T[], nameOf: (each: T) => string): T[] {
  const names = new Set(came.map(nameOf))
  return [...came, ...own.filter((each) => !names.has(nameOf(each)))]
}

const itemsWhere = <T>(record: Readonly<Record<string, T>>, holds: (id: string) => boolean): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([id]) => holds(id)))

/** `memory` less the portion. A duty chosen for its Projects alone is turned off: without them its scope would read as All Projects. */
export function memoryWithout(memory: AssistantMemory, portion: Portion): AssistantMemory {
  const { proposals } = memory
  return {
    ...memory,
    duties: Object.fromEntries(
      Object.entries(memory.duties).flatMap(([id, state]) => {
        if (dutyIn(portion, id)) return []
        if (state.projects?.some(portion.project) !== true) return [[id, state]]
        const { projects, ...rest } = state
        const others = projects.filter((project) => !portion.project(project))
        return [[id, others.length === 0 ? { ...rest, enabled: false } : { ...rest, projects: others }]]
      }),
    ),
    rules: memory.rules.filter((rule) => !ruleIn(portion, rule)),
    items: itemsWhere(memory.items, (id) => !portion.item(id)),
    ...(proposals === undefined ? {} : { proposals: proposals.flatMap((card) => (cardIn(portion, memory.duties, card) ? [] : [card.item !== null && portion.item(card.item) ? { ...card, item: null } : card])) }),
  }
}

const ratingIn = (portion: Portion, { key, counted }: WindowState['ratings'][number]): boolean => {
  if (counted !== undefined && portion.item(counted.item)) return true
  if (key.startsWith('item:')) return portion.item(key.slice('item:'.length))
  return key.startsWith('journal:') && journalIdWith(key.slice('journal:'.length), (id) => (portion.item(id) ? null : id)) === null
}
const snoozeIn = (portion: Portion, { itemId, scope }: WindowState['snoozes'][number]): boolean => portion.item(itemId) || (scope !== null && portion.project(scope))
const startIn = (portion: Portion, { kind, id, node }: NonNullable<WindowState['starts']>[number]): boolean => (kind === 'item' && portion.item(id)) || (node !== undefined && portion.project(node.projectId))
const startKey = ({ kind, id }: Pick<NonNullable<WindowState['starts']>[number], 'kind' | 'id'>): string => `${kind} ${id}`

/** The section's file less the portion. The conversation and the text of Summary are of no Project: they stay whole. */
export function windowWithout(state: WindowState, portion: Portion): WindowState {
  const { card, notices, starts } = state
  return {
    ...state,
    snoozes: state.snoozes.filter((snooze) => !snoozeIn(portion, snooze)),
    ratings: state.ratings.filter((rating) => !ratingIn(portion, rating)),
    ...(card === undefined ? {} : { card: { told: itemsWhere(card.told, (id) => !portion.item(id)) } }),
    ...(notices === undefined ? {} : { notices: { told: notices.told.filter((id) => !portion.item(id)) } }),
    ...(starts === undefined ? {} : { starts: starts.filter((start) => !startIn(portion, start)) }),
  }
}

/** The files of the Assistant, of which something may be in a portion; a file that is not there is absent. */
export interface AssistantFiles {
  memory: AssistantMemory
  window?: WindowState
  wake?: WakeState | undefined
}

/** What `own` has of the portion: all that memoryWithout, windowWithout and wakeWithout leave out. */
export function leftIn({ memory, window, wake }: AssistantFiles, portion: Portion): Left {
  const chosen: Left['chosen'] = {}
  for (const [id, { projects = [], enabled }] of Object.entries(memory.duties)) {
    const stay = projects.filter(portion.project)
    if (stay.length > 0) chosen[id] = { projects: stay, ...(stay.length < projects.length ? {} : { alone: true }), ...(enabled === undefined ? {} : { enabled }) }
  }
  const items = [memory.items, window?.card?.told, wake?.delivered, wake?.pendingSince].flatMap((record) => Object.keys(record ?? {}))
  return {
    rules: memory.rules.filter((rule) => ruleIn(portion, rule)).map((rule) => rule.id),
    cards: (memory.proposals ?? []).filter((card) => cardIn(portion, memory.duties, card)).map((card) => card.id),
    snoozes: (window?.snoozes ?? []).filter((snooze) => snoozeIn(portion, snooze)).map((snooze) => snooze.itemId),
    duties: Object.keys(memory.duties).filter((duty) => dutyIn(portion, duty)),
    chosen,
    items: [...new Set([...items, ...(window?.notices?.told ?? []), ...(wake?.escalated ?? [])])].filter(portion.item),
    ratings: (window?.ratings ?? []).filter((rating) => ratingIn(portion, rating)).map((rating) => rating.key),
    starts: (window?.starts ?? []).filter((start) => startIn(portion, start)).map(startKey),
  }
}

/**
 * The items the files name that are of no Project of the list, each with every revision they have of it. No list of items
 * has them, and what comes back about one finds it by this: it is out of use while its Project is gone, not dealt with.
 * One of a Project `isListed`, or of the Machine, is not among them: that it is not in their lists says that it is over.
 */
export function itemsOutOfList({ memory, window, wake }: AssistantFiles, isListed: (projectId: string) => boolean): { id: string; revision: string }[] {
  const ids: (string | null)[] = [
    ...memory.rules.map((rule) => rule.from),
    ...(memory.proposals ?? []).map((card) => card.item),
    ...[memory.items, window?.card?.told, wake?.delivered, wake?.pendingSince, wake?.again].flatMap((record) => Object.keys(record ?? {})),
    ...(window?.notices?.told ?? []),
    ...(wake?.escalated ?? []),
  ]
  for (const { key, counted } of window?.ratings ?? []) {
    if (counted !== undefined) ids.push(counted.item)
    if (key.startsWith('item:')) ids.push(key.slice('item:'.length))
    if (key.startsWith('journal:')) journalIdWith(key.slice('journal:'.length), (id) => (ids.push(id), id))
  }
  const revised = [
    ...(window?.snoozes ?? []).map(({ itemId, revision }) => ({ id: itemId, revision })),
    ...(window?.starts ?? []).filter((start) => start.kind === 'item').map(({ id, version }) => ({ id, revision: version })),
  ]
  const out = (id: string): boolean => {
    if (id === '' || isForeign(id)) return false
    const scope = id.slice(0, Math.max(id.indexOf('|'), 0))
    return scope !== scopeName(null) && !isListed(scope)
  }
  const named = [...new Set(ids)].flatMap((id) => (id === null ? [] : [{ id, revision: '' }]))
  return [...named, ...revised].filter(({ id }) => out(id))
}

/** `left` for a Machine whose list of Projects `isKnown` reads: a duty chosen for Projects that are not in it covers All Projects (Duties), and stays as it came. */
export function leftFor(left: Left, isKnown: (projectId: string) => boolean): Left {
  const chosen = Object.entries(left.chosen).map(([id, choice]) => [id, { ...choice, projects: choice.projects.filter(isKnown) }] as const)
  return { ...left, chosen: Object.fromEntries(chosen.filter(([, { projects }]) => projects.length > 0)) }
}

/** `came` with what `own` has of what was `left` here. Done twice over, it is the same. */
export function memoryWith(came: AssistantMemory, own: AssistantMemory, left: Left): AssistantMemory {
  const duties = { ...came.duties }
  for (const id of left.duties) {
    const state = own.duties[id]
    if (state !== undefined) duties[id] ??= state
  }
  for (const [id, { projects, alone, enabled: choice }] of Object.entries(left.chosen)) {
    const next = came.duties[id]
    const base = next ?? own.duties[id]
    if (base === undefined) continue
    if (next?.projects !== undefined) duties[id] = { ...next, projects: [...new Set([...next.projects, ...projects])] }
    // Off, and for no Project by name: so memoryWithout sent it, for it was chosen for these alone.
    else if (next === undefined || (next.enabled === false && alone === true)) {
      const { enabled, ...rest } = { ...base, projects }
      void enabled
      duties[id] = { ...rest, ...(choice === undefined ? {} : { enabled: choice }) }
    }
  }
  const [rules, cards] = [own.rules.filter((rule) => left.rules.includes(rule.id)), (own.proposals ?? []).filter((card) => left.cards.includes(card.id))]
  return {
    ...came,
    duties,
    rules: beside(came.rules, rules, (rule) => rule.id).sort((a, b) => a.createdAt - b.createdAt),
    items: { ...itemsWhere(own.items, (id) => left.items.includes(id)), ...came.items },
    ...(came.proposals === undefined && cards.length === 0 ? {} : { proposals: beside(came.proposals ?? [], cards, (card) => card.id) }),
  }
}

/** As memoryWith. */
export function windowWith(came: WindowState, own: WindowState, left: Left): WindowState {
  const stayed = (id: string): boolean => left.items.includes(id)
  const [told, starts] = [(own.notices?.told ?? []).filter(stayed), (own.starts ?? []).filter((start) => left.starts.includes(startKey(start)))]
  return {
    ...came,
    snoozes: beside(came.snoozes, own.snoozes.filter((snooze) => left.snoozes.includes(snooze.itemId)), (snooze) => snooze.itemId),
    ratings: beside(came.ratings, own.ratings.filter((rating) => left.ratings.includes(rating.key)), (rating) => rating.key),
    // Never closed yet, the speech card sums up all that waits, these too.
    ...(came.card === undefined ? {} : { card: { told: { ...itemsWhere(own.card?.told ?? {}, stayed), ...came.card.told } } }),
    ...(came.notices === undefined && told.length === 0 ? {} : { notices: { told: beside(came.notices?.told ?? [], told, (id) => id) } }),
    ...(came.starts === undefined && starts.length === 0 ? {} : { starts: beside(came.starts ?? [], starts, startKey) }),
  }
}

/** What the decision to wake knows, less the portion. */
export function wakeWithout(state: WakeState, portion: Portion): WakeState {
  const goes = (id: string): boolean => !portion.item(id)
  return {
    ...state,
    delivered: itemsWhere(state.delivered, goes),
    pendingSince: itemsWhere(state.pendingSince, goes),
    escalated: state.escalated.filter(goes),
    ...(state.underWay === undefined ? {} : { underWay: state.underWay.map((wake) => ({ ...wake, items: itemsWhere(wake.items, goes), escalated: wake.escalated.filter(goes) })) }),
    ...(state.again === undefined ? {} : { again: itemsWhere(state.again, goes) }),
  }
}

/** As memoryWith: which of its items the Assistant was told of. */
export function wakeWith(came: WakeState, own: WakeState, left: Left): WakeState {
  const stayed = (id: string): boolean => left.items.includes(id)
  return {
    ...came,
    delivered: { ...itemsWhere(own.delivered, stayed), ...came.delivered },
    pendingSince: { ...itemsWhere(own.pendingSince, stayed), ...came.pendingSince },
    escalated: beside(came.escalated, own.escalated.filter(stayed), (id) => id),
  }
}

// What of the Assistant's data belongs to some Projects (worfy-assistant-home ticket 05; ADR-0129): those of the other
// Machine once there is no pair (FOREIGN), and those that no Linked machine sees, the Demo project (ofLocal). `without`
// answers the data less that portion, `with` puts the portion of this Machine beside what came from the other one.
//
// So what is of a Project that no Linked machine sees never leaves its Machine. It lies in its files, out of use while the
// Assistant works on the other one, and is in use again once it is back or the pair ends.
import type { AssistantProposal } from '../../../shared/assistant/proposals'
import { scopeName } from '../core/attention-core'
import type { AssistantMemory } from '../duties/memory'
import type { WakeState } from '../wake/planner'
import type { WindowState } from '../window/store'
import { isForeign, journalIdWith, projectOfDuty } from './ids'

export interface Portion {
  /** Whether the Project `id` is one of them. */
  project(id: string): boolean
  /** Whether the item `id` is of one of them. */
  item(id: string): boolean
  /** The same of a Schedule; absent: of none. */
  schedule?(id: string): boolean
}

/** The Projects of another Machine. */
export const FOREIGN: Portion = { project: isForeign, item: isForeign }

/** The Projects `local` of this Machine; `projectOf` answers that of a Schedule. */
export function ofLocal(local: ReadonlySet<string>, projectOf: (scheduleId: string) => string | null = () => null): Portion {
  return {
    project: (id) => local.has(id),
    item: (id) => [...local].some((project) => id.startsWith(`${scopeName(project)}|`)),
    schedule: (id) => local.has(projectOf(id) ?? ''),
  }
}

const dutyIn = ({ project }: Portion, duty: string): boolean => {
  const of = projectOfDuty(duty)
  return of !== null && project(of)
}

function cardIn(portion: Portion, { item, prepare, schedule, change }: AssistantProposal): boolean {
  const project = (id: string | undefined): boolean => id !== undefined && portion.project(id)
  if (project(prepare?.projectId) || project(schedule?.fields?.projectId)) return true
  if (schedule?.kind === 'change' && portion.schedule?.(schedule.scheduleId) === true) return true
  // A card of the settings or of a Schedule stands without its item too.
  if (item !== null && portion.item(item) && change == null && schedule == null) return true
  return Object.keys(change?.duties ?? {}).some((duty) => dutyIn(portion, duty))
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
    rules: memory.rules.filter((rule) => !dutyIn(portion, rule.duty) && !(rule.projectId !== null && portion.project(rule.projectId))),
    items: itemsWhere(memory.items, (id) => !portion.item(id)),
    ...(proposals === undefined ? {} : { proposals: proposals.flatMap((card) => (cardIn(portion, card) ? [] : [card.item !== null && portion.item(card.item) ? { ...card, item: null } : card])) }),
  }
}

/** `came`, which holds nothing of the portion, with what `own` has of it. Done twice over, it is the same. */
export function memoryWith(came: AssistantMemory, own: AssistantMemory, portion: Portion): AssistantMemory {
  const duties = { ...came.duties }
  for (const [id, state] of Object.entries(own.duties)) {
    if (dutyIn(portion, id)) duties[id] = state
    const chosen = state.projects?.filter(portion.project) ?? []
    if (chosen.length === 0) continue
    const next = came.duties[id]
    if (next?.projects !== undefined) duties[id] = { ...next, projects: [...next.projects, ...chosen] }
    // Off, and for no Project by name: so memoryWithout sent it, for it was chosen for these alone.
    else if (next === undefined || (next.enabled === false && chosen.length === state.projects?.length)) {
      const { enabled, ...rest } = { ...(next ?? state), projects: chosen }
      void enabled
      duties[id] = { ...rest, ...(state.enabled === undefined ? {} : { enabled: state.enabled }) }
    }
  }
  const [rules, cards] = [own.rules.filter((rule) => dutyIn(portion, rule.duty) || (rule.projectId !== null && portion.project(rule.projectId))), (own.proposals ?? []).filter((card) => cardIn(portion, card))]
  return {
    ...came,
    duties,
    rules: [...came.rules, ...rules].sort((a, b) => a.createdAt - b.createdAt),
    items: { ...came.items, ...itemsWhere(own.items, portion.item) },
    ...(came.proposals === undefined && cards.length === 0 ? {} : { proposals: [...(came.proposals ?? []), ...cards] }),
  }
}

const ratingIn = (portion: Portion, { key, counted }: WindowState['ratings'][number]): boolean => {
  if (counted !== undefined && portion.item(counted.item)) return true
  if (key.startsWith('item:')) return portion.item(key.slice('item:'.length))
  return key.startsWith('journal:') && journalIdWith(key.slice('journal:'.length), (id) => (portion.item(id) ? null : id)) === null
}
const snoozeIn = (portion: Portion, { itemId, scope }: WindowState['snoozes'][number]): boolean => portion.item(itemId) || (scope !== null && portion.project(scope))
const startIn = (portion: Portion, { kind, id, node }: NonNullable<WindowState['starts']>[number]): boolean => (kind === 'item' && portion.item(id)) || (node !== undefined && portion.project(node.projectId))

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

/** As memoryWith. */
export function windowWith(came: WindowState, own: WindowState, portion: Portion): WindowState {
  const [told, starts] = [(own.notices?.told ?? []).filter(portion.item), (own.starts ?? []).filter((start) => startIn(portion, start))]
  return {
    ...came,
    snoozes: [...came.snoozes, ...own.snoozes.filter((snooze) => snoozeIn(portion, snooze))],
    ratings: [...came.ratings, ...own.ratings.filter((rating) => ratingIn(portion, rating))],
    // Never closed yet, the speech card sums up all that waits, these too.
    ...(came.card === undefined ? {} : { card: { told: { ...came.card.told, ...itemsWhere(own.card?.told ?? {}, portion.item) } } }),
    ...(came.notices === undefined && told.length === 0 ? {} : { notices: { told: [...(came.notices?.told ?? []), ...told] } }),
    ...(came.starts === undefined && starts.length === 0 ? {} : { starts: [...(came.starts ?? []), ...starts] }),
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
export function wakeWith(came: WakeState, own: WakeState, portion: Portion): WakeState {
  return {
    ...came,
    delivered: { ...came.delivered, ...itemsWhere(own.delivered, portion.item) },
    pendingSince: { ...came.pendingSince, ...itemsWhere(own.pendingSince, portion.item) },
    escalated: [...came.escalated, ...own.escalated.filter(portion.item)],
  }
}

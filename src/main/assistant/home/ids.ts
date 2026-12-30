// How two Machines that share one Assistant name each other's Projects and items (worfy-assistant-home ticket 02;
// ADR-0129). Each Machine names its own as always; one of the other Machine is `<machine id>/<its id there>`. An item goes
// by the digest of its id, for the id may hold a source's text. turn() carries what a Machine keeps by those names over
// to the point of view of the other one: the files that move with the Assistant (ticket 05) and what a screen shows (03).
import { createHash } from 'node:crypto'
import type { AttentionItem } from '../../../shared/assistant/attention'
import { projectRuleDutyId, type MemoryRule } from '../../../shared/assistant/duties'
import { foreignOf } from '../../../shared/assistant/foreign'
import type { AssistantProposal } from '../../../shared/assistant/proposals'
import type { OpenTarget } from '../../../shared/assistant/window'
import type { AssistantMemory } from '../duties/memory'
import type { WakeState } from '../wake/planner'
import type { StartedOf, WindowState } from '../window/store'

/** What stands for an item's id, or its revision, on another Machine. */
export const digestOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 24)

/** How a Machine names `id` of Machine `machineId`. */
export const idOn = (machineId: string, id: string): string => `${machineId}/${id}`

/** Whether `id` names a Project or an item of another Machine. */
export const isForeign = (id: string): boolean => foreignOf(id) !== null

/** The Project of a duty that is a rule of one, by the duty's id; null for a duty of worfy's own. */
export function projectOfDuty(id: string): string | null {
  // The id of a rule holds no `/` (projectRuleSchema).
  return id.startsWith('rule:') ? id.slice('rule:'.length, id.lastIndexOf('/')) : null
}

/** The id of a duty with the Project in it, if it is a rule of one, named by `project`. */
export function dutyWith(id: string, project: (id: string) => string): string {
  const of = projectOfDuty(id)
  return of === null ? id : projectRuleDutyId(project(of), id.slice(id.lastIndexOf('/') + 1))
}

/** A rule of a dislike with its Project named by `project`, in its text too (Duties.rate writes the id there). */
function ruleNamed(rule: MemoryRule, project: (id: string) => string): MemoryRule {
  if (rule.projectId === null) return rule
  const named = project(rule.projectId)
  return { ...rule, projectId: named, text: rule.text.split(rule.projectId).join(named) }
}

/** What a Project, an item and a duty of one Machine are called on the other. */
export interface Names {
  project(id: string): string
  /** Null: an item of the Machine it is turned to, which has none like it. */
  item(id: string): string | null
  duty(id: string): string
}

/**
 * The names Machine `machineId` puts on what it sends the other one of its pair: its own under its id, an item by its
 * digest, so that no text of a source goes in an id; what has the name of a Machine already stays. The receiver turns
 * them to its own (turn).
 */
export function outward(machineId: string): Names {
  const project = (id: string): string => (isForeign(id) ? id : idOn(machineId, id))
  return { project, item: (id) => (isForeign(id) ? id : idOn(machineId, digestOf(id))), duty: (id) => dutyWith(id, project) }
}

/** The id of a line of the journal, `<at>|<action>|<by>|<id of the item>`, with the item in it named by `item`; null when that is. */
export function journalIdWith(id: string, item: Names['item']): string | null {
  const [, head, about] = /^(\d+\|.*?\|(?:main|assistant|user)\|)(.*)$/su.exec(id) ?? []
  // The line of an Undo is about a card, not an item.
  if (head === undefined || about === undefined || about.startsWith('proposal:')) return id
  const named = item(about)
  return named === null ? null : head + named
}

/** The names of one Machine as the other one says them; see turn(). */
export interface Turned extends Names {
  /** Where Open leads: the Project in it. */
  openTarget(target: OpenTarget): OpenTarget
  memory(memory: AssistantMemory): AssistantMemory
  window(state: WindowState): WindowState
  wake(state: WakeState): WakeState
}

type Own = Pick<AttentionItem, 'id' | 'revision'>

/**
 * What Machine `from` names, as Machine `to` names it: an own `x` of `from` becomes `<from>/x`, and `<to>/x` becomes `x`.
 * `items` are those of `to`: a digest is looked for among them, and what is kept of an item that is not there goes. One may
 * be named more than once, by each revision known of it, or by its name alone, with an empty one. Turned back with the
 * items of `from`, everything is as it was.
 * `moved`: the items that go along (a move takes the messages of no Project), which are of `to` from now on and keep their
 * ids.
 */
export function turn({ from, to, items, moved = new Set() }: { from: string; to: string; items: readonly Own[]; moved?: ReadonlySet<string> }): Turned {
  const own = new Map<string, { id: string; revisions: string[] }>()
  for (const { id, revision } of items) {
    const known = own.get(digestOf(id))
    if (known === undefined) own.set(digestOf(id), { id, revisions: [revision] })
    else known.revisions.push(revision)
  }
  const [here, there] = [idOn(to, ''), idOn(from, '')]
  const ownItem = (id: string) => (id.startsWith(here) ? own.get(id.slice(here.length)) : undefined)

  const project = (id: string): string => (id.startsWith(here) ? id.slice(here.length) : isForeign(id) ? id : there + id)
  const item = (id: string): string | null => {
    if (moved.has(id)) return id
    if (id.startsWith(here)) return ownItem(id)?.id ?? null
    // Named by its digest already, as on a screen; or of a third Machine, which neither has.
    if (isForeign(id)) return id.startsWith(there) ? id : null
    return there + digestOf(id)
  }
  const duty = (id: string): string => dutyWith(id, project)

  const byItem = <T>(record: Readonly<Record<string, T>>, value: (kept: T) => T = (kept) => kept): Record<string, T> =>
    Object.fromEntries(
      Object.entries(record).flatMap(([id, kept]) => {
        const turned = item(id)
        return turned === null ? [] : [[turned, value(kept)]]
      }),
    )
  const byDuty = <T>(record: Readonly<Record<string, T>>): Record<string, T> => Object.fromEntries(Object.entries(record).map(([id, kept]) => [duty(id), kept]))
  const all = (ids: readonly string[]): string[] => ids.flatMap((id) => item(id) ?? [])

  const proposal = (kept: AssistantProposal): AssistantProposal[] => {
    const about = kept.item === null ? null : item(kept.item)
    // A card of the settings or of a Schedule stands without its item too.
    if (kept.item !== null && about === null && kept.change == null && kept.schedule == null) return []
    const { prepare, change, schedule, applied } = kept
    const next: AssistantProposal = { ...kept, item: about, prepare: prepare === null ? null : { ...prepare, projectId: project(prepare.projectId) } }
    if (change?.duties !== undefined) next.change = { ...change, duties: byDuty(change.duties) }
    if (applied?.before?.duties !== undefined) next.applied = { ...applied, before: { ...applied.before, duties: byDuty(applied.before.duties) } }
    if (schedule?.kind === 'new') next.schedule = { ...schedule, fields: { ...schedule.fields, projectId: project(schedule.fields.projectId) } }
    else if (schedule?.fields?.projectId !== undefined) next.schedule = { ...schedule, fields: { ...schedule.fields, projectId: project(schedule.fields.projectId) } }
    return [next]
  }

  /** `kept`, a revision of the item `id`, as the item has it there; null: the item is another by now. */
  const revision = (id: string, kept: string): string | null => {
    if (moved.has(id)) return kept
    const mine = ownItem(id)
    if (mine === undefined) return isForeign(id) ? kept : digestOf(kept)
    return mine.revisions.find((each) => digestOf(each) === kept) ?? null
  }

  const snooze = (kept: WindowState['snoozes'][number]): WindowState['snoozes'] => {
    const itemId = item(kept.itemId)
    if (itemId === null) return []
    const next = { ...kept, itemId, scope: kept.scope === null ? null : project(kept.scope) }
    const turned = revision(kept.itemId, kept.revision)
    if (turned !== null) return [{ ...next, revision: turned }]
    // The item is not as it was when it was snoozed: due, so that it is never lost behind a Snooze of something else.
    // Of one known by its name alone nobody can say that: the time it was given holds.
    const byNameAlone = ownItem(kept.itemId)?.revisions.every((each) => each === '') === true
    return [byNameAlone && kept.until !== null ? next : { ...next, until: 0 }]
  }

  const start = (kept: StartedOf): StartedOf[] => {
    const next = kept.node === undefined ? kept : { ...kept, node: { ...kept.node, projectId: project(kept.node.projectId) } }
    if (kept.kind === 'proposal') return [next]
    const [id, version] = [item(kept.id), revision(kept.id, kept.version)]
    return id === null || version === null ? [] : [{ ...next, id, version }]
  }

  /** `item:<id>` or `journal:<id of the line>`; any other key names no item. */
  const ratingKey = (key: string): string | null => {
    const kind = ['item:', 'journal:'].find((each) => key.startsWith(each))
    if (kind === undefined) return key
    const id = key.slice(kind.length)
    const turned = kind === 'item:' ? item(id) : journalIdWith(id, item)
    return turned === null ? null : kind + turned
  }
  const rating = (kept: WindowState['ratings'][number]): WindowState['ratings'] => {
    const key = ratingKey(kept.key)
    if (key === null) return []
    const { counted, ...rest } = kept
    const about = counted === undefined ? null : item(counted.item)
    return [{ ...rest, key, ...(counted === undefined || about === null ? {} : { counted: { ...counted, duty: duty(counted.duty), item: about } }) }]
  }

  return {
    project,
    item,
    duty,
    openTarget: (target) => ('projectId' in target ? { ...target, projectId: project(target.projectId) } : target),
    memory: (memory) => ({
      ...memory,
      duties: byDuty(Object.fromEntries(Object.entries(memory.duties).map(([id, state]) => [id, state.projects === undefined ? state : { ...state, projects: state.projects.map(project) }]))),
      rules: memory.rules.map((rule) => ruleNamed({ ...rule, duty: duty(rule.duty), from: item(rule.from) ?? '' }, project)),
      items: byItem(memory.items, (counted) => ({ ...counted, duty: duty(counted.duty) })),
      ...(memory.proposals === undefined ? {} : { proposals: memory.proposals.flatMap(proposal) }),
    }),
    window: (state) => ({
      ...state,
      snoozes: state.snoozes.flatMap(snooze),
      ratings: state.ratings.flatMap(rating),
      ...(state.card === undefined ? {} : { card: { told: byItem(state.card.told) } }),
      ...(state.notices === undefined ? {} : { notices: { told: all(state.notices.told) } }),
      ...(state.starts === undefined ? {} : { starts: state.starts.flatMap(start) }),
    }),
    wake: (state) => ({
      ...state,
      delivered: byItem(state.delivered),
      pendingSince: byItem(state.pendingSince),
      escalated: all(state.escalated),
      ...(state.underWay === undefined ? {} : { underWay: state.underWay.map((wake) => ({ ...wake, items: byItem(wake.items), escalated: all(wake.escalated) })) }),
      ...(state.again === undefined ? {} : { again: byItem(state.again) }),
    }),
  }
}

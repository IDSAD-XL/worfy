// Handlers of the `assistantHome` channels that act here for the home of the pair (src/shared/ipc/assistant-home-acts.ts;
// worfy-assistant-home ticket 04; ADR-0129, point 7). The link lets only a Machine with Full access call them; each then
// checks on its own that the caller is the home by the record this Machine keeps, of the same version, and that the access
// still stands (HomeAgreement.servesPair). What an action may do is the closed list's to say, as for an own Assistant.
import type { ActionJournalLine, ActionResult } from '../../shared/assistant/actions'
import type { AttentionItem } from '../../shared/assistant/attention'
import type { AssistantScheduleChoice } from '../../shared/assistant/schedule/settings'
import { assistantHomeAct, assistantHomeServe } from '../../shared/ipc/assistant-home-acts'
import { appClosedList } from '../assistant/actions/app'
import type { ClosedList } from '../assistant/actions/closed-list'
import { appAttentionCore } from '../assistant/core/app'
import { ScopeReads } from '../assistant/core/scope-reads'
import { appDuties } from '../assistant/duties/app'
import type { Duties } from '../assistant/duties/duties'
import { appAssistantHome } from '../assistant/home/app'
import { NOT_SERVED, pairCaller } from '../assistant/home/caller'
import { digestOf, turn } from '../assistant/home/ids'
import { localAmong, memoryWith, ofLocal } from '../assistant/home/portion'
import { isHomeHere, type HomeRecord } from '../assistant/home/record'
import { appPairServing } from '../assistant/home/serve-app'
import { ITEM_GONE } from '../assistant/window/view'
import { localMachineOf } from '../link/ipc-adapter'
import { projectStore } from '../projects/store'
import { appSettingsStore } from '../settings/store'
import { NOT_READ_THERE } from './assistant-home'
import { defineHandler, type HandlerModule } from './index'

export const OTHER_VERSION = 'The two Machines do not agree yet on where the Assistant works: try again in a moment'
export const NOT_READY = 'worfy is not ready there to act for the Assistant: try again in a moment'

export interface AssistantHomeActsDeps {
  /** The agreement of the pair (src/main/assistant/home/agreement.ts). */
  home: { record(): HomeRecord | null; servesPair(): boolean; tell(machineId: string): void }
  /** The attention core; null while it does not run. */
  core(): { items(scope: string | null): readonly AttentionItem[] } | null
  projects(): readonly { id: string; localOnly?: true }[]
  duties: Pick<Duties, 'replace' | 'shared'>
  setSchedule(schedule: AssistantScheduleChoice): void
  /** The duties and the schedule of a home are in force here, sent under this version of the record. */
  taken(served: { home: string; version: number }): void
  /** The closed list of this Machine; null while it does not run. */
  closedList(): Pick<ClosedList, 'act'> | null
}

/** The line as the home gets it, field by field: one the journal gets later stays here until someone decides how it goes. */
const lineOf = (line: ActionJournalLine): ActionJournalLine => ({
  at: line.at,
  action: line.action,
  by: line.by,
  item: digestOf(line.item),
  duty: line.duty,
  projectId: line.projectId,
  itemKind: line.itemKind,
  itemText: null,
  mode: line.mode,
  sessionId: line.sessionId,
  outcome: line.outcome,
  ...(line.reason === undefined ? {} : { reason: line.reason }),
  ...(line.text === undefined ? {} : { text: line.text }),
})

const answerOf = (result: ActionResult): ActionResult => (result.ok ? { ok: true, line: lineOf(result.line) } : { ok: false, reason: result.reason, line: lineOf(result.line) })

export function assistantHomeActsHandlers(deps: AssistantHomeActsDeps): HandlerModule {
  /** The id of the home, when it is the one that calls and may act here now; throws the reason otherwise. */
  const servedHome = (event: { readonly sender?: unknown }, version: number): string => {
    const record = deps.home.record()
    const { machineId } = pairCaller(event, record)
    if (record!.version !== version) {
      // An older one gets the record in force; for a newer one the caller answers with its own.
      deps.home.tell(machineId)
      throw new Error(OTHER_VERSION)
    }
    if (isHomeHere(record!) || !deps.home.servesPair()) throw new Error(NOT_SERVED)
    return machineId
  }
  // One Project that cannot be read costs its own items alone; `assistantHome.items` names it to the home (`notRead`).
  const reads = new ScopeReads()
  /** The items the home knows of: those of the Projects a Linked machine may see; `unread`: those of one cannot be read now. */
  const known = (): { items: AttentionItem[]; unread: boolean } => {
    const core = deps.core()
    if (core === null) throw new Error(NOT_READY)
    const read = deps.projects().flatMap((project) => (project.localOnly === true ? [] : [reads.items(core, project.id)]))
    return { items: read.flatMap((items) => items ?? []), unread: read.includes(null) }
  }

  return [
    defineHandler(assistantHomeServe, ({ version, duties, assistantSchedule }, { event }) => {
      const home = servedHome(event, version)
      const self = localMachineOf(event)
      if (self === undefined) throw new Error(NOT_READY)
      // What is of a Project the home does not see stays in force here: the home sent nothing of it, or in place of it.
      deps.duties.replace(memoryWith(turn({ from: home, to: self.id, items: known().items }).memory(duties), deps.duties.shared(), ofLocal(localAmong(deps.projects()))))
      deps.setSchedule(assistantSchedule)
      deps.taken({ home, version })
      return { version }
    }),
    defineHandler(assistantHomeAct, ({ version, action, itemId }, { event }) => {
      servedHome(event, version)
      const { items, unread } = known()
      const item = items.find((each) => digestOf(each.id) === itemId)
      if (item === undefined) throw new Error(unread ? NOT_READ_THERE : ITEM_GONE)
      const list = deps.closedList()
      if (list === null) throw new Error(NOT_READY)
      return answerOf(list.act({ action, itemId: item.id, by: 'assistant' }))
    }),
  ]
}

export default assistantHomeActsHandlers({
  // Asked at each call: this module loads before the parts of the Assistant start.
  home: { record: () => appAssistantHome().record(), servesPair: () => appAssistantHome().servesPair(), tell: (machineId) => appAssistantHome().tell(machineId) },
  core: appAttentionCore,
  projects: () => projectStore().list(),
  duties: { replace: (memory) => appDuties().replace(memory), shared: () => appDuties().shared() },
  setSchedule: (assistantSchedule) => void appSettingsStore().set({ assistantSchedule }),
  taken: (served) => appPairServing().taken(served),
  closedList: appClosedList,
}) satisfies HandlerModule

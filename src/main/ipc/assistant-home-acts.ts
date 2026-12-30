// Handlers of the `assistantHome` channels that act and read here for the home of the pair (src/shared/ipc/assistant-home-acts.ts;
// worfy-assistant-home tickets 04 and 06; ADR-0129, point 7). The link lets only a Machine with Full access call those that act; each then
// checks on its own that the caller is the home by the record this Machine keeps, of the same version, and that the access
// still stands (HomeAgreement.servesPair). What an action may do is the closed list's to say, as for an own Assistant.
//
// `assistantHome.read` goes with Read only too. It runs the tools of worfy-app over what main knows here (../mcp/app-reads.ts),
// in a Project that Linked machines see (localAmong): a Session is of the Project its folder is in. Every text of someone
// else is masked here before it goes, that of a Session by its table, any other by the rules of its Project, and passes
// redactSecrets; where those cannot be read NOT_SHOWN goes in its place. Reads go one at a time, for a transcript may be
// large, and whether the Assistant may read is asked again once the read is over, for it may take long.
import type { ActionJournalLine, ActionResult } from '../../shared/assistant/actions'
import type { AttentionItem } from '../../shared/assistant/attention'
import type { AssistantScheduleChoice } from '../../shared/assistant/schedule/settings'
import { assistantHomeAct, assistantHomeRead, assistantHomeServe, type HomeReadAnswer, type HomeReadInput } from '../../shared/ipc/assistant-home-acts'
import { redactSecrets } from '../../shared/terminal-ai/redact'
import { sharedRegistry } from '../agent/app-registry'
import { linkedAnswer, maskedQuote, sessionUnder, textsOfSeveral, type LinkedText, type MaskedSessions } from '../agent/client-events'
import { maskedData } from '../agent/session/masking'
import { appClosedList } from '../assistant/actions/app'
import type { ClosedList } from '../assistant/actions/closed-list'
import { appAttentionCore } from '../assistant/core/app'
import { ScopeReads } from '../assistant/core/scope-reads'
import { projectOfPath } from '../assistant/core/sources'
import { appDuties } from '../assistant/duties/app'
import type { Duties } from '../assistant/duties/duties'
import { appAssistantHome, appMoving } from '../assistant/home/app'
import { NOT_SERVED, pairCaller } from '../assistant/home/caller'
import { digestOf, turn } from '../assistant/home/ids'
import { leftFor, leftIn, localAmong, memoryWith, ofLocal } from '../assistant/home/portion'
import { isHomeHere, type HomeRecord } from '../assistant/home/record'
import { appPairServing } from '../assistant/home/serve-app'
import { ITEM_GONE } from '../assistant/window/view'
import { CALL_TIMEOUT_MS } from '../link/connection'
import { accessOffRefusal, localMachineOf } from '../link/ipc-adapter'
import { appLinkService } from '../link/service'
import { appReadDeps, readHere, ToolError, type AppReadDeps, type TextsOf } from '../mcp/app-reads'
import { projectStore } from '../projects/store'
import { appSettingsStore } from '../settings/store'
import { NOT_READ_THERE } from './assistant-home'
import { defineHandler, type HandlerModule } from './index'

export const OTHER_VERSION = 'The two Machines do not agree yet on where the Assistant works: try again in a moment'
export const NOT_READY = 'worfy is not ready there to act for the Assistant: try again in a moment'

export const READS_NOT_NOW = 'The Assistant of the pair reads here only while it is on and works on the other Machine'
export const READS_ON_ITS_WAY = 'The Assistant is on its way from one of the two Machines to the other: nothing is read until it is there'
/** One answer for a Project that is local to this Machine, for one it does not have and for a Session of either: which it is stays here. */
export const NOT_SHARED = 'This Machine has no such Project, or no such Session at work, that a Linked machine may read'
/** How many reads wait for their turn at most; the next one is refused. */
export const READS_WAITING_MAX = 4
/** To nobody: the home gave the read up while it waited for its turn. */
export const NOBODY_WAITS = 'The read waited too long for its turn, or the connection is gone: nothing was read'
export const TOO_MANY_READS = 'This Machine reads for the Assistant one thing at a time, and too many wait: try again in a moment'

export interface AssistantHomeActsDeps {
  /** The agreement of the pair (src/main/assistant/home/agreement.ts). */
  home: { record(): HomeRecord | null; servesPair(): boolean; tell(machineId: string): void }
  /** The attention core; null while it does not run. */
  core(): { items(scope: string | null): readonly AttentionItem[] } | null
  projects(): readonly { id: string; path: string; localOnly?: true }[]
  duties: Pick<Duties, 'replace' | 'shared'>
  setSchedule(schedule: AssistantScheduleChoice): void
  /** The duties and the schedule of a home are in force here, sent under this version of the record. */
  taken(served: { home: string; version: number }): void
  /** The closed list of this Machine; null while it does not run. */
  closedList(): Pick<ClosedList, 'act'> | null
  /** Whether the Assistant is on its way from one Machine to the other. */
  moving(): boolean
  /** Whether the access this Machine gives `machineId` lets it read here now: any but Off. */
  mayRead(machineId: string): boolean
  reads(): Promise<AppReadDeps>
  sessions(): MaskedSessions
}

/**
 * What masks the texts of the Project at `cwd` and of its Sessions. Each Session's table is found by any id the Session has
 * or had, a temporary one too: a resumed Session has its table before its agent has said its id. Only a temporary id that no
 * live Session has goes by the rules of the Project, for its table is gone. `quoted`: every text of the answer.
 */
const maskedTexts = (sessions: MaskedSessions, textsOf: (owner: { id: string | null; cwd: string }) => LinkedText, cwd: string, quoted: () => readonly string[]): TextsOf => (named = []) => {
  const idOf = (id: string): string | null => sessionUnder(sessions, id)?.id ?? (id.startsWith('pending-') ? null : id)
  const ids = [...new Set(named.flatMap((id) => idOf(id) ?? []))]
  const masked: ReturnType<typeof textsOfSeveral> = ids.length < 2 ? textsOf({ id: ids[0] ?? null, cwd }) : textsOfSeveral(sessions, ids, cwd, quoted())
  return {
    text: (text) => redactSecrets(masked((mask) => maskedQuote(mask, text), null)),
    json: (value, of) => redactSecrets(masked((mask) => JSON.stringify(maskedData(value, mask)), of === null ? null : idOf(of))),
  }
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

  /** The Project a read is about, when the Assistant of the pair may read it now; else why not. Throws for any other caller. */
  const readable = (event: { readonly sender?: unknown }, { tool, args }: HomeReadInput): { path: string } | string => {
    const record = deps.home.record()
    const { machineId } = pairCaller(event, record)
    if (!deps.mayRead(machineId)) return accessOffRefusal(localMachineOf(event)?.name ?? 'this Machine')
    if (deps.moving()) return READS_ON_ITS_WAY
    if (isHomeHere(record!) || !record!.on) return READS_NOT_NOW
    const projects = deps.projects()
    const session = tool === 'session_tail_read' ? sessionUnder(deps.sessions(), args.sessionId) : undefined
    const id = tool !== 'session_tail_read' ? args.projectId : session === undefined ? null : projectOfPath(projects, session.cwd)
    return (id === null || localAmong(projects)(id) ? undefined : projects.find((each) => each.id === id)) ?? NOT_SHARED
  }

  const read = async (event: { readonly sender?: unknown }, input: HomeReadInput): Promise<HomeReadAnswer> => {
    const before = readable(event, input)
    if (typeof before === 'string') return { ok: false, reason: before }
    const { tool, args } = input
    let made: (textsOf: TextsOf) => HomeReadAnswer
    try {
      const view = await readHere(await deps.reads(), tool, args as never)
      made = (textsOf) => ({ ok: true, tool, answer: view(textsOf) }) as HomeReadAnswer
    } catch (error) {
      made = (textsOf) => {
        const { text } = textsOf(tool === 'session_tail_read' ? [args.sessionId] : [])
        if (!(error instanceof ToolError)) return { ok: false, reason: text(error instanceof Error ? error.message : String(error)) }
        return { ok: false, reason: error.reason === undefined ? error.message : `${error.message}: ${text(error.reason.text)}` }
      }
    }
    const project = readable(event, input)
    if (typeof project === 'string') return { ok: false, reason: project }
    /** The texts themselves, by an answer made for nobody. */
    const quoted = (): string[] => {
      const texts: string[] = []
      const note = (text: string): string => (texts.push(text), text)
      made(() => ({ text: note, json: (value) => note(JSON.stringify(value)) }))
      return texts
    }
    return linkedAnswer(deps.sessions(), (textsOf) => made(maskedTexts(deps.sessions(), textsOf, project.path, quoted)))
  }

  /** The reads whose turn is not over, and the end of the last one's. */
  let asked = 0
  let last = Promise.resolve()
  /** `read` when those before it are over, unless the home waits for its answer no longer. The turn of one that does not end is over once the home waits for it no longer. */
  const inTurn = async (event: { readonly sender: { isDestroyed(): boolean } }, input: HomeReadInput): Promise<HomeReadAnswer> => {
    const now = readable(event, input)
    if (typeof now === 'string') return { ok: false, reason: now }
    if (asked > READS_WAITING_MAX) return { ok: false, reason: TOO_MANY_READS }
    asked += 1
    const before = last
    let over = (): void => undefined
    last = new Promise<void>((resolve) => (over = resolve)).then(() => void (asked -= 1))
    let givenUp = false
    const wait = setTimeout(() => (givenUp = true), CALL_TIMEOUT_MS)
    await before
    clearTimeout(wait)
    const timer = setTimeout(over, CALL_TIMEOUT_MS)
    try {
      if (givenUp || event.sender.isDestroyed()) return { ok: false, reason: NOBODY_WAITS }
      return await read(event, input)
    } finally {
      clearTimeout(timer)
      over()
    }
  }

  return [
    defineHandler(assistantHomeRead, (input, { event }) => inTurn(event, input)),
    defineHandler(assistantHomeServe, ({ version, duties, assistantSchedule }, { event }) => {
      const home = servedHome(event, version)
      const self = localMachineOf(event)
      if (self === undefined) throw new Error(NOT_READY)
      // What is of a Project the home does not see stays in force here: the home sent nothing of it, or in place of it.
      const [own, projects, noted] = [deps.duties.shared(), deps.projects(), deps.home.record()?.left]
      const left = noted === undefined ? leftIn({ memory: own }, ofLocal(localAmong(projects))) : leftFor(noted, (id) => projects.some((project) => project.id === id))
      deps.duties.replace(memoryWith(turn({ from: home, to: self.id, items: known().items }).memory(duties), own, left))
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
  moving: () => appMoving() !== null,
  mayRead: (machineId) => (appLinkService()?.settings.levelOf(machineId) ?? 'off') !== 'off',
  reads: appReadDeps,
  sessions: sharedRegistry,
}) satisfies HandlerModule

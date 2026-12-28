// Handlers of the `assistantHome` domain (src/shared/ipc/assistant-home.ts; worfy-assistant-home ticket 02): what this
// Machine gives the other one of its pair, where the Assistant works. Each asks pairCaller() first, so any other Linked
// machine is refused. The items go field by field: a field the attention core gets later stays here until someone decides
// how it goes. Their texts are masked as those of `assistant.waiting` are (src/main/ipc/assistant.ts): by the table of the
// Session an item is about, else by the detectors of its Project, a line cut for the list being masked whole and cut
// again; and through redactSecrets, which knows the shapes of secrets of a Project with Masking off too.
import type { ActionJournalLine } from '../../shared/assistant/actions'
import { ASSISTANT_RECHECKED_SOURCES, ITEM_CLOSE_WHY_MAX, type AttentionItem, type AttentionState, type SourceMessage } from '../../shared/assistant/attention'
import type { ProjectRule } from '../../shared/assistant/duties'
import { assistantHomeItems, assistantHomeItemsChanged, assistantHomeMark, type PartnerItemsAnswer } from '../../shared/ipc/assistant-home'
import { redactSecrets } from '../../shared/terminal-ai/redact'
import { sharedRegistry } from '../agent/app-registry'
import { linkedAnswer, maskedQuote, type LinkedText, type MaskedSessions } from '../agent/client-events'
import { actionJournalFile, actionJournalPath, JOURNAL_KEEP_MS, onActionJournalLine } from '../assistant/actions/journal'
import { appAttentionCore } from '../assistant/core/app'
import { ScopeReads } from '../assistant/core/scope-reads'
import { appAssistantHome } from '../assistant/home/app'
import { NOT_SERVED, pairCaller } from '../assistant/home/caller'
import { digestOf } from '../assistant/home/ids'
import type { HomeRecord } from '../assistant/home/record'
import { cut, journalItemText, lineOf, sessionOfItem, sessionOfLine, type Hide } from '../assistant/home/texts'
import { appJiraSiteOf } from '../assistant/sources/jira-sites-app'
import { ITEM_GONE } from '../assistant/window/view'
import { appNow } from '../clock'
import type { LinkSender } from '../link/ipc-adapter'
import { readProjectAssistantRules } from '../projects/settings'
import { projectStore } from '../projects/store'
import { dataRoot } from '../storage/paths'
import { defineHandler, emit, type HandlerModule } from './index'

export interface AssistantHomeDeps {
  now(): number
  /** The record of the pair (src/main/assistant/home/). */
  record(): HomeRecord | null
  /** Whether the Assistant works on the other Machine, which has Full access here (HomeAgreement.servesPair). */
  servesPair(): boolean
  /** The attention core; null while it does not run. */
  core(): { items(scope: string | null): readonly AttentionItem[]; mark(scope: string | null, id: string, state: AttentionState): void; close(scope: string | null, id: string, by: { by: 'assistant'; why: string }): AttentionItem | null; subscribe(listener: (scope: string | null) => void): () => void } | null
  projects(): readonly { id: string; name: string; path: string; localOnly?: true }[]
  /** Told after each change of the list of Projects. */
  followProjects(listener: () => void): () => void
  /** The rules of a Project's settings; throws when they cannot be read. */
  rules(projectId: string): readonly ProjectRule[]
  /** The journal of actions, oldest first. */
  journal(): readonly ActionJournalLine[]
  /** Told after each line the journal took. */
  followJournal(listener: () => void): () => void
  sessions(): MaskedSessions
  /** The name of the site of an item, when more than one is read here (worfy-polish 564); never, when absent. */
  siteOf?(item: AttentionItem): string | null
}

/** Why a mark was not made: the item may be of a Project whose items cannot be read now. */
export const NOT_READ_THERE = 'The items of a Project there cannot be read now: try again in a minute'

type OwnProject = ReturnType<AssistantHomeDeps['projects']>[number]

const messageOf = (message: SourceMessage, site: string | null, hide: Hide): SourceMessage => ({
  source: message.source,
  // Of the source: a digest, as the item's id.
  id: digestOf(message.id),
  author: hide(message.author),
  at: hide(message.at),
  url: hide(message.url),
  concernsUser: message.concernsUser,
  urgent: message.urgent,
  project: message.project === null ? null : hide(message.project),
  ticket: message.ticket === null ? null : hide(message.ticket),
  ...(site === null || hide(site) !== site ? {} : { site }),
})

function itemOf(item: AttentionItem, site: string | null, hide: Hide): AttentionItem {
  const { subject, whole, lastAt, pr, condition, message, stopReason, closedBy, closedWhy } = item
  return {
    id: digestOf(item.id),
    source: item.source,
    projectId: item.projectId,
    // The id of a Session, a PR or a Ticket names it: Open needs it. A message's is a text of its source.
    subject: { kind: subject.kind, id: subject.kind === 'message' ? digestOf(subject.id) : subject.id, label: hide(subject.label), ...(subject.run === undefined ? {} : { run: subject.run }) },
    kind: item.kind,
    text: lineOf(item.text, whole, hide),
    ...(whole === undefined ? {} : { whole: hide(whole) }),
    startedAt: item.startedAt,
    ...(lastAt === undefined ? {} : { lastAt }),
    updatedAt: item.updatedAt,
    // A Health check row's holds its text.
    revision: digestOf(item.revision),
    state: item.state,
    duty: item.duty,
    ...(pr === undefined ? {} : { pr: { repo: pr.repo, number: pr.number, title: hide(pr.title) } }),
    events: item.events,
    ...(condition === undefined ? {} : { condition: digestOf(condition) }),
    ...(message === undefined ? {} : { message: messageOf(message, site, hide) }),
    ...(stopReason === undefined ? {} : { stopReason }),
    ...(closedBy === undefined ? {} : { closedBy }),
    ...(closedWhy === undefined ? {} : { closedWhy: cut(hide(closedWhy), ITEM_CLOSE_WHY_MAX) }),
  }
}

function ruleOf(rule: ProjectRule, hide: Hide): ProjectRule {
  const { when } = rule
  return {
    id: rule.id,
    title: cut(hide(rule.title), 200),
    when: 'task' in when ? { task: hide(when.task) } : { item: { ...when.item, ...(when.item.text === undefined ? {} : { text: hide(when.item.text) }) } },
    quietMinutes: rule.quietMinutes,
    ...(rule.enabled === undefined ? {} : { enabled: rule.enabled }),
  }
}

function journalLineOf(line: ActionJournalLine, item: AttentionItem | undefined, hide: Hide): ActionJournalLine {
  const { itemText, text, detail, reason } = line
  return {
    at: line.at,
    action: line.action,
    by: line.by,
    item: digestOf(line.item),
    duty: line.duty,
    projectId: line.projectId,
    itemKind: line.itemKind,
    itemText: journalItemText(itemText, item, hide),
    mode: line.mode,
    sessionId: line.sessionId,
    outcome: line.outcome,
    ...(reason === undefined ? {} : { reason }),
    ...(text === undefined ? {} : { text: hide(text) }),
    ...(detail === undefined ? {} : { detail: hide(detail) }),
  }
}

export function assistantHomeHandlers(deps: AssistantHomeDeps): HandlerModule {
  const subscribed = new WeakSet<LinkSender>()
  // One Project that cannot be read costs its own items alone, and one line in the log.
  const reads = new ScopeReads()

  /** The Projects a Linked machine may see. */
  const shared = (): OwnProject[] => deps.projects().filter((project) => project.localOnly !== true)
  const running = () => {
    const core = deps.core()
    if (core === null) throw new Error('worfy is still starting there')
    return core
  }

  /** Tells the caller of each change until its connection, or its access, goes. */
  const follow = (client: LinkSender): void => {
    if (subscribed.has(client) || client.isDestroyed()) return
    // Throws while the core does not run: the client is subscribed by its next read then.
    const core = running()
    subscribed.add(client)
    const changed = (): void => {
      // The pair may have ended, or be another one, over the same connection.
      if (!client.isDestroyed() && deps.record()?.partner === client.machineId) emit(client, assistantHomeItemsChanged, {})
    }
    // Not for an item, or a line of the journal, of no Project, nor of a Project local to this Machine: neither is in the answer, and the event alone would tell of it.
    const itemsChanged = (scope: string | null): void => {
      if (scope !== null && shared().some((project) => project.id === scope)) changed()
    }
    // By itself, whatever else tells: a line `escalated` wakes the Assistant at its home, and changes no item here.
    const journalTook = (): void => itemsChanged(deps.journal().at(-1)?.projectId ?? null)
    const list = (): string => JSON.stringify(shared().map((project) => [project.id, project.name]))
    let told = list()
    const projectsChanged = (): void => {
      const now = list()
      if (now === told) return
      told = now
      changed()
    }
    const stops = [core.subscribe(itemsChanged), deps.followProjects(projectsChanged), deps.followJournal(journalTook)]
    client.once('destroyed', () => {
      for (const stop of stops) stop()
    })
  }

  const rulesOf = (project: OwnProject): readonly ProjectRule[] | null => {
    try {
      return deps.rules(project.id)
    } catch (error) {
      console.warn(`[assistant] the rules of the Project ${project.id} could not be read for the other Machine`, error)
      return null
    }
  }

  const answer = (textsOf: (owner: { id: string | null; cwd: string }) => LinkedText): PartnerItemsAnswer => {
    const core = running()
    const projects = shared()
    const hideOf = (sessionId: string | null, project: OwnProject): Hide => {
      const text = textsOf({ id: sessionId, cwd: project.path })
      return (words) => redactSecrets(text((mask) => maskedQuote(mask, words)))
    }
    const read = projects.map((project) => ({ project, items: reads.items(core, project.id) }))
    const items = new Map(read.flatMap(({ project, items }) => (items ?? []).map((item) => [item.id, { item, project }] as const)))
    const notRead = read.flatMap(({ project, items }) => (items === null ? [project.id] : []))
    const byId = new Map(projects.map((project) => [project.id, project]))
    const oldest = deps.now() - JOURNAL_KEEP_MS
    return {
      readAt: deps.now(),
      projects: projects.map(({ id, name }) => ({ id, name })),
      items: [...items.values()].map(({ item, project }) => itemOf(item, deps.siteOf?.(item) ?? null, hideOf(sessionOfItem(item), project))),
      ...(notRead.length === 0 ? {} : { notRead }),
      rules: projects.flatMap((project) => {
        const rules = rulesOf(project)
        return rules === null ? [] : [{ projectId: project.id, rules: rules.map((rule) => ruleOf(rule, hideOf(null, project))) }]
      }),
      journal: deps.journal().flatMap((line) => {
        const project = line.projectId === null ? undefined : byId.get(line.projectId)
        if (project === undefined || line.at < oldest) return []
        const item = items.get(line.item)?.item
        return [journalLineOf(line, item, hideOf(sessionOfLine(line, item), project))]
      }),
    }
  }

  return [
    defineHandler(assistantHomeItems, (_input, { event }) => {
      const client = pairCaller(event, deps.record())
      follow(client)
      return linkedAnswer(deps.sessions(), answer)
    }),
    defineHandler(assistantHomeMark, ({ itemId, from, to, why }, { event }) => {
      pairCaller(event, deps.record())
      // The person marks an item whether the Assistant is on or not; to close one is the Assistant's own act.
      if (why !== undefined && !deps.servesPair()) throw new Error(NOT_SERVED)
      const core = running()
      let unread = false
      const find = (): AttentionItem | undefined => {
        const read = shared().map((project) => reads.items(core, project.id))
        unread = read.includes(null)
        return read.flatMap((items) => items ?? []).find((item) => digestOf(item.id) === itemId)
      }
      const item = find()
      if (item === undefined) throw new Error(unread ? NOT_READ_THERE : ITEM_GONE)
      if (why !== undefined) {
        if (!ASSISTANT_RECHECKED_SOURCES.includes(item.source)) throw new Error(`worfy closes an item of ${item.source} itself, when its cause goes`)
        if (item.state === from) core.close(item.projectId, item.id, { by: 'assistant', why })
      } else if (item.state === from) core.mark(item.projectId, item.id, to)
      return { state: find()?.state ?? to }
    }),
  ]
}

export default assistantHomeHandlers({
  now: appNow,
  record: () => appAssistantHome().record(),
  servesPair: () => appAssistantHome().servesPair(),
  core: appAttentionCore,
  projects: () => projectStore().list(),
  followProjects: (listener) => projectStore().onChange(listener),
  rules: (projectId) => readProjectAssistantRules(projectStore().dataDir(projectId)),
  journal: () => actionJournalFile(actionJournalPath(dataRoot()), appNow).lines(),
  followJournal: onActionJournalLine,
  sessions: sharedRegistry,
  siteOf: appJiraSiteOf,
}) satisfies HandlerModule

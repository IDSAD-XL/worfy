// Handlers of the `assistantHome` domain (src/shared/ipc/assistant-home.ts; worfy-assistant-home ticket 02): what this
// Machine gives the other one of its pair, where the Assistant works. Each asks pairCaller() first, so any other Linked
// machine is refused. The items go field by field: a field the attention core gets later stays here until someone decides
// how it goes. Their texts are masked as those of `assistant.waiting` are (src/main/ipc/assistant.ts): by the table of the
// Session an item is about, else by the detectors of its Project, a line cut for the list being masked whole and cut
// again; and through redactSecrets, which knows the shapes of secrets of a Project with Masking off too.
import type { ActionJournalLine } from '../../shared/assistant/actions'
import { ASSISTANT_RECHECKED_SOURCES, ITEM_CLOSE_WHY_MAX, ITEM_LINE_MAX, type AttentionItem, type AttentionState, type SourceMessage } from '../../shared/assistant/attention'
import type { ProjectRule } from '../../shared/assistant/duties'
import { assistantHomeItems, assistantHomeItemsChanged, assistantHomeMark, type PartnerItemsAnswer } from '../../shared/ipc/assistant-home'
import { redactSecrets } from '../../shared/terminal-ai/redact'
import { sharedRegistry } from '../agent/app-registry'
import { linkedAnswer, maskedQuote, type LinkedText, type MaskedSessions } from '../agent/client-events'
import { cutMasked, NOT_SHOWN } from '../agent/session/masking'
import { actionJournalFile, actionJournalPath, JOURNAL_KEEP_MS, onActionJournalLine } from '../assistant/actions/journal'
import { appAttentionCore } from '../assistant/core/app'
import { appAssistantHome } from '../assistant/home/app'
import { NOT_SERVED, pairCaller } from '../assistant/home/caller'
import { digestOf } from '../assistant/home/ids'
import type { HomeRecord } from '../assistant/home/record'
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
  core(): { items(scope: string | null): readonly AttentionItem[]; mark(scope: string | null, id: string, state: AttentionState): void; close(scope: string | null, id: string, by: { by: 'assistant'; why: string }): AttentionItem | null; subscribe(listener: () => void): () => void } | null
  projects(): readonly { id: string; name: string; path: string; localOnly?: true }[]
  /** Told after each change of the list of Projects, and after each line of the journal. */
  followProjects(listener: () => void): () => void
  /** The rules of a Project's settings; throws when they cannot be read. */
  rules(projectId: string): readonly ProjectRule[]
  /** The journal of actions, oldest first. */
  journal(): readonly ActionJournalLine[]
  sessions(): MaskedSessions
}

type Hide = (text: string) => string
type OwnProject = ReturnType<AssistantHomeDeps['projects']>[number]

/** `text`, masked already, cut to `max` with a mark of the cut. */
const cut = (text: string, max: number): string => (text.length > max ? `${cutMasked(text, max - 1)}…` : text)

/** The line of an item, or of the journal about it: made from the whole text, for a value the cut splits is not known by its piece. */
const lineOf = (text: string, whole: string | undefined, hide: Hide): string => (whole === undefined ? hide(text) : cut(hide(whole), ITEM_LINE_MAX))

const messageOf = (message: SourceMessage, hide: Hide): SourceMessage => ({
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
})

function itemOf(item: AttentionItem, hide: Hide): AttentionItem {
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
    ...(message === undefined ? {} : { message: messageOf(message, hide) }),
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

/** The Session a line of the journal is about: of its item, or of the item's id once the item is gone (attention-core.ts). */
const sessionOf = (line: ActionJournalLine, item: AttentionItem | undefined): string | null => {
  if (item !== undefined) return item.subject.kind === 'session' ? item.subject.id : line.sessionId
  const [, kind, id] = line.item.split('|')
  return kind === 'session' && id !== undefined ? id : line.sessionId
}

function journalLineOf(line: ActionJournalLine, item: AttentionItem | undefined, hide: Hide): ActionJournalLine {
  const { itemText, text, detail, reason } = line
  // The line was cut for the list and what it was cut from is gone, or tells of a later event: a value split by the cut may stand at its end.
  const lost = itemText !== null && itemText.length >= ITEM_LINE_MAX && itemText !== item?.text
  return {
    at: line.at,
    action: line.action,
    by: line.by,
    item: digestOf(line.item),
    duty: line.duty,
    projectId: line.projectId,
    itemKind: line.itemKind,
    itemText: itemText === null ? null : lost ? NOT_SHOWN : lineOf(itemText, itemText === item?.text ? item.whole : undefined, hide),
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
    const stops = [core.subscribe(changed), deps.followProjects(changed)]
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
    const items = new Map(projects.flatMap((project) => core.items(project.id).map((item) => [item.id, { item, project }] as const)))
    const byId = new Map(projects.map((project) => [project.id, project]))
    const oldest = deps.now() - JOURNAL_KEEP_MS
    return {
      readAt: deps.now(),
      projects: projects.map(({ id, name }) => ({ id, name })),
      items: [...items.values()].map(({ item, project }) => itemOf(item, hideOf(item.subject.kind === 'session' ? item.subject.id : null, project))),
      rules: projects.flatMap((project) => {
        const rules = rulesOf(project)
        return rules === null ? [] : [{ projectId: project.id, rules: rules.map((rule) => ruleOf(rule, hideOf(null, project))) }]
      }),
      journal: deps.journal().flatMap((line) => {
        const project = line.projectId === null ? undefined : byId.get(line.projectId)
        if (project === undefined || line.at < oldest) return []
        const item = items.get(line.item)?.item
        return [journalLineOf(line, item, hideOf(sessionOf(line, item), project))]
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
      const find = (): AttentionItem | undefined => shared().flatMap((project) => core.items(project.id)).find((item) => digestOf(item.id) === itemId)
      const item = find()
      if (item === undefined) throw new Error(ITEM_GONE)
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
  followProjects: (listener) => {
    const stops = [projectStore().onChange(listener), onActionJournalLine(listener)]
    return () => {
      for (const stop of stops) stop()
    }
  },
  rules: (projectId) => readProjectAssistantRules(projectStore().dataDir(projectId)),
  journal: () => actionJournalFile(actionJournalPath(dataRoot()), appNow).lines(),
  sessions: sharedRegistry,
}) satisfies HandlerModule

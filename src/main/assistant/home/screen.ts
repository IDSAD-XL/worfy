// The Assistant's screen as its home gives it to the other Machine of the pair (worfy-assistant-home ticket 03; ADR-0129),
// and to a phone, with a pair or without one (worfy-mobile ticket 07).
//
// - What goes: the section's view without what is of a Project local to this Machine (AssistantWindow.sources), field by
//   field, so that a field the view gets later stays here until someone decides how it goes. What waits on other Linked
//   machines never goes, for that is not this Machine's to give on; the offer to turn the Assistant on is each Machine's.
// - Masking: the texts of an item, of a line of the journal and of a card go by the rules of their Project, as in
//   `assistant.waiting`; those of the other Machine's own items came masked. The chat, the Summary and the rules are of no
//   Project: every text goes through redactSecrets, and for these, and for a question a phone gets, it is all there is.
// - Names: outward() on what leaves, turn() on what comes, both by turnScreen() and turnInput(). No id with a source's text in it goes.
import type { AttentionItem } from '../../../shared/assistant/attention'
import { foreignOf } from '../../../shared/assistant/foreign'
import type { ChatQuestion, JournalRow, OpenTarget, PrepareView, StartedView, WindowItem, WindowProposal } from '../../../shared/assistant/window'
import type { HomeOp, HomeScreen, PhoneScreen, ScreenOp } from '../../../shared/ipc/assistant-home-view'
import { REDACTED, redactSecrets } from '../../../shared/terminal-ai/redact'
import { maskedQuote, type LinkedText } from '../../agent/client-events'
import { maskedData } from '../../agent/session/masking'
import { bareStrip } from '../window/steps'
import { publicItemId } from '../public-id'
import { journalId, type AssistantWindow } from '../window/view'
import { digestOf, journalIdWith, type Names } from './ids'
import { journalItemText, lineOf, sessionOfItem, sessionOfLine, type Hide } from './texts'

type TextsOf = (owner: { id: string | null; cwd: string }) => LinkedText

/** Hides the secrets in a text of a call; a text that is one by the name of its field alone, `{ password: … }`, goes whole. */
const hideOfCall = (text: string, field?: string): string => {
  const hidden = redactSecrets(text)
  if (field === undefined || hidden.startsWith(REDACTED)) return hidden
  const name = JSON.stringify(field)
  return redactSecrets(`${name}:${JSON.stringify(text)}`).startsWith(`${name}:"${REDACTED}`) ? REDACTED : hidden
}

/**
 * A question of the chat as a phone gets it: every field of it, one this worfy gets later too, for the person must see all
 * that Allow lets go. Its texts are hidden as those of the chat are; what the answer is given by stays.
 */
const questionOut = (question: ChatQuestion): ChatQuestion => ({
  ...(maskedData(question, hideOfCall) as ChatQuestion),
  type: question.type,
  requestId: question.requestId,
  options: question.options.map(({ id, kind, label }) => ({ id, kind, label: redactSecrets(label) })),
})

/**
 * The screen now, with the ids of this Machine still: turnScreen() gives them the names that may leave. `to`: a phone gets
 * the questions of the chat, the other Machine of the pair their number.
 */
export function homeScreen(section: AssistantWindow, textsOf: TextsOf, to: 'pair' | 'phone' = 'pair'): PhoneScreen & { conversation: NonNullable<HomeScreen['conversation']> } {
  const view = section.view({ shared: true })
  const { projects, items, lines, proposals } = section.sources({ shared: true })
  const paths = new Map(projects.map((project) => [project.id, project.path]))
  const itemOf = new Map(items.map((item) => [item.id, item]))
  const lineById = new Map(lines.map((line) => [journalId(line), line]))
  const about = new Map(proposals.map((proposal) => [proposal.id, proposal.item === null ? undefined : itemOf.get(proposal.item)]))

  /** By the table of the Session, else by the detectors of the Project; a Project of the other Machine masked its texts itself. */
  const hideOf = (projectId: string | null, sessionId: string | null): Hide => {
    const cwd = projectId === null ? null : (paths.get(projectId) ?? null)
    if (cwd === null) return redactSecrets
    const text = textsOf({ id: sessionId, cwd })
    return (words) => redactSecrets(text((mask) => maskedQuote(mask, words)))
  }
  const hideItem = (item: AttentionItem | undefined): Hide => (item === undefined ? redactSecrets : hideOf(item.projectId, sessionOfItem(item)))
  /** A prepared text quotes the item it is about, and may be of another Project. */
  const prepareOf = (prepare: PrepareView | null, hide: Hide): PrepareView | null =>
    prepare === null ? null : { projectId: prepare.projectId, projectName: prepare.projectName, text: hideOf(prepare.projectId, null)(hide(prepare.text)), by: prepare.by }

  /** What another Machine cannot open is no target: a page whose address was masked, and the Health check, which is of the Machine it is opened on. */
  const openOf = (open: OpenTarget | null, hide: Hide): OpenTarget | null => (open === null || open.kind === 'health' || (open.kind === 'url' && hide(open.url) !== open.url) ? null : open)

  const windowItem = (item: WindowItem): WindowItem => {
    const own = itemOf.get(item.id)
    const hide = hideItem(own)
    const { ref, subject, outside, snoozedUntil, cardSeen, events, unavailable, started } = item
    return {
      id: item.id,
      ...(ref === undefined ? {} : { ref }),
      title: lineOf(item.title, own?.whole, hide),
      why: item.why === null ? null : hide(item.why),
      source: item.source,
      sourceLabel: hide(item.sourceLabel),
      // The id of a message is a text of its source; the others name what Open needs.
      subject: { kind: subject.kind, id: subject.kind === 'message' && foreignOf(item.id) === null ? digestOf(subject.id) : subject.id, label: hide(subject.label), ...(subject.run === undefined ? {} : { run: subject.run }) },
      kind: item.kind,
      projectId: item.projectId,
      projectName: item.projectName,
      duty: item.duty === null ? null : { id: item.duty.id, title: hide(item.duty.title) },
      urgent: item.urgent,
      state: item.state,
      startedAt: item.startedAt,
      lastAt: item.lastAt,
      outside: outside === null ? null : { author: hide(outside.author), at: hide(outside.at), url: hide(outside.url) },
      proposalId: item.proposalId,
      prepare: prepareOf(item.prepare, hide),
      ...(started === undefined ? {} : { started }),
      open: openOf(item.open, hide),
      rating: item.rating,
      ...(snoozedUntil === undefined ? {} : { snoozedUntil }),
      ...(cardSeen === undefined ? {} : { cardSeen }),
      ...(events === undefined ? {} : { events }),
      ...(unavailable === undefined ? {} : { unavailable }),
    }
  }

  const proposalOf = (proposal: WindowProposal): HomeScreen['proposals'][number] => {
    const of = hideItem(about.get(proposal.id))
    const projectId = proposal.prepare?.projectId ?? (proposal.schedule == null ? null : section.projectOfSchedule(proposal.schedule))
    const hide: Hide = (text) => (projectId === null ? of(text) : hideOf(projectId, null)(of(text)))
    const { change, started } = proposal
    return {
      id: proposal.id,
      title: hide(proposal.title),
      why: hide(proposal.why),
      prepare: prepareOf(proposal.prepare, of),
      ...(started === undefined ? {} : { started }),
      change:
        change === null
          ? null
          : { rows: change.rows.map((row) => ({ label: hide(row.label), before: hide(row.before), after: hide(row.after) })), applied: change.applied, ...(change.undoable === undefined ? {} : { undoable: change.undoable }) },
      ...(proposal.schedule == null ? {} : { scheduleThere: true }),
      createdAt: proposal.createdAt,
      rating: proposal.rating,
    }
  }

  const rowOf = (row: JournalRow): JournalRow => {
    const line = lineById.get(row.id)
    const item = itemOf.get(row.cause.itemId)
    const hide = line === undefined ? redactSecrets : hideOf(line.projectId, sessionOfLine(line, item))
    // The section shows the item as it is now, else its line as the journal kept it, else its id.
    const cause = item !== undefined ? lineOf(item.text, item.whole, hide) : (journalItemText(line?.itemText ?? null, undefined, hide) ?? 'An item that is gone')
    return {
      id: row.id,
      at: row.at,
      by: row.by,
      text: hide(row.text),
      outcome: row.outcome,
      cause: { itemId: row.cause.itemId, text: cause, open: row.cause.open },
      duty: row.duty === null ? null : hide(row.duty),
      rating: row.rating,
    }
  }

  const { summary, usage, cardBacklog, compacting, questions = [], work, past } = view
  const byRef = new Map(past === undefined ? [] : items.map((item) => [publicItemId(item.id), item]))
  const { shown } = summary.text
  return {
    on: view.on,
    projects: view.projects,
    items: view.items.map(windowItem),
    snoozed: view.snoozed.map(windowItem),
    hidden: view.hidden.map(({ item, rule }) => ({ item: windowItem(item), rule: { id: rule.id, text: redactSecrets(rule.text) } })),
    proposals: view.proposals.map(proposalOf),
    journal: view.journal.map(rowOf),
    conversation: view.conversation.map((message) => ({ ...message, text: redactSecrets(message.text) })),
    ...(past === undefined ? {} : { past: past.map(({ ref, title }) => ({ ref, title: lineOf(title, byRef.get(ref)?.whole, hideItem(byRef.get(ref))) })) }),
    summary: {
      since: summary.since,
      came: summary.came,
      done: summary.done,
      stopped: summary.stopped,
      waiting: summary.waiting,
      projects: summary.projects.map(({ projectId, name, came, waiting, urgent }) => ({ projectId, name, came, waiting, urgent })),
      first: summary.first,
      text: { shown: shown === null ? null : { id: shown.id, at: shown.at, text: redactSecrets(shown.text) }, writing: summary.text.writing, problem: summary.text.problem, rating: summary.text.rating },
    },
    usage: { today: usage.today, week: usage.week, fiveHour: usage.fiveHour, sevenDay: usage.sevenDay, ...(usage.sevenDayMethod === undefined ? {} : { sevenDayMethod: usage.sevenDayMethod }), estimate: true },
    workHours: view.workHours,
    ...(cardBacklog === undefined ? {} : { cardBacklog }),
    ...(compacting === undefined ? {} : { compacting }),
    // The name, the state and the time of each step. What was run, and what came of it, stays here as a question does.
    ...(work === undefined ? {} : { work: bareStrip(work) }),
    // What is asked, a command, goes to a phone alone, which answers it too; the other Machine of the pair does not.
    ...(questions.length === 0 ? {} : to === 'phone' ? { questions: questions.map(questionOut) } : { asks: questions.length }),
  }
}

/** `screen` with every Project, item and duty in it named by `names`; what is of an item that has none goes, but for a line of the journal. */
export function turnScreen(screen: HomeScreen, names: Names): HomeScreen {
  const prepare = (of: PrepareView | null): PrepareView | null => (of === null ? null : { ...of, projectId: names.project(of.projectId) })
  const target = (of: OpenTarget): OpenTarget => ('projectId' in of ? { ...of, projectId: names.project(of.projectId) } : of)
  const open = (of: OpenTarget | null): OpenTarget | null => (of === null ? null : target(of))
  const started = (of: StartedView | undefined): { started?: StartedView } => (of === undefined ? {} : { started: { ...of, open: target(of.open) } })
  const itemOf = (item: WindowItem): WindowItem[] => {
    const id = names.item(item.id)
    if (id === null) return []
    return [{ ...item, id, projectId: item.projectId === null ? null : names.project(item.projectId), duty: item.duty === null ? null : { ...item.duty, id: names.duty(item.duty.id) }, prepare: prepare(item.prepare), ...started(item.started), open: open(item.open) }]
  }
  return {
    ...screen,
    items: screen.items.flatMap(itemOf),
    snoozed: screen.snoozed.flatMap(itemOf),
    hidden: screen.hidden.flatMap(({ item, rule }) => itemOf(item).map((turned) => ({ item: turned, rule }))),
    proposals: screen.proposals.map((proposal) => ({ ...proposal, prepare: prepare(proposal.prepare), ...started(proposal.started) })),
    journal: screen.journal.map((row) => ({
      ...row,
      id: journalIdWith(row.id, names.item) ?? row.id,
      cause: { ...row.cause, itemId: row.cause.itemId.startsWith('proposal:') ? row.cause.itemId : (names.item(row.cause.itemId) ?? row.cause.itemId) },
    })),
    summary: {
      ...screen.summary,
      first: screen.summary.first.flatMap((id) => names.item(id) ?? []),
      projects: screen.summary.projects.map((project) => ({ ...project, projectId: project.projectId === null ? null : names.project(project.projectId) })),
    },
  }
}

/**
 * The input of the operation `op`, a click on such a screen, with its ids named by `names`. An item gone by now keeps the
 * name that came, for the section to say so.
 */
export function turnInput(op: HomeOp | ScreenOp, input: unknown, names: Names): unknown {
  if (typeof input !== 'object' || input === null) return input
  const fields = input as Record<string, unknown>
  const item = (id: unknown): unknown => (typeof id === 'string' ? (names.item(id) ?? id) : id)
  switch (op) {
    case 'item':
    case 'snooze':
      return { ...fields, itemId: item(fields.itemId) }
    case 'start':
      return { ...fields, itemId: item(fields.itemId), projectId: typeof fields.projectId === 'string' ? names.project(fields.projectId) : fields.projectId }
    case 'shown':
      return { ...fields, itemIds: Array.isArray(fields.itemIds) ? fields.itemIds.map(item) : fields.itemIds }
    case 'cardClosed':
      return { ...fields, items: Array.isArray(fields.items) ? fields.items.map((each: { id?: unknown }) => ({ ...each, id: item(each.id) })) : fields.items }
    case 'rate': {
      const target = fields.target as { kind?: unknown; id?: unknown } | undefined
      if (target?.kind === 'item') return { ...fields, target: { ...target, id: item(target.id) } }
      if (target?.kind === 'journal' && typeof target.id === 'string') return { ...fields, target: { ...target, id: journalIdWith(target.id, names.item) ?? target.id } }
      return input
    }
    case 'forgetRule':
    case 'dismissProposal':
    case 'send':
    case 'newChat':
    case 'stop':
    case 'unsend':
    case 'apply':
    case 'undo':
    case 'answer':
    case 'summary':
      return input
  }
}

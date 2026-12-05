// What the section In work of the Project panel's tab Work shows (worfy-project-panel ticket 05; the spec's adviser
// decision on In work): the work, not who does it. A row is a Ticket — its title and the steps Working → PR →
// Landing (src/shared/asks/stage-step.ts) — grouped by Epic under «worfy-memory · 5 of 7 done» and the chip Autopilot
// of the Epic a Run drives; no Wave number (Q50: a Ticket taken or done has none). A Session without a Ticket shows
// only while its turn goes, under «Without a Ticket». At most five Ticket rows, the newest first; the rest are
// «N more in Pipeline». A Project without Epics shows «Plan your first epic →» instead.
//
// Pure: the section (InWork.tsx) gathers the facts and draws what this answers.
import { whoWaits } from '../../shared/asks/who-waits'
import { stepOf, type WorkStep } from '../../shared/asks/stage-step'
import type { PipelineSnapshot, PipelineTicket } from '../../shared/ipc/pipeline'
import type { WorkflowModel } from '../../shared/workflow/types'
import { ticketTitle } from '../canvas/epic-layout'

/** The Ticket rows the section shows at most; the rest are «N more in Pipeline». */
export const IN_WORK_ROWS = 5

/** The words of the Canvas's label of a Project without Epics (canvas/overlays/FirstEpic.tsx), said here too. */
export const FIRST_EPIC_LABEL = 'Plan your first epic →'

export interface TicketRef {
  epic: string
  num: number
}

/** A Subagent of the Orchestrator's Session bound to a Ticket (src/shared/binding/agents.ts). */
export interface InWorkSubagent {
  agentId: string
  name: string
  ticket: TicketRef
  running: boolean
}

/** A live Session of the Project other than the Orchestrator, with the Ticket it is bound to, if any. */
export interface InWorkSession {
  sessionId: string
  title: string
  /** Its turn goes now (the registry says `busy`). */
  busy: boolean
  ticket: TicketRef | null
}

/** Who works on a Ticket: a Subagent in the Orchestrator's conversation (a Wave), or a Session of its own. */
export type InWorkWorker = { kind: 'subagent'; agentId: string; name: string; running: boolean } | { kind: 'session'; sessionId: string; title: string; busy: boolean }

export interface InWorkTicketRow {
  epic: string
  num: number
  title: string
  step: WorkStep
  /** The id of the Stage it stands on (stageId) and its name on the board. */
  stage: string
  stageTitle: string
  /** When it entered that Stage, ISO; null when not known. */
  enteredAt: string | null
  /** Its PR; the first of a Ticket over several repositories that has one. Null without a PR. */
  pr: number | null
  worker: InWorkWorker | null
}

export interface InWorkGroup {
  epic: string
  done: number
  total: number
  /** A Run of Autopilot drives this Epic now. */
  autopilot: boolean
  rows: InWorkTicketRow[]
}

export interface InWorkView {
  /** The Project has no Epic: «Plan your first epic →». */
  firstEpic: boolean
  groups: InWorkGroup[]
  /** The Ticket rows in work beyond IN_WORK_ROWS. */
  more: number
  /** Sessions without a Ticket whose turn goes now. */
  sessions: InWorkSession[]
}

export interface InWorkInput {
  model: WorkflowModel | undefined
  snapshot: PipelineSnapshot | undefined
  /** The Epic a Run of Autopilot drives now (autopilotEpicAtWork); null when none runs. */
  autopilotEpic: string | null
  subagents: readonly InWorkSubagent[]
  sessions: readonly InWorkSession[]
}

const sameTicket = (a: TicketRef | null, b: TicketRef): boolean => a !== null && a.epic === b.epic && a.num === b.num

/**
 * Whether a Ticket of the Pipeline is a row: on a Stage with a step (neither Queued nor Done), not blocked, and not
 * waiting for the owner — that is Needs you's (the one rule, whoWaits).
 */
export function isInWork(ticket: Pick<PipelineTicket, 'kind' | 'blocked' | 'waits'>): boolean {
  if (stepOf(ticket.kind) === null || ticket.blocked !== null) return false
  return whoWaits({ kind: ticket.kind, blocked: false, waits: ticket.waits }) !== 'owner'
}

/** A time as a number; null when it does not read. */
function timeOf(text: string | null | undefined): number | null {
  if (text == null || text === '') return null
  const value = Date.parse(text)
  return Number.isNaN(value) ? null : value
}

/**
 * Who works on a Ticket: a live Session bound to it — work in its own Session — else the Subagent of the
 * Orchestrator bound to it, the running one first, the newest of them (Q37: a Ticket of a Wave has no Session).
 */
function workerOf(ticket: TicketRef, input: Pick<InWorkInput, 'subagents' | 'sessions'>): InWorkWorker | null {
  const session = input.sessions.find((each) => sameTicket(each.ticket, ticket))
  if (session !== undefined) return { kind: 'session', sessionId: session.sessionId, title: session.title, busy: session.busy }
  const bound = input.subagents.filter((each) => sameTicket(each.ticket, ticket))
  const subagent = bound.filter((each) => each.running).at(-1) ?? bound.at(-1)
  return subagent === undefined ? null : { kind: 'subagent', agentId: subagent.agentId, name: subagent.name, running: subagent.running }
}

/** Every Ticket row of the Project, the newest first; none while the workflow or the Pipeline is not read. */
export function inWorkRows(input: InWorkInput): InWorkTicketRow[] {
  const { model, snapshot } = input
  if (model === undefined) return []
  const byKey = new Map(model.tickets.map((ticket) => [`${ticket.epic}/${ticket.num}`, ticket]))
  const columns = new Map(snapshot?.pipeline.map((column) => [column.id, column.title]))
  // Newest first: by the time the Ticket was taken (its `Status:` line), else by the time it entered its Stage.
  return (snapshot?.tickets ?? [])
    .filter(isInWork)
    .map((ticket) => {
      const known = byKey.get(`${ticket.epic}/${ticket.num}`)
      const pr = known?.pr ?? ticket.prs?.find((each) => each.number !== null)?.number ?? null
      const row: InWorkTicketRow = {
        epic: ticket.epic,
        num: ticket.num,
        title: known === undefined ? `${ticket.epic} ${String(ticket.num).padStart(2, '0')}` : ticketTitle(known),
        step: stepOf(ticket.kind)!,
        stage: ticket.stage,
        stageTitle: columns.get(ticket.stage) ?? ticket.stage,
        enteredAt: ticket.enteredAt,
        pr,
        worker: workerOf(ticket, input),
      }
      return { row, at: timeOf(known?.statusAt) ?? timeOf(ticket.statusAt) ?? timeOf(ticket.enteredAt) }
    })
    // Without a time: last, in the Pipeline's order (the sort is stable).
    .sort((a, b) => (a.at === b.at ? 0 : a.at === null ? 1 : b.at === null ? -1 : b.at - a.at))
    .map(({ row }) => row)
}

/** The section's view of a Project; null while its workflow is not read. */
export function inWorkOf(input: InWorkInput): InWorkView | null {
  const { model } = input
  if (model === undefined) return null
  const sessions = input.sessions.filter((each) => each.ticket === null && each.busy)
  // The rule of the Canvas's label (canvas/overlays/FirstEpic.tsx, noEpicsYet): read without an error, no Epic.
  if (model.error === null && model.epics.length === 0) return { firstEpic: true, groups: [], more: 0, sessions }
  const rows = inWorkRows(input)
  const shown = rows.slice(0, IN_WORK_ROWS)

  const groups: InWorkGroup[] = []
  for (const row of shown) {
    let group = groups.find((each) => each.epic === row.epic)
    if (group === undefined) {
      const tickets = model.tickets.filter((ticket) => ticket.epic === row.epic)
      group = { epic: row.epic, done: tickets.filter((ticket) => ticket.state === 'done').length, total: tickets.length, autopilot: input.autopilotEpic === row.epic, rows: [] }
      groups.push(group)
    }
    group.rows.push(row)
  }
  return { firstEpic: false, groups, more: rows.length - shown.length, sessions }
}

/** Whether the section has anything to show. */
export const showsAnything = (view: InWorkView | null): view is InWorkView => view !== null && (view.firstEpic || view.groups.length > 0 || view.sessions.length > 0)

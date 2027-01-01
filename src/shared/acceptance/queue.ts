// The Acceptance queue (worfy-acceptance ticket 01; spec, "One rule of waiting for the owner" and "Groups"): which
// checks wait for the owner in the workflow models of every Project of the Machine, and in which group each is shown.
// Pure functions: no Node, no DOM. main runs them over the workflow hub's models (src/main/acceptance/service.ts).
//
// - A manual item waits for the owner while it has no `[x]` and is not verified (EvidenceItem, types.ts).
// - A Ticket waits for the owner by itself when it is blocked and the one rule of who a Ticket waits for
//   (src/shared/asks/who-waits.ts, ADR-0119) answers `owner`: `blocked` with `Waits: owner`. A Ticket with no
//   status, which Autopilot also leaves to the owner, is not an acceptance here.
// - "Merged" is read from the model alone, with no gh or git: the model is read from the Project's main branch
//   (ADR-0107), so a Ticket `done` there, and not done only in its worktree branch, has its change merged. A Ticket
//   done without a PR (Silent mode, `local-green`) reads the same.
import { whoWaits } from '../asks/who-waits'
import type { AcceptanceGroup, AcceptanceGroupName, AcceptanceRecipe, AcceptanceRow, AcceptanceSent, AcceptanceStable, AcceptanceTicket } from '../ipc/acceptance'
import { ACCEPTANCE_GROUPS } from '../ipc/acceptance'
import type { EvidenceItem, Ticket, WorkflowModel } from '../workflow/types'
import { doneOnlyInBranch, inWork } from '../workflow/waves'

/** Items of Tickets closed more than this many days ago go to Older (spec Q1). */
export const OLDER_AFTER_DAYS = 14

const DAY_MS = 24 * 60 * 60 * 1000

/** One Project of the Machine with its workflow model, in the order of the Project list. */
export interface QueueProject {
  projectId: string
  name: string
  model: Pick<WorkflowModel, 'tickets'>
}

export interface QueueOptions {
  /** Now, in ms since the epoch: the Older threshold is measured from it. */
  now: number
  /**
   * The Stable copy line of a Ticket whose items are in Ready to check or Update first (src/main/acceptance/stable-line.ts),
   * and in any group of one with a recipe of a screen of worfy; asked once per Ticket. `out` puts its items in Update first and
   * holds the screen back until the Update; any other line, or null (not known yet), leaves them in Ready to check. The rows of
   * the other groups carry no line.
   */
  stable?: (projectId: string, ticket: Ticket) => AcceptanceStable | null
  /** The decision sent for an item and not recorded yet (src/main/acceptance/sent-store.ts); none by default. */
  sent?: (projectId: string, ticket: Ticket, item: EvidenceItem) => AcceptanceSent | null
  /**
   * What the Check recipe of an item says (src/main/acceptance/recipes.ts), asked only for an item with one that can be looked
   * at now, did not fail and has no decision on its way; undefined while it is read.
   */
  recipe?: (projectId: string, ticket: Ticket, item: EvidenceItem) => AcceptanceRecipe | undefined
}

/** A manual item without `[x]` that is not verified: a check that waits for the owner. A failed one waits too. */
export const itemWaitsForOwner = (item: Pick<EvidenceItem, 'manual' | 'checked' | 'state'>): boolean => item.manual && !item.checked && item.state !== 'verified'

/** The Status time of a Ticket in ms (`2026-10-17T09:41Z`, or a date alone for a migrated one); null when it does not read. */
function statusTime(at: string | null | undefined): number | null {
  if (!at) return null
  const time = Date.parse(at)
  return Number.isNaN(time) ? null : time
}

/**
 * A blocked Ticket that waits for the owner by itself: `blocked` with `Waits: owner` (whoWaits). Unlike Autopilot's
 * Epic queue (`ownersOwn`), a Ticket with no status is not one: the spec's Waits for you and an acceptance Ticket are
 * only blocked ones.
 */
export const blockedOnOwner = (ticket: Ticket): boolean => ticket.state === 'blocked' && whoWaits({ blocked: true, waits: ticket.waits }) === 'owner'

/**
 * Whether a Ticket waits for the owner's answer to its `Question:`. Neither a Pass on its checks nor "Accept by use" answers
 * it (by-use.ts; the skill owner-check leaves such a Ticket open).
 */
export const asksQuestion = (ticket: Ticket): boolean => blockedOnOwner(ticket) && (ticket.question ?? '').trim() !== ''

/**
 * A Ticket of the group Waits for you: blocked on the owner, with a `Question:` or with no manual item that waits. One
 * with both has its row here and its items in the groups of checks (worfy-polish ticket 565). An `Action:` or a bare
 * `Blocked reason:` beside such an item is most often the check itself ("Open Acceptance and pass item 2"), so it gives no
 * row of its own. The Asks of the Project panel take the same Tickets (src/shared/asks/asks.ts).
 */
export const waitsForYou = (ticket: Ticket): boolean => asksQuestion(ticket) || (blockedOnOwner(ticket) && !(ticket.evidence ?? []).some(itemWaitsForOwner))

/** A Ticket done in the checkout: its change is merged. */
const merged = (ticket: Ticket): boolean => ticket.state === 'done' && !doneOnlyInBranch(ticket)

/**
 * Why what a Ticket made cannot be looked at now (worfy-guided-acceptance ticket 03); null when it can: it is merged, or it
 * waits for the owner, or it is an acceptance Ticket nobody has blocked on the owner: open, not claimed, every blocker done and
 * nothing left in it but the owner's own checks. The groups do not ask this: such an item stays in In work there. `tickets`:
 * the Project's.
 */
export function whyNotChecked(ticket: Ticket, tickets: readonly Ticket[]): string | null {
  if (merged(ticket) || blockedOnOwner(ticket)) return null
  const name = `Ticket ${String(ticket.num).padStart(2, '0')}`
  if (inWork(ticket)) return `${name} is in work`
  if (ticket.state !== 'open') return `${name} is not done yet`
  if (!ticket.blockedParsed || !ticket.blockedNums.every((num) => tickets.some((each) => each.epic === ticket.epic && each.num === num && merged(each)))) return `${name} waits for other Tickets`
  return (ticket.evidence ?? []).every((item) => item.manual || item.checked) ? null : `${name} has an item of the agents that is not ticked yet`
}
export const canBeChecked = (ticket: Ticket, tickets: readonly Ticket[]): boolean => whyNotChecked(ticket, tickets) === null

/** The group of an item that waits; `stable` gives its Ticket's Stable copy line, asked only for the last choice. */
function groupOf(ticket: Ticket, item: EvidenceItem, now: number, stable: () => AcceptanceStable | null): AcceptanceGroupName {
  if (item.state === 'failed') return 'failed'
  if (!merged(ticket) && !blockedOnOwner(ticket)) return 'work'
  if (merged(ticket)) {
    const closed = statusTime(ticket.statusAt)
    if (closed !== null && now - closed > OLDER_AFTER_DAYS * DAY_MS) return 'older'
  }
  return stable()?.state === 'out' ? 'update' : 'ready'
}

const ticketOf = (project: QueueProject, ticket: Ticket): AcceptanceTicket => ({
  projectId: project.projectId,
  projectName: project.name,
  epic: ticket.epic,
  num: ticket.num,
  title: ticket.title,
  state: ticket.state,
  pr: ticket.pr ?? null,
  blockedReason: ticket.blockedReason ?? null,
})

/**
 * The queue of `projects`: every group of ACCEPTANCE_GROUPS in that order, an empty one too. Inside a group the rows
 * go by Project (in the order given), Epic, Ticket number and item number; a Ticket of Waits for you is one row, beside
 * the rows of its items when it has both.
 */
export function acceptanceQueue(projects: readonly QueueProject[], options: QueueOptions): AcceptanceGroup[] {
  const rows = new Map<AcceptanceGroupName, { order: [number, string, number, number]; row: AcceptanceRow }[]>(ACCEPTANCE_GROUPS.map((group) => [group, []]))
  projects.forEach((project, at) => {
    const recipeOf = (ticket: Ticket, item: EvidenceItem, ask: NonNullable<QueueOptions['recipe']>): AcceptanceRecipe | undefined => {
      const why = whyNotChecked(ticket, project.model.tickets)
      if (why !== null) return { state: 'later', why }
      return item.check === undefined ? undefined : ask(project.projectId, ticket, item)
    }
    for (const ticket of project.model.tickets) {
      const items = ticket.evidence ?? []
      const waiting = items.filter(itemWaitsForOwner)
      if (waitsForYou(ticket)) {
        const row: AcceptanceRow = { kind: 'ticket', ticket: ticketOf(project, ticket), ...(asksQuestion(ticket) ? { question: ticket.question! } : {}) }
        rows.get('waits')!.push({ order: [at, ticket.epic, ticket.num, 0], row })
      }
      if (waiting.length === 0) continue
      const prepared = items.filter((item) => !item.manual)
      let line: AcceptanceStable | null | undefined
      const stable = (): AcceptanceStable | null => (line === undefined ? (line = options.stable?.(project.projectId, ticket) ?? null) : line)
      for (const item of waiting) {
        const group = groupOf(ticket, item, options.now, stable)
        const sent = options.sent?.(project.projectId, ticket, item) ?? null
        const said = group !== 'failed' && sent?.state !== 'sent' && options.recipe !== undefined ? recipeOf(ticket, item, options.recipe) : undefined
        // A screen of worfy opens in the build that runs, and this one is from before the change. The group does not say it: an
        // item done long ago, or of a Ticket that waits for the owner, stands in one that asks for no build.
        const recipe: AcceptanceRecipe | undefined = said?.state === 'ready' && said.place === 'app' && stable()?.state === 'out' ? { state: 'later', why: 'your Stable copy does not have the change yet: update worfy first' } : said
        const row: AcceptanceRow = {
          kind: 'item',
          ticket: ticketOf(project, ticket),
          item,
          prepared,
          sent,
          stable: group === 'ready' || group === 'update' ? stable() : null,
          ...(recipe === undefined ? {} : { recipe }),
        }
        rows.get(group)!.push({ order: [at, ticket.epic, ticket.num, item.index], row })
      }
    }
  })
  const byOrder = (a: { order: [number, string, number, number] }, b: { order: [number, string, number, number] }): number =>
    a.order[0] - b.order[0] || (a.order[1] < b.order[1] ? -1 : a.order[1] > b.order[1] ? 1 : 0) || a.order[2] - b.order[2] || a.order[3] - b.order[3]
  return ACCEPTANCE_GROUPS.map((group) => ({ group, rows: rows.get(group)!.sort(byOrder).map(({ row }) => row) }))
}

// The text an action sends (ticket 23): a Project's action template (src/shared/projects/action-templates.ts,
// ticket 04) with its placeholders filled in, and whether the action can run now. Pure, so the
// renderer shows the same verdict on the button that main checks again before it starts anything.
//
// worfy does not know what the skill does with the text (ADR 0002): it only fills in
//
//   {epic}    the Epic's folder name under .scratch/
//   {NN}      the Ticket's number, two digits at least (07)
//   {wave}    the number of the ready Wave in the Epic's plan (readyWaveNumber below); kept for
//             owners' own templates, the default no longer has it (ADR-0033)
//   {slug}    the slug of the Ticket's file name
//   {branch}  the branch checked out in the Project's root
//   {tickets} the Tickets of the ready Wave, two digits at least, by number: `11, 23, 25, 27`
//   {repo}    the repository of the pull request of "Draft replies", `owner/name` (worfy-pr-inbox ticket 04)
//   {pr}      the number of that pull request (of "Fix checks", "Resolve conflicts" and "Address comments" too)
//   {sha}     the head commit of the pull request of those three as worfy read it, 40 hex characters and nothing
//             else (worfy-pr-follow ticket 01): the text goes to a Session in bypassPermissions, as {repo} does;
//             in "Record owner check", the commit of the copy the owner checked, 7 to 40 hex characters, or `-`
//   {item}, {verdict}, {platform}, {copy}
//             the manual item, the owner's verdict and where it was checked, of "Record owner check"
//             (worfy-acceptance ticket 03); the owner's words are no placeholder (ownerCheckState)
//
// A placeholder the action has no value for (`{NN}` in "Run wave") fails the render rather than
// turning into an empty string: the agent would get a command with a hole in it.
import {
  ACTION_LABELS,
  AUTOPILOT_TEMPLATE_HINT,
  isActionConfigured,
  namesWaveTickets,
  OWNER_CHECK_SHA,
  PLACEHOLDERS,
  PLUGIN_HARNESS_TEMPLATES,
  unknownPlaceholders,
  type Action,
  type OwnerCheckCopy,
  type OwnerCheckPlatform,
  type OwnerCheckVerdict,
  type Placeholder,
  type PrFollowAction,
} from '../projects/action-templates'
import { prFollowBlock, type PrFollowRow } from './pr-follow'
import type { Ticket } from '../workflow/types'
import { doneOnlyInBranch, donePending, inWork, isDone, readyWave, unparsedText, waveNumbers, type SkippedTicket } from '../workflow/waves'

/** The values one action has; a placeholder without one cannot be rendered. */
export type TemplateValues = Partial<Record<Placeholder, string>>

export type RenderResult = { ok: true; text: string } | { ok: false; error: string }

const KNOWN = new Set<string>(PLACEHOLDERS)

/** A commit hash as `{sha}` takes it: 40 hex characters, no space, no line break, nothing around them. */
const SHA = /^[0-9a-fA-F]{40}$/

/** Fills every `{name}` of the template; any unknown name or name without a value fails the render. */
export function renderTemplate(template: string, values: TemplateValues, action?: Action): RenderResult {
  const unknown = unknownPlaceholders(template)
  if (unknown.length > 0) return { ok: false, error: `Unknown placeholder ${unknown.map((name) => `{${name}}`).join(', ')}` }
  const missing = [...template.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1]!).filter((name, index, all) => KNOWN.has(name) && values[name as Placeholder] === undefined && all.indexOf(name) === index)
  if (missing.length > 0) {
    const where = action === undefined ? '' : ` in ${ACTION_LABELS[action]}`
    return { ok: false, error: `${missing.map((name) => `{${name}}`).join(', ')} has no value${where}` }
  }
  if (values.sha !== undefined && action === 'ownerCheck') {
    if (!OWNER_CHECK_SHA.test(values.sha)) return { ok: false, error: '{sha} is not a commit hash of 7 to 40 hex characters or -' }
  } else if (values.sha !== undefined && !SHA.test(values.sha)) return { ok: false, error: '{sha} is not a commit hash of 40 hex characters' }
  return { ok: true, text: template.replace(/\{([^{}]*)\}/g, (_match, name: string) => values[name as Placeholder]!) }
}

/** `7` → `07`; numbers of three digits stay as they are. */
export const ticketNumber = (num: number): string => String(num).padStart(2, '0')

/** What "Ship ticket" fills in: everything but {wave}. A null branch (git cannot say) leaves {branch} without a value. */
export function ticketValues(ticket: Pick<Ticket, 'epic' | 'num' | 'slug'>, branch: string | null): TemplateValues {
  return { epic: ticket.epic, NN: ticketNumber(ticket.num), slug: ticket.slug, ...(branch === null ? {} : { branch }) }
}

/** `{tickets}`: the numbers in order, two digits at least, joined by `, ` — `11, 23, 25, 27`. */
export const waveTickets = (nums: readonly number[]): string =>
  [...nums]
    .sort((a, b) => a - b)
    .map(ticketNumber)
    .join(', ')

/**
 * What "Run wave" fills in: the Epic, its ready Wave's number in the plan, the branch and the
 * Wave's Tickets; no single Ticket. No Tickets (or none given) leaves {tickets} without a value.
 */
export function waveValues(epic: string, wave: number | null, branch: string | null, tickets: readonly number[] = []): TemplateValues {
  return { epic, ...(wave === null ? {} : { wave: String(wave) }), ...(branch === null ? {} : { branch }), ...(tickets.length === 0 ? {} : { tickets: waveTickets(tickets) }) }
}

type WaveTicket = Parameters<typeof readyWave>[0][number]

/**
 * The number of the Epic's ready Wave as the Epic's plan counts it — the waves table of its
 * spec.md, where every Ticket is still open (waves.ts, waveNumbers) — so that `/epic-wave` with wave 3
 * names the same Wave as the table. When the ready Tickets fall into several Waves of the plan,
 * the earliest one. Null when nothing is ready.
 */
export function readyWaveNumber(tickets: readonly WaveTicket[], epic: string): number | null {
  return planWaveNumber(
    tickets,
    epic,
    readyWave(tickets, epic).ready.map((entry) => entry.num),
  )
}

/** The lowest Wave number of the Epic's plan among `nums`; null when none has one. */
function planWaveNumber(tickets: readonly WaveTicket[], epic: string, nums: readonly number[]): number | null {
  if (nums.length === 0) return null
  // A done Ticket without a "Blocked by" line was taken without one: in the plan it has no blockers,
  // or it and every Ticket after it would lose their number (worfy-polish ticket 169).
  const plan = waveNumbers(
    tickets
      .filter((ticket) => ticket.epic === epic)
      .map((ticket) => ({
        ...ticket,
        state: 'open' as const,
        // Nor is one merged with its done mark in the docs queue: it would close its dependants a Wave early.
        donePending: null,
        ...(ticket.state === 'done' && ticket.blockedRaw === null && !ticket.blockedParsed ? { blockedParsed: true, blockedNums: [] } : {}),
      })),
    epic,
  )
  const numbers = nums.map((num) => plan.get(num)).filter((wave): wave is number => wave !== undefined)
  return numbers.length === 0 ? null : Math.min(...numbers)
}

/**
 * The Tickets of `resumable` — the Wave a Stop of Autopilot interrupted (worfy-week ticket 17) —
 * that are still in work in `epic` (waves.ts, inWork: claimed, or open with a worktree branch that
 * could not be read), by number. A later run takes them into its first Wave: the implementers the
 * Stop killed left them claimed, so the ready Wave never would.
 */
export function resumedTickets(tickets: readonly WaveTicket[], epic: string, resumable: readonly number[]): number[] {
  return [...new Set(resumable)].filter((num) => tickets.some((ticket) => ticket.epic === epic && ticket.num === num && inWork(ticket))).sort((a, b) => a - b)
}

/** Whether an action can run now: the text it would send, or why not, in words for the button. */
export type ActionState = { enabled: true; text: string } | { enabled: false; reason: string }

/** The hint on an action whose template is empty. */
export const emptyTemplateHint = (action: Action): string => `Set the ${ACTION_LABELS[action]} template in Project settings`

const STATE_REASONS: Readonly<Record<Exclude<Ticket['state'], 'open'>, string>> = {
  work: 'Ticket is claimed',
  done: 'Ticket is done',
  blocked: 'Ticket is blocked',
  none: 'Ticket has no status',
}

type ShipTicket = Pick<Ticket, 'epic' | 'num' | 'slug' | 'state' | 'blockedNums' | 'blockedParsed' | 'blockedRaw'> & Partial<Pick<Ticket, 'donePending'>>

/** A Ticket as a blocker of "Ship ticket". Absent or null `fromBranch`: the status comes from the checkout. */
type BlockerTicket = Pick<Ticket, 'epic' | 'num' | 'state'> & Partial<Pick<Ticket, 'fromBranch' | 'donePending'>>

/** The reason on "Ship ticket" while a Session it launched for the Ticket is still live. */
export const launchedHint = (num: number): string => `Ship ticket already started a Session for ${ticketNumber(num)}; close that Session to start another`

/**
 * "Ship ticket": the Ticket is open, no Session launched for it is still live (`launched`, kept by
 * main: the Ticket stays open until the launched agent runs `ticket claim`), every Ticket that
 * blocks it is done in the checkout, and the Project's template is set and renders. `tickets` are
 * the Project's Tickets (other Epics are ignored). A blocker done only in its unmerged worktree
 * branch (`fromBranch`, ADR-0033) is still open, as for the Wave: the new Session starts from the
 * main branch, which does not have the blocker's code yet. Without `fromBranch` a Ticket's status
 * comes from the checkout. A Ticket whose PR is merged and whose `ticket done` waits in the docs queue of `land`
 * (`donePending`) is not shipped again, and as a blocker it is closed, as for the Wave (waves.ts, isDone).
 */
export function shipTicketState(input: { ticket: ShipTicket; tickets: readonly BlockerTicket[]; template: string; branch: string | null; launched?: boolean }): ActionState {
  const { ticket, tickets, template, branch, launched = false } = input
  if (donePending(ticket)) return { enabled: false, reason: `Ticket is merged (done pending #${ticket.donePending})` }
  if (ticket.state !== 'open') return { enabled: false, reason: STATE_REASONS[ticket.state] }
  if (launched) return { enabled: false, reason: launchedHint(ticket.num) }
  if (!ticket.blockedParsed) return { enabled: false, reason: unparsedText(ticket.blockedRaw) }
  const open = ticket.blockedNums.flatMap((num) => {
    const blocker = tickets.find((each) => each.epic === ticket.epic && each.num === num)
    if (blocker && isDone(blocker)) return []
    if (blocker && doneOnlyInBranch(blocker)) return [`${ticketNumber(num)} (done in branch ${blocker.fromBranch}, not merged)`]
    return [ticketNumber(num)]
  })
  if (open.length > 0) return { enabled: false, reason: `blocked by ${open.join(', ')}` }
  if (!isActionConfigured(template)) return { enabled: false, reason: emptyTemplateHint('shipTicket') }
  const rendered = renderTemplate(template, ticketValues(ticket, branch), 'shipTicket')
  return rendered.ok ? { enabled: true, text: rendered.text } : { enabled: false, reason: rendered.error }
}

/**
 * "Draft replies" (worfy-pr-inbox ticket 04): the Project's template with {repo} and {pr} of one pull request, trimmed;
 * refused when the template is empty (the old Harness has no skill for it) or names a placeholder without a value.
 */
export function prReplyState(input: { template: string; repo: string; pr: number }): ActionState {
  const { template, repo, pr } = input
  if (!isActionConfigured(template)) return { enabled: false, reason: emptyTemplateHint('prReply') }
  const rendered = renderTemplate(template, { repo, pr: String(pr) }, 'prReply')
  return rendered.ok ? { enabled: true, text: rendered.text.trim() } : { enabled: false, reason: rendered.error }
}

/** The owner's decision on one manual item, as "Record owner check" sends it (worfy-acceptance ticket 03). */
export interface OwnerCheckDecision {
  epic: string
  num: number
  /** The item's number in the Ticket's done section, from 1. */
  item: number
  verdict: OwnerCheckVerdict
  platform: OwnerCheckPlatform
  copy: OwnerCheckCopy
  /** The commit of the copy checked, or `-` when it is not known. */
  sha: string
  /** The owner's comment, as typed; may be empty. */
  words: string
  /** itemTextHash of the item's text as the owner saw it (src/main/acceptance/sent-store.ts); absent: the command names none. */
  itemHash?: string
}

/**
 * The paragraph of the owner's words after the command: `Owner's words:`, then each line of theirs as a quote (`> …`,
 * a blank line `>`). No line of the words starts a line of the text, so none reads as a command of its own; blank lines
 * around the words are dropped. No words: the heading alone.
 */
export function ownerWordsParagraph(words: string): string {
  if (words.trim() === '') return "Owner's words:"
  const lines = words.replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, '').split('\n')
  return ["Owner's words:", ...lines.map((line) => (line.trim() === '' ? '>' : `> ${line}`))].join('\n')
}

/**
 * Why "Record owner check" is refused while Autopilot runs in the Project (spec Q6 (a)): main's refusal
 * (src/main/actions/launch.ts) and the reason the Acceptance view gives its inactive Pass and Fail.
 */
export const OWNER_CHECK_AUTOPILOT_HINT = 'Autopilot is running in this Project: stop it to record an owner check'

/**
 * "Record owner check" (worfy-acceptance ticket 03): the Project's template with the decision's values
 * (`/worfy:owner-check {epic} {NN} {item} {verdict} {platform} {copy} {sha}` by default), trimmed, then a blank line and
 * the owner's words (ownerWordsParagraph). The words are no placeholder, so a template never puts them inside the
 * command. Refused, with the reason, when the template is empty (the old Harness has no owner-check skill) or does not
 * render, a `{sha}` that is neither a commit hash nor `-` among them.
 *
 * The default command ends with `itemHash`, the skill's optional last word: the message may wait in the queue while the
 * Ticket file changes, and the skill refuses a number whose item has another text by then (worfy-polish ticket 457). Not
 * a placeholder: a worfy of an earlier build on a Linked machine refuses settings with a placeholder it does not know.
 * A template of the owner's own goes as it is, since only the skill owner-check knows the word.
 */
export function ownerCheckState(input: { template: string; decision: OwnerCheckDecision }): ActionState {
  const { template, decision } = input
  if (!isActionConfigured(template)) return { enabled: false, reason: emptyTemplateHint('ownerCheck') }
  const values: TemplateValues = {
    epic: decision.epic,
    NN: ticketNumber(decision.num),
    item: String(decision.item),
    verdict: decision.verdict,
    platform: decision.platform,
    copy: decision.copy,
    sha: decision.sha,
  }
  const rendered = renderTemplate(template, values, 'ownerCheck')
  if (!rendered.ok) return { enabled: false, reason: rendered.error }
  const hash = decision.itemHash !== undefined && template.trim() === PLUGIN_HARNESS_TEMPLATES.ownerCheck ? ` ${decision.itemHash}` : ''
  return { enabled: true, text: `${rendered.text.trim()}${hash}\n\n${ownerWordsParagraph(decision.words)}` }
}

/** How a message with a list of checks begins (ownerCheckListText, ownerChecksText). */
const OWNER_CHECK_LIST = '/worfy:owner-check list'

/** Whether a message is a list of checks: only a Harness with the skill's list form understands it. */
export const isOwnerCheckList = (text: string): boolean => text.startsWith(`${OWNER_CHECK_LIST} `)

/**
 * Many checks in one message (worfy-polish ticket 602): the skill's list form with the file that holds them
 * (src/main/acceptance/list-file.ts), which checks they are, by number alone, and the owner's words as in the form with
 * one. The texts of the items stand in the file only. Null for a template of the owner's own: only the skill
 * owner-check knows the list.
 */
export function ownerCheckListText(input: { template: string; file: string; items: readonly Pick<OwnerCheckDecision, 'epic' | 'num' | 'item'>[]; words: string }): string | null {
  const { template, file, items, words } = input
  if (template.trim() !== PLUGIN_HARNESS_TEMPLATES.ownerCheck) return null
  const named = items.map(({ epic, num, item }) => `${epic} ${ticketNumber(num)} item ${item}`).join(', ')
  return `${OWNER_CHECK_LIST} ${file}\n\nThe list has ${items.length} checks: ${named}.\n\n${ownerWordsParagraph(words)}`
}

/** Where the owner looked when they gave the decision (worfy-guided-acceptance ticket 04): a Fail puts it into its rework Ticket. */
export interface OwnerCheckPlace {
  place?: string | undefined
  /** The path of the item's Check recipe, as its `check:` line has it. */
  recipe?: string | undefined
  /** The step of the recipe, from 1. */
  step?: number | undefined
  /** The commit of the build the place was opened in. */
  build?: string | undefined
  /** The name of the picture's file, without its folder: a Ticket never names worfy's data folder. */
  picture?: string | undefined
}

/** A decision of a message with several: its words as the agent may read them, and the hash of the item's text. */
export type ListedOwnerCheck = OwnerCheckDecision & {
  itemHash: string
  state?: OwnerCheckPlace | undefined
  /** Where the picture of `state` lies: for the agent alone, so never in the JSON the Ticket is written from. */
  pictureFile?: string | undefined
}

/** A message with several decisions is split past this many characters. */
export const OWNER_CHECKS_TEXT_MAX = 40_000

/**
 * Several decisions in one message (worfy-guided-acceptance ticket 04): `/worfy:owner-check list <how many>`, then one line of
 * JSON in a code block, which the skill records with harness/skills/owner-check/record-list.cjs. Each decision has its own
 * verdict and words: they stay inside a JSON string, and the fence is longer than any run of backticks in it, so no word
 * ends the block or starts a line. `date` is the day of the click: the same message sent again asks for the same lines.
 * Below the block stands the file of each picture (ticket 06).
 */
function ownerChecksText(date: string, decisions: readonly ListedOwnerCheck[]): { text: string; json: string } {
  const json = JSON.stringify({
    version: 1,
    date,
    count: decisions.length,
    decisions: decisions.map(({ epic, num, item, verdict, platform, copy, sha, itemHash, words, state }) => ({ epic, num, item, verdict, platform, copy, sha, hash: itemHash, words, ...(state === undefined ? {} : { state }) })),
  })
  const fence = '`'.repeat(Math.max(3, ...[...json.matchAll(/`+/g)].map(([run]) => run.length + 1)))
  const pictures = decisions.flatMap(({ epic, num, item, pictureFile }) => (pictureFile === undefined ? [] : [`\nThe picture of ${epic} ${ticketNumber(num)} item ${item}: ${pictureFile}`]))
  return { text: [`${OWNER_CHECK_LIST} ${decisions.length}\n\n${fence}json\n${json}\n${fence}`, ...pictures].join('\n'), json }
}

/**
 * The messages for `decisions`, in their order: one, or more when it would be longer than OWNER_CHECKS_TEXT_MAX. `json`: the
 * line of the block. Null for a template of the owner's own, as ownerCheckListText.
 */
export function ownerChecksMessages<T extends ListedOwnerCheck>(input: { template: string; date: string; decisions: readonly T[] }): { text: string; json: string; decisions: T[] }[] | null {
  if (input.template.trim() !== PLUGIN_HARNESS_TEMPLATES.ownerCheck) return null
  const messages: { text: string; json: string; decisions: T[] }[] = []
  for (const decision of input.decisions) {
    const last = messages.at(-1)
    const joined = last === undefined ? null : { ...ownerChecksText(input.date, [...last.decisions, decision]), decisions: [...last.decisions, decision] }
    if (joined !== null && joined.text.length <= OWNER_CHECKS_TEXT_MAX) messages[messages.length - 1] = joined
    else messages.push({ ...ownerChecksText(input.date, [decision]), decisions: [decision] })
  }
  return messages
}

/**
 * "Fix checks", "Resolve conflicts" or "Address comments" on one pull request (worfy-pr-follow ticket 01): the
 * Project's template with {repo}, {pr} and {sha} — the head of `row` — trimmed. Refused, with the reason, when the
 * PR may not be followed or the action's reason is gone (prFollowBlock: `row` undefined is a PR that is closed or
 * no longer in the PR inbox), when the template is empty, or when it does not render (a head that is not a commit
 * hash among them). `viewer`: the login the PR inbox reads as.
 */
export function prFollowState(input: { action: PrFollowAction; template: string; repo: string; pr: number; row: PrFollowRow | undefined; viewer: string | null }): ActionState {
  const { action, template, repo, pr, row, viewer } = input
  const blocked = prFollowBlock(action, { repo, pr }, row, viewer)
  if (blocked !== null) return { enabled: false, reason: blocked }
  if (!isActionConfigured(template)) return { enabled: false, reason: emptyTemplateHint(action) }
  const sha = row?.headRefOid ?? undefined
  const rendered = renderTemplate(template, { repo, pr: String(pr), ...(sha === undefined ? {} : { sha }) }, action)
  return rendered.ok ? { enabled: true, text: rendered.text.trim() } : { enabled: false, reason: rendered.error }
}

/**
 * "Run wave" when it can run: the text, and from the same read the Tickets it names and the
 * Tickets left out because they are not open (ADR-0033), so a run's journal says exactly what went.
 */
export type WaveState = { enabled: true; text: string; tickets: number[]; skipped: SkippedTicket[] } | { enabled: false; reason: string }

/**
 * "Run wave": the Epic's ready Wave is not empty, and the Project's template is set and renders.
 * For Autopilot (`autopilot`) the template must also name the Wave's Tickets ({tickets}): a run
 * has no person to read a Wave number against the plan. By hand any template runs. `resumable`
 * (Autopilot after a Stop, worfy-week ticket 17): the interrupted Wave's Tickets; those still in
 * work join the ready ones. `named` (Autopilot over named Tickets, worfy-flight-recorder ticket 21):
 * the Wave takes only those, the interrupted ones included; {wave} still counts in the whole plan.
 */
export function runWaveState(input: {
  epic: string
  tickets: readonly WaveTicket[]
  template: string
  branch: string | null
  autopilot?: boolean
  resumable?: readonly number[]
  named?: readonly number[]
}): WaveState {
  const { epic, tickets, template, branch, autopilot = false, resumable = [], named } = input
  const { ready, skipped } = readyWave(tickets, epic, named)
  const resumed = resumedTickets(tickets, epic, named === undefined ? resumable : resumable.filter((num) => named.includes(num)))
  const nums = [...new Set([...resumed, ...ready.map((entry) => entry.num)])].sort((a, b) => a - b)
  if (nums.length === 0) return { enabled: false, reason: 'No ready wave' }
  if (!isActionConfigured(template)) return { enabled: false, reason: emptyTemplateHint('runWave') }
  if (autopilot && !namesWaveTickets(template)) return { enabled: false, reason: AUTOPILOT_TEMPLATE_HINT }
  const rendered = renderTemplate(template, waveValues(epic, planWaveNumber(tickets, epic, nums), branch, nums), 'runWave')
  return rendered.ok ? { enabled: true, text: rendered.text, tickets: nums, skipped } : { enabled: false, reason: rendered.error }
}

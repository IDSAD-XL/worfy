// Notifications of macOS and Windows (ticket 21; worfy-windows ticket 11). On Windows they show
// only for the AppUserModelId src/main/index.ts sets before the first window (app-id.ts): the
// installed app's Start menu shortcut carries it, and a dev run needs electron.exe pinned to the
// Start menu. A notification goes out when a Session finished its turn or waits for a permission
// answer, and no worfy window has focus:
//
// - a Session worfy runs: its `result` (not one the user interrupted), each `permission_request`
//   and each `question_request` ("Asks: <its first question>", worfy-ui ticket 17), seen through
//   SessionRegistry.observe. A request the approval policy of an Autopilot run parked for the owner
//   (worfy-auto-approve ticket 07, Q5) says "Parked: <tool> in <Project>" and never its command: the
//   note reaches Linked machines and the lock screen. A Codex request that is not to run its command says what it asks
//   for in place of the tool (src/shared/agent/codex-request.ts), parked without the input or the host;
// - a Session from the registry under ~/.claude (a terminal, Claude desktop): its status going
//   from `busy` to `idle`, seen through the registry watchers the windows already run
//   (src/main/ipc/claude-home.ts, liveSessionListeners). The first sight of a Session is not a
//   transition.
//
// A scheduled run (worfy-schedules ticket 06, src/main/schedules/run.ts) tells of its own Session itself: while it drives
// one (isRunSession), that Session's `result` and requests send nothing here, and the run's notes go out by the
// spec's table of failures through notifySchedule — the Schedule's and the Project's name, never the prompt.
//
// One Session sends at most one notification in NOTIFY_INTERVAL_MS. A click on a notification
// raises the window, leaves the note for its renderer to take (notify-pending.ts) and signals the
// renderer to take it now (`notify.open`). On macOS worfy lives on after its last window closed,
// and so do its Sessions: then the click opens a new window, whose renderer takes the note once
// its overlay mounts.
//
// "Has focus" is Electron's answer; on Windows, when Electron says yes, the system is asked whether
// worfy owns the foreground window (src/main/foreground.ts, worfy-windows ticket 113): Electron calls
// a window focused that Windows never let to the front.
//
// Linked machines (worfy-link ticket 13): the Machine of a Project decides what to notify about, as
// above, and hands each note to two places — its own display, and the connected Linked machines it
// shares its Projects with (src/main/link/notes.ts). Its own focus does not hold the note back from
// them. What the note quotes of the agent goes to them masked, as the live events of the Session do, and is shown here as
// it is (textForLinked, src/main/agent/client-events.ts; worfy-polish ticket 272); so does the reason a Ticket's note
// carries (ticket 290). Every Machine shows a note by its own rules (NoteDisplay): the focus of its own worfy
// window, and its own 10 s per Session, counted by Machine and Session. Nothing of that passes
// between Machines, and neither does the OS's Focus mode ("do not disturb"): each Machine shows the
// banner of its own OS, so its own Focus applies to it. worfy has no switch of its own for it. A
// click opens the Session on the Machine where it was made: that Machine's window rises and its
// renderer opens the Session of the other Machine (src/renderer/canvas/overlays/NotificationTarget.tsx);
// the Machine of the Project does nothing.
//
// The gate queue (worfy-windows ticket 17, ADR-0069): a PR with the cross-machine gate's label that
// has waited over an hour by rule 1 (src/main/github/gate-queue.ts) gets one notification per PR and
// last commit, on either machine (GateQueueNotices). Its title is the Project's name. Such a note
// names no Session: a click raises worfy's window and opens nothing (WindowNote). The focus rule is
// the same: while a worfy window has focus the note waits for the next read of the queue.
//
// The PR inbox (worfy-pr-inbox ticket 07, src/main/github/inbox.ts): a new review request to the user and a new
// reply of someone else in a thread of the user's PR give one notification per PR and event (PrInboxNotices), only
// while no worfy window has focus, and only with `prInboxNotify` of the app settings on. Its title is the
// Project's name; its text names the kind of event, `repo#N` and the PR's title, never a word of a comment. A click
// opens the Pull requests view of the Project on that PR. Only this Machine's reader feeds it: Linked machines get
// no PR inbox notes.
//
// A Ticket that comes to wait for the owner (worfy-pipeline tickets 06 and 09,
// src/main/workflow/waits-notify.ts; read from the workflow model, so it runs no gh, git or
// `bin/profile` of its own) gets one note of no Session, a TicketNote: shown by NoteDisplay's rules, counted by Project
// and Ticket. A click opens the Pipeline board of its Project, or the Acceptance view on the Ticket when the window's
// Acceptance queue holds it: the window chooses (worfy-acceptance ticket 06, NotificationTarget.tsx). Whom it reaches (worfy-pipeline
// ticket 10, Q14 and Q15; TicketNotes): `Waits: owner` — this Machine and every Linked machine that
// may see its Projects and accepts the message (src/main/link/notes.ts); `Waits: <Machine name>` —
// only that Machine; `team` and `agent` — no one. The Machine of the Project decides; a Linked
// machine drops a note of a Project it has in its own list (the same repository, by the match key of
// src/main/autopilot/origin.ts): it notified of it itself. It shows the others with the sender's name,
// and a click opens the Pipeline board of that Project on that Machine.
//
// "Link a machine" paused (worfy-link ticket 28): when too many pairing attempts failed within an
// hour (src/main/link/pairing.ts), the link service pauses linking and this Machine shows one
// WindowNote: how many failed, from which addresses, until when, and that a restart of worfy lifts
// the pause (the count lives in main's memory; ADR-0070, Amendments). It shows whatever window has
// focus — a pause is a warning about the network, not a Session's news — and never names a code
// (ADR-0052, point 10). Linked machines are not told. src/main/index.ts follows the app's link
// (followAppLinkPauses).
//
// Notifier holds the rules and takes its Electron parts as NotifyDeps, so tests pass their own
// (test/unit/notify.test.ts, test/unit/link-notify.test.ts). macOS takes the name and the icon of
// a notification from the bundle of the process, so a Notification sets no icon of its own: `icon`
// would add a second picture, not replace the app's. The packaged .app shows "worfy"; `pnpm dev`
// on macOS runs a bundle named worfy with worfy's icon (scripts/dev-bundle.ts), and e2e runs show
// no system notification at all (quiet windows).
import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import { app, BrowserWindow, Notification } from 'electron'
import { codexRequestWords } from '../shared/agent/codex-request'
import type { AgentEvent } from '../shared/agent/events'
import { readProjectMatchKey } from './autopilot/origin'
import type { LiveSession } from '../shared/ipc/claude-home'
import type { PrInboxRow, PrInboxSnapshot } from '../shared/ipc/pr-inbox'
import { briefly } from '../shared/polls/text'
import { visible, visibleLines } from '../shared/visible'
import type { GateQueueRead } from './github/gate-queue'
import { same } from './github/inbox-groups'
import { whoWaits } from '../shared/asks/who-waits'
import { notifyOpen } from '../shared/ipc/notify'
import { textForLinked, type MaskedSessions, type TextOwner, type Words } from './agent/client-events'
import type { SessionRegistry } from './agent/session'
import { cutMasked, endMasked, maskedData, type MaskText } from './agent/session/masking'
import { createFocusCheck, foregroundPid } from './foreground'
import { emit } from './ipc/index'
import { workflowHub } from './ipc/workflow'
import { localProjectIn } from './link/caller'
import { pendingOpens, type PendingOpens } from './notify-pending'
import { projectStore } from './projects/store'
import { quietWindows, type QuietWindows } from './quiet-windows'
import { isRunSession } from './schedules/run-sessions'
import { appWindows, isSignInContents } from './sign-in-windows'
import { createMainWindow } from './window'
import { installWaitsNotifications, type WaitsHub } from './workflow/waits-notify'

export const NOTIFY_INTERVAL_MS = 10_000

const BODY_LIMIT = 160

/** The most characters of each path of a moved file in a note: both fit into BODY_LIMIT with the words around them. */
const MOVED_PATH_LIMIT = 50

/** A notification as the Machine of its Session decides on it, and as it goes to Linked machines. */
export interface SharedNote {
  title: string
  body: string
  sessionId: string
  /** The Project root of a Session from the registry; null for a Session worfy runs. */
  projectRoot: string | null
}

/** One notification: what it says and which Session a click opens. */
export interface Note extends SharedNote {
  /** The Linked machine whose Session this is (worfy-link ticket 13); absent for a Session of this Machine. */
  machineId?: string
  /** A pull request a click opens in the place of the Session (ScheduleNote.review); never sent to a Linked machine. */
  review?: { projectId: string; repo: string; number: number }
}

/**
 * A notification of no Session, of a Ticket that came to wait for the owner (worfy-pipeline ticket
 * 06, src/main/workflow/waits-notify.ts): a click opens the Pipeline board of its Project. Shown by
 * the rules of a Session's note, counted by Machine, Project and Ticket.
 */
export interface TicketNote {
  title: string
  body: string
  sessionId: null
  /** The root of a Project of this Machine; null for a Linked machine's Ticket. */
  projectRoot: string | null
  ticket: { epic: string; num: number }
  /** A Linked machine's Ticket (worfy-pipeline ticket 10): that Machine, and the id of its Project there. */
  machineId?: string
  projectId?: string
}

/** A Ticket of this Machine that came to wait (waits-notify.ts): who it waits for, and the key of the wait. */
export interface WaitNote extends TicketNote {
  projectRoot: string
  /** The `Waits:` line: owner, or a Machine name. */
  waits: string
  /** The key of the wait (waitKey). */
  wait: string
}

/** A Ticket's note as it goes to Linked machines (src/main/link/notes.ts, `ticket-note`): no local path. */
export interface SharedTicketNote {
  title: string
  body: string
  /** The sender's Project: its id, its name, and its match key (src/main/autopilot/origin.ts, projectMatchKey). */
  project: { id: string; name: string; match: string }
  epic: string
  num: number
  wait: string
}

/** Where the notes of this Machine's Tickets go besides its own display (src/main/link/notes.ts). */
export interface TicketLink {
  /** Sends the Ticket's note `note` gives to the Linked machines `to` names, every one for 'all', of those that may get it; not asked while none may. */
  sendTicket(note: () => SharedTicketNote, to: 'all' | readonly string[]): void
  /** Calls `handler` with each Ticket's note a Linked machine sends; answers the function that stops it. */
  receiveTicket(handler: (machineId: string, note: SharedTicketNote) => void): () => void
  /** This Machine's name (null before the link started) and the Linked machines', as Settings → Machines shows them. */
  machines(): { self: string | null; linked: readonly { id: string; name: string }[] }
}

/** What NoteDisplay shows: a Session's note, or a Ticket's. */
export type DisplayNote = Note | TicketNote

/** A notification of no Session (the gate queue): a click raises worfy's window and opens nothing. */
export interface WindowNote {
  title: string
  body: string
  sessionId: null
}

/** The Electron parts of the gate queue's notifications (GateQueueNotices); tests pass their own. */
export interface WindowNoteDeps {
  /** As NotifyDeps.focused. */
  focused(): boolean | Promise<boolean>
  show(note: WindowNote, onClick: () => void): void
  /** Raises worfy's window, or opens one; no Session opens. */
  open(note: WindowNote): void
}

/**
 * A notification of the PR inbox (worfy-pr-inbox ticket 07): a click raises worfy's window and opens the Pull
 * requests view of its Project on that PR.
 */
export interface PrInboxNote {
  title: string
  body: string
  sessionId: null
  pr: { projectId: string; repo: string; number: number }
}

/** The Electron parts of the PR inbox's notifications (PrInboxNotices); tests pass their own. */
export interface PrInboxNoteDeps {
  /** As NotifyDeps.focused. */
  focused(): boolean | Promise<boolean>
  show(note: PrInboxNote, onClick: () => void): void
  /** Raises worfy's window, or opens one, and opens the Pull requests view on the note's PR. */
  open(note: PrInboxNote): void
}

/** Where the notes of this Machine's Sessions go besides its own display (src/main/link/notes.ts). */
export interface NoteLink {
  /**
   * Hands a note this Machine decided on to the Linked machines that may see it. `note` makes it, its texts masked, and
   * is asked at most once, when there is such a Machine.
   */
  send(note: () => SharedNote): void
  /** Calls `handler` with each note a Linked machine sends; answers the function that stops it. */
  receive(handler: (machineId: string, note: SharedNote) => void): () => void
}

/** The Electron parts of notifications, for notes of kind `N`; tests pass their own. */
export interface NotifyDeps<N extends DisplayNote = Note> {
  /** Whether a worfy window has focus now; a promise while the system is asked (foreground.ts). */
  focused(): boolean | Promise<boolean>
  /** Shows a system notification; `onClick` runs when the user clicks it. */
  show(note: N, onClick: () => void): void
  /** Raises the window and opens the Session of the note, or the Pipeline board of a Ticket's. */
  open(note: N): void
  now(): number
}

/** Runs `then` when no worfy window has focus: at once for an answer known now, later for a promised one. */
function unlessFocused(focused: boolean | Promise<boolean>, then: () => void): void {
  if (typeof focused === 'boolean') {
    if (!focused) then()
    return
  }
  focused
    .then((yes) => {
      if (!yes) then()
    })
    .catch((error: unknown) => console.warn(`[notify] a notification was not shown: ${error instanceof Error ? error.message : String(error)}`))
}

/** `start`, the beginning of `line`, without a hidden character spelled out (visible, `\u202E`) that the cut went through. */
const wholeSpelled = (line: string, start: string): string => {
  const at = start.lastIndexOf('\\')
  const spelled = at === -1 ? undefined : /^\\u[0-9A-F]{4,6}/u.exec(line.slice(at))?.[0]
  return spelled !== undefined && at + spelled.length > start.length ? start.slice(0, at) : start
}

const clip = (text: string, cut = (line: string, max: number): string => line.slice(0, max)): string => {
  const line = text.trim().replace(/\s+/g, ' ')
  return line.length > BODY_LIMIT ? `${wholeSpelled(line, cut(line, BODY_LIMIT - 1))}…` : line
}

/**
 * The first file a Codex file change moves, as `<from> → <to>`, and how many more files it changes; null when it moves
 * none (src/main/vendors/codex/approvals.ts, approvalAsk). A long path keeps its end, so the note names where the file goes.
 */
function movedLine(toolName: string, input: unknown, mask: MaskText): string | null {
  const changes = toolName === 'fileChange' ? (input as { changes?: unknown } | null)?.changes : undefined
  if (!Array.isArray(changes)) return null
  const files = changes as ({ path?: unknown; kind?: { move_path?: unknown } | null } | null)[]
  for (const file of files) {
    const [from, to] = [file?.path, file?.kind?.move_path]
    if (typeof from !== 'string' || typeof to !== 'string') continue
    const named = [from, to].map((path) => {
      const masked = mask(path)
      return masked.length <= MOVED_PATH_LIMIT ? masked : `…${endMasked(masked, MOVED_PATH_LIMIT - 1)}`
    })
    const more = files.length - 1
    return `${named.join(' → ')}${more === 0 ? '' : ` and ${more} more ${more === 1 ? 'file' : 'files'}`}`
  }
  return null
}

/**
 * A request's input in one line, through `mask`: the command of Bash, a moved file (movedLine), the input as JSON
 * otherwise. The JSON escapes a line break in a value, so each string is masked before it is written (maskedData), and the whole
 * after: a value may stand in two of them.
 */
function inputLine(toolName: string, input: unknown, mask: MaskText): string {
  const moved = movedLine(toolName, input, mask)
  if (moved !== null) return moved
  if (toolName === 'Bash' && typeof input === 'object' && input !== null) {
    const command = (input as Record<string, unknown>).command
    if (typeof command === 'string') return mask(command)
  }
  const json = JSON.stringify(maskedData(input, mask)) as string | undefined
  return json === undefined ? '' : mask(json)
}

/** A text of a note: worfy's own words, or a function that puts what others wrote in them through `mask`. */
type NoteText = string | Words

/** What a note of a Session says, and whose texts it quotes (TextOwner's folder; null: not known). */
interface SaidNote extends Omit<SharedNote, 'title' | 'body'> {
  title: NoteText
  body: NoteText
  cwd: string | null
  review?: Note['review']
}

/** The key of a Session in NoteDisplay: its Machine (empty for this one) and its id. */
const keyOf = (machineId: string | undefined, sessionId: string): string => `${machineId ?? ''}\0${sessionId}`

/** The key of a note in NoteDisplay: its Session's, or for a Ticket's note one no Session id can take. */
const noteKey = (note: DisplayNote): string =>
  note.sessionId === null
    ? `\0ticket\0${note.machineId ?? ''}\0${note.projectRoot ?? note.projectId ?? ''}\0${note.ticket.epic}\0${note.ticket.num}`
    : keyOf(note.machineId, note.sessionId)

/**
 * This Machine's rules for showing a note, whichever Machine decided on it: nothing while a worfy
 * window of this Machine has focus, and at most one notification per Session in
 * NOTIFY_INTERVAL_MS, counted by Machine and Session (a Ticket's note by Project and Ticket). A
 * note held back by focus is not counted.
 */
export class NoteDisplay<N extends DisplayNote = Note> {
  /** When each Session last showed a notification here, by keyOf. */
  private readonly last = new Map<string, number>()

  constructor(private readonly deps: NotifyDeps<N>) {}

  show(note: N): void {
    unlessFocused(this.deps.focused(), () => this.showUnfocused(note))
  }

  /** The note passed the focus rule: the count per Session decides. */
  private showUnfocused(note: N): void {
    const now = this.deps.now()
    const key = noteKey(note)
    const last = this.last.get(key)
    if (last !== undefined && now - last < NOTIFY_INTERVAL_MS) return
    this.last.set(key, now)
    // A Linked machine's Sessions come and go without telling this one: forget what no longer counts.
    for (const [each, at] of this.last) if (now - at >= NOTIFY_INTERVAL_MS && each !== key) this.last.delete(each)
    this.deps.show(note, () => this.deps.open(note))
  }

  /** A Session of this Machine took its SDK id: its count goes with it. */
  rename(from: string, to: string): void {
    const last = this.last.get(keyOf(undefined, from))
    if (last !== undefined) this.last.set(keyOf(undefined, to), last)
    this.last.delete(keyOf(undefined, from))
  }

  /** A Session of this Machine closed. */
  forget(sessionId: string): void {
    this.last.delete(keyOf(undefined, sessionId))
  }
}

export class Notifier {
  /** Where this Machine shows notes. */
  private readonly display: NoteDisplay
  /** The cwd of each Session worfy runs, from its system/init: the notification's title. */
  private readonly cwds = new Map<string, string>()
  /** The last status of each Session from the registry, by `<projectRoot>\0<sessionId>`. */
  private readonly external = new Map<string, LiveSession['status']>()

  constructor(
    deps: NotifyDeps,
    /** The Linked machines that get this Machine's notes too, and the Sessions whose Masking those notes go by; none when absent. */
    private readonly link?: Pick<NoteLink, 'send'> & { sessions: MaskedSessions },
    /**
     * Whether a scheduled run drives the Session now (worfy-schedules ticket 06): the run tells of it itself
     * (scheduleNote), so its turns and requests give no note here. Absent: none.
     */
    private readonly scheduled: (sessionId: string) => boolean = () => false,
  ) {
    this.display = new NoteDisplay(deps)
  }

  /**
   * A note of a scheduled run that has a Session (notifySchedule): shown by this Machine's rules and sent to the Linked
   * machines, as a note of that Session.
   */
  scheduleNote(note: ScheduleNote & { sessionId: string }): void {
    const cwd = note.root ?? this.cwds.get(note.sessionId) ?? null
    this.notify({ title: note.title, body: (mask) => mask(note.body), sessionId: note.sessionId, projectRoot: null, cwd, ...(note.review === undefined ? {} : { review: note.review }) })
  }

  /** A note a Linked machine decided on (src/main/link/notes.ts): shown here by this Machine's rules, sent nowhere. */
  received(machineId: string, note: SharedNote): void {
    this.display.show({ title: note.title, body: note.body, sessionId: note.sessionId, projectRoot: note.projectRoot, machineId })
  }

  /** One event of a Session worfy runs. */
  sessionEvent(sessionId: string, event: AgentEvent): void {
    const tell = (body: NoteText): void => this.notify({ title: this.titleOf(sessionId), body, sessionId, projectRoot: null, cwd: this.cwds.get(sessionId) ?? null })
    if ((event.type === 'result' || event.type === 'permission_request' || event.type === 'question_request') && this.scheduled(sessionId)) return
    switch (event.type) {
      case 'renamed':
        this.rename(event.from, sessionId)
        return
      case 'init':
        this.cwds.set(sessionId, event.cwd)
        return
      case 'result': {
        if (event.interrupted) return
        const said = event.isError ? event.error : event.text
        tell(said !== null && said.trim() !== '' ? (mask) => briefly(mask(said)) : 'Finished its turn')
        return
      }
      case 'permission_request': {
        const { toolName, input, parked } = event
        const said = codexRequestWords(toolName, input)
        tell(
          parked === undefined
            ? (mask) => `Needs permission: ${said === null ? `${visible(mask(toolName))} ${visibleLines(inputLine(toolName, input, mask))}` : said.words(mask)}`
            : (mask) => `Parked: ${said === null ? visible(mask(toolName)) : said.name(mask)} in ${this.titleOf(sessionId)}`,
        )
        return
      }
      case 'question_request': {
        const question = event.questions[0]?.question ?? ''
        tell((mask) => `Asks: ${mask(question)}`)
        return
      }
      case 'state':
        if (event.state === 'closed') {
          this.cwds.delete(sessionId)
          this.display.forget(sessionId)
        }
        return
      default:
        return
    }
  }

  /** The live Sessions of a Project as the registry under ~/.claude lists them now. */
  externalSessions(projectRoot: string, live: readonly LiveSession[]): void {
    const seen = new Set<string>()
    for (const session of live) {
      const key = `${projectRoot}\0${session.sessionId}`
      seen.add(key)
      const before = this.external.get(key)
      this.external.set(key, session.status)
      if (before === 'busy' && session.status === 'idle') {
        const { name, cwd, sessionId } = session
        this.notify({ title: name === undefined ? basename(cwd) : (mask) => mask(name), body: 'Finished its turn', sessionId, projectRoot, cwd })
      }
    }
    for (const key of [...this.external.keys()]) {
      if (key.startsWith(`${projectRoot}\0`) && !seen.has(key)) this.external.delete(key)
    }
  }

  private titleOf(sessionId: string): string {
    const cwd = this.cwds.get(sessionId)
    return cwd === undefined ? 'Session' : basename(cwd)
  }

  private rename(from: string, to: string): void {
    this.display.rename(from, to)
    const cwd = this.cwds.get(from)
    if (cwd !== undefined && !this.cwds.has(to)) this.cwds.set(to, cwd)
    this.cwds.delete(from)
  }

  /**
   * A note this Machine decided on: shown here by its own rules, and sent to the Linked machines whatever they are.
   * One of a Project local to this Machine (the Demo project) stays here: for them that Project does not exist, as
   * for its events (src/main/link/ipc-adapter.ts).
   */
  private notify(note: SaidNote): void {
    const { title, body, cwd, review, ...rest } = note
    const here = (text: NoteText): string => (typeof text === 'string' ? text : text((quoted) => quoted))
    this.display.show({ title: here(title), body: clip(here(body)), ...rest, ...(review === undefined ? {} : { review }) })
    const { link } = this
    if (link === undefined || localProjectIn('note', { sessionId: rest.sessionId, cwd, root: rest.projectRoot }) !== null) return
    const owner: TextOwner = { id: rest.sessionId, cwd }
    const there = (text: NoteText): string => (typeof text === 'string' ? text : textForLinked(link.sessions, owner, text))
    link.send(() => ({ title: there(title), body: clip(there(body), cutMasked), ...rest }))
  }
}

/** Whom a Ticket's note reaches (Q15): this Machine or not, and which Linked machines ('all': each that may get it). */
export interface TicketRecipients {
  here: boolean
  linked: 'all' | string[]
}

/**
 * Whom the note of a Ticket with `Waits: <waits>` reaches (worfy-pipeline ticket 10, Q15): `owner` —
 * this Machine and every Linked machine; the name of this Machine — only here; the name of a Linked
 * machine — only that Machine; `team`, `agent` or a name no Machine has — no one. The three words are
 * read as everywhere (whoWaits: `Owner` is `owner`); a name is compared whole, as Settings → Machines shows it.
 */
export function ticketRecipients(waits: string, machines: ReturnType<TicketLink['machines']>): TicketRecipients {
  const who = whoWaits({ waits })
  if (who === 'owner') return { here: true, linked: 'all' }
  if (who !== 'machine') return { here: false, linked: [] }
  if (machines.self !== null && waits === machines.self) return { here: true, linked: [] }
  return { here: false, linked: machines.linked.filter((machine) => machine.name === waits).map((machine) => machine.id) }
}

/** A Project of worfy's list, as the notes of its Tickets name it. */
export interface ListedProject {
  readonly path: string
  readonly id?: string
  readonly name?: string
}

/** How many received waits a Machine remembers to show each once; the oldest go first. */
export const RECEIVED_LIMIT = 10_000

/** How long a Project's match key read with git is used before it is read again. */
export const MATCH_KEY_TTL_MS = 60_000

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

/**
 * The notes of the Tickets that wait (worfy-pipeline ticket 10): this Machine's go to its display
 * and to the Linked machines by ticketRecipients; a Linked machine's are shown here unless this
 * Machine has the same Project in its list (Q14) or showed that wait already.
 */
export class TicketNotes {
  /** The waits received and shown or dropped: sha256 of match key, Epic, NN and the key of the wait. */
  private readonly received = new Set<string>()
  /** The match key of each Project read with git, by root and id, with when it was read. */
  private readonly keys = new Map<string, { at: number; key: Promise<string> }>()

  constructor(
    private readonly display: { show(note: TicketNote): void },
    private readonly link: Partial<TicketLink> | undefined,
    /** What masks the body for a Linked machine: a Blocked reason or a title may quote a value. */
    private readonly sessions: MaskedSessions,
    private readonly projects: () => readonly ListedProject[],
    /** The match key of a Project (src/main/autopilot/origin.ts); read with git by default. */
    private readonly matchKey: (root: string, id: string) => Promise<string> = readProjectMatchKey,
    private readonly warn: (message: string, error: unknown) => void = (message, error) => console.warn(message, error),
    private readonly now: () => number = Date.now,
  ) {}

  private machines(): ReturnType<TicketLink['machines']> {
    return this.link?.machines?.() ?? { self: null, linked: [] }
  }

  /** A Project's match key: read with git at most once per MATCH_KEY_TTL_MS, so a changed origin is seen within it. */
  private keyOf(root: string, id: string): Promise<string> {
    const at = this.now()
    const cacheKey = `${root}\0${id}`
    const cached = this.keys.get(cacheKey)
    if (cached !== undefined && at - cached.at < MATCH_KEY_TTL_MS) return cached.key
    const key = this.matchKey(root, id)
    this.keys.set(cacheKey, { at, key })
    // A failed read (git timed out or failed, readProjectMatchKey rejects) is not kept: the next note reads again.
    key.catch(() => {
      if (this.keys.get(cacheKey)?.key === key) this.keys.delete(cacheKey)
    })
    return key
  }

  /**
   * A Ticket of this Machine came to wait: shown here and sent to the Linked machines by its
   * `Waits:`. Answers false when it cannot tell yet whom the wait is for — a Machine name while this
   * Machine has none (its link never started) and no Linked machine has it — so the wait is not
   * counted as seen and a later read of the Ticket decides again.
   */
  show(note: WaitNote): boolean {
    const machines = this.machines()
    const to = ticketRecipients(note.waits, machines)
    if (machines.self === null && whoWaits({ waits: note.waits }) === 'machine' && to.linked.length === 0) return false
    if (to.here) this.display.show(note)
    const link = this.link
    if (link?.sendTicket === undefined || (to.linked !== 'all' && to.linked.length === 0)) return true
    const project = this.projects().find((each) => each.path === note.projectRoot)
    if (project?.id === undefined) return true
    const { id, name } = project
    // A Project local to this Machine does not exist for a Linked machine, as in Notifier.notify.
    if (localProjectIn('ticket-note', { projectId: id }) !== null) return true
    // Without its match key the note does not go to the Linked machines: a guessed key could make a
    // Machine with the same repository show it twice, or one with another drop it. Missing it is the
    // loss of a Machine that is not connected (ADR-0079); the Ticket's next wait reads the key again.
    this.keyOf(project.path, id).then(
      (match) =>
        // The texts are clipped as a Session's note is, and the wait goes as a hash: a long Blocked
        // reason (part of the key of a wait without a Status time) would put the note outside the schema.
        link.sendTicket?.(() => {
          // Masked whole, then clipped; the title is worfy's own words.
          const body = textForLinked(this.sessions, { id: null, cwd: project.path }, (mask) => mask(note.body))
          return { title: clip(note.title), body: clip(body, cutMasked), project: { id, name: name ?? id, match }, epic: note.ticket.epic, num: note.ticket.num, wait: sha256(note.wait) }
        }, to.linked),
      (error: unknown) => this.warn(`[waits-notify] ${note.ticket.epic} ${note.ticket.num}: the note did not go to the Linked machines`, error),
    )
    return true
  }

  /**
   * A note of Linked machine `machineId`: shown here with that Machine's name, unless a Project of
   * this Machine's list has its match key, or the same wait came already (from it or another Machine).
   */
  async receive(machineId: string, note: SharedTicketNote): Promise<void> {
    const key = sha256(JSON.stringify([note.project.match, note.epic, note.num, note.wait]))
    // Marked before the wait for git below: the same note twice in a row is shown once.
    if (this.received.has(key)) return
    this.received.add(key)
    if (this.received.size > RECEIVED_LIMIT) this.received.delete(this.received.values().next().value as string)
    // A Project whose key could not be read matches nothing: a note is rather shown twice than lost.
    const own = await Promise.all(
      this.projects().map((project) => (project.id === undefined ? Promise.resolve(null) : this.keyOf(project.path, project.id).catch(() => null))),
    )
    if (own.includes(note.project.match)) return
    const name = this.machines().linked.find((machine) => machine.id === machineId)?.name ?? machineId
    this.display.show({
      title: `${note.title} (${name})`,
      body: note.body,
      sessionId: null,
      projectRoot: null,
      ticket: { epic: note.epic, num: note.num },
      machineId,
      projectId: note.project.id,
    })
  }
}

export const GATE_QUEUE_NOTICE_MS = 60 * 60_000
/**
 * How often the watcher asks the reader. The reader answers its last read until its own interval
 * (GATE_QUEUE_INTERVAL_MS) is over, so a tick as long as that interval would make the real period
 * up to twice it; a tick of one minute keeps it within a minute of the reader's.
 */
export const GATE_QUEUE_TICK_MS = 60_000
const PR_TITLE_LIMIT = 80

/** A PR's title in one line of at most PR_TITLE_LIMIT characters. */
function shortTitle(title: string): string {
  const line = clip(title)
  return line.length > PR_TITLE_LIMIT ? `${line.slice(0, PR_TITLE_LIMIT - 1)}…` : line
}

/** The text of the notification of a PR that waits in the gate queue, by this Machine's role. */
export function gateQueueNoteBody(pr: { number: number; title: string }, role: 'serve' | 'request'): string {
  const short = shortTitle(pr.title)
  const next = role === 'serve' ? 'Run Process gate queue' : 'No machine has taken it yet'
  return `PR #${pr.number} ${short} has waited for the gate queue for over an hour. ${next}`
}

/**
 * The gate queue's notifications: one per PR and last commit once it has waited over an hour by
 * rule 1, from the reads of the queue. While a worfy window has focus nothing is shown, and the PR
 * waits for the next read; a read that failed changes nothing.
 */
export class GateQueueNotices {
  /** What was shown, by `<root>\0<PR>\0<last commit>`. */
  private readonly shown = new Set<string>()

  constructor(private readonly deps: WindowNoteDeps) {}

  read(project: { root: string; name: string }, queue: GateQueueRead): void {
    if (queue.role === null || queue.gh.state !== 'ok') return
    const role = queue.role
    const prefix = `${project.root}\0`
    const waiting = new Set<string>()
    const due: { key: string; note: WindowNote }[] = []
    for (const pr of queue.waiting) {
      const key = `${prefix}${pr.number}\0${pr.lastCommit ?? pr.since}`
      waiting.add(key)
      if (pr.waitedMs <= GATE_QUEUE_NOTICE_MS || this.shown.has(key)) continue
      due.push({ key, note: { title: project.name, body: gateQueueNoteBody(pr, role), sessionId: null } })
    }
    // A PR that no longer waits (a report, a merge, a new commit) is forgotten.
    for (const key of [...this.shown]) if (key.startsWith(prefix) && !waiting.has(key)) this.shown.delete(key)
    if (due.length === 0) return
    unlessFocused(this.deps.focused(), () => {
      for (const { key, note } of due) {
        // The system's answer may come after the next read showed the same PR.
        if (this.shown.has(key)) continue
        this.shown.add(key)
        this.deps.show(note, () => this.deps.open(note))
      }
    })
  }
}

/**
 * Reads the gate queue of every Project in worfy's list each `intervalMs` (the reader itself runs
 * gh at most once per its interval) and notifies of the PRs that wait over an hour. Answers the
 * function that stops it; the app calls it on quit.
 */
export function installGateQueueNotifications(
  reader: { read(root: string): Promise<GateQueueRead> },
  projects: () => readonly { path: string; name: string }[],
  deps: WindowNoteDeps = electronWindowNoteDeps,
  intervalMs = GATE_QUEUE_TICK_MS,
): () => void {
  const notices = new GateQueueNotices(deps)
  let running = false
  const tick = async (): Promise<void> => {
    if (running) return
    running = true
    try {
      for (const project of projects()) {
        try {
          notices.read({ root: project.path, name: project.name }, await reader.read(project.path))
        } catch (error) {
          console.warn(`[gate-queue] ${project.path}: the queue could not be read`, error)
        }
      }
    } finally {
      running = false
    }
  }
  const timer = setInterval(() => void tick(), intervalMs)
  timer.unref()
  return () => clearInterval(timer)
}

/** What a PR inbox notification tells of: a review asked of the user, or a reply in a thread of the user's PR. */
export type PrInboxEventKind = 'review' | 'reply'

/** The text of a PR inbox notification: the kind of event, `repo#N` and the PR's title; never a word of a comment. */
export function prInboxNoteBody(kind: PrInboxEventKind, pr: { repo: string; number: number; title: string }): string {
  return `${kind === 'review' ? 'Review requested' : 'New reply'}: ${pr.repo}#${pr.number} ${shortTitle(pr.title)}`
}

/**
 * The events of a snapshot, one entry per PR, each with the keys that make it up: a PR of Needs my review is one
 * event for as long as it stays there; on the user's own PR, each unresolved thread whose last comment is not the
 * user's is one, by the id of that comment, so a later reply in it is a new event.
 */
function prInboxEvents(snapshot: PrInboxSnapshot): { row: PrInboxRow; kind: PrInboxEventKind; keys: string[] }[] {
  const viewer = snapshot.viewer
  const events: { row: PrInboxRow; kind: PrInboxEventKind; keys: string[] }[] = []
  for (const { group, rows } of snapshot.groups) {
    for (const row of rows) {
      const pr = `${row.repo.toLowerCase()}#${row.number}`
      if (group === 'needs-review') {
        events.push({ row, kind: 'review', keys: [`${pr}\0review`] })
        continue
      }
      if (viewer === null || !same(row.author, viewer)) continue
      const keys = row.threads.flatMap((thread) => {
        const last = thread.comments.at(-1)
        return thread.isResolved || last === undefined || same(last.author, viewer) ? [] : [`${pr}\0reply\0${last.id}`]
      })
      if (keys.length > 0) events.push({ row, kind: 'reply', keys })
    }
  }
  return events
}

/**
 * The PR inbox's notifications (worfy-pr-inbox ticket 07), from the snapshots of the reader
 * (src/main/github/inbox.ts): one per PR and event — a new review request, a new reply of someone else in a thread
 * of the user's PR — and only while no worfy window has focus. An event is one PR's, by `repo#N` and its kind, so
 * two Projects of this Machine that read the same repository notify it once: it is new only when no Project's last
 * read holds it. What the first read of a Project without an error holds is not new; neither is an event seen while a window had
 * focus or while `prInboxNotify` was off: it never comes later. A snapshot not read yet changes nothing; one of a
 * reader that is off (the reader tells of it when it goes off) forgets the Project, so a reader on again starts
 * from its next read. A Project removed from the list is forgotten too (`keep`): nobody reads it, so what it saw last
 * would hold back the notes of another Project of its repository for good.
 */
export class PrInboxNotices {
  /** The keys of the events of each Project's last read, by Project id. */
  private readonly seen = new Map<string, Set<string>>()

  constructor(
    private readonly deps: PrInboxNoteDeps,
    /** `prInboxNotify` of the app settings; on by default. */
    private readonly enabled: () => boolean = () => true,
  ) {}

  /** Forgets every Project that is not in `listed`, worfy's list. */
  keep(listed: readonly { id: string }[]): void {
    for (const id of this.seen.keys()) if (!listed.some((project) => project.id === id)) this.seen.delete(id)
  }

  read(project: { id: string; name: string }, snapshot: PrInboxSnapshot): void {
    if (!snapshot.enabled) {
      this.seen.delete(project.id)
      return
    }
    if (snapshot.readAt === null || snapshot.viewer === null) return
    const before = this.seen.get(project.id)
    // A first read that stopped part way (a rate-limit pause between pages of details) lacks the rows of the PRs it
    // did not reach: as the baseline, the next full read would tell of those old PRs as new (worfy-polish 148).
    if (before === undefined && snapshot.error !== null) return
    const events = prInboxEvents(snapshot)
    // What the other Projects of this Machine see now: a repository two Projects read gives one note per event.
    const elsewhere = [...this.seen].filter(([id]) => id !== project.id).map(([, keys]) => keys)
    // An event that left the snapshot (a review given, a reply answered) is forgotten: a new one notifies again.
    this.seen.set(project.id, new Set(events.flatMap((event) => event.keys)))
    if (before === undefined || !this.enabled()) return
    const isNew = (key: string): boolean => !before.has(key) && !elsewhere.some((keys) => keys.has(key))
    const notes = events
      .filter((event) => event.keys.some(isNew))
      .map(({ row, kind }): PrInboxNote => ({ title: project.name, body: prInboxNoteBody(kind, row), sessionId: null, pr: { projectId: project.id, repo: row.repo, number: row.number } }))
    if (notes.length === 0) return
    unlessFocused(this.deps.focused(), () => {
      for (const note of notes) this.deps.show(note, () => this.deps.open(note))
    })
  }
}

/** What installPrInboxNotifications reads: the app's PR inbox reader and its changes (src/main/ipc/pr-inbox.ts). */
export interface PrInboxSource {
  snapshot(projectId: string): PrInboxSnapshot
  /** Calls `listener` with the id of each Project whose inbox changed; answers the function that stops it. */
  onChange(listener: (projectId: string) => void): () => void
}

/**
 * Notifies of the PR inbox of the Projects in worfy's list: each change of a Project's inbox is looked at once.
 * `enabled` is `prInboxNotify` of the app settings, read at each change. Answers the function that stops it.
 */
export function installPrInboxNotifications(
  source: PrInboxSource,
  projects: () => readonly { id: string; name: string }[],
  enabled: () => boolean,
  deps: PrInboxNoteDeps = electronPrInboxNoteDeps,
): () => void {
  const notices = new PrInboxNotices(deps, enabled)
  return source.onChange((projectId) => {
    const listed = projects()
    notices.keep(listed)
    const project = listed.find((each) => each.id === projectId)
    if (project === undefined) return
    try {
      notices.read(project, source.snapshot(projectId))
    } catch (error) {
      console.warn(`[pr-inbox] ${projectId}: the inbox could not be looked at for notifications`, error)
    }
  })
}

/** What the link service tells of a pause (src/main/link/service.ts, 'pairing-paused'). */
export interface PairingPauseNews {
  failures: number
  addresses: readonly string[]
  until: number
}

const localTime = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** The text of the notification of a pause; there is no code to name in it. */
export function pairingPauseNoteBody(pause: PairingPauseNews, formatTime: (at: number) => string = localTime): string {
  const from = pause.addresses.length > 0 ? `, from ${pause.addresses.join(', ')}` : ''
  return `${pause.failures} failed attempts to link to this Machine within an hour${from}. "Link a machine" is paused until ${formatTime(pause.until)}. Restart worfy to link sooner.`
}

/** What installPairingPauseNotes listens to: a link service. */
export interface PairingPauseSource {
  on(event: 'pairing-paused', listener: (pause: PairingPauseNews) => void): unknown
  off(event: 'pairing-paused', listener: (pause: PairingPauseNews) => void): unknown
}

/** Shows one notification for each pause `service` announces; answers the function that stops it. */
export function installPairingPauseNotes(
  service: PairingPauseSource,
  deps: WindowNoteDeps = electronWindowNoteDeps,
  formatTime: (at: number) => string = localTime,
): () => void {
  const onPause = (pause: PairingPauseNews): void => {
    const note: WindowNote = { title: 'Link a machine is paused', body: pairingPauseNoteBody(pause, formatTime), sessionId: null }
    deps.show(note, () => deps.open(note))
  }
  service.on('pairing-paused', onPause)
  return () => void service.off('pairing-paused', onPause)
}

/**
 * Follows the app's link (src/main/link/service.ts, onAppLinkStart and appLinkService): the link
 * service running now, and each one that starts later, gets its pause notes, once. Answers the
 * function that stops it.
 */
export function followAppLinkPauses(
  onStart: (listener: () => void) => () => void,
  current: () => PairingPauseSource | undefined,
  install: (service: PairingPauseSource) => () => void = (service) => installPairingPauseNotes(service),
): () => void {
  let followed: PairingPauseSource | undefined
  let stopNotes: (() => void) | undefined
  const follow = (): void => {
    const service = current()
    if (service === followed) return
    stopNotes?.()
    followed = service
    stopNotes = service === undefined ? undefined : install(service)
  }
  const stopFollowing = onStart(follow)
  follow()
  return () => {
    stopFollowing()
    stopNotes?.()
  }
}

/** Notifications shown and not yet closed: a notification nobody holds may lose its click handler. */
const shown = new Set<Notification>()

/** Webcontents whose notes are dropped when they go away. */
const watched = new Set<number>()

/** Keeps the note for a window whose renderer is not there yet; forgotten with the window. */
function holdFor(window: BrowserWindow, note: DisplayNote | PrInboxNote, pending: PendingOpens): void {
  const contents = window.webContents
  const id = contents.id
  pending.hold(
    id,
    'pr' in note
      ? { view: 'pull-requests', projectId: note.pr.projectId, repo: note.pr.repo, number: note.pr.number }
      : 'review' in note && note.review !== undefined
      ? { view: 'pull-requests', ...note.review, search: true }
      : note.sessionId === null
      ? {
          view: 'pipeline',
          ...(note.projectRoot === null ? {} : { projectRoot: note.projectRoot }),
          ...(note.projectId === undefined ? {} : { projectId: note.projectId }),
          ...(note.machineId === undefined ? {} : { machineId: note.machineId }),
          epic: note.ticket.epic,
          num: note.ticket.num,
        }
      : { sessionId: note.sessionId, projectRoot: note.projectRoot, ...(note.machineId === undefined ? {} : { machineId: note.machineId }) },
  )
  if (watched.has(id)) return
  watched.add(id)
  contents.once('destroyed', () => {
    watched.delete(id)
    pending.drop(id)
  })
}

/**
 * Raises worfy and opens the Session of a clicked notification: in the open window, or in a new
 * one when none is open (macOS keeps the app running without windows). A note of a Linked
 * machine's Session keeps its Machine: the window's renderer opens it on that Machine. A Ticket's
 * note opens the Pipeline board of its Project the same way, and a PR inbox note the Pull requests view on its PR.
 * A WindowNote only raises (or opens) the window.
 */
export function openNote(
  note: DisplayNote | WindowNote | PrInboxNote,
  pending: PendingOpens = pendingOpens,
  createWindow: () => BrowserWindow = createMainWindow,
  quiet: QuietWindows = quietWindows(),
): void {
  // An Integration's sign-in window is not the window a note opens in.
  const existing = appWindows(BrowserWindow.getAllWindows()).find((each) => !each.isDestroyed())
  // A new window shows itself once its page is ready (window.ts).
  const window = existing ?? createWindow()
  if (existing !== undefined) {
    if (window.isMinimized()) window.restore()
    // Quiet windows (e2e tests only): on screen, but worfy takes neither the front nor the keyboard.
    if (quiet.takesFocus) {
      window.show()
      window.focus()
    } else {
      window.showInactive()
    }
  }
  if (quiet.takesFocus) app.focus({ steal: true })
  // The note always waits in PendingOpens, and `notify.open` only tells a mounted overlay to take
  // it now. An overlay that is not mounted yet (a page still loading, or loaded but before the
  // Canvas) misses the signal and takes the note when it mounts. So the outcome does not depend on
  // webContents.isLoading(), which is also true while a Card iframe loads.
  if (note.sessionId === null && !('ticket' in note) && !('pr' in note)) return
  holdFor(window, note, pending)
  if (existing !== undefined) emit(window.webContents, notifyOpen, {})
}

/** Shows a system notification of `note`; `onClick` runs when the user clicks it. */
function showSystem(note: { title: string; body: string }, onClick: () => void): void {
  // Quiet windows (e2e tests only) never have the focus: without this, every finished turn of a
  // test would put a banner on the screen.
  if (!quietWindows().systemNotifications) return
  if (!Notification.isSupported()) return
  const notification = new Notification({ title: note.title, body: note.body })
  shown.add(notification)
  notification.on('click', () => {
    shown.delete(notification)
    onClick()
  })
  notification.on('close', () => shown.delete(notification))
  notification.show()
}

/**
 * Electron's notifications and windows (`notify`) and the same for the gate queue's notifications
 * (`window`). Both share one focus check, on Windows checked against the system's foreground window
 * (foreground.ts). The platform is a parameter so that tests build the Windows wiring on any system.
 */
export function electronDeps(platform: NodeJS.Platform): { notify: NotifyDeps<DisplayNote>; window: WindowNoteDeps; prInbox: PrInboxNoteDeps } {
  const focused = createFocusCheck({
    // A service's sign-in window in focus is not worfy in focus (worfy-integrations ticket 09): notifications still show.
    electronFocused: () => {
      const window = BrowserWindow.getFocusedWindow()
      return window !== null && !isSignInContents(window.webContents)
    },
    platform,
    pid: process.pid,
    foreground: () => foregroundPid(),
    warn: (message) => console.warn(message),
  })
  return {
    notify: { focused, show: showSystem, open: (note) => openNote(note), now: () => Date.now() },
    window: { focused, show: showSystem, open: (note) => openNote(note) },
    prInbox: { focused, show: showSystem, open: (note) => openNote(note) },
  }
}

const thisPlatformDeps = electronDeps(process.platform)

/** Electron's notifications and windows. */
export const electronNotifyDeps: NotifyDeps<DisplayNote> = thisPlatformDeps.notify

/** The same for the gate queue's notifications. */
export const electronWindowNoteDeps: WindowNoteDeps = thisPlatformDeps.window

/** The same for the PR inbox's notifications. */
export const electronPrInboxNoteDeps: PrInboxNoteDeps = thisPlatformDeps.prInbox

/**
 * A note of a scheduled run (worfy-schedules ticket 06; ADR-0118, item 9): an error or «needs you», by the spec's table
 * of failures. Its title is the Schedule's name and its text names the Project, never the text of the prompt: a note
 * reaches Linked machines and the lock screen. With the run's Session a click opens it and the note goes to the Linked
 * machines as that Session's; without one (a run that never started) a click raises worfy's window and opens nothing.
 * With `review` a click opens that pull request in the Pull requests view instead, on this Machine.
 */
export interface ScheduleNote {
  title: string
  body: string
  sessionId: string | null
  /** The Project's root, with a Session: its Masking hides the values of an error on a Linked machine, the Session closed by then. */
  root?: string
  /** The first review draft a Done run left for the person (worfy-polish ticket 372). */
  review?: { projectId: string; repo: string; number: number }
}

let scheduleNotes: ((note: ScheduleNote) => void) | null = null

/** Shows a scheduled run's note by the rules of installNotifications; logged and dropped before they started. */
export function notifySchedule(note: ScheduleNote): void {
  if (scheduleNotes === null) {
    console.warn('[notify] a note of a scheduled run came before notifications started; it is not shown')
    return
  }
  scheduleNotes(note)
}

/** A note of no Session (WindowNote): shown unless a worfy window has focus; a click raises the window. */
function showWindowNote(deps: WindowNoteDeps, note: WindowNote): void {
  unlessFocused(deps.focused(), () => deps.show(note, () => deps.open(note)))
}

/** Where the notes of the Tickets that wait for the owner come from: a workflow hub and a Project list. */
export interface WaitsSources {
  hub: WaitsHub
  projects: () => readonly ListedProject[]
  /** The match key of a Project (src/main/autopilot/origin.ts); read with git by default. */
  matchKey?: (root: string, id: string) => Promise<string>
}

/**
 * The app's sources of those notes (src/main/index.ts passes them to installNotifications): the
 * workflow hub, which watches the Ticket files, and worfy's Project list. Never the Stage hub
 * (src/main/ipc/pipeline.ts): it runs `bin/profile`, git and gh every minute for each Project it
 * follows (worfy-pipeline ticket 09).
 */
export function appWaitsSources(): WaitsSources {
  return { hub: workflowHub, projects: () => projectStore().list() }
}

/**
 * Starts notifications for the app: every Session of `registry`, and the registry watchers the
 * windows run; with `link`, the notes go to the Linked machines too and theirs are shown here;
 * with `waits`, the Tickets of the listed Projects that come to wait for the owner or a Machine
 * (src/main/workflow/waits-notify.ts), and with both, the Tickets' notes of the Linked machines
 * too (TicketNotes). Answers the function that stops them.
 */
export function installNotifications(
  registry: Pick<SessionRegistry, 'observe'> & MaskedSessions,
  liveSessions: Set<(projectRoot: string, live: readonly LiveSession[]) => void>,
  deps: NotifyDeps = electronNotifyDeps,
  link?: NoteLink & Partial<TicketLink>,
  /** The workflow hub and the Project list; `deps` shows and opens the Tickets' notes, Electron's by default. */
  waits?: WaitsSources & { deps?: NotifyDeps<TicketNote> },
  /** The scheduled runs' notes of no Session (notifySchedule); Electron's by default. */
  windows: WindowNoteDeps = electronWindowNoteDeps,
): () => void {
  let stopWaits: (() => void) | undefined
  let stopTickets: (() => void) | undefined
  if (waits !== undefined) {
    const tickets = new TicketNotes(new NoteDisplay<TicketNote>(waits.deps ?? electronNotifyDeps), link, registry, waits.projects, waits.matchKey)
    stopWaits = installWaitsNotifications(waits.hub, waits.projects, tickets)
    stopTickets = link?.receiveTicket?.((machineId, note) => void tickets.receive(machineId, note))
  }
  const notifier = new Notifier(deps, link === undefined ? undefined : { send: (note) => link.send(note), sessions: registry }, isRunSession)
  const notes = (note: ScheduleNote): void => {
    const { sessionId } = note
    if (sessionId === null) showWindowNote(windows, { title: note.title, body: clip(note.body), sessionId: null })
    else notifier.scheduleNote({ ...note, sessionId })
  }
  scheduleNotes = notes
  const stop = registry.observe((sessionId, event) => notifier.sessionEvent(sessionId, event))
  const onLive = (projectRoot: string, live: readonly LiveSession[]) => notifier.externalSessions(projectRoot, live)
  liveSessions.add(onLive)
  const stopReceiving = link?.receive((machineId, note) => notifier.received(machineId, note))
  return () => {
    stop()
    if (scheduleNotes === notes) scheduleNotes = null
    liveSessions.delete(onLive)
    stopReceiving?.()
    stopTickets?.()
    stopWaits?.()
  }
}

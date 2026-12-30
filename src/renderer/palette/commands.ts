// The commands of the palette (⌘K, ticket 31), built from what the window already knows: the
// workflow model, the Layout, the Sessions, the ADRs, the Projects. Nothing here keeps its own
// list of things: a Node type that exports `createLabel` (ADR-0014) gets a "New …" command the
// same way it gets an item in the Canvas menu, and every Epic, Ticket, Session, Card and ADR is a
// "go to" command because it exists.
//
// A command only asks: moving the Canvas, creating a Node and "Tidy up" go through requests the
// Canvas carries out (find/canvas-requests.ts), the rest through the same IPC calls as the buttons they
// stand for. "Ship ticket" and "Run wave" are the actions of ticket 23 (`actions.shipTicket`,
// `actions.runWave`); when they exist and whether they are active is decided by the same code the
// buttons use (canvas/actions/gates.ts), and main checks again.
// "Fix checks owner/web#118", "Resolve conflicts …" and "Address comments …" (worfy-pr-follow ticket 05,
// `actions.prFollow`) are a row per action a Ticket's PR in the PR inbox has a reason for: the same list the
// button on the Ticket Node draws (canvas/actions/PrFollow.tsx), and the same state (usePrFollowState).
// The unchecked manual checks (the profile's manual mark) of every Ticket (shared/workflow/manual-checks.ts) are rows of
// their own group, found by typing only; picking one opens the Acceptance view on that item when its queue holds it
// (worfy-acceptance ticket 06, acceptance/open.ts), else goes to its Ticket. They are read, never ticked.
// "Acceptance" (worfy-acceptance ticket 06) opens the Acceptance view, with or without a Project: it is over every
// Project of the window's Machine.
// Nothing here writes a Ticket's status or anything in the Project (ADR-0002, ADR-0005).
// "Process gate queue" (worfy-windows ticket 17, `actions.gateQueue`) is there only on the machine
// whose Profile gives it the role `serve` of the cross-machine gate; its detail counts the waiting PRs.
// "Arrange by Epic" (worfy-canvas ticket 12) asks the Canvas to line the Sessions up at their Epic
// frames (canvas/arrange-by-epic.ts), as one step of ⌘Z.
// "Re-pack" (worfy-canvas ticket 01, ADR-0075) asks the Canvas to put the Epic frames in the order
// "active first" and count their columns again.
// "Archive finished sessions now" (worfy-canvas ticket 08, ADR-0076, point 9) takes the finished
// Sessions off the Canvas by the archive's rule at once, as one step of ⌘Z (canvas/archive-now.ts).
// On the read-only screen of a Linked machine (worfy-link ticket 26, ADR-0066) the commands that
// would change the Project — New …, Tidy up, Arrange by Epic, Re-pack, Archive finished sessions now, Run wave, Ship ticket, Process gate queue, Fix checks, Resolve conflicts, Address comments — carry the read-only hint and
// their rows are inactive with it; moving the Canvas, the views and switching Projects stay active.
// "Reconnect machine…" and "Remove machine…" (worfy-link ticket 37) are a row per Linked machine,
// its name the detail: the row is the choice of the Machine. They do what the buttons of its row in
// the sidebar do — `link.reconnect`, and the confirmation of Remove (machines/MachineDialogs.tsx);
// Reconnect only for a Machine without a connection. They concern this Machine's link, not the Project.
// "Getting started" (worfy-onboarding tickets 07, 13) shows the Getting started panel again,
// expanded, and focuses it (getting-started/store.ts); with or without a Project.
// "Update worfy" (worfy-update ticket 09) is there while Update is on in this copy, with or without a
// Project: it does what the button of Settings → General → Updates does now — restarts into a built
// Update (`update.restart`, "now" or "idle"), builds the Available update (`update.install`), or,
// without one, checks ("Check now", `update.check`). It concerns this copy of worfy, not the Project.
// "worfy Guide" (worfy-guide ticket 03, ADR-0090) opens the Guide, with or without a Project, and each
// Topic of its registry (guide/registry.ts) is a row of its own, found by typing only, that opens the
// Guide at that Topic; the test Topic only in a build that is not packaged. The registry is all the
// palette reads: the Guide's window and texts stay out of the app's first chunk.
// "Run all accepted" (worfy-autopilot-queue ticket 16) opens the Start Autopilot window over the
// Project's accepted Epics with a ready Ticket, oldest acceptance first, or says in a toast that there is
// none (autopilot/start-modal.ts); it starts a run, so a read-only screen shows it inactive.
// "Open Run history" (worfy-flight-recorder ticket 20) opens the Run history screen at the active
// Project's newest Run (flight-recorder/open.ts).
// "New Product Session" (worfy-product-session ticket 06) is an entry of its own beside "New
// session": a Session of kind `product` on Claude Code, opened in the Session view at once.
// "Pull requests" (worfy-pr-inbox ticket 03) opens the PR inbox of the active Project (pr-inbox/open.ts).
// "Open changes" (worfy-changes-view tickets 03 and 08) is a row per Ticket with a branch or in work, the Ticket its detail:
// it opens the Changes view of the Ticket over the whole main area, as the button Changes of the card does
// (changes/open.ts). A read of git, so a read-only screen keeps it.
// "Open code story" (worfy-code-stories ticket 10) is a row per Epic with its `story.md` and per Ticket with the story of
// its PR (`stories/<NN>-<slug>.md`), the Epic or the Ticket its detail: it opens that story in the Story view, as the
// "Code story" buttons of the Epic frame and the Ticket card do (stories/open.ts). A read, so a read-only screen keeps it.
// "Open epic overview" (worfy-epic-overview ticket 05) is a row per Epic, a closed one too, the Epic its detail: it opens
// the Epic overview over the whole main area (epic-overview/open.ts). A read, so a read-only screen keeps it.
// "Library" (worfy-results ticket 06) opens Library over any view, the Canvas too, on the Results of the open Project
// (results/library-store.ts). A read, so a read-only screen keeps it.
// "Add habit…" (worfy-habits ticket 06) shows the Session view and opens the popover of its chip «Habits · N» with the
// focus in the new Habit's field (session/HabitsChip.tsx, habits-asks.ts); without a running Session of the Project there is no
// chip, and the row says so. A window of a Linked machine has no such command: the Habit channels are local.
// "Show weekly analytics" (worfy-insights ticket 12) opens the view of worfy's developer once this computer has the key.
// Without one it is found by its whole name alone, and opens the field for the key in Settings (insights/week/store.ts).
import type { AdrEntry } from '../../shared/ipc/docs'
import type { ProjectView } from '../../shared/ipc/projects'
import type { HistorySession } from '../../shared/ipc/claude-home'
import type { GateQueueView } from '../../shared/ipc/gate-queue'
import type { PrInboxRow, PrInboxSnapshot } from '../../shared/ipc/pr-inbox'
import type { PrFollowAction } from '../../shared/projects/action-templates'
import { isPhone, type LinkedMachineView } from '../../shared/ipc/link'
import type { UpdateSnapshot } from '../../shared/ipc/update'
import { failureReason } from '../../shared/ipc/channels'
import { epicNodeId, shownOnCanvas, SOURCE_NODE_KINDS, ticketNodeId } from '../../shared/layout/derived'
import type { LayoutNode } from '../../shared/layout/types'
import { SHORTCUTS } from '../../shared/shortcuts'
import type { Ticket, WorkflowModel } from '../../shared/workflow/types'
import { openAcceptance } from '../acceptance/open'
import { runAllAccepted } from '../autopilot/start-modal'
import { hasRunWave, hasShipTicket } from '../canvas/actions/gates'
import { prFollowChoices, prFollowTitle } from '../canvas/actions/pr-follow-choices'
import { archiveFinishedNow } from '../canvas/archive-now'
import { hasChangesSubject, openChanges } from '../changes/open'
import { requestRepack } from '../canvas/sources/epics'
import { showNodeSaid } from '../canvas/show-node'
import { createCanvasNode, focusCanvasNode, openAdr, requestArrangeByEpic, requestTidyUp, setTagFilter, type TagFilter } from '../find/canvas-requests'
import { kindLabel, nodeTitle, normalizeQuery, type Rankable } from '../find/search-index'
import { openEpicOverview } from '../epic-overview/open'
import { openGettingStarted } from '../getting-started/store'
import { shownTopics } from '../guide/registry'
import { openGuide, useGuide } from '../guide/store'
import { askForKey } from '../insights/week/store'
import { invoke, windowMachine } from '../ipc'
import { askRemoveMachine } from '../machines/machine-dialogs'
import { linkStateNow, reconnectMachine } from '../machines/useMachines'
import { openProject } from '../projects/useProjects'
import { openLibrary } from '../results/library-store'
import { epicStoryPath, openStoryFile, ticketStoryPath } from '../stories/open'
import { openAddHabit } from '../session/habits-asks'
import { openOrchestrator, setView } from '../session/navigation'
import { startNewSession, type NewSession } from '../session/new-session'
import { openHealthCheck, openSettings, openSettingsSearch } from '../settings/settings-window'
import { openFirstRun } from '../shell/first-run-store'
import type { ShellView } from '../shell/Toolbar'
import { openView, VIEW_BUTTONS, WEEK_ENTRY, type ViewButtonEntry } from '../shell/views'
import { label } from '../shortcuts/match'
import { openShortcuts } from '../shortcuts/shortcuts-window'
import { checkForUpdateNow, installUpdateTelling, RESTART_LABEL, restartIntoUpdate, updateStep, updateVersionLabel, useUpdateStore } from '../update/store'

export type CommandGroup = 'Action' | 'Go to' | 'View' | 'Project' | 'Manual check'

/** An action of ticket 23, or of worfy-pr-follow ticket 05, whose state the palette row works out, like the button on the Canvas. */
export type CommandGate =
  | { kind: 'ship-ticket'; projectId: string; ticket: Ticket; tickets: readonly Ticket[] }
  | { kind: 'run-wave'; projectId: string; epic: string; tickets: readonly Ticket[] }
  | { kind: 'pr-follow'; projectId: string; row: PrInboxRow; action: PrFollowAction }

export interface PaletteCommand extends Rankable {
  id: string
  group: CommandGroup
  /** Resolves to a reason when it failed (the palette shows it), to undefined when it worked. */
  run: () => Promise<string | undefined> | undefined
  gate?: CommandGate | undefined
  /** Shown only for a query: the palette opened with an empty field leaves it out (forQuery). */
  queryOnly?: boolean | undefined
  /** Shown only while the field holds its whole title: nobody else is to come upon it (forQuery). */
  wholeNameOnly?: true | undefined
  /** Set on a read-only screen for a command that would change the Project: the row is inactive with this hint. */
  readOnly?: string | undefined
  /** Concerns this Machine or this copy of worfy: the same command in every Project, so it runs once over all of them (running.ts). */
  anyProject?: true | undefined
}

/** A "New …" item of the Canvas menu (canvas/overlays/create-items.ts). */
export interface PaletteCreateItem {
  label: string
  kind: string
}

export interface CommandContext {
  project: ProjectView | undefined
  projects: readonly ProjectView[]
  view: ShellView
  model: WorkflowModel | undefined
  layoutNodes: readonly LayoutNode[]
  history: readonly HistorySession[]
  adrs: readonly AdrEntry[]
  tagFilter: TagFilter | null
  createItems: readonly PaletteCreateItem[]
  /** The read-only hint of the window's screen (useReadOnly); null or absent — the Project can be changed. */
  readOnly?: string | null | undefined
  /** The Project's PR inbox (usePrInbox); absent, off or without the Tickets' PRs — no "Fix checks" and the like. */
  prInbox?: PrInboxSnapshot | undefined
  /** The Project's cross-machine gate queue (useGateQueue); absent — not read (yet), no command. */
  gateQueue?: GateQueueView | undefined
  /** Now, in milliseconds, for the age of the oldest wait; Date.now() when absent. */
  now?: number | undefined
  /** The Linked machines of this Machine; absent — as the renderer has them now (linkStateNow). */
  linked?: readonly LinkedMachineView[] | undefined
  /** main's Update snapshot (update/store.ts); null — not answered yet; absent — as the window has it now. */
  update?: UpdateSnapshot | null | undefined
  /** What "Show weekly analytics" does here (useWeekCommand); null or absent: there is no such command. */
  week?: 'view' | 'key' | null | undefined
}

const nn = (num: number): string => String(num).padStart(2, '0')

/** The kinds whose Nodes the "go to Session" commands cover; the rest are plain Nodes. */
const SESSION_KINDS = new Set(['session', 'orchestrator'])
/** Kinds that are not worth a "go to": drawn by a source, or an anchor without content. */
const SKIPPED_KINDS = new Set([...SOURCE_NODE_KINDS, 'binding-anchor'])

/** Shows the Canvas and centers it on a Node; an archived or hidden Node is brought back first, as the sidebar does. */
function goToNode(projectId: string, node: Parameters<typeof showNodeSaid>[1], fallbackId?: string): undefined {
  setView('canvas')
  if (shownOnCanvas(node)) focusCanvasNode(projectId, node.id, fallbackId)
  else
    void showNodeSaid(projectId, node).then((shown) => {
      if (shown) focusCanvasNode(projectId, node.id, fallbackId)
    })
  return undefined
}

function sessionTitle(node: LayoutNode, history: readonly HistorySession[]): string {
  const sessionId = typeof node.data.sessionId === 'string' ? node.data.sessionId : undefined
  const recorded = sessionId === undefined ? undefined : history.find((each) => each.sessionId === sessionId)?.title
  if (recorded !== undefined) return recorded
  if (node.kind === 'orchestrator') return 'Orchestrator'
  return sessionId === undefined ? 'New session' : `Session ${sessionId.slice(0, 8)}`
}

/** How long ago `since` was, in whole hours, or minutes under an hour. */
function age(since: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000))
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`
}

/** The detail of "Process gate queue": how many PRs wait and since when, or why the queue is unknown. */
export function gateQueueDetail(queue: GateQueueView, now: number): string {
  if (queue.gh.state === 'failed') return `gh failed: ${queue.gh.reason}`
  const [oldest] = queue.waiting
  if (oldest === undefined) return 'queue empty'
  const count = queue.waiting.length === 1 ? '1 PR waiting' : `${queue.waiting.length} PRs waiting`
  return `${count}, oldest ${age(oldest.since, now)}`
}

/** Makes a Session and opens it; resolves to the reason, as the palette says it, when main refuses. */
async function makeSession(what: NewSession): Promise<string | undefined> {
  const refused = await startNewSession(what)
  return refused === undefined ? undefined : failureReason('sessions.new', refused)
}

function actionCommands({ project, createItems, readOnly, gateQueue, now }: CommandContext): PaletteCommand[] {
  if (!project) return []
  const projectId = project.id
  const hint = readOnly ?? undefined
  const commands: PaletteCommand[] = [
    {
      id: 'new:session',
      group: 'Action',
      title: 'New session',
      detail: "in the Project's root",
      readOnly: hint,
      // As "New session" in the sidebar: the Session opens with the focus in its field (session/new-session.ts).
      run: () => makeSession({ projectId }),
    },
    {
      id: 'new:product-session',
      group: 'Action',
      title: 'New Product Session',
      detail: "the Product owner's advisor, on Claude Code",
      readOnly: hint,
      // As "New Product Session" in the sidebar. No Vendor: a Product Session runs on Claude Code only (main refuses any other).
      run: () => makeSession({ projectId, kind: 'product' }),
    },
  ]
  for (const item of createItems) {
    commands.push({
      id: `new:${item.kind}`,
      group: 'Action',
      title: item.label,
      readOnly: hint,
      run: () => {
        setView('canvas')
        createCanvasNode(projectId, item.kind)
        return undefined
      },
    })
  }
  commands.push({
    id: 'tidy-up',
    group: 'Action',
    title: 'Tidy up',
    detail: 'lay out the Nodes without overlaps',
    keys: ['tidy', 'arrange', 'layout'],
    readOnly: hint,
    // The Canvas lays the Nodes out (canvas/tidy.ts) through its LayoutOps: one step of ⌘Z.
    run: () => {
      setView('canvas')
      requestTidyUp(projectId)
      return undefined
    },
  })
  commands.push({
    id: 'arrange-by-epic',
    group: 'Action',
    title: 'Arrange by Epic',
    detail: 'Sessions next to their Epic frames',
    keys: ['arrange by epic', 'group sessions', 'sessions by epic'],
    readOnly: hint,
    // The Canvas menu carries the request out (canvas/arrange-by-epic-command.ts) through the Canvas's LayoutOps: one step of ⌘Z.
    run: () => {
      setView('canvas')
      requestArrangeByEpic(projectId)
      return undefined
    },
  })
  commands.push({
    id: 'repack',
    group: 'Action',
    title: 'Re-pack',
    detail: 'Epic frames: active first, columns counted again',
    keys: ['repack', 'epic frames', 'columns'],
    readOnly: hint,
    // The Canvas writes the frames' order and columns (sources/epics.ts) through its LayoutOps: one step of ⌘Z.
    run: () => {
      setView('canvas')
      requestRepack(projectId)
      return undefined
    },
  })
  commands.push({
    id: 'archive-finished',
    group: 'Action',
    title: 'Archive finished sessions now',
    detail: 'by the archive rule; 24 h while Settings → Canvas says Never',
    keys: ['archive', 'finished sessions', 'clean up'],
    readOnly: hint,
    run: () => archiveFinishedNow(projectId),
  })
  if (gateQueue?.role === 'serve') {
    commands.push({
      id: 'gate-queue',
      group: 'Action',
      title: 'Process gate queue',
      detail: gateQueueDetail(gateQueue, now ?? Date.now()),
      keys: ['gate queue', ...(gateQueue.label === null ? [] : [gateQueue.label])],
      readOnly: hint,
      // The same call as "Process gate queue" in the Project menu (shell/sidebar/ProjectsSection.tsx).
      run: async () => {
        const result = await invoke('actions.gateQueue', { projectId })
        return result.ok ? undefined : failureReason('actions.gateQueue', result.error)
      },
    })
  }
  // «Add habit…» (worfy-habits ticket 06): the popover of the chip «Habits · N» under the input field of the Session view,
  // with the focus in the new Habit's field (session/HabitsChip.tsx). The chip is there only for a running Session
  // of a Project; a window of a Linked machine has none (the Habit channels are local), so it has no command either.
  if (windowMachine() === null) {
    commands.push({
      id: 'add-habit',
      group: 'Action',
      title: 'Add habit…',
      detail: 'A phrase worfy adds to each of your messages',
      keys: ['habit', 'habits', 'add habit', 'always do'],
      run: () => {
        if (!openAddHabit()) return Promise.resolve('Open a running Session of this Project first: its Habits are under the input field.')
        setView('session')
        return undefined
      },
    })
  }
  return commands
}

function workflowActionCommands({ project, model, readOnly, prInbox }: CommandContext): PaletteCommand[] {
  if (!project || !model || model.error !== null) return []
  const projectId = project.id
  const hint = readOnly ?? undefined
  const commands: PaletteCommand[] = [
    {
      id: 'run-all-accepted',
      group: 'Action',
      title: 'Run all accepted',
      detail: 'Autopilot over the accepted Epics, one after another',
      keys: ['autopilot', 'accepted epics', 'queue of epics'],
      readOnly: hint,
      run: () => runAllAccepted(projectId, model),
    },
  ]
  for (const epic of model.epics) {
    // Only where the Epic frame has the button (canvas/actions/gates.ts).
    if (!hasRunWave(epic.epic, model.tickets)) continue
    commands.push({
      id: `run-wave:${epic.epic}`,
      group: 'Action',
      title: `Run wave ${epic.epic}`,
      detail: epic.title ?? undefined,
      keys: [`run wave ${epic.epic}`],
      gate: { kind: 'run-wave', projectId, epic: epic.epic, tickets: model.tickets },
      readOnly: hint,
      run: async () => {
        const result = await invoke('actions.runWave', { projectId, epic: epic.epic })
        return result.ok ? undefined : failureReason('actions.runWave', result.error)
      },
    })
  }
  for (const ticket of model.tickets) {
    // Only where the Ticket has the button (canvas/actions/gates.ts).
    if (!hasShipTicket(ticket)) continue
    const ref = `${ticket.epic}/${nn(ticket.num)}`
    commands.push({
      id: `ship-ticket:${ref}`,
      group: 'Action',
      title: `Ship ticket ${ref}`,
      detail: ticket.title,
      keys: [`ship ${ref}`, `ship ticket ${ref}`],
      gate: { kind: 'ship-ticket', projectId, ticket, tickets: model.tickets },
      readOnly: hint,
      run: async () => {
        const result = await invoke('actions.shipTicket', { projectId, epic: ticket.epic, num: ticket.num })
        return result.ok ? undefined : failureReason('actions.shipTicket', result.error)
      },
    })
  }
  for (const ticket of model.tickets) {
    // Only what the Ticket's button and its «▾» offer (canvas/actions/PrFollow.tsx).
    const ref = `${ticket.epic}/${nn(ticket.num)}`
    for (const choice of prFollowChoices(prInbox, ticket, model.tickets)) {
      const { row, action } = choice
      const title = prFollowTitle(choice)
      commands.push({
        id: `pr-follow:${action}:${row.repo}#${row.number}`,
        group: 'Action',
        title,
        detail: `${ref} — ${ticket.title}`,
        keys: [title.toLowerCase(), `${title.toLowerCase()} ${ref}`],
        gate: { kind: 'pr-follow', projectId, row, action },
        readOnly: hint,
        run: async () => {
          const result = await invoke('actions.prFollow', { projectId, repo: row.repo, pr: row.number, action })
          return result.ok ? undefined : failureReason('actions.prFollow', result.error)
        },
      })
    }
  }
  for (const ticket of model.tickets) {
    // Where the card has Changes (changes/open.ts).
    if (!hasChangesSubject(ticket)) continue
    const ref = `${ticket.epic}/${nn(ticket.num)}`
    const subject = { epic: ticket.epic, num: ticket.num }
    // The view only reads git and changes no Layout: a read-only screen keeps the row active.
    commands.push({
      id: `changes:${ref}`,
      group: 'Action',
      title: 'Open changes',
      detail: `${ref} — ${ticket.title}`,
      keys: [`changes ${ref}`, `open changes ${ref}`, `diff ${ref}`],
      run: () => {
        openChanges(projectId, subject)
        return undefined
      },
    })
  }
  return commands
}

function viewCommands({ view, project, projects, layoutNodes, tagFilter, week }: CommandContext): PaletteCommand[] {
  // A row per View button of the registry (shell/views.tsx, worfy-layout ticket 01), wherever the button stands; a view
  // that shows the open Project has its row only with one. They only read, so a read-only screen keeps them active.
  // Acceptance is over every Project (worfy-acceptance ticket 06); Open Run history shows Run history even when the
  // Project last chose Work track in the Runs tab (worfy-work-track ticket 13).
  const row = (entry: ViewButtonEntry): PaletteCommand => {
    const { id, title, detail, keys, open } = entry.button.command
    return {
      id,
      group: 'View',
      title,
      detail: view === entry.id ? 'shown now' : detail,
      ...(keys === undefined ? {} : { keys: [...keys] }),
      run: () => (open !== undefined ? open(project) : openView(entry, project)),
    }
  }
  const commands: PaletteCommand[] = VIEW_BUTTONS.filter(({ button }) => button.needsProject === undefined || project !== undefined).map(row)
  if (week === 'view') commands.push(row(WEEK_ENTRY))
  if (week === 'key') {
    const { id, title } = WEEK_ENTRY.button.command
    commands.push({
      id,
      group: 'View',
      title,
      detail: 'For the developer of worfy: asks for the key',
      wholeNameOnly: true,
      run: () => {
        askForKey()
        return undefined
      },
    })
  }
  // Library (worfy-results ticket 06, ADR-0120 point 2): every Result of the open Project, a layer over any view, the
  // Canvas too. A read, so a read-only screen keeps it. The detail is its key, View ▸ Library of the app menu
  // (worfy-polish ticket 224).
  if (project !== undefined) {
    commands.push({
      id: 'library',
      group: 'View',
      title: 'Library',
      detail: label(SHORTCUTS.library),
      keys: ['library', 'results', 'code stories', 'screenshots', 'cards', 'prototypes'],
      run: () => {
        openLibrary(project.id)
        return undefined
      },
    })
  }
  // The first-run screen (worfy-harness ticket 19): always here, with or without a Project.
  commands.push({
    id: 'first-run',
    group: 'View',
    title: 'First-run checks',
    detail: 'Claude Code, tools, Harness, qmd',
    keys: ['first run', 'setup', 'checks'],
    run: () => {
      openFirstRun()
      return undefined
    },
  })
  // Health check (worfy-auth-check ticket 04, owner's decision Q1): Settings → Health, the state of
  // this Machine and its open Projects; "First-run checks" above stays the First run window's.
  commands.push({
    id: 'health-check',
    group: 'View',
    title: 'Health check',
    detail: 'Settings → Health: sign-ins, tools, GitHub access',
    keys: ['health check', 'health', 'sign-in', 'auth'],
    run: () => {
      openHealthCheck()
      return undefined
    },
  })
  // Getting started (worfy-onboarding tickets 07, 13): shows the panel again after Skip, expanded, and focuses it.
  // Always here, with or without a Project.
  commands.push({
    id: 'getting-started',
    group: 'View',
    title: 'Getting started',
    detail: 'A guided demo of worfy',
    keys: ['getting started', 'demo', 'tour'],
    run: () => openGettingStarted(),
  })
  // The Settings window (worfy-ui ticket 2): always here, with or without a Project.
  commands.push({
    id: 'settings',
    group: 'View',
    title: 'Settings…',
    detail: 'General and the other sections',
    keys: ['settings', 'preferences', 'options'],
    run: () => {
      openSettings()
      return undefined
    },
  })
  // The same window with the focus in its search field (worfy-polish ticket 555).
  commands.push({
    id: 'settings-search',
    group: 'View',
    title: 'Search settings',
    detail: 'Find a setting by its name or description',
    keys: ['search settings', 'find setting'],
    run: () => {
      openSettingsSearch()
      return undefined
    },
  })
  // The Keyboard shortcuts window (worfy-ui ticket 11): always here, with or without a Project.
  commands.push({
    id: 'shortcuts',
    group: 'View',
    title: 'Keyboard shortcuts',
    detail: label(SHORTCUTS.shortcuts),
    keys: ['shortcuts', 'keys', 'hotkeys', 'keyboard'],
    run: () => {
      openShortcuts()
      return undefined
    },
  })
  // The worfy Guide (worfy-guide ticket 03): always here, with or without a Project.
  commands.push({
    id: 'guide',
    group: 'View',
    title: 'worfy Guide',
    detail: 'Short visual help',
    keys: ['guide', 'help', 'docs', 'documentation'],
    run: () => {
      openGuide()
      return undefined
    },
  })
  for (const topic of shownTopics(useGuide.getState().build.packaged)) {
    commands.push({
      id: `guide:${topic.id}`,
      group: 'View',
      title: `Guide: ${topic.title}`,
      detail: 'worfy Guide',
      keys: [...(topic.keys ?? []), 'guide'],
      queryOnly: true,
      // Below the command it explains: "canvas" finds Switch to Canvas before Guide: Canvas.
      yields: true,
      run: () => {
        openGuide(topic.id)
        return undefined
      },
    })
  }
  if (project) {
    const projectId = project.id
    const tags = [...new Set(layoutNodes.flatMap((node) => node.tags))].sort((a, b) => a.localeCompare(b))
    for (const tag of tags) {
      commands.push({
        id: `tag:${tag}`,
        group: 'View',
        title: `Show only tag ${tag}`,
        detail: tagFilter?.projectId === projectId && tagFilter.tag === tag ? 'shown now' : undefined,
        run: () => {
          setView('canvas')
          setTagFilter({ projectId, tag })
          return undefined
        },
      })
    }
    if (tagFilter !== null && tagFilter.projectId === projectId) {
      commands.unshift({
        id: 'tag:all',
        group: 'View',
        title: 'Show all Nodes',
        detail: `now only tag ${tagFilter.tag}`,
        run: () => {
          setTagFilter(null)
          return undefined
        },
      })
    }
  }
  for (const other of projects) {
    if (other.id === project?.id) continue
    commands.push({
      id: `project:${other.id}`,
      group: 'Project',
      title: `Switch to project ${other.name}`,
      detail: other.path,
      // The same as a click on the Project in the sidebar (shell/sidebar/ProjectsSection.tsx): a
      // Project of the window's Machine, which in a window on a Linked machine is that Machine's
      // (worfy-link ticket 09), not this one's active Project.
      run: async () => {
        const failure = await openProject(windowMachine(), other.id)
        return typeof failure === 'string' ? failureReason('projects.select', failure) : undefined
      },
    })
  }
  return commands
}

function goToCommands({ project, model, layoutNodes, history, adrs, readOnly }: CommandContext): PaletteCommand[] {
  if (!project) return []
  const projectId = project.id
  // The Orchestrator's Session view (worfy-polish ticket 25), whether it runs or not: picking the row
  // starts an Orchestrator that does not run. Its Node's own row below centers the Canvas on it.
  const commands: PaletteCommand[] = [
    {
      id: 'go-to:orchestrator',
      group: 'Go to',
      title: 'Orchestrator',
      detail: 'Session view',
      keys: ['orchestrator', 'go to orchestrator'],
      run: () => openOrchestrator(projectId),
    },
  ]
  if (model && model.error === null) {
    for (const epic of model.epics) {
      commands.push({
        id: `epic:${epic.epic}`,
        group: 'Go to',
        title: epic.title ?? epic.epic,
        detail: `Epic ${epic.epic}`,
        keys: [epic.epic],
        run: () => goToNode(projectId, { id: epicNodeId(epic.epic), hidden: false }),
      })
    }
    for (const ticket of model.tickets) {
      const ref = `${ticket.epic}/${nn(ticket.num)}`
      commands.push({
        id: `ticket:${ref}`,
        group: 'Go to',
        title: ticket.title,
        detail: ref,
        keys: [nn(ticket.num), String(ticket.num), ref, `${ticket.epic}/${ticket.num}`],
        // A Ticket of a collapsed frame, or a done one in the folded stack, is not a Node: its frame is centered instead.
        run: () => goToNode(projectId, { id: ticketNodeId(ticket.epic, ticket.num), hidden: false }, epicNodeId(ticket.epic)),
      })
    }
  }
  for (const node of layoutNodes) {
    if (SKIPPED_KINDS.has(node.kind)) continue
    // An archived or hidden Node comes back before the Canvas goes to it: a change of the Project.
    const showHint = shownOnCanvas(node) ? undefined : (readOnly ?? undefined)
    if (SESSION_KINDS.has(node.kind)) {
      const sessionId = typeof node.data.sessionId === 'string' ? node.data.sessionId : undefined
      commands.push({
        id: `node:${node.id}`,
        group: 'Go to',
        title: sessionTitle(node, history),
        detail: node.kind === 'orchestrator' ? 'Orchestrator' : 'Session',
        keys: sessionId === undefined ? undefined : [sessionId, sessionId.slice(0, 8)],
        run: () => goToNode(projectId, node),
        readOnly: showHint,
      })
      continue
    }
    const title = nodeTitle(node)
    const label = kindLabel(node.kind)
    commands.push({
      id: `node:${node.id}`,
      group: 'Go to',
      title: title ?? (node.kind === 'card' ? `Card ${typeof node.data.cardId === 'string' ? node.data.cardId : node.id}` : label),
      detail: title === null ? undefined : label,
      keys: node.kind === 'card' ? [typeof node.data.cardId === 'string' ? node.data.cardId : node.id] : undefined,
      run: () => goToNode(projectId, node),
      readOnly: showHint,
    })
  }
  for (const adr of adrs) {
    commands.push({
      id: `adr:${adr.path}`,
      group: 'Go to',
      title: adr.title,
      detail: `ADR ${adr.number}`,
      keys: [adr.number, String(Number(adr.number)), `adr ${adr.number}`, `adr-${adr.number}`],
      run: () => {
        openAdr(projectId, adr.path)
        return undefined
      },
    })
  }
  return commands
}

/**
 * A row per unchecked manual check of every Ticket of the Project: "<epic> NN · <text>".
 * Picking it opens the Acceptance view on that item when its queue holds it (worfy-acceptance ticket 06), else goes to
 * the Ticket's Node, as the Ticket's own "Go to" row does. Rows only for a query: dozens of open checks would bury the
 * other commands of the empty palette.
 */
function manualCheckCommands({ project, model }: CommandContext): PaletteCommand[] {
  if (!project || !model || model.error !== null) return []
  const projectId = project.id
  const commands: PaletteCommand[] = []
  for (const ticket of model.tickets) {
    const ref = `${ticket.epic}/${nn(ticket.num)}`
    // The manual checks and the manual items of the Evidence are the same items in the same file order: the n-th
    // check is the n-th manual item, whose number the Acceptance queue knows it by. Absent from an older model.
    const manualItems = (ticket.evidence ?? []).filter((item) => item.manual)
    ;(ticket.manualChecks ?? []).forEach((check, index) => {
      if (check.checked) return
      const item = manualItems[index]?.index
      commands.push({
        id: `manual-check:${ref}:${index}`,
        group: 'Manual check',
        title: `${ticket.epic} ${nn(ticket.num)} · ${check.text}`,
        queryOnly: true,
        run: () => {
          if (item !== undefined && openAcceptance({ projectId, epic: ticket.epic, num: ticket.num, item })) return undefined
          return goToNode(projectId, { id: ticketNodeId(ticket.epic, ticket.num), hidden: false }, epicNodeId(ticket.epic))
        },
      })
    })
  }
  return commands
}

/** "Reconnect machine…" for each linked computer without a connection (worfy dials no phone), "Remove machine…" for each Linked machine. */
function machineCommands({ linked }: CommandContext): PaletteCommand[] {
  const machines = linked ?? linkStateNow()?.linked ?? []
  const commands: PaletteCommand[] = []
  for (const machine of machines) {
    if (!isPhone(machine.platform) && (machine.certificateChanged || machine.state !== 'online')) {
      commands.push({
        id: `machine-reconnect:${machine.id}`,
        group: 'Action',
        title: 'Reconnect machine…',
        detail: machine.name,
        anyProject: true,
        run: () => reconnectMachine(machine.id),
      })
    }
  }
  for (const machine of machines) {
    commands.push({
      id: `machine-remove:${machine.id}`,
      group: 'Action',
      title: 'Remove machine…',
      detail: machine.name,
      run: () => {
        askRemoveMachine(machine.id)
        return undefined
      },
    })
  }
  return commands
}

/**
 * "Update worfy" while Update is on: restart, build or check, as the state allows. A refused build is
 * a toast, as from the chip, and the palette closes (worfy-update ticket 16). While something works
 * a built Update's "Update worfy" waits for the quiet, and "Restart now" is next to it.
 */
function updateCommands({ update }: CommandContext): PaletteCommand[] {
  const snapshot = update === undefined ? useUpdateStore.getState().snapshot : update
  if (snapshot === null || !snapshot.enabled) return []
  const step = updateStep(snapshot)
  const commands: PaletteCommand[] = [
    {
      // An id per action: the row selected for a check must not become a restart under the person's Enter.
      id: `update-${step.kind}`,
      group: 'Action',
      title: 'Update worfy',
      detail:
        step.kind === 'restart'
          ? step.when === 'now'
            ? 'ready — restart'
            : 'ready — restart when idle'
          : step.kind === 'install'
            ? `worfy ${updateVersionLabel(snapshot, step.version)} available`
            : 'check for a new version',
      keys: ['update', 'upgrade', 'new version', 'check now'],
      anyProject: true,
      run: () => (step.kind === 'restart' ? restartIntoUpdate(step.when) : step.kind === 'install' ? installUpdateTelling(snapshot) : checkForUpdateNow()),
    },
  ]
  // While something works "Update worfy" waits for the quiet; "Restart now" next to it does not (worfy-continuity ticket 08).
  if (step.kind === 'restart' && step.when === 'idle') {
    commands.push({
      id: 'update-restart-now',
      group: 'Action',
      title: RESTART_LABEL.now,
      detail: `restart into worfy ${updateVersionLabel(snapshot, step.version)}`,
      keys: ['update', 'restart', 'new version'],
      anyProject: true,
      run: () => restartIntoUpdate('now'),
    })
  }
  return commands
}

/**
 * "Open code story" for each Epic with its story and each Ticket with the story of its PR (worfy-code-stories ticket 10).
 * Opened from outside the views, so Esc goes to the Canvas, as before (worfy-project-panel ticket 10).
 */
function storyCommands({ project, model }: CommandContext): PaletteCommand[] {
  if (!project || !model || model.error !== null) return []
  const projectId = project.id
  const commands: PaletteCommand[] = []
  for (const epic of model.epics) {
    const path = epicStoryPath(epic)
    if (path === null) continue
    commands.push({
      id: `code-story:${epic.epic}`,
      group: 'View',
      title: 'Open code story',
      detail: `Epic ${epic.epic}`,
      keys: [`code story ${epic.epic}`, `story ${epic.epic}`],
      run: () => openStoryFile(projectId, path, 'outside'),
    })
  }
  for (const ticket of model.tickets) {
    const path = ticketStoryPath(
      model.epics.find((epic) => epic.epic === ticket.epic),
      ticket.num,
    )
    if (path === null) continue
    const ref = `${ticket.epic}/${nn(ticket.num)}`
    commands.push({
      id: `code-story:${ref}`,
      group: 'View',
      title: 'Open code story',
      detail: `${ref} — ${ticket.title}`,
      keys: [`code story ${ref}`, `story ${ref}`],
      run: () => openStoryFile(projectId, path, 'outside'),
    })
  }
  return commands
}

/**
 * "Open epic overview" for each Epic of the Project, a closed one too (worfy-epic-overview ticket 05): the Epic overview
 * over the main area, opened from outside the views, so Esc goes to the Canvas. A read, so a read-only screen keeps it.
 */
function epicOverviewCommands({ project, model }: CommandContext): PaletteCommand[] {
  if (!project || !model || model.error !== null) return []
  const projectId = project.id
  return model.epics.map((epic) => ({
    id: `epic-overview:${epic.epic}`,
    group: 'View',
    title: 'Open epic overview',
    detail: `Epic ${epic.epic}`,
    // 'epic overview' as a key too: the Topic Workflow of the Guide has it, and a Topic yields to a command of its words.
    keys: ['epic overview', `epic overview ${epic.epic}`, `overview ${epic.epic}`, `spec ${epic.epic}`],
    run: () => {
      openEpicOverview(projectId, epic.epic, 'outside')
      return undefined
    },
  }))
}

/** The commands the palette ranks for `query`: with an empty field, those without `queryOnly`; one with `wholeNameOnly` for its title alone. */
export function forQuery(commands: readonly PaletteCommand[], query: string): readonly PaletteCommand[] {
  const typed = normalizeQuery(query)
  return commands.filter((command) => (command.wholeNameOnly === true ? typed === normalizeQuery(command.title) : typed !== '' || command.queryOnly !== true))
}

/**
 * Every command for the window as it is now. With an empty query the palette shows them in this
 * order: actions, the view, then the things to go to.
 */
export function buildCommands(context: CommandContext): PaletteCommand[] {
  return [
    ...actionCommands(context),
    ...updateCommands(context),
    ...viewCommands(context),
    ...storyCommands(context),
    ...epicOverviewCommands(context),
    ...workflowActionCommands(context),
    ...machineCommands(context),
    ...goToCommands(context),
    ...manualCheckCommands(context),
  ]
}

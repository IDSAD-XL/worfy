// The Assistant's section in the running app (worfy-assistant ticket 14): one AssistantWindow over the app's attention core,
// duties, proposals, journal of actions and usage ledger, with the section's own file under worfy's data root; and the
// Assistant's system notifications, which follow its view. src/main/ipc/assistant.ts hands the view to the windows;
// src/main/index.ts starts the notifications after the attention core and stops them on `will-quit`.
//
// What waits on the Linked machines (worfy-assistant ticket 18, linked.ts) is read over the link at the start, on every
// look and on every change RemoteCalls tells of (a connection, an unlink, a change of access), and shown read-only. The
// other Machine of a pair with one Assistant is not among them: its items are in the list, read by ../home/joined-app.ts.
//
// The conversation reaches the Assistant's Session of ticket 10 (src/main/assistant/session/app.ts, appAssistant) while
// it runs: the switch of Settings → Assistant (ticket 15) starts it; while it is off a message is refused with ASSISTANT_OFF.
import { powerMonitor } from 'electron'
import { withLedgerShare, type LimitsShareEstimate } from '../../../shared/assistant/budget'
import { workHoursOf } from '../../../shared/assistant/schedule/settings'
import { systemNoticesOf } from '../../../shared/assistant/settings'
import { assistantReveal, assistantWaiting } from '../../../shared/ipc/assistant'
import { assistantHomeTell } from '../../../shared/ipc/assistant-home-view'
import { appLimits } from '../../agent/limits'
import { sharedNodeSessions } from '../../agent/app-node-sessions'
import { sharedRegistry } from '../../agent/app-registry'
import type { Client } from '../../clients'
import { appNow } from '../../clock'
import { emit } from '../../ipc/index'
import { layoutStore, savedNodes } from '../../layout/store'
import { appRemoteCalls, callOn } from '../../link/remote-calls'
import { appLinkService, onAppLinkStart } from '../../link/service'
import { electronWindowNoteDeps, openNote } from '../../notify'
import { projectStore } from '../../projects/store'
import { scheduleStore } from '../../schedules/store'
import { appSettingsStore } from '../../settings/store'
import { dataRoot } from '../../storage/paths'
import { lastCalibration } from '../../usage/last-calibration'
import { actionJournalFile, actionJournalPath } from '../actions/journal'
import { appAssistantUsage } from '../budget/ledger'
import { appDuties } from '../duties/app'
import { appAssistantHome, appOffFor } from '../home/app'
import { appHomeForward, appNodeThere, appSelf, appStartThere, PREPARED_VENDOR, startHomeForward } from '../home/forward-app'
import { appJoinedCore, appJoinedProjects, appNodeOf, appPartnerItems, assistantWorksElsewhere, startPartnerItems } from '../home/joined-app'
import { isHomeHere } from '../home/record'
import { noteForOther, reaches, tellThere, ToldHere } from '../home/tell'
import { appProposals } from '../proposals/book'
import { applySettingsChange } from '../settings/panel'
import { appAssistantIntro } from '../intro/app'
import { appAssistant, onAssistantRun, onChatCompacting } from '../session/app'
import { appChatQuestions } from '../session/question'
import { appJiraSiteOf } from '../sources/jira-sites-app'
import { appAssistantSummary, startAssistantSummary } from '../summary/app'
import { AssistantNotices } from './notices'
import { LinkedWaits } from './linked'
import { AssistantReveal } from './reveal'
import { chatStepsFolder, chatStepsPath } from './steps'
import { windowStateFile, windowStatePath } from './store'
import { AssistantWindow, type AssistantConversation } from './view'

/** How often the section looks again without a change: snoozes that fall due, the journal, the usage, the work hours. */
export const WINDOW_LOOK_MS = 60_000

let shared: AssistantWindow | null = null
let sharedReveal: AssistantReveal<Client> | null = null
let sharedLinked: LinkedWaits | null = null
let sharedTold: ToldHere | null = null

/**
 * What waits on the Linked machines in the running app: every one of the link service that is a computer (nothing waits
 * on a phone, worfy-mobile ticket 02), online while RemoteCalls has a connection to it; none while the link has not started.
 */
export function appLinkedWaits(): LinkedWaits {
  sharedLinked ??= new LinkedWaits({
    machines: () => {
      const service = appLinkService()
      const calls = appRemoteCalls()
      if (service === undefined || calls === undefined) return []
      const online = new Map(calls.machines().map((machine) => [machine.id, machine.online]))
      return service.linkedComputers().map((machine) => ({ id: machine.id, name: machine.name, online: online.get(machine.id) ?? false }))
    },
    partner: () => appAssistantHome().record()?.partner ?? null,
    call: (machine) => callOn(machine, assistantWaiting.name),
  })
  return sharedLinked
}

/**
 * The Assistant while it runs; null while it is off (ticket 10, appAssistant). The switch of Settings → Assistant (ticket
 * 15) turns it on; while it is off the section says «Assistant is off on this machine» and refuses a message.
 */
function runningAssistant(): AssistantConversation | null {
  return appAssistant()
}

/**
 * The Assistant's share of each Limits window now: `cost-share`, and the 7-day window's by the Limits ledger once its
 * last calibration has an estimate (worfy-limits-ledger ticket 10; owner's decision 2026-11-28, Q8 (a)). The section
 * and Settings → Assistant (settings/app.ts) both show it.
 */
export function assistantShares(): LimitsShareEstimate[] {
  const ledger = appAssistantUsage()
  return withLedgerShare(ledger.limitsShare(appLimits().snapshot()), lastCalibration(), ledger.snapshot().calls, appNow())
}

/** Whether the Canvas of a Project of this Machine has the Node, archived or not; a layout.json that cannot be read now says nothing against it. */
export function appHasNode(projectId: string, nodeId: string): boolean {
  const projects = projectStore()
  if (!projects.list().some((project) => project.id === projectId)) return false
  try {
    return savedNodes(projectId, projects.dataDir(projectId))?.some((node) => node.id === nodeId) ?? false
  } catch {
    return true
  }
}

/** The section of the running app, made on first use. */
export function appAssistantWindow(): AssistantWindow {
  shared ??= new AssistantWindow({
    now: appNow,
    // With the items of the other Machine of the pair (worfy-assistant-home ticket 02).
    core: appJoinedCore,
    duties: appDuties(),
    projects: appJoinedProjects,
    elsewhere: assistantWorksElsewhere,
    proposals: appProposals(),
    // What was done on the other Machine of the pair too, by time.
    journal: () => {
      const own = actionJournalFile(actionJournalPath(dataRoot()), appNow).lines()
      const there = appPartnerItems().journal()
      return there.length === 0 ? own : [...own, ...there].sort((a, b) => a.at - b.at)
    },
    record: (line) => actionJournalFile(actionJournalPath(dataRoot()), appNow).append(line),
    usage: () => {
      const ledger = appAssistantUsage()
      const summary = ledger.summary()
      return { today: summary.day.total.tokens, week: summary.week.total.tokens, shares: assistantShares() }
    },
    workHours: () => workHoursOf(appSettingsStore().get()),
    // A card «before → after» reads the settings and the duties as they are, and its Apply (ticket 15) and Undo (ticket
    // 25) change them.
    settings: {
      now: () => ({ settings: appSettingsStore().get(), duties: appDuties().look([], { countShown: false }).duties, projects: appJoinedProjects() }),
      apply: (change) => applySettingsChange(change, { duties: appDuties(), setSettings: (patch) => void appSettingsStore().set(patch) }),
    },
    store: windowStateFile(windowStatePath(dataRoot())),
    steps: chatStepsFolder(chatStepsPath(dataRoot())),
    assistant: runningAssistant,
    questions: appChatQuestions(),
    nodeOf: appNodeOf,
    start: (projectId, text) => {
      const view = sharedNodeSessions().create(projectId, undefined, PREPARED_VENDOR)
      sharedRegistry().get(view.sessionId).send(text)
      return { nodeId: view.nodeId, sessionId: view.sessionId }
    },
    startThere: appStartThere,
    hasNode: appHasNode,
    nodeThere: appNodeThere,
    siteOf: appJiraSiteOf,
    projectOfSchedule: (id) => scheduleStore().list().find((schedule) => schedule.id === id)?.projectId ?? null,
    log: (message, error) => console.warn(message, error),
    linked: () => appLinkedWaits().snapshot(),
    summaryText: () => appAssistantSummary()?.view() ?? { shown: null, writing: false, problem: null },
    // The one offer to turn the Assistant on (worfy-assistant ticket 16).
    offer: () => appAssistantIntro().offer(),
    offFor: appOffFor,
  })
  return shared
}

/** The reveal of a clicked notification in the running app: the windows that follow the section, and what waits. */
export function appAssistantReveal(): AssistantReveal<Client> {
  sharedReveal ??= new AssistantReveal<Client>()
  return sharedReveal
}

/** Raises worfy's window (or opens one) and has it show the Assistant's section. */
function reveal(): void {
  openNote({ title: '', body: '', sessionId: null })
  appAssistantReveal().request((client) => emit(client, assistantReveal, {}))
}

/** The system notifications of this Machine, by its own switch and focus. */
const noticeParts = {
  focused: electronWindowNoteDeps.focused,
  show: electronWindowNoteDeps.show,
  reveal,
  allowed: () => systemNoticesOf(appSettingsStore().get()),
}

/** The seconds since the person last used this computer, whatever app had the input. */
const idleSeconds = (): number => powerMonitor.getSystemIdleTime()

/** What the other Machine of the pair, where the Assistant works, asks this one to tell of (worfy-assistant-home ticket 07). */
export function appToldHere(): ToldHere {
  sharedTold ??= new ToldHere({ ...noticeParts, idleSeconds })
  return sharedTold
}

/** Puts the text of each finished wake of the Assistant into the section's conversation; answers the stop. */
export function followAssistantRuns(window: AssistantWindow): () => void {
  return onAssistantRun((run) => {
    try {
      window.noteWakeRun(run)
    } catch (error) {
      console.warn('[assistant] the text of a wake was not kept', error)
    }
  })
}

/**
 * Starts the section's watch of the core, the duties and the proposals, a look every WINDOW_LOOK_MS, the writer of the
 * text of Summary (worfy-polish 370) and the Assistant's system notifications. Answers the function that stops them.
 */
export function startAssistantWindow(): () => void {
  const window = appAssistantWindow()
  const notices = new AssistantNotices({
    ...noticeParts,
    told: { read: () => window.noticed(), write: (ids) => window.keepNoticed(ids) },
    there: tellThere({
      partner: () => {
        const record = appAssistantHome().record()
        return record !== null && isHomeHere(record) ? record.partner : null
      },
      idleSeconds,
      reached: (machine) => reaches(appLinkService(), machine),
      noteFor: (item) => noteForOther(window, sharedRegistry(), appSelf().id, item),
      call: (machine, note, goes) => callOn(machine, assistantHomeTell.name, note, { once: goes }),
    }),
  })
  const look = (): void => {
    try {
      notices.look(window.view())
    } catch (error) {
      console.warn('[assistant] the notifications could not look at the items', error)
    }
  }
  const stopWatch = window.watch()
  const stopRuns = followAssistantRuns(window)
  const stopCompacting = onChatCompacting(() => window.changed())
  const stopQuestions = appChatQuestions().onChange(() => window.changed())
  const stopLook = window.subscribe(look)
  // A deleted Session Node lets its suggestion start another; one brought back does not.
  const stopLayout = layoutStore().onChange(({ op }) => {
    if (op.op === 'remove' || op.op === 'create') window.changed()
  })
  const stopLinked = followLinkedWaits(appLinkedWaits(), window)
  const stopPartner = startPartnerItems()
  const stopForward = startHomeForward()
  const stopSummary = startAssistantSummary(window)
  const timer = setInterval(() => {
    try {
      window.tick()
    } catch (error) {
      console.warn('[assistant] the snoozes could not be looked at', error)
    }
    window.changed()
    void appLinkedWaits().refresh()
    appPartnerItems().look()
    appHomeForward().look()
  }, WINDOW_LOOK_MS)
  timer.unref?.()
  look()
  return () => {
    clearInterval(timer)
    stopLook()
    stopLayout()
    stopWatch()
    stopRuns()
    stopCompacting()
    stopQuestions()
    stopLinked()
    stopPartner()
    stopForward()
    stopSummary()
  }
}

/**
 * The section hears of each change of what the Linked machines answered, and reads them afresh now and on every `changed`
 * of RemoteCalls: a connection opened or closed, a Machine unlinked, and its `projects-access` message — so access
 * switched Off, or back to Read only, shows at once. The link service may start after the section. One read runs at a
 * time; a change during it reads once more after it. Answers the function that stops it.
 */
function followLinkedWaits(linked: LinkedWaits, window: AssistantWindow): () => void {
  const stopChanged = linked.subscribe(() => window.changed())
  let running = false
  let again = false
  const read = (): void => {
    if (running) {
      again = true
      return
    }
    running = true
    void linked.refresh().finally(() => {
      running = false
      if (!again) return
      again = false
      read()
    })
  }
  let unfollow: (() => void) | null = null
  const follow = (): void => {
    unfollow?.()
    unfollow = null
    const calls = appRemoteCalls()
    if (calls === undefined) return
    calls.on('changed', read)
    unfollow = () => calls.off('changed', read)
    read()
  }
  const stopStart = onAppLinkStart(follow)
  // A pair made or ended: its other Machine leaves the list, or comes back into it.
  const stopHome = appAssistantHome().onChange(read)
  follow()
  read()
  return () => {
    stopStart()
    stopHome()
    unfollow?.()
    stopChanged()
  }
}

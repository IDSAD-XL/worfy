import { randomUUID } from 'node:crypto'
// First of the app's own modules: those imported below subscribe to `will-quit` as they load.
import './quit-listeners'
// Before every module that makes a store over the data folder as it loads.
import { checkCopyRefused } from './check-copy-start'
import { app, BrowserWindow, ipcMain, powerMonitor } from 'electron'
import { bindingWorkflowOf } from '../shared/binding/resolve'
import { quitGraceChanged } from '../shared/ipc/quit-grace'
import { updateChanged } from '../shared/ipc/update'
import { prInboxNotifyOf, sessionArchiveOf } from '../shared/settings/app-settings'
import { sweepCheckCopies } from './acceptance/check-copy'
import { startCheckCopySide } from './acceptance/check-copy-side'
import { followUse } from './acceptance/stable-builds'
import { sharedOrchestratorContinue, startOrchestrators } from './agent/app-orchestrators'
import { madeRegistry, sharedLiveSessions, sharedRegistry } from './agent/app-registry'
import { installLimitsRefresh } from './agent/limits-usage'
import { pruneSessionStates } from './agent/session-states'
import { setTurnCostSink } from './agent/turn-cost'
import { appUserModelId } from './app-id'
import { appAssistantUsage, ledgerTurnCostSink } from './assistant/budget/ledger'
import { startAttentionCore } from './assistant/core/app'
import { startAssistantHome } from './assistant/home/app'
import { startHomeMove } from './assistant/home/move-app'
import { startPairServing } from './assistant/home/serve-app'
import { chatWorking, onChatWork } from './assistant/session/chat-work'
import { startAssistantWindow } from './assistant/window/app'
import { startAssistantSwitch } from './assistant/session/switch'
import { startCheckScheduler } from './assistant/schedule/app'
import { appJiraCheck, appSourceCheck, sourceChecks } from './assistant/sources/app'
import { registerSlackCheck } from './assistant/sources/slack'
import { registerJiraCheck } from './assistant/sources/jira'
import { toEveryWindow } from './broadcast'
import { stopLiveBrowsers } from './browser/live'
import { browserProfilePartitions } from './browser/profiles'
import { buildLabel } from './build-number'
import { installCardRuntime } from './cards/protocol'
import { cardStore } from './cards/store'
import { isCheckCopy, unlessCheckCopy } from './check-copy-mode'
import { mainClock, setAppClock } from './clock'
import { openAppLog } from './diagnostics/app-log'
import { ignoreStdioErrors } from './diagnostics/closed-stdio'
import { installMemoryWatch } from './diagnostics/memory-watch-app'
import { installProcessGone } from './diagnostics/process-gone'
import { reportUncaughtToStderr } from './diagnostics/uncaught-stderr'
import { BindingSignalReader } from './claude-home/binding-signals'
import { appAgentIndex } from './claude-home/subagents'
import { installDevDockIcon } from './dock-icon'
import { installImageProtocol } from './images/protocol'
import { appImageStore } from './images/stores'
import { bundledHarnessVersion } from './harness/bundled'
import { refreshLimitsBridge } from './harness/status-line-app'
import { appAcceptance, appStableUse, sittingMaySend } from './ipc/acceptance'
import { startInsights } from './insights'
import { integrationStore } from './integrations/store'
import { continueCutOffRuns, existingAutopilot, sharedAutopilot } from './ipc/autopilot'
import { liveSessionListeners, type LiveSessionsListener } from './ipc/claude-home'
import { sharedGateQueue } from './ipc/gate-queue'
import { appPrInboxSource, startPrInbox } from './ipc/pr-inbox'
import { startGettingStarted } from './ipc/getting-started'
import { appInstaller, onHarnessInstalled } from './ipc/harness'
import { appUrlMatcher, emit, registerIpc } from './ipc/index'
import { useProjectWordStore } from './ipc/projects'
import { appUpdate, startUpdateChecks } from './ipc/update'
import { readOnlyForEarlierLinks } from './jira/link'
import { appNoteLink } from './link/notes'
import { linkedMachinesMet } from './link/first-connection'
import { appLinkService, onAppLinkStart, startAppLink, stopLinkOnQuit } from './link/service'
import { appMaskingStore } from './masking/store'
import { installAppMenu } from './menu'
import { workflowHub } from './ipc/workflow'
import { archiveRegistry, archiveSettings, archiveStamps, archiveTickMs, AutoArchiver, sessionBindings, startAppArchiver } from './layout/archive'
import { bindingStore } from './layout/bindings'
import { layoutStore } from './layout/store'
import { saveCanvases, unsavedCanvases } from './layout/unsaved'
import { appWaitsSources, electronNotifyDeps, followAppLinkPauses, installGateQueueNotifications, installNotifications, installPrInboxNotifications } from './notify'
import { startAppWatchdog } from './perf/watchdog'
import { projectStore } from './projects/store'
import { appSubagentCalls, followShutdown, OpenCalls, QUIT_HALT_TURN_MS, QuitGrace, quitSteps, setAppQuitGrace } from './quit-grace'
import { quietWindows } from './quiet-windows'
import { clearLinkedPrototypes, linkedPrototypesDir } from './results/linked-prototypes'
import { startSchedules } from './schedules/app'
import { startWindowsBackground } from './schedules/tray'
import { registerAppSchemes } from './schemes'
import { appSettingsStore } from './settings/store'
import { checkDataFolder, inStep, reportStartupFailure } from './startup-failure'
import { dataRoot, diagnosticsDir, setBuildKind } from './storage/paths'
import { claudeHomes } from './storage/vendor-homes'
import { updateGitHub } from './update/github'
import { installHarnessAfterUpdate } from './update/harness-after-update'
import { HarnessLagChecks } from './update/harness-lag'
import { followCopyCommands } from './update/left-commands'
import { updateEnabled } from './update/stable-copy'
import { updateDir, updateStateFile } from './update/state'
import { appCodexBindingSignals } from './vendors/codex/binding'
import { appCodexSessions, codexSessionsListeners, type CodexSessionsListener } from './vendors/codex/sessions-on-canvas'
import { codexThreadTimes } from './vendors/codex/thread-times'
import { appWindows } from './sign-in-windows'
import { createMainWindow, installWebPolicy, rendererEntry } from './window'

// Before anything else runs: an uncaught exception's stack reaches stderr before Electron's error box
// blocks the main thread (diagnostics/uncaught-stderr.ts). And a failed write to stdout or stderr (a
// shell or console that started worfy and ended) is no reason for that box: every error of the two
// streams is dropped (diagnostics/closed-stdio.ts).
reportUncaughtToStderr()
ignoreStdioErrors()

// A dev run keeps its state in a folder of its own, apart from the stable copy of worfy.app that
// runs Autopilot over worfy itself. Set before the first dataRoot() call.
setBuildKind(app.isPackaged ? 'packaged' : 'dev')

// main's clock for the archive, the Limits and the Run history: the machine's, or WORFY_NOW in a dev run,
// which the e2e tests set to pin the date (src/main/clock.ts). Set before anything reads it.
setAppClock(mainClock({ packaged: app.isPackaged, env: process.env }))

// First of all, the data folder: when WORFY_DATA_DIR names a file, the single-instance lock below
// cannot be taken in it, and the start would end as "another worfy already runs" with exit code 0.
// A refused Check copy (check-copy-start.ts) is ending already and touches none.
if (!checkCopyRefused && dataFolderUsable()) {
  // Electron's own files (caches, local storage) go under worfy's data root too, so a test run
  // with a temporary WORFY_DATA_DIR leaves nothing in the real data folder (Application Support on
  // macOS, %APPDATA% on Windows).
  app.setPath('userData', dataRoot())

  // One process per data root: Electron keys the lock on userData, set just above. Two processes
  // over one folder would overwrite each other's limits.json and bindings.json, so a second start
  // (the dist/ build while the stable copy runs, or a second `pnpm dev`) hands over and quits.
  if (app.requestSingleInstanceLock()) {
    start()
  } else {
    console.error(`[worfy] another worfy already runs over ${app.getPath('userData')}; quitting`)
    app.quit()
  }
}

/**
 * Starts the link service in the background. A failure — a port that cannot be taken, a key that
 * cannot be read — never stops worfy: it is a warning in the log, and appLinkProblem() keeps it for
 * the UI of worfy-link ticket 02.
 *
 * Quitting stops it (worfy-link ticket 02) in `will-quit`, after every `before-quit` wait (the
 * quit's coordinator's included, quit-grace.ts) is over: stopLinkOnQuit.
 */
function startLink(): void {
  const warn = (error: unknown): void => console.warn(`[link] the link service did not start: ${error instanceof Error ? error.message : String(error)}`)
  try {
    startAppLink({ buildKind: app.isPackaged ? 'packaged' : 'dev', buildVersion: bundledHarnessVersion() ?? app.getVersion() }).catch(warn)
  } catch (error) {
    warn(error)
  }
  stopLinkOnQuit(app)
}

/** Whether the data folder is usable; when it is not, the start is reported as failed. */
function dataFolderUsable(): boolean {
  try {
    inStep('checkDataFolder', () => checkDataFolder(dataRoot()))
    return true
  } catch (error) {
    reportStartupFailure(error)
    return false
  }
}

/** Calls `stop` as worfy quits; nothing for a service that did not start. */
function onQuit(stop: (() => void) | undefined): void {
  if (stop !== undefined) app.on('will-quit', stop)
}

/** Ends a Check copy: nothing in it is worth the questions and the waits of a quit, and its folder goes with it. */
function endCheckCopy(): void {
  app.exit(0)
}

function start(): void {
  // Before every other listener of the quit (installQuitGrace below holds it).
  if (isCheckCopy()) app.on('before-quit', () => endCheckCopy())

  // worfy's own log (worfy-insights ticket 01), before anything else of the start prints: the data folder is usable and
  // this process alone runs over it. The labelled warnings and errors of main, what it did not catch and the errors of
  // the windows go to <data folder>/diagnostics/app.log, which stays on this computer. The quit only writes the counts: the
  // log stays on for what the later steps of the quit print.
  const { log } = openAppLog({ dir: diagnosticsDir() })
  app.on('will-quit', () => log.flush())

  // The main-thread watchdog (worfy-perf ticket 03): early, so a block during the start is logged too. Each block over
  // 200 ms becomes a line of <data folder>/diagnostics/main-thread.log, which stays on this computer.
  app.on('will-quit', startAppWatchdog(diagnosticsDir(), buildLabel()))

  // The commands of this copy a worfy that fell over left at work: stopped, for an Update could not replace the copy
  // (worfy-polish ticket 604). Before the first command of this one. Not a startup step: worfy runs without it.
  unlessCheckCopy('followCopyCommands', () => {
    if (updateEnabled({ packaged: app.isPackaged, execPath: process.execPath, env: process.env })) void followCopyCommands(updateStateFile())
  })

  // True once the startup below has created the first window.
  let started = false

  // The quit's coordinator (quit-grace.ts, worfy-continuity ticket 04), first of every `before-quit`: it holds the
  // quit until the external calls of the Sessions have their result (60 s at most), the agents have stopped and
  // each Autopilot Run has written run-suspended. Its calls are followed from the registry's start (below).
  const openCalls = new OpenCalls()
  const grace = installQuitGrace(openCalls, bringWindow)

  // Windows: worfy in the background while Schedules are active, and the login item (worfy-schedules ticket 11,
  // schedules/tray.ts). «Open worfy» of the tray icon brings the window back, or opens one.
  // A Check copy ends with its window, on macOS too.
  const { background, stop: stopBackground } = unlessCheckCopy('startWindowsBackground', () => startWindowsBackground(bringWindow)) ?? {
    background: { startsHidden: () => false, start: () => undefined, allClosed: endCheckCopy },
    stop: undefined,
  }
  onQuit(stopBackground)

  // WORFY_QUIET_WINDOWS=1, e2e tests only (quiet-windows.ts): worfy never comes to the front, has no
  // Dock icon, and Chromium keeps painting its transparent window; WORFY_KEEP_PAINTING=1, every e2e
  // start, keeps the painting switches alone. Switches count only before ready, and the activation
  // policy is set before anything can show the Dock icon.
  const quiet = quietWindows()
  for (const name of quiet.chromiumSwitches) app.commandLine.appendSwitch(name)
  // A Check copy keeps no cookie worth a key: Chromium leaves the Keychain of the person alone.
  if (isCheckCopy()) app.commandLine.appendSwitch('use-mock-keychain')
  if (quiet.activationPolicy !== null) app.setActivationPolicy(quiet.activationPolicy)

  // The second process quits; the running one comes to the front instead (not in quiet mode).
  app.on('second-instance', () => {
    // An Integration's sign-in window is not worfy's window: a second start brings the main one, or opens it.
    const [window] = appWindows(BrowserWindow.getAllWindows())
    if (window !== undefined) {
      if (window.isMinimized()) window.restore()
      if (quiet.takesFocus) window.focus()
      return
    }
    // No window yet means startup is still on its way to the first one; after it, a start with
    // every window closed opens one, as clicking the Dock icon does.
    if (started) createMainWindow()
  })

  // Cards get their own origin on worfy-card:// (ticket 25), the images worfy keeps come by
  // worfy-image:// (worfy-ui ticket 28); a scheme's privileges are set only before ready.
  registerAppSchemes()

  // Windows: before the first window and the first notification, or the notifications do not show
  // or carry no name and icon of worfy (app-id.ts, worfy-windows ticket 11).
  const appId = appUserModelId(process.platform, app.isPackaged, process.execPath)
  if (appId !== null) app.setAppUserModelId(appId)

  void app
    .whenReady()
    .then(async () => {
      // Each step runs in inStep(), so a failure names the step it happened in (startup-failure.ts).
      // First, so a renderer or helper process that ends during the start is recorded too.
      inStep('installProcessGone', () => installProcessGone())
      inStep('installAppMenu', () => installAppMenu())
      // Before the first window, so a dev run never shows the Electron icon in the Dock with it.
      // Not a step that can fail the start: it turns its own failures into a warning (dock-icon.ts).
      installDevDockIcon()
      // Handlers go in before the first window, so its first call never finds a channel missing.
      // Calls are accepted only from the renderer location the window itself loads. A dev run whose
      // ELECTRON_RENDERER_URL is not an http(s) URL fails here, named as the dev server load it is.
      const isAppUrl = inStep('loadURL', () => appUrlMatcher(rendererEntry()))
      // The own word lists of Masking (worfy-prompt-privacy tickets 04, 05): the 0600 file of the Masking store, read on
      // first use, so this does no I/O and is not a step that can fail the start. Before the handlers, so
      // projects.masking.words.* never answer that the store is missing.
      useProjectWordStore(appMaskingStore())
      await inStep('registerIpc', () => registerIpc(ipcMain, { isTrustedSender: isAppUrl }))
      // The status line bridge in the Harness home, brought up to this build's after an Update
      // (worfy-harness-standalone ticket 04): packaged builds only, and only the copy the user's
      // statusLine runs. Not a step that can fail the start: refreshBridge never throws.
      unlessCheckCopy('refreshLimitsBridge', () => refreshLimitsBridge())
      // Navigation, new windows and permissions for every page, the window and its Cards alike.
      // A Browser's <webview> attaches only on the partition of a Browser profile of a Project of
      // this Machine (worfy-browser ticket 03), read at each attach: a deleted profile's is refused.
      inStep('installWebPolicy', () => installWebPolicy(isAppUrl, () => browserProfilePartitions(projectStore().list().map((project) => project.id))))
      // The checks of Browser sleep (worfy-browser ticket 05) start with the first screen a window reports.
      app.on('will-quit', stopLiveBrowsers)
      // A window that gets the focus fetches the main branch of the watched Projects, at most once in 30 s
      // (worfy-polish ticket 118, ADR-0107: the workflow is read from that branch).
      app.on('browser-window-focus', () => workflowHub.focus())
      // The days the Stable copy is used on, for "Accept by use" (worfy-guided-acceptance ticket 08).
      unlessCheckCopy('followUse', () => {
        const stableUse = appStableUse()
        if (stableUse !== null) followUse(app, () => void stableUse())
      })
      inStep('installCardRuntime', () => installCardRuntime((host) => cardStore().locate(host)))
      // The copies of sent images (worfy-ui ticket 28) and the images on each Project's Canvas
      // (worfy-canvas ticket 23, src/main/layout/images.ts).
      inStep('installImageProtocol', () => installImageProtocol(appImageStore))
      // The cost of every turn worfy runs other than the Assistant's own goes to the Assistant's usage ledger, for its
      // share of the Limits windows (worfy-assistant ticket 27, src/main/agent/turn-cost.ts): before the first Session.
      setTurnCostSink(ledgerTurnCostSink(appAssistantUsage))
      // The calls the quit waits for, from the first Session on (quit-grace.ts).
      sharedRegistry().observe(openCalls.sink)
      // A shutdown of the system suspends the Runs without the grace (quit-grace.ts), on Windows through each
      // window's `session-end`: installed before the first window.
      followShutdown({ platform: process.platform, power: powerMonitor, windows: app }, () => void grace.shutdown())
      // Before the first window: its creation is what opens the active Project's Orchestrator.
      inStep('startOrchestrators', () => startOrchestrators())
      // Notifications when a Session ends its turn or asks for permission (ticket 21), here and on
      // the Linked machines once the link has started (worfy-link ticket 13).
      // With them, the notification of a PR in the cross-machine gate queue that has waited over an
      // hour (worfy-windows ticket 17), for the Projects in worfy's list; and the notification of a
      // Ticket of those Projects that comes to wait for the owner (worfy-pipeline tickets 06 and 09:
      // read from the workflow hub, which watches the Ticket files and polls no gh or git).
      inStep('installNotifications', () => {
        onQuit(unlessCheckCopy('installNotifications', () => installNotifications(sharedRegistry(), liveSessionListeners, electronNotifyDeps, appNoteLink(), appWaitsSources())))
        onQuit(unlessCheckCopy('installGateQueueNotifications', () => installGateQueueNotifications(sharedGateQueue(), () => projectStore().list())))
        // The PR inbox of each Project of this Machine (worfy-pr-inbox ticket 02): a GitHub search every 5 minutes,
        // focused or not; a Project with `"prInbox": false` or without a repository on GitHub runs no gh.
        onQuit(unlessCheckCopy('startPrInbox', () => startPrInbox()))
        // Its notifications (worfy-pr-inbox ticket 07): a new review request or reply, one per PR and event, while no
        // window has focus and `prInboxNotify` is on. Installed after the reader: the first read is the baseline.
        onQuit(unlessCheckCopy('installPrInboxNotifications', () => installPrInboxNotifications(appPrInboxSource(), () => projectStore().list(), () => prInboxNotifyOf(appSettingsStore().get()))))
        // "Link a machine" paused after too many failed pairing attempts (worfy-link ticket 28), for
        // the app's link once it has started.
        onQuit(unlessCheckCopy('followAppLinkPauses', () => followAppLinkPauses(onAppLinkStart, appLinkService)))
      })
      // The daily Report of worfy's own errors (worfy-insights tickets 02 and 05, ADR-0130): counted and sent only with the
      // address of a server, and only once the person was told. Not a startup step: worfy runs without it.
      try {
        onQuit(unlessCheckCopy('startInsights', () => startInsights()))
      } catch (error) {
        console.error('[insights] the count of errors did not start', error)
      }
      // The memory of the computer while Sessions work (worfy-polish ticket 550): a warning that names the Session that
      // uses it, before the system stops apps. Not a startup step: worfy runs without it.
      try {
        onQuit(unlessCheckCopy('installMemoryWatch', () => installMemoryWatch()))
      } catch (error) {
        console.error('[memory] the watch did not start', error)
      }
      // The automatic archive of finished Sessions (worfy-canvas ticket 07, ADR-0076): main runs it
      // for a Project of this Machine when it first reads the Project's Layout — the first window
      // below opens the active one — and then every 10 minutes. A Project nobody opens stays unread.
      // Before the first window, so its first read is heard. Not a startup step: worfy runs without
      // it, as without the link.
      try {
        app.on('will-quit', installAutoArchive())
      } catch (error) {
        console.error('[archive] the automatic archive did not start', error)
      }
      // The copies of Linked machines' prototypes the viewer showed (worfy-results ticket 13): none outlives the run of
      // worfy that fetched it, not even after a crash. Before the first window, so no viewer is open yet; never throws.
      void clearLinkedPrototypes(linkedPrototypesDir(dataRoot()))
      // The journals of the Sessions' states (worfy-agent-turn ticket 02) are kept 35 days after their last write: older
      // ones go at each start. Off the main thread's own work; never throws.
      void pruneSessionStates()
      // Getting started (worfy-onboarding ticket 06): its state read before the first window, so a
      // new or an existing user is decided before the user can add a Project, and its steps marked
      // from the app's events from now on. Not a startup step: worfy runs without it.
      try {
        app.on('will-quit', startGettingStarted())
      } catch (error) {
        console.error('[getting-started] Getting started did not start', error)
      }
      // The Jira links of a worfy from before worfy-jira ticket 04: their Integration becomes Read only for the Project's
      // Sessions, once, before a Session starts. Not a startup step: worfy runs without it.
      try {
        readOnlyForEarlierLinks(projectStore().list().map((project) => projectStore().dataDir(project.id)), () => integrationStore().list())
      } catch (error) {
        console.error('[jira] the earlier Jira links were not set to Read only', error)
      }
      // Where the Assistant works, when this Machine shares one with a Linked machine (worfy-assistant-home ticket 01):
      // the record and `assistant.on` agree before the scheduler of the checks and the switch of the Assistant below read
      // the setting, or a move cut off by a crash would leave two at work. Not a startup step: worfy runs without it.
      try {
        onQuit(unlessCheckCopy('startAssistantHome', () => startAssistantHome()))
      } catch (error) {
        console.error('[assistant] where the Assistant works was not checked', error)
      }
      // The scheduler of the Assistant's checks of sources (worfy-assistant ticket 04): it pauses while the Mac
      // sleeps and catches up on waking and after a restart. Not a startup step: worfy runs without it.
      try {
        onQuit(unlessCheckCopy('startCheckScheduler', () => startCheckScheduler(powerMonitor)))
      } catch (error) {
        console.error('[assistant] the scheduler of the checks did not start', error)
      }
      // The Slack check (worfy-assistant ticket 12): on the scheduler, about every 10 minutes once the user turns it on,
      // and only while its duty is enabled, as the Jira check below (worfy-polish 446).
      try {
        unlessCheckCopy('registerSlackCheck', () => registerSlackCheck(sourceChecks(), appSourceCheck))
      } catch (error) {
        console.error('[assistant] the Slack check was not registered', error)
      }
      // The Jira check (worfy-assistant ticket 13): changes in the user's issues through their claude.ai connector, once
      // an hour by default and only once the person turns it on. Not a startup step: worfy runs without it.
      try {
        onQuit(unlessCheckCopy('registerJiraCheck', () => registerJiraCheck(sourceChecks(), appJiraCheck())))
      } catch (error) {
        console.error('[assistant] the Jira check was not registered', error)
      }
      // The Acceptance queue (worfy-acceptance ticket 01): main follows the Tickets of every Project for it from the
      // start, over the workflow hub, so a Sent decision whose line came meanwhile is dropped and the first window gets
      // the queue at once. Not a startup step: worfy runs without it.
      try {
        const acceptance = appAcceptance()
        acceptance.start()
        app.on('will-quit', () => void acceptance.stop())
      } catch (error) {
        console.error('[acceptance] the Acceptance queue did not start', error)
      }
      // The attention core of the Assistant (worfy-assistant ticket 03): the events of every Project as items. Not a
      // startup step: worfy runs without it.
      try {
        onQuit(unlessCheckCopy('startAttentionCore', () => startAttentionCore()))
      } catch (error) {
        console.error('[assistant] the attention core did not start', error)
      }
      // The scheduler of the Schedules (worfy-schedules ticket 05): after the core, whose items its runs raise, and after
      // the notifications. It deals with the dates missed while worfy was closed at once, and with those the Mac slept
      // through on waking. Not a startup step: worfy runs without it.
      try {
        onQuit(unlessCheckCopy('startSchedules', () => startSchedules(powerMonitor)))
      } catch (error) {
        console.error('[schedules] the scheduler did not start', error)
      }
      // The Assistant's section and its own notifications (worfy-assistant ticket 14): after the core, whose items they show.
      try {
        onQuit(unlessCheckCopy('startAssistantWindow', () => startAssistantWindow()))
      } catch (error) {
        console.error('[assistant] the section of the Assistant did not start', error)
      }
      // The closed list for the Assistant of the other Machine of the pair, or that Machine's duties from the one here
      // (worfy-assistant-home ticket 04): after the core, whose items it works on.
      try {
        onQuit(unlessCheckCopy('startPairServing', () => startPairServing(powerMonitor)))
      } catch (error) {
        console.error('[assistant] the work for the other Machine of the pair did not start', error)
      }
      // The move of the Assistant to the other Machine of a pair and back (worfy-assistant-home ticket 05): after the
      // section, whose file moves with it, and before the switch, which must not find what is left of an ended pair.
      try {
        onQuit(unlessCheckCopy('startHomeMove', () => startHomeMove()))
      } catch (error) {
        console.error('[assistant] the move of the Assistant between two Machines did not start', error)
      }
      // The switch of the Assistant (worfy-assistant ticket 15): after the core and the section, it starts the
      // Assistant when the person turned it on in Settings → Assistant, and follows the switch. Off by default.
      try {
        onQuit(unlessCheckCopy('startAssistantSwitch', () => startAssistantSwitch(powerMonitor)))
      } catch (error) {
        console.error('[assistant] the switch of the Assistant did not start', error)
      }
      // The Update checks of the Stable copy (worfy-update ticket 01, ADR-0089): GitHub without
      // sign-in, 10 s after the start and then every hour; in any other build nothing runs. Not a
      // startup step: worfy runs without it.
      try {
        onQuit(unlessCheckCopy('startUpdateChecks', () => startUpdateChecks()))
      } catch (error) {
        console.error('[update] the Update checks did not start', error)
      }
      // The Harness of this copy after an Update or a roll back, without a second dialog, and then
      // whether the installed Harness is behind (worfy-update ticket 05). After the Update checks
      // started: their start has read the result of the last restart, restart.json included. Not
      // awaited and not a startup step: the first window comes meanwhile, and worfy runs without it.
      try {
        onQuit(unlessCheckCopy('startHarnessAfterUpdate', () => startHarnessAfterUpdate()))
      } catch (error) {
        console.error('[update] the Harness after an Update did not start', error)
      }
      // The Limits asked from Claude Code every 30 minutes, at zero model tokens, while the
      // Sessions and the status line bring nothing fresh (limits-usage.ts). Not a startup step:
      // without it the Limits keep their passive sources.
      unlessCheckCopy('installLimitsRefresh', () => {
        installLimitsRefresh().then(onQuit, (error: unknown) => console.error('[limits] the usage refresh did not start', error))
      })
      // A Check copy knows what it is to show before its window asks (worfy-guided-acceptance ticket 06).
      if (isCheckCopy()) startCheckCopySide(endCheckCopy)
      // A page that fails to load is reported by createMainWindow itself, as step loadURL or
      // loadFile, and only for this first window; windows opened later only log such a failure.
      // A start at sign-in on Windows with the background on and an Active Schedule opens no window, only the tray icon
      // (worfy-schedules ticket 11, schedules/tray.ts); every other start opens the window.
      if (!background.startsHidden(process.argv)) inStep('createMainWindow', () => createMainWindow({ firstOfStart: true }))
      started = true
      background.start()
      // The Autopilot Runs a restart cut off go on in their journals, or wait for Resume or Discard (worfy-continuity
      // ticket 06): after the first window, whose creation opens the active Project's Orchestrator. Not a startup step:
      // worfy runs without it. They ask the Linked machines first, once those had a moment to connect (worfy-polish 287).
      unlessCheckCopy('continueCutOffRuns', () => {
        const continueRuns = async (): Promise<void> => {
          sharedAutopilot().followLink((limitMs) => linkedMachinesMet(limitMs))
          try {
            await continueCutOffRuns()
          } finally {
            // The answers of the owner that wait for a Run to end (worfy-guided-acceptance ticket 03): which Runs go on is known now.
            await sittingMaySend(sharedAutopilot())
          }
        }
        void continueRuns().catch((error: unknown) => console.error('[autopilot] the Runs cut off by the restart were not continued', error))
      })
      // The link with other Machines (worfy-link ticket 01), after the handlers it serves over the
      // network, and only once the start has succeeded: a start that failed opens nothing to the
      // network. Not a startup step: worfy runs without it (startLink).
      unlessCheckCopy('startLink', () => startLink())
      // The Check copies an earlier worfy left when it fell over (worfy-guided-acceptance ticket 06): their processes and folders go.
      unlessCheckCopy('sweepCheckCopies', () => {
        void sweepCheckCopies(projectStore().list().map(({ id }) => projectStore().dataDir(id))).catch((error: unknown) => console.warn('[acceptance] the check copies of an earlier start were not removed', error))
      })

      app.on('activate', () => {
        if (appWindows(BrowserWindow.getAllWindows()).length === 0) createMainWindow()
      })
    })
    .catch((error: unknown) => {
      // A malformed handler module or a channel handled twice (ADR-0006) must stop the start, not
      // leave a Dock icon without a window: say which step broke and exit with a non-zero code.
      reportStartupFailure(error)
    })

  // The last window closed quits worfy except on macOS, and except on Windows while it stays in the background for an
  // Active Schedule: then the tray icon shows (worfy-schedules ticket 11, schedules/tray.ts).
  app.on('window-all-closed', () => background.allClosed())
}

/** Brings worfy's window to the front, or opens one; a page that crashed is loaded again, or the window would stay blank. */
function bringWindow(): void {
  const [window] = appWindows(BrowserWindow.getAllWindows())
  if (window === undefined) {
    createMainWindow()
    return
  }
  if (window.webContents.isCrashed()) window.webContents.reload()
  if (window.isMinimized()) window.restore()
  window.focus()
}

/**
 * Makes the app's quit coordinator over the app's registry, its record of live Sessions and Autopilot — each as
 * made when the quit comes, none made for it — and Auto-continue of the Orchestrators' turns, and registers it in
 * `before-quit`. Its window goes to every window; its question about what the quit would lose needs one, so `openWindow`
 * brings it, also after the last one was closed.
 */
function installQuitGrace(calls: OpenCalls, openWindow: () => void): QuitGrace {
  const grace = new QuitGrace({
    ...quitSteps(() => {
      const made = madeRegistry()
      return {
        registry: made?.registry,
        live: made?.live,
        autopilot: existingAutopilot(),
        continuer: made === null ? null : sharedOrchestratorContinue(),
        haltTurnMs: QUIT_HALT_TURN_MS,
      }
    }),
    calls,
    // The calls of the Sessions' Subagents, from their transcripts (worfy-continuity ticket 07).
    subagentCalls: appSubagentCalls(() => madeRegistry()?.registry.list() ?? []),
    unsaved: saveCanvases,
    stillUnsaved: unsavedCanvases,
    chatWorks: chatWorking,
    show: (view) => {
      toEveryWindow((target) => emit(target, quitGraceChanged, view))
      if (view?.stage === 'asking') openWindow()
    },
    quit: () => app.quit(),
  })
  setAppQuitGrace(grace)
  layoutStore().onSaving(() => grace.canvasesChanged())
  onChatWork(() => grace.chatChanged())
  app.on('before-quit', (event) => grace.beforeQuit(event))
  return grace
}

/** The workflow subscriber of the automatic archive (src/main/workflow/watch.ts). */
const ARCHIVE_WORKFLOW_SUBSCRIBER = 'auto-archive'

/**
 * Starts the automatic archive (src/main/layout/archive.ts) over the app's stores: the Layouts, the
 * Projects of this Machine, the registry under the Claude home, the Sessions worfy runs, the
 * workflow models, the Bindings and the Setting of Settings → Canvas, read at every run. The
 * registry watchers' reads of live Sessions, and the windows' lists of the Codex ones, bring a resumed
 * Session back. It is the app's archiver, which «Archive finished sessions now» asks (runningArchiver).
 * Returns the function that stops it.
 */
function installAutoArchive(): () => void {
  const registry = archiveRegistry({ homes: claudeHomes })
  // The signals are read in the worker thread of the transcript index, as bindings.signals reads them (worfy-perf ticket 04).
  const reader = new BindingSignalReader({ index: appAgentIndex })
  // This Machine's own call (RegistryRoot): it sees what a window of the Project sees.
  const local = (path: string) => ({ path, local: true })
  // A Codex Session has no Claude transcript: its signals come from its thread, among the Codex Sessions
  // the windows list (ticket 41). That list was made by the claudeHome handlers at registerIpc, with
  // their roots; these roots are used only when it was not.
  const codexBinding = appCodexBindingSignals(appCodexSessions((root) => registry.roots(local(root))))
  /** Projects whose last read of Bindings asked another Vendor: no stamp tells that its files changed, so every tick runs them. */
  const vendorAsked = new Set<string>()
  const archiver = new AutoArchiver({
    store: layoutStore(),
    projects: () => projectStore().list(),
    live: (project) => registry.live(local(project.path)),
    history: async (project) => (await registry.sessions(local(project.path))).history,
    codexHistory: codexThreadTimes(),
    running: () => new Set(sharedRegistry().list().filter((session) => session.state !== 'closed').flatMap((session) => (session.sdkSessionId === null ? [session.sessionId] : [session.sessionId, session.sdkSessionId]))),
    // Read from live-sessions.json at the first question, so the first run knows them, before continuity.ts decides.
    waiting: (projectId) => sharedLiveSessions().waitingNodes(projectId),
    messageWaits: (projectId, nodeId) => sharedLiveSessions().messageWaits(projectId, nodeId) !== false,
    workflow: async (project) => bindingWorkflowOf(await workflowHub.open(project.path, { id: ARCHIVE_WORKFLOW_SUBSCRIBER, send: () => undefined })),
    bindings: (project, sessionIds, workflow) => {
      vendorAsked.delete(project.id)
      return sessionBindings(project, sessionIds, workflow, {
        stored: (projectId) => bindingStore().get(projectId).bindings,
        transcriptPath: (root, sessionId) => registry.transcriptPath(local(root), sessionId),
        signals: (path) => reader.file(path, false),
        vendorSignals: (root, sessionId) => {
          vendorAsked.add(project.id)
          return codexBinding.session(root, sessionId)
        },
      })
    },
    settings: () => archiveSettings(sessionArchiveOf(appSettingsStore().get())),
    batchId: randomUUID,
    worktreeFailures: () => registry.worktreeFailures(),
    stamps: archiveStamps({
      registry,
      stored: (projectId) => bindingStore().get(projectId).bindings,
      heldWorkflow: async (project) => {
        if (vendorAsked.has(project.id)) return null
        const model = await workflowHub.model(project.path)
        return model === null ? null : bindingWorkflowOf(model)
      },
    }),
  })
  const onLive: LiveSessionsListener = (projectRoot, live) => archiver.noteLive(projectRoot, live)
  liveSessionListeners.add(onLive)
  const onCodex: CodexSessionsListener = (projectRoot, sessions) => archiver.noteCodex(projectRoot, sessions)
  codexSessionsListeners.add(onCodex)
  const stop = startAppArchiver(archiver, archiveTickMs(process.env))
  return () => {
    stop()
    liveSessionListeners.delete(onLive)
    codexSessionsListeners.delete(onCodex)
    void workflowHub.drop(ARCHIVE_WORKFLOW_SUBSCRIBER)
  }
}

/**
 * The Harness of this copy at the start after an Update or a roll back (src/main/update/harness-after-update.ts),
 * through the app's one installer, so it never runs beside an install of the toolbar or the first-run
 * screen; then the check of "Harness out of date" (src/main/update/harness-lag.ts), first when that
 * install has ended, then every hour, and again after each install that answers `done`. Only while
 * Update is on, as the rest of Update. Returns the stop of the check.
 */
function startHarnessAfterUpdate(): () => void {
  if (!updateEnabled({ packaged: app.isPackaged, execPath: process.execPath, env: process.env })) return () => undefined
  const announce = (): void => toEveryWindow((client) => emit(client, updateChanged, appUpdate().snapshot()))
  const installer = appInstaller()
  const installed = installHarnessAfterUpdate({ dir: updateDir(), stateFile: updateStateFile(), bundled: bundledHarnessVersion(), installer, onChange: announce })
  const lag = new HarnessLagChecks({
    status: () => installer.status(),
    // Only WORFY_UPDATE_API is passed, as to the Update check: the client never sees GH_TOKEN or GITHUB_TOKEN.
    client: updateGitHub({ env: { WORFY_UPDATE_API: process.env.WORFY_UPDATE_API } }),
    stateFile: () => updateStateFile(),
    onChange: announce,
  })
  const stopChecks = lag.start(installed)
  const stopListening = onHarnessInstalled(() => void lag.run())
  return () => {
    stopListening()
    stopChecks()
  }
}

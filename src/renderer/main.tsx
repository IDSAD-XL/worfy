import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
// Tokens first: every other stylesheet reads its variables.
import './theme/tokens.css'
import './theme/scrollbars.css'
import { AppShell } from './shell/AppShell'
import { ErrorBoundary } from './shell/ErrorBoundary'
import { installAssistantOffer } from './assistant/offer-notice'
import { installArchiveToasts } from './canvas/archive-toast'
import { Canvas } from './canvas/Canvas'
import { installCanvasNotSavedToasts } from './canvas/not-saved-toast'
import { installWindowErrors } from './diagnostics/window-errors'
import { guardFileDrops } from './drop-guard'
// Loaded at start: the e2e hook of the Run history screen is set while the app's scripts run (open.ts).
import { installRunStopToasts } from './flight-recorder/open'
import { installGettingStartedNotice } from './getting-started/notice'
import { windowMachine } from './ipc'
import { useShownMachine } from './machines/shown-machine'
import { useMachineName } from './machines/useMachines'
import { WithMachineNotice } from './machines/WithMachineNotice'
import { RunsView } from './flight-recorder/RunsView'
import { installLongFrameLog } from './perf/long-frames'
import { markPlatform } from './platform'
import { PipelineBoard } from './pipeline/PipelineBoard'
import { QuittingDialog } from './shell/QuittingDialog'
import { installNotSavedToasts } from './product/not-saved-toast'
import { installReviewOffers } from './projects/review-offer'
import { ProjectPreparer } from './projects/ProjectPreparer'
import { activeProject, followActiveProject, useProjects } from './projects/useProjects'
import { followStartView, setView, useCanvasLaidOut, useNavigation } from './session/navigation'
import { installQuestionToasts } from './session/question-toast'
import { SessionView } from './session/SessionView'
import { useStoryToasts } from './stories/use-story-toasts'
import { LoadingFrom } from './theme/kit/loading'
import { HintTooltips } from './theme/kit/Tooltip'
import { useScrollingMark } from './theme/scrolling-mark'
import { ToastRegion } from './toast/ToastRegion'
import { installPrInboxDigest } from './pr-inbox/digest'
import { installFixedToast } from './update/fixed-toast'
import { installUpdateToasts } from './update/toasts'
import { installHarnessClaudeToasts } from './shell/harness-claude-toasts'
import { installXcodeLicenseToast } from './shell/xcode-license-toast'
import { MemoryPressure } from './memory/MemoryPressure'
import { followFirstRunReport } from './shell/first-run-store'
import { InsightsNotice } from './insights/InsightsNotice'
import { useInsightsNotice } from './insights/store'

export function App() {
  // The toolbar shows the active Project and its branch — with the Machine's name, when the window
  // shows a Linked machine; the list itself is the sidebar's Projects section
  // (shell/sidebar/ProjectsSection.tsx).
  const active = activeProject(useProjects())
  // The toast of an Epic's Code story, once per Epic (worfy-code-stories ticket 10).
  useStoryToasts(active)
  // The thumb of the app's scrollbar while a container scrolls (theme/scrollbars.css), one listener per window.
  useScrollingMark()
  const shown = useShownMachine()
  const machine = windowMachine()
  const machineName = useMachineName(machine)
  const project = active ? { id: active.id, name: shown ? `${active.name} · ${shown.name}` : active.name, branch: active.branch ?? '—' } : undefined
  // The view is the app's, not the shell's: a double click on a Session's Node switches to the
  // Session view (session/navigation.ts). The window starts on the view «Open worfy on» names — the
  // Orchestrator's conversation by default — and a change of Project keeps it (worfy-project-panel ticket 11).
  const view = useNavigation((store) => store.view)
  const canvasLaidOut = useCanvasLaidOut((store) => store.laidOut)
  useEffect(followStartView, [])
  // What worfy sends its developer once a day, told before the first time (worfy-insights ticket 05).
  const notice = useInsightsNotice()
  // The app version is the chip at the right end of the footer (shell/footer/VersionChip.tsx).
  // The toasts of the window (toast/ToastRegion.tsx) are drawn on <body>, above every view.
  return (
    <>
      {/* Reads a Project opened for the first time while the one before it stays on screen (projects/switch-hold.ts).
          First, so that it hears a click or a key before the listeners of the views do. */}
      <ProjectPreparer />
      {/* A long wait of any view names the Machine it reads from (theme/kit/loading.ts). */}
      <LoadingFrom.Provider value={machine === null ? null : (machineName ?? 'the Linked machine')}>
        <AppShell
          project={project}
          view={view}
          onViewChange={setView}
          canvasLaidOut={canvasLaidOut}
          canvas={
            // Over the Canvas, as over the Session view, why the Linked machine's Projects cannot be reached now.
            <WithMachineNotice testId="linked-machine-notice">
              <Canvas projectId={active?.id} />
            </WithMachineNotice>
          }
          session={<SessionView projectId={active?.id} projectName={active?.name} />}
          pipeline={<PipelineBoard project={active} />}
          // The Runs tab: Run history, or the Work track of the Project (flight-recorder/RunsView.tsx).
          history={<RunsView activeProjectId={active?.id} />}
        />
      </LoadingFrom.Provider>
      <ToastRegion projectId={active?.id} above={notice ? <InsightsNotice /> : null} />
      {/* The toast of a computer that runs out of memory, and the question before its Interrupt. */}
      <MemoryPressure />
      {/* «Quitting worfy» while the quit waits for the agents' external commands (shell/QuittingDialog.tsx). */}
      <QuittingDialog />
      {/* The tooltips of the inactive write actions on a read-only Linked machine (projects/read-only.ts). */}
      <HintTooltips />
    </>
  )
}

const container = document.getElementById('root')
if (container) {
  // Before the first render: the styles and the key handlers read the system from <html>
  // (platform.ts, worfy-windows ticket 11).
  markPlatform()
  // The toasts of the automatic archive: subscribed before the first render, so no batch is missed
  // while the Canvas loads (canvas/archive-toast.ts).
  installArchiveToasts()
  // A Canvas main could not write to the disk (worfy-polish ticket 464).
  installCanvasNotSavedToasts()
  // A Product Session closed or archived whose files the Orchestrator was not asked to save (worfy-polish ticket 453).
  installNotSavedToasts()
  // A question of a Session that is not on screen comes as a toast (worfy-ui ticket 17).
  installQuestionToasts()
  // The toast of an Autopilot Run that stops, with "Open history" (worfy-flight-recorder ticket 20).
  installRunStopToasts()
  // A file dropped where nothing takes it does not open in the window (worfy-ui ticket 28).
  guardFileDrops()
  // An existing user hears of Getting started once, in a toast of the corner (worfy-onboarding ticket 08).
  installGettingStartedNotice()
  // An updated user is offered the Assistant once, in a toast of the corner (worfy-assistant ticket 16).
  installAssistantOffer()
  // The sticky toasts of Update: a ready build, an Available update, a failed build, a Harness out of
  // date and the end of the last restart (worfy-update ticket 07).
  installUpdateToasts()
  // Under it, which errors this person had are fixed in the running build (worfy-insights ticket 11).
  installFixedToast()
  // A failed row "Harness on Claude Code" of Health: the Harness does not hold on a Claude Code version
  // (worfy-harness-guarantees ticket 09).
  installHarnessClaudeToasts()
  // The license of Xcode stops git: one message with the command, gone once git works (worfy-polish ticket 593).
  installXcodeLicenseToast()
  // The checks shown take the rows that come after a check answered (the same ticket).
  followFirstRunReport()
  // The offer of the team reviewer after a Project is added (worfy-human-review ticket 09), and the
  // reminder to update it when a Project becomes active (ticket 10).
  installReviewOffers(followActiveProject)
  // The morning digest of the PR inbox at the first focus of the day (worfy-pr-inbox ticket 07).
  installPrInboxDigest()
  // Each frame of 100 ms or more becomes a line of the renderer's diagnostics log (worfy-polish ticket 226).
  installLongFrameLog()
  // An error nothing caught and a rejection nothing handled become lines of worfy's log (worfy-insights ticket 01).
  installWindowErrors()
  // A throw that no inner boundary caught shows what failed and «Reload window», not a blank window
  // (worfy-polish ticket 163): without a boundary React unmounts the whole tree.
  createRoot(container).render(
    <StrictMode>
      <ErrorBoundary scope="window" name="app">
        <App />
      </ErrorBoundary>
    </StrictMode>,
  )
}

// The two diagrams of the Topic Run history (worfy-guide-refresh ticket 20), from docs/features/flight-recorder.md
// and the Run history part of docs/features/limits-ledger.md, apart from their components so the tests can read
// them: RUN_HISTORY_SCENE, the screen as a person sees it (Scene.tsx), and RUN_HISTORY_FLOW, how main builds the
// timeline, in Under the hood (Flow.tsx). A thing drawn in both has the same group in both: Autopilot and the Run
// history screen are `workflow`, as on the Map of worfy; the journal and the Limits ledger, which a Machine only
// keeps or counts, are `machine`; the transcripts and GitHub are `project`, as in the Topics Sessions and Gate and
// GitHub; the gate logs are `harness`, as the gate is.
import type { SceneSpec } from '../../scene/model'

const page = (name: string): string => `docs/features/${name}.md`

export const RUN_HISTORY_SCENE: SceneSpec = {
  width: 900,
  height: 450,
  blocks: [
    // Left: the sources the screen reads, the journal on top as the frame of the timeline.
    { id: 'journal', x: 16, y: 40, group: 'machine' },
    { id: 'transcripts', x: 16, y: 150, group: 'project', topic: 'sessions', page: page('transcripts-and-usage') },
    { id: 'github', x: 16, y: 260, group: 'project' },
    { id: 'gateLogs', x: 16, y: 370, group: 'harness' },
    // The middle: the run that writes the journal, the screen, and the Limits ledger under it.
    { id: 'autopilot', x: 360, y: 40, group: 'workflow', topic: 'autopilot', page: page('autopilot') },
    { id: 'runHistory', x: 360, y: 205, group: 'workflow' },
    { id: 'ledger', x: 360, y: 370, group: 'machine', topic: 'sessions', page: page('limits-ledger') },
    // Right: what the screen shows, top to bottom as on screen.
    { id: 'summary', x: 724, y: 40, group: 'workflow' },
    { id: 'timeline', x: 724, y: 150, group: 'workflow' },
    { id: 'detail', x: 724, y: 260, group: 'workflow' },
    { id: 'blocks', x: 712, y: 370, group: 'workflow', width: 172 },
  ],
  edges: [
    { from: 'autopilot', to: 'journal', label: 'writes' },
    // Down from the run into the screen: the stop toast and History by the status line.
    { from: 'autopilot', to: 'runHistory', label: 'openHistory' },
    // Four sources into the left side of the screen, their ends apart.
    { from: 'journal', to: 'runHistory', label: 'frame', toShift: -21 },
    { from: 'transcripts', to: 'runHistory', label: 'agents', toShift: -7 },
    { from: 'github', to: 'runHistory', label: 'prs', toShift: 7 },
    { from: 'gateLogs', to: 'runHistory', label: 'gateRuns', toShift: 21 },
    { from: 'ledger', to: 'runHistory', label: 'estimate' },
    // Out of the right side of the screen to what it shows.
    { from: 'runHistory', to: 'summary', label: 'computes', fromShift: -14 },
    { from: 'runHistory', to: 'timeline', label: 'spans' },
    { from: 'runHistory', to: 'blocks', label: 'journalLines', fromShift: 14 },
    { from: 'timeline', to: 'detail', label: 'click' },
  ],
  steps: [
    { caption: 'step1', blocks: ['autopilot', 'runHistory'] },
    {
      caption: 'step2',
      blocks: ['autopilot', 'journal', 'transcripts', 'github', 'gateLogs', 'runHistory'],
      edges: ['autopilot->journal', 'journal->runHistory', 'transcripts->runHistory', 'github->runHistory', 'gateLogs->runHistory'],
    },
    { caption: 'step3', blocks: ['runHistory', 'summary', 'timeline'] },
    { caption: 'step4', blocks: ['timeline', 'detail'] },
    { caption: 'step5', blocks: ['ledger', 'runHistory'] },
    { caption: 'step6', blocks: ['runHistory', 'detail', 'blocks'], edges: ['runHistory->blocks'] },
  ],
}

export const RUN_HISTORY_FLOW: SceneSpec = {
  width: 976,
  height: 520,
  regions: [
    { label: 'renderer', x: 16, y: 24 },
    { label: 'main', x: 290, y: 24 },
    { label: 'workerThread', x: 540, y: 24 },
    { label: 'sources', x: 800, y: 24 },
  ],
  blocks: [
    // The renderer: the screen and its block Where the Limits went.
    { id: 'view', x: 16, y: 150, group: 'workflow' },
    { id: 'limitsBlock', x: 16, y: 420, group: 'workflow' },
    // The main process: the Flight Recorder service and the Limits ledger's service.
    { id: 'service', x: 290, y: 150, group: 'workflow' },
    { id: 'ledgerService', x: 290, y: 420, group: 'machine' },
    // The worker thread of the transcript index.
    { id: 'worker', x: 534, y: 420, group: 'machine', width: 172 },
    // The sources, all only read.
    { id: 'journal', x: 800, y: 40, group: 'machine' },
    { id: 'gateLogs', x: 800, y: 150, group: 'harness' },
    { id: 'github', x: 800, y: 260, group: 'project' },
    { id: 'transcripts', x: 800, y: 420, group: 'project' },
  ],
  edges: [
    // The screen and the service: there and back, apart.
    { from: 'view', to: 'service', label: 'open', fromShift: -12, toShift: -12 },
    { from: 'service', to: 'view', label: 'patched', fromShift: 12, toShift: 12 },
    // The service reads the sources main reads.
    { from: 'service', to: 'journal', label: 'tails' },
    { from: 'service', to: 'gateLogs', label: 'readsOnce' },
    { from: 'service', to: 'github', label: 'asksGh' },
    // The facts go down from the service's bottom into the worker's top; the timeline comes back up into the
    // service's right side, so neither line nor label runs over LedgerService or the other.
    { from: 'service', to: 'worker', label: 'facts', fromSide: 'bottom', toSide: 'top', fromShift: 40, toShift: -40 },
    { from: 'worker', to: 'service', label: 'timeline', fromSide: 'top', toSide: 'right', fromShift: 40, toShift: 14 },
    { from: 'worker', to: 'transcripts', label: 'tailsNew' },
    // Where the Limits went: a question through LedgerService, counted in the same worker.
    { from: 'limitsBlock', to: 'ledgerService', label: 'ledgerRead' },
    { from: 'ledgerService', to: 'worker', label: 'question', fromShift: -12, toShift: -12 },
    { from: 'worker', to: 'ledgerService', label: 'ledgerView', fromShift: 12, toShift: 12 },
  ],
}

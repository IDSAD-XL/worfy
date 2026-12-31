// The two diagrams of the Topic Evidence and Acceptance (worfy-guide-refresh ticket 19), from
// docs/features/evidence.md and docs/features/acceptance.md, apart from their components so the tests
// can read them.
//
// EVIDENCE_SCENE (Scene.tsx): an item of a Ticket as a person sees it. The Ticket file holds the items
// and their Evidence lines; the implementer and the Orchestrator write them, and the ref of a screenshot or
// video line leads to its file. On the Canvas, the Ticket card counts them. A manual item waits in the Acceptance
// view, where you pass or fail it, and the Orchestrator records your word; the Stable copy says
// whether the change is in your copy. The Ticket, its card, the Acceptance view are `workflow`, as
// scene-colours.ts says of Tickets; the implementer is `agents`, the Orchestrator and the privacy check
// of the Harness are `harness`; you and the Stable copy are the Machine's (`machine`): the decision
// carries the platform and the copy you checked in; the pictures lie in the Project (`project`).
//
// EVIDENCE_FLOW (Flow.tsx): the "Data flow" of Evidence and the "How it works" of the queue: the
// reader in main parses each done section; the chip and the matrix draw the items, the Acceptance
// service groups them; a decision goes back to the Orchestrator, whose skill runs `ticket evidence`.
// worfy's own plumbing is the neutral `machine`; what is about Tickets is `workflow`; the Harness's
// writer and the Orchestrator are `harness`; the Ticket files are the Project's.
import type { SceneSpec } from '../../scene/model'

const page = (name: string): string => `docs/features/${name}.md`

export const EVIDENCE_SCENE: SceneSpec = {
  width: 976,
  height: 524,
  frames: [{ block: 'canvas', kind: 'canvas', x: 16, y: 40, width: 364, height: 178 }],
  blocks: [
    // On the Canvas: the Ticket card. Under it, outside the Canvas, the Acceptance view and you.
    { id: 'canvas', x: 32, y: 24, group: 'project', topic: 'canvas', page: page('canvas'), shape: 'tab', width: 92 },
    { id: 'card', x: 86, y: 110, group: 'workflow', topic: 'workflow', page: page('workflow') },
    { id: 'acceptance', x: 86, y: 300, group: 'workflow' },
    { id: 'owner', x: 86, y: 450, group: 'machine' },
    // The Ticket file in the middle, the Stable copy under it.
    { id: 'ticket', x: 416, y: 110, group: 'workflow' },
    { id: 'stable', x: 416, y: 450, group: 'machine' },
    // Who and what writes a line, and the check of what is published.
    { id: 'implementer', x: 776, y: 24, group: 'agents', topic: 'sessions', page: page('sessions') },
    { id: 'orchestrator', x: 776, y: 170, group: 'harness', topic: 'sessions', page: page('sessions') },
    { id: 'pictures', x: 776, y: 316, group: 'project' },
    { id: 'privacy', x: 776, y: 450, group: 'harness' },
  ],
  edges: [
    // Into the Ticket file's right side, apart; out of its bottom, the ref of a picture's line to its file.
    { from: 'implementer', to: 'ticket', label: 'testRun', toShift: -18 },
    { from: 'orchestrator', to: 'ticket', label: 'closeLines', fromShift: -12, toShift: 0 },
    { from: 'ticket', to: 'pictures', label: 'lineRef', fromSide: 'bottom', toSide: 'top', fromShift: 50, toShift: -40 },
    // Out of its left side to the card, and down to the Acceptance view.
    { from: 'ticket', to: 'card', label: 'chip' },
    { from: 'ticket', to: 'acceptance', label: 'waits', fromSide: 'bottom', toSide: 'top', fromShift: -40, toShift: 40 },
    // Your decision, and where it goes: the Orchestrator, apart from its Edge into the Ticket file.
    { from: 'owner', to: 'acceptance', label: 'decision' },
    { from: 'acceptance', to: 'orchestrator', label: 'record', fromShift: -12, toShift: 12 },
    { from: 'stable', to: 'acceptance', label: 'inCopy', toShift: 14 },
    { from: 'pictures', to: 'privacy', label: 'metadata' },
  ],
  steps: [
    { caption: 'step1', blocks: ['implementer', 'orchestrator', 'ticket'], edges: ['implementer->ticket', 'orchestrator->ticket'] },
    { caption: 'step2', blocks: ['ticket', 'canvas', 'card'], edges: ['ticket->card'] },
    {
      caption: 'step3',
      blocks: ['ticket', 'acceptance', 'owner', 'orchestrator'],
      edges: ['ticket->acceptance', 'owner->acceptance', 'acceptance->orchestrator', 'orchestrator->ticket'],
    },
    { caption: 'step4', blocks: ['acceptance', 'owner', 'orchestrator'], edges: ['owner->acceptance', 'acceptance->orchestrator'] },
    { caption: 'step5', blocks: ['stable', 'acceptance'] },
    { caption: 'step6', blocks: ['pictures', 'privacy', 'ticket'] },
  ],
}

export const EVIDENCE_FLOW: SceneSpec = {
  width: 976,
  height: 504,
  regions: [
    { label: 'renderer', x: 16, y: 24 },
    { label: 'main', x: 408, y: 24 },
    { label: 'outside', x: 800, y: 24 },
    { label: 'claude', x: 800, y: 178 },
  ],
  blocks: [
    // The renderer.
    { id: 'matrix', x: 16, y: 40, group: 'workflow' },
    { id: 'view', x: 16, y: 300, group: 'workflow' },
    // The main process.
    { id: 'reader', x: 408, y: 40, group: 'machine' },
    { id: 'queue', x: 408, y: 170, group: 'machine' },
    { id: 'stableLine', x: 408, y: 300, group: 'machine' },
    { id: 'launcher', x: 408, y: 430, group: 'machine' },
    // Outside worfy: the Ticket files. Under them, the Orchestrator's Claude Code and the Harness script it runs.
    { id: 'ticketFile', x: 800, y: 40, group: 'project' },
    { id: 'cli', x: 800, y: 190, group: 'harness' },
    { id: 'orchestrator', x: 800, y: 430, group: 'harness' },
  ],
  edges: [
    { from: 'ticketFile', to: 'reader', label: 'doneSections' },
    { from: 'reader', to: 'matrix', label: 'items' },
    { from: 'reader', to: 'queue', label: 'model' },
    { from: 'stableLine', to: 'queue', label: 'line' },
    // To the view and back from it, apart where they meet its side.
    { from: 'queue', to: 'view', label: 'changed', toShift: -12 },
    { from: 'view', to: 'launcher', label: 'ownerCheck', fromShift: 12 },
    { from: 'launcher', to: 'orchestrator', label: 'record' },
    // Up the right column: the skill runs the only writer, which writes the line.
    { from: 'orchestrator', to: 'cli', label: 'skill' },
    { from: 'cli', to: 'ticketFile', label: 'writes' },
  ],
}

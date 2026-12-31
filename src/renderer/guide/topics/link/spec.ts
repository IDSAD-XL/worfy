// The two diagrams of the Topic Link (worfy-guide ticket 17, worfy-guide-refresh ticket 09), from
// docs/features/link.md, apart from their components so the tests can read them: LINK_SCENE, two
// linked Machines as a person sees them (Scene.tsx), and LINK_FLOW, the data flow of a call in Under
// the hood (Flow.tsx). Both have two areas, and the position says which Machine a block is on. Every
// block is the neutral `machine` group except the Project, which is `project`, as scene-colours.ts says.
import type { SceneSpec } from '../../scene/model'

/**
 * Under "THIS MACHINE": the Machine itself, the Machines section at the foot of its sidebar's rail
 * and a window that shows a Project of the other Machine. Under "OTHER MACHINE": the Linked machine,
 * the access it gives this one in its Settings, and its Project, where the work runs. The steps walk
 * linking, the state of a Linked machine, access, a window on a Project over there, and what that
 * window may do in the other Machine's Acceptance and Schedules.
 */
export const LINK_SCENE: SceneSpec = {
  width: 976,
  height: 600,
  regions: [
    { label: 'thisMachine', x: 16, y: 24 },
    { label: 'otherMachine', x: 800, y: 24 },
  ],
  blocks: [
    // This Machine.
    { id: 'machine', x: 16, y: 40, group: 'machine', topic: 'the-window-and-your-data', page: 'docs/features/storage-and-diagnostics.md' },
    { id: 'section', x: 16, y: 160, group: 'machine' },
    { id: 'window', x: 16, y: 300, group: 'machine' },
    // The other Machine.
    { id: 'linked', x: 800, y: 40, group: 'machine' },
    // Its Acceptance queue and its Schedules, which a window on it shows.
    { id: 'acceptance', x: 800, y: 160, group: 'workflow', topic: 'evidence-and-acceptance', page: 'docs/features/acceptance.md' },
    { id: 'access', x: 800, y: 300, group: 'machine' },
    { id: 'project', x: 800, y: 420, group: 'project', topic: 'projects', page: 'docs/features/projects.md' },
    { id: 'schedules', x: 800, y: 520, group: 'agents', topic: 'schedules', page: 'docs/features/schedules.md' },
  ],
  edges: [
    // Apart on the Linked machine's left side: the code arrives above, the state leaves below.
    { from: 'machine', to: 'linked', label: 'code', fromShift: -10, toShift: -10 },
    { from: 'linked', to: 'section', label: 'state', fromShift: 14 },
    { from: 'window', to: 'access', label: 'commands', fromShift: -12 },
    { from: 'access', to: 'project', label: 'byLevel' },
    // Back under the call, into the window's right side below it.
    { from: 'project', to: 'window', label: 'shown', toShift: 12 },
  ],
  steps: [
    { caption: 'step1', blocks: ['machine', 'linked'] },
    { caption: 'step2', blocks: ['linked', 'section'] },
    { caption: 'step3', blocks: ['access', 'project'] },
    { caption: 'step4', blocks: ['window', 'access', 'project'] },
    // Acceptance and Schedules of the other Machine: the access level decides what the window may do.
    { caption: 'step5', blocks: ['window', 'access', 'acceptance', 'schedules'] },
  ],
}

/**
 * The "Data flow of a call" paragraph of the page. Under "THIS MACHINE": a window, which routes each
 * call by the channel's access mark; this Machine's own handlers; the `linked` handlers and
 * RemoteCalls of its main. Under "LINKED MACHINE": the events its link service keeps over a short
 * drop, the link service, the IPC adapter and the same handler a window there would call. A call goes
 * out as `linked.invoke` and a call frame; its answer and the events come back as frames and
 * `linked.event`. After a short drop RemoteCalls asks to go on (`link.continue`) and gets the missed
 * events from the kept ones.
 */
export const LINK_FLOW: SceneSpec = {
  width: 976,
  height: 540,
  regions: [
    { label: 'here', x: 16, y: 24 },
    { label: 'there', x: 800, y: 24 },
  ],
  blocks: [
    // This Machine: the window, then its main.
    { id: 'window', x: 16, y: 120, group: 'machine' },
    { id: 'own', x: 16, y: 340, group: 'machine' },
    { id: 'linked', x: 408, y: 40, group: 'machine' },
    { id: 'remote', x: 408, y: 200, group: 'machine' },
    // The Linked machine: the kept events above its link service, then the way in to the handler.
    { id: 'stream', x: 800, y: 40, group: 'machine' },
    { id: 'service', x: 800, y: 200, group: 'machine' },
    { id: 'adapter', x: 800, y: 330, group: 'machine' },
    { id: 'handler', x: 800, y: 460, group: 'machine' },
  ],
  edges: [
    { from: 'window', to: 'own', label: 'stays' },
    // Out: the call, from the window to the handler over there.
    { from: 'window', to: 'linked', label: 'invoke', fromShift: -16, toShift: -16 },
    { from: 'linked', to: 'remote', label: 'call', fromShift: -55, toShift: -55 },
    { from: 'remote', to: 'service', label: 'frame', fromShift: 2, toShift: 2 },
    { from: 'service', to: 'adapter', label: 'passes' },
    { from: 'adapter', to: 'handler', label: 'allowed' },
    // Back: the answer and the events.
    { from: 'service', to: 'remote', label: 'answer', fromShift: 24, toShift: 24 },
    { from: 'remote', to: 'linked', label: 'parsed', fromShift: 55, toShift: 55 },
    { from: 'linked', to: 'window', label: 'event', fromShift: 16, toShift: 16 },
    // A short drop: the service keeps its events; RemoteCalls asks to go on and gets the missed ones.
    { from: 'service', to: 'stream', label: 'kept' },
    // The missed events come down into RemoteCalls' top, right of the Edges to the linked handlers,
    // so their label stands clear of the request's.
    { from: 'remote', to: 'stream', label: 'goOn', fromShift: -14, toShift: 10 },
    { from: 'stream', to: 'remote', label: 'missed', fromShift: -10, toSide: 'top', toShift: 70, labelAt: 0.44 },
  ],
}

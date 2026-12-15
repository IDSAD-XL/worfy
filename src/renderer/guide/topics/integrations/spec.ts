// The two diagrams of the Topic Integrations (worfy-guide-refresh ticket 12), from
// docs/features/integrations.md, apart from their components so the tests can read them:
// INTEGRATIONS_SCENE, an Integration as a person sees it (Scene.tsx), and INTEGRATIONS_FLOW, the path of
// a tool call from a Session to the service, the diagram of Under the hood (Flow.tsx). A thing drawn in
// both has the same group in both: the Integration, worfy's server that stands for it, and the service
// are `tools`, as scene-colours.ts puts the things a Session works with; Sessions are `agents`; worfy on
// this Machine and what its main only keeps or computes (the secret store, the set a Session gets, the
// Health check rows) are the neutral `machine`. No group of its own for an outside service: the Guide has none, and a
// new one is not this Topic's to add (the epic's spec, decision 5).
import type { SceneSpec } from '../../scene/model'

export const INTEGRATIONS_SCENE: SceneSpec = {
  width: 900,
  height: 420,
  blocks: [
    // Added from the catalogue; worfy, above it on this Machine, signs in to the service and keeps the
    // sign-in (integrations.md:4).
    { id: 'catalogue', x: 16, y: 40, group: 'tools' },
    { id: 'worfy', x: 300, y: 40, group: 'machine' },
    { id: 'integration', x: 300, y: 170, group: 'tools' },
    { id: 'service', x: 700, y: 170, group: 'tools' },
    // The Project turns it on; its Session gets the tools; Health check gets a row when a sign-in is refused.
    { id: 'project', x: 16, y: 300, group: 'project', topic: 'projects' },
    { id: 'session', x: 300, y: 340, group: 'agents', topic: 'sessions' },
    { id: 'health', x: 700, y: 340, group: 'machine' },
  ],
  edges: [
    { from: 'catalogue', to: 'integration', label: 'adds' },
    { from: 'worfy', to: 'integration', label: 'keeps' },
    { from: 'worfy', to: 'service', label: 'signsIn' },
    { from: 'project', to: 'integration', label: 'turnsOn' },
    { from: 'integration', to: 'session', label: 'tools' },
    { from: 'integration', to: 'health', label: 'refused', fromShift: 16 },
  ],
  steps: [
    { caption: 'step1', blocks: ['catalogue', 'integration', 'worfy', 'service'] },
    { caption: 'step2', blocks: ['project', 'integration'] },
    { caption: 'step3', blocks: ['project', 'integration', 'session'], edges: ['integration->session'] },
    { caption: 'step4', blocks: ['integration', 'service', 'session', 'health'], edges: ['integration->health'] },
  ],
}

export const INTEGRATIONS_FLOW: SceneSpec = {
  width: 976,
  height: 460,
  regions: [
    { label: 'sessions', x: 16, y: 24 },
    { label: 'main', x: 300, y: 24 },
    { label: 'services', x: 800, y: 24 },
  ],
  blocks: [
    // The Sessions, each in its Vendor's process.
    { id: 'claude', x: 16, y: 140, group: 'agents' },
    { id: 'codex', x: 16, y: 300, group: 'agents' },
    // worfy main: the start of a Session, the set it gets, the proxy, the secrets, the Health check rows.
    { id: 'start', x: 300, y: 40, group: 'agents' },
    { id: 'sessionSet', x: 640, y: 40, group: 'machine' },
    { id: 'proxy', x: 430, y: 220, group: 'tools' },
    { id: 'secrets', x: 560, y: 380, group: 'machine' },
    { id: 'health', x: 300, y: 380, group: 'machine' },
    // The service, over streamable HTTP or the stdio of a process worfy starts.
    { id: 'service', x: 800, y: 220, group: 'tools' },
  ],
  edges: [
    { from: 'start', to: 'sessionSet', label: 'which' },
    { from: 'start', to: 'proxy', label: 'servers' },
    { from: 'claude', to: 'proxy', label: 'inProcess', toShift: -12 },
    { from: 'codex', to: 'proxy', label: 'endpoint', toShift: 12 },
    { from: 'proxy', to: 'service', label: 'calls' },
    { from: 'secrets', to: 'proxy', label: 'token', fromShift: 40, toShift: 30 },
    { from: 'proxy', to: 'health', label: 'status', fromShift: -30 },
  ],
}

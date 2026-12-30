// A fake preload under the real sections of the Settings window (worfy-polish ticket 555): what each of them reads, with
// everything there is on screen — Update on, a Linked machine, a log with lines, every duty of the Assistant.
import { BUILTIN_DUTIES } from '../../src/shared/assistant/duties'
import type { AssistantSettingsView } from '../../src/shared/assistant/settings-view'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { updateSnapshotSchema } from '../../src/shared/ipc/update'
import { defaultAppSettings, type AppSettingsPatch } from '../../src/shared/settings/app-settings'
import { DEFAULT_TERMINAL_AI_SETTINGS } from '../../src/shared/terminal-ai/settings'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'

const usage = { tokens: 0, calls: 0 }
const period = { from: 0, total: usage, sources: [], wakes: { count: 0, total: usage, byWake: [] }, conversation: usage, summary: usage }

const assistant: AssistantSettingsView = {
  running: true,
  duties: BUILTIN_DUTIES.map(({ id, title }) => ({
    id,
    title,
    projectId: null,
    projectName: null,
    sources: ['Session'],
    projects: null,
    enabled: true,
    thresholdMinutes: 15,
    actions: [],
    counters: { shown: 0, accepted: 0, declined: 0, ignored: 0, liked: 0, disliked: 0 },
    paused: null,
  })),
  projects: [],
  pauseAfter: 5,
  rules: [],
  checks: [],
  wakesToday: 0,
  usage: { day: period, week: period, shares: [], estimate: true },
}

export const UPDATE = updateSnapshotSchema.parse({
  enabled: true,
  checking: false,
  running: { commit: 'a'.repeat(40), version: '1.4.0+aaaaaaa' },
  lastCheck: { at: '2026-10-31T09:05:00.000Z', result: 'ok' },
})

const on = { state: 'on' }
let settings = { ...defaultAppSettings(), revision: 1 }

const ANSWERS: Record<string, (input: unknown) => unknown> = {
  'appSettings.get': () => settings,
  'appSettings.set': (input) => (settings = { ...settings, ...(input as AppSettingsPatch), revision: settings.revision + 1 } as typeof settings),
  'app.version': () => ({ version: '1.4.0+aaaaaaa' }),
  'update.state': () => UPDATE,
  'assistant.settings': () => assistant,
  'assistant.pair': () => ({ self: 'Mac', on: true, pair: null, machines: [{ id: '22222222-2222-4222-8222-222222222222', name: 'Mini', join: null }] }),
  'terminalAi.state': () => ({ settings: DEFAULT_TERMINAL_AI_SETTINGS, features: { suggest: on, next: on, request: on, fix: on }, process: 'idle' }),
  'link.state': () => ({
    revision: 1,
    machine: { id: '11111111-1111-4111-8111-111111111111', name: 'Studio' },
    problem: null,
    listening: true,
    addresses: [],
    bonjour: false,
    linking: { open: false, code: null, expiresAt: null, linked: null, failure: null },
    linked: [
      { id: '22222222-2222-4222-8222-222222222222', name: 'Mini', state: 'online', certificateChanged: false, access: 'read' },
      { id: '44444444-4444-4444-8444-444444444444', name: 'Pocket', state: 'unavailable', certificateChanged: false, access: 'all', platform: 'ios' },
    ],
    discovered: [],
    projectsAccess: true,
    keepAwake: true,
    phoneAwake: { on: true, now: 'awake' },
    tailscale: false,
  }),
  'linked.state': () => ({ revision: 0, machines: [] }),
  'insights.state': () => ({ available: true, on: true, stopped: false, toTell: false, causesHere: false, lastSent: '2026-12-01T09:05:00.000Z', withoutTexts: false, refused: null, install: '33333333-3333-4333-8333-333333333333' }),
  'insights.week.has': () => true,
  'diagnostics.blocks': () => ({ days: [{ day: '2026-12-01', blocks: 1, labels: [{ label: 'unknown', blocks: 1 }] }], rendererDays: [], recent: [{ at: 0, source: 'main', label: 'unknown', ms: 210 }] }),
  'vendors.list': () => ({
    vendors: [
      { vendor: 'claude', inBuild: true, required: true },
      { vendor: 'codex', inBuild: true, required: false },
    ],
  }),
  'vendors.accounts': () => ({ accounts: [] }),
  // The Pipeline of a Project; a save goes through with a warning of its commit.
  'pipeline.read': () => ({ available: true, custom: false, pipeline: DEFAULT_PIPELINE, fingerprint: null }),
  'pipeline.write': () => ({ status: 'saved', fingerprint: null, warning: 'no commit here' }),
  'pipeline.get': () => ({ root: '/work/demo', pipeline: [], tickets: [], error: null }),
  'pipeline.close': () => ({ closed: true }),
}

/** Every call of the sections, oldest first. */
export const calls: { channel: string; input: unknown }[] = []

export const callsOf = (channel: string): unknown[] => calls.filter((call) => call.channel === channel).map((call) => call.input)

const bridge = {
  invoke: (channel: string, input?: unknown) => {
    calls.push({ channel, input })
    const answer = ANSWERS[channel]
    return Promise.resolve(answer === undefined ? { ok: false, error: `no ${channel} here` } : { ok: true, value: answer(input) })
  },
  on: () => 1,
  off: () => undefined,
} as unknown as WorfyBridge

/** Puts the preload in its place for the whole test file: the stores of the renderer follow it once. */
export function installSettingsBridge(): void {
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
}

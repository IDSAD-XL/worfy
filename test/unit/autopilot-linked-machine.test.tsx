// Autopilot in a window that shows a Linked machine (worfy-polish ticket 491), over the real renderer IPC client and a
// fake preload. The Run goes on that Machine, so its Run mode, Start window, reserve and Limits are that Machine's: the
// Start Autopilot window (src/renderer/autopilot/StartAutopilotModal.tsx) and the hint of the Autopilot button
// (canvas/actions/AutopilotAction.tsx) say of them only what that Machine sent, and a start nobody chose a mode for
// carries none. This computer's Settings say Fastest and its week is 95 % used; the Linked machine's say Budget-aware.
// An agent's ask is the other way round: it comes from this Machine, whichever Machine the window shows.
// `there` records what went to the Linked machine (`linked.invoke`), `here` what stayed on this one.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AutopilotEstimateAnswer } from '../../src/shared/ipc/autopilot'
import type { AutopilotPrepareAnswer } from '../../src/shared/ipc/autopilot-prepare'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { LayoutState } from '../../src/shared/layout/types'
import { ORCHESTRATOR_KIND } from '../../src/shared/ipc/orchestrator'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { defaultAppSettings } from '../../src/shared/settings/app-settings'
import type { Epic, Ticket, WorkflowModel } from '../../src/shared/workflow/types'

const MACHINE = '22222222-2222-4222-8222-222222222222'
const ROOT = '/work/demo'
/** The same folder has the same Project id on both Machines. */
const PROJECT = 'demo-0000000d'

const ticket = (num: number): Ticket => ({
  epic: 'demo',
  num,
  slug: `ticket-${num}`,
  title: `Ticket ${num}`,
  statusRaw: 'open',
  state: 'open',
  blockedRaw: null,
  blockedNums: [],
  blockedParsed: true,
  files: [`src/f${num}.ts`],
  filesListed: true,
  fromBranch: null,
})
const EPIC: Epic = { epic: 'demo', hasSpec: true, hasMap: false, title: 'Demo' }
const TICKETS = [ticket(8), ticket(9)]
const MODEL = { root: ROOT, epics: [EPIC], tickets: TICKETS, error: null, branchErrors: [] } as unknown as WorkflowModel

const PREPARED: AutopilotPrepareAnswer = {
  project: { id: PROJECT, name: 'Demo shop' },
  epics: [{ epic: 'demo', tickets: [8, 9], waves: 1, accepted: null }],
  orchestrator: { vendor: 'claude', session: null },
  forecast: { lines: ['Budget-aware: 1 Wave fits before the reset without the reserve.'], waves: 1, range: null, duration: null },
  budget: { enabled: true, reserve: 0.15 },
  limits: { utilization: 0.38, text: 'Used now: 38%' },
  mode: 'budget-aware',
  window: { from: 21, to: 5 },
  busy: null,
}

const MINUTE = 60_000
/** In 2 days, 5 hours and a half: the hint says "2 d 5 h" for the whole test. */
const resetsAt = () => Math.round(Date.now() / 1000) + 2 * 86_400 + 5 * 3600 + 1800
const estimate = (over: Partial<AutopilotEstimateAnswer> = {}): AutopilotEstimateAnswer => ({
  estimate: { perTicket: 0.02, waves: 5 },
  sevenDay: { utilization: 0.41, resetsAt: resetsAt(), receivedAt: Date.now() },
  samples: [0.02, 0.02, 0.02, 0.02, 0.02],
  durations: { p90: 40 * MINUTE, samples: 5 },
  ...over,
})

const idle = () => ({ projectId: PROJECT, epic: null, status: 'stopped', wave: 0, backgroundTasks: 0, resumesAt: null, reason: null, message: null, resumable: [], stopping: false, ticketsInWork: 0, harnessBehind: null, revision: 1 })
const RUNNING = { ok: true, value: { ...idle(), epic: 'demo', status: 'running', wave: 1, revision: 2 } }
/** What RemoteCalls answers when the link was cut and did not come back in time (src/main/link/remote-calls.ts). */
const NO_ANSWER = { ok: false, error: 'autopilot.prepare: mini did not answer in time' }

interface Call {
  channel: string
  input: unknown
}
let there: Call[]
let here: Call[]
let listeners: { channel: string; handler: (payload: unknown) => void }[]
/** What the Linked machine answers to `autopilot.prepare`, `autopilot.estimate` and each `autopilot.start` in turn (then RUNNING). */
let prepared: Promise<unknown>
let estimated: unknown
let started: unknown[]

function answerThere(channel: string): unknown {
  switch (channel) {
    case 'autopilot.prepare':
      return prepared
    case 'autopilot.estimate':
      return estimated === null ? { ok: false, error: 'autopilot.estimate: mini did not answer in time' } : { ok: true, value: estimated }
    case 'autopilot.start':
      return started.shift() ?? RUNNING
    case 'autopilot.state':
      return { ok: true, value: idle() }
    case 'workflow.open':
      return { ok: true, value: MODEL }
    case 'projects.list':
      return { ok: true, value: { projects: [{ id: PROJECT, name: 'demo', path: ROOT, branch: 'main' }], activeId: PROJECT, revision: 1 } }
    case 'projects.settings.get':
      return { ok: true, value: { actionTemplates: { ...DEFAULT_ACTION_TEMPLATES } } }
    default:
      return { ok: false, error: `no ${channel} there` }
  }
}

beforeEach(() => {
  vi.resetModules()
  there = []
  here = []
  listeners = []
  prepared = Promise.resolve({ ok: true, value: PREPARED })
  estimated = null
  started = []
  window.history.replaceState(null, '', `/?machine=${MACHINE}`)
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: async (channel: string, input: unknown) => {
      if (channel === 'linked.invoke') {
        const call = input as Call
        there.push({ channel: call.channel, input: call.input })
        return { ok: true, value: await answerThere(call.channel) }
      }
      here.push({ channel, input })
      switch (channel) {
        case 'linked.state':
          return { ok: true, value: { revision: 1, machines: [{ id: MACHINE, online: true, sharing: 'yes', readOnly: false, epoch: 1 }] } }
        case 'appSettings.get':
          return { ok: true, value: { ...defaultAppSettings(), autopilotRun: { mode: 'fastest', windowFrom: 1, windowTo: 3 }, revision: 1 } }
        case 'limits.open':
          return { ok: true, value: { claude: { windows: { seven_day: { utilization: 0.95, resetsAt: resetsAt(), status: null, receivedAt: Date.now(), source: 'usage' } } }, vendors: {} } }
        case 'autopilot.confirm.answer':
          return { ok: true, value: { refused: null } }
        default:
          return { ok: false, error: `no ${channel} here` }
      }
    },
    on: (channel: string, handler: (payload: unknown) => void) => listeners.push({ channel, handler }),
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

const starts = () => there.filter((call) => call.channel === 'autopilot.start').map((call) => call.input)

/** The Autopilot button of the Epic frame with the shell's window, ready to be clicked; this computer's settings and Limits are read. */
async function button(): Promise<HTMLElement> {
  const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
  const { StartAutopilotModal } = await import('../../src/renderer/autopilot/StartAutopilotModal')
  render(
    <>
      <AutopilotAction subject={{ kind: 'epic', projectId: PROJECT, root: ROOT, epic: EPIC, tickets: TICKETS }} />
      <StartAutopilotModal />
    </>,
  )
  const autopilot = await screen.findByRole('button', { name: 'Autopilot' })
  await vi.waitFor(() => expect(autopilot.getAttribute('aria-disabled')).toBe('false'))
  await vi.waitFor(() => expect(here.map((call) => call.channel)).toEqual(expect.arrayContaining(['appSettings.get', 'limits.open'])))
  await vi.waitFor(() => expect(there.map((call) => call.channel)).toContain('autopilot.estimate'))
  await settle()
  return autopilot
}

/** Clicks the button and waits until the window's facts are `facts`. */
async function openWindow(facts: 'reading' | 'read' | 'failed'): Promise<HTMLElement> {
  fireEvent.click(await button())
  const dialog = await screen.findByRole('dialog', { name: 'Start Autopilot' })
  await vi.waitFor(() => expect(dialog.getAttribute('data-facts')).toBe(facts))
  await settle()
  return dialog
}

/** The Run modes as the window lists them, the chosen one marked. */
const modes = (dialog: HTMLElement): string[] => within(dialog).getAllByRole('radio').map((radio) => `${radio.getAttribute('aria-checked') === 'true' ? '* ' : ''}${radio.textContent}`)
const hintOf = (dialog: HTMLElement): string | null => within(dialog).getByTestId('start-autopilot-mode-hint').textContent
const pressStart = async (dialog: HTMLElement): Promise<void> => {
  fireEvent.click(within(dialog).getByTestId('start-autopilot-start'))
  await settle()
}

/** The Layout the window holds, with an Orchestrator of the same Project id. */
async function layoutWithOrchestrator(): Promise<void> {
  const { acceptLayoutState } = await import('../../src/renderer/canvas/useLayout')
  acceptLayoutState({ projectId: PROJECT, revision: 1, layout: { nodes: [{ id: 'orch', kind: ORCHESTRATOR_KIND, x: 0, y: 0, w: 10, h: 10, data: {} }] } } as unknown as LayoutState)
}

const THERE_DECIDES = 'No mode chosen: the Linked machine starts in the default Run mode of its own Settings.'

describe('the Start Autopilot window on a Linked machine', () => {
  it.each([
    ['are still being read', 'reading', () => new Promise<unknown>(() => undefined)],
    ['could not be read', 'failed', () => Promise.resolve(NO_ANSWER)],
  ] as const)('while its facts %s no mode is chosen or marked, the hours are not given, and the start leaves the mode to that Machine', async (_words, facts, answer) => {
    prepared = answer()
    const dialog = await openWindow(facts)
    expect(modes(dialog)).toEqual(['Fastest', 'Budget-aware', 'Start window'])
    expect(hintOf(dialog)).toBe(THERE_DECIDES)
    await pressStart(dialog)
    expect(starts()).toEqual([{ projectId: PROJECT, epic: 'demo' }])
    expect(screen.queryByRole('dialog', { name: 'Start Autopilot' })).toBeNull()
  })

  it('a mode the person chose goes with the start, facts or none', async () => {
    prepared = Promise.resolve(NO_ANSWER)
    const dialog = await openWindow('failed')
    fireEvent.click(within(dialog).getByTestId('start-autopilot-mode-start-window'))
    expect(modes(dialog)).toEqual(['Fastest', 'Budget-aware', '* Start window'])
    await pressStart(dialog)
    expect(starts()).toEqual([{ projectId: PROJECT, epic: 'demo', mode: 'start-window' }])
  })

  it("with its facts read, that Machine's default and hours are the ones shown and started", async () => {
    const dialog = await openWindow('read')
    expect(modes(dialog)).toEqual(['Fastest', '* Budget-aware (default)', 'Start window (21:00–05:00)'])
    await pressStart(dialog)
    expect(starts()).toEqual([{ projectId: PROJECT, epic: 'demo', mode: 'budget-aware' }])
  })

  it('the button\'s window has "change in Modes": it shows the Orchestrator of that Machine', async () => {
    await layoutWithOrchestrator()
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    const dialog = await openWindow('read')
    fireEvent.click(within(dialog).getByRole('button', { name: 'change in Modes' }))
    await settle()
    expect(screen.queryByRole('dialog', { name: 'Start Autopilot' })).toBeNull()
    expect(starts()).toEqual([])
    expect(useNavigation.getState().opened[PROJECT]).toMatchObject({ nodeId: 'orch' })
  })

  it('"Start anyway" on the Epic frame says the run goes to that Machine', async () => {
    started = [{ ok: true, value: { runningElsewhere: { epic: 'demo', machine: 'Studio', message: 'demo runs on Studio' } } }]
    await pressStart(await openWindow('read'))
    expect((await screen.findByTestId('action-autopilot-anyway')).title).toBe('Start Autopilot over demo on the Linked machine although Studio runs it: both runs take the same Tickets')
  })

  /** The window of "Run all accepted" whose start without a mode was refused for a run elsewhere; its facts come only then. */
  async function refusedElsewhere(): Promise<HTMLElement> {
    let answer: (value: unknown) => void = () => undefined
    prepared = new Promise((resolve) => {
      answer = resolve
    })
    started = [{ ok: true, value: { runningElsewhere: { epic: 'demo', machine: 'Studio', message: 'demo runs on Studio' } } }]
    const { StartAutopilotModal } = await import('../../src/renderer/autopilot/StartAutopilotModal')
    const { runAllAccepted } = await import('../../src/renderer/autopilot/start-modal')
    render(<StartAutopilotModal />)
    act(() => {
      runAllAccepted(PROJECT, { ...MODEL, epics: [{ ...EPIC, acceptedAt: '2026-12-01' }] } as unknown as WorkflowModel)
    })
    const dialog = await screen.findByRole('dialog', { name: /^Start Autopilot/u })
    await pressStart(dialog)
    expect(within(dialog).getByTestId('start-autopilot-elsewhere').textContent).toContain('demo runs on Studio')
    answer({ ok: true, value: PREPARED })
    await vi.waitFor(() => expect(dialog.getAttribute('data-facts')).toBe('read'))
    return dialog
  }

  it('"Start anyway" of the queue says the run goes to that Machine', async () => {
    const dialog = await refusedElsewhere()
    expect(within(dialog).getByTestId('start-autopilot-elsewhere').textContent).toContain('"Start anyway" starts this queue on the Linked machine too, for every Epic of it')
    expect(within(dialog).getByTestId('start-autopilot-anyway').title).toBe('Start Autopilot over this queue on the Linked machine although another run has an Epic of it: both runs take the same Tickets')
  })

  it('a mode picked after the refusal of a start without one takes "Start anyway" away', async () => {
    const dialog = await refusedElsewhere()
    expect(within(dialog).queryByTestId('start-autopilot-anyway')).toBeTruthy()
    fireEvent.click(within(dialog).getByTestId('start-autopilot-mode-fastest'))
    expect(within(dialog).queryByTestId('start-autopilot-anyway')).toBeNull()
  })

  it('"Start anyway" after a start without a mode carries none either, and stays when the facts come only then', async () => {
    const dialog = await refusedElsewhere()
    fireEvent.click(within(dialog).getByTestId('start-autopilot-anyway'))
    await settle()
    expect(starts()).toEqual([
      { projectId: PROJECT, epic: 'demo' },
      { projectId: PROJECT, epic: 'demo', override: true },
    ])
  })
})

describe('the hint of the Autopilot button on a Linked machine', () => {
  const BASE = 'Run the Waves of demo one after another, without a person. The display stays on until the run ends'
  const LEFT = 'This Epic: 1 Wave, 2 Tickets left, usually about 4% of the week'

  it("says nothing of this computer's Run mode and Limits while that Machine sent nothing", async () => {
    expect((await button()).getAttribute('title')).toBe(BASE)
  })

  // worfy-mobile ticket 21: that Machine answers limits.open too now; the toolbar and this hint keep this computer's.
  it("reads the Limits of this computer, never that Machine's", async () => {
    await button()
    expect(there.map((call) => call.channel)).not.toContain('limits.open')
    expect(listeners.map((listener) => listener.channel)).toContain('limits.changed')
  })

  it('gives the forecast and the week that Machine sent; no mode, reserve, recommendation or window, which it did not', async () => {
    estimated = estimate()
    const autopilot = await button()
    await vi.waitFor(() => expect(autopilot.getAttribute('title')).toBe(`${BASE}. ${LEFT}. Used now: 41%, resets in 2 d 5 h`))
  })

  it.each([
    ['none', null],
    ['one older than 30 minutes', { utilization: 0.41, resetsAt: null, receivedAt: Date.now() - 31 * MINUTE }],
    ['one without a share', { utilization: null, resetsAt: null, receivedAt: Date.now() }],
  ])('leaves "Used now" out when the week that Machine sent is %s', async (_words, sevenDay) => {
    estimated = estimate({ sevenDay })
    const autopilot = await button()
    await vi.waitFor(() => expect(autopilot.getAttribute('title')).toBe(`${BASE}. ${LEFT}`))
  })

  it('on another Vendor the week sent is that Vendor\'s, and the range is said to be wide', async () => {
    estimated = estimate({ vendor: 'codex' })
    const autopilot = await button()
    await vi.waitFor(() =>
      expect(autopilot.getAttribute('title')).toBe(`${BASE}. ${LEFT}. The range is wide: this Vendor reports its Limits in whole percents only. Used now: 41%, resets in 2 d 5 h`),
    )
  })
})

describe("an agent's ask of this Machine in a window on a Linked machine", () => {
  const ASK = { id: 'ask-1', projectId: PROJECT, project: 'Demo shop', epic: 'demo', session: 'c0ffee12', mode: 'fastest', forecast: [], waitMs: 600_000 }

  async function ask(): Promise<HTMLElement> {
    const { StartAutopilotModal } = await import('../../src/renderer/autopilot/StartAutopilotModal')
    render(<StartAutopilotModal />)
    await settle()
    act(() => {
      for (const each of listeners) if (each.channel === 'autopilot.confirm.ask') each.handler(ASK)
    })
    const dialog = await screen.findByRole('dialog', { name: 'Start Autopilot' })
    await vi.waitFor(() => expect(dialog.getAttribute('data-facts')).toBe('failed'))
    await settle()
    return dialog
  }

  it('has no "change in Modes": the Orchestrator this window could open is the one of the Linked machine', async () => {
    await layoutWithOrchestrator()
    const dialog = await ask()
    expect(within(dialog).getByTestId('start-autopilot-modes').textContent).toContain('Auto-continue')
    expect(within(dialog).queryByRole('button', { name: 'change in Modes' })).toBeNull()
  })

  it('in a window on this Machine it has the link, which refuses the ask and opens the Orchestrator here', async () => {
    window.history.replaceState(null, '', '/')
    await layoutWithOrchestrator()
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    const dialog = await ask()
    fireEvent.click(within(dialog).getByRole('button', { name: 'change in Modes' }))
    await settle()
    expect(here.filter((call) => call.channel === 'autopilot.confirm.answer').map((call) => call.input)).toEqual([{ id: 'ask-1', answer: 'cancel' }])
    expect(useNavigation.getState().opened[PROJECT]).toMatchObject({ nodeId: 'orch' })
  })

  it("keeps this Machine's default Run mode when its facts cannot be read: the Run goes here", async () => {
    const dialog = await ask()
    await vi.waitFor(() => expect(modes(dialog)).toEqual(['* Fastest (default)', 'Budget-aware', 'Start window (01:00–03:00)']))
    await pressStart(dialog)
    expect(here.filter((call) => call.channel === 'autopilot.confirm.answer').map((call) => call.input)).toEqual([{ id: 'ask-1', answer: 'fastest' }])
  })
})

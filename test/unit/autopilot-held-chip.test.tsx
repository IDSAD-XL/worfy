// The chip of the Tickets a run holds back (worfy-polish ticket 511): a background task of the Orchestrator's Session may
// work on such a Ticket, so the Wave went without it, and under the Autopilot button the window says which Ticket waits,
// and for what. When main puts `held` into the state is checked in test/contract/autopilot-boundary-wait.test.ts.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { heldLine, type AutopilotState } from '../../src/shared/ipc/autopilot'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { DEFAULT_ACTION_TEMPLATES } from '../../src/shared/projects/action-templates'
import { defaultAppSettings } from '../../src/shared/settings/app-settings'
import type { Epic, Ticket, WorkflowModel } from '../../src/shared/workflow/types'

const ROOT = '/work/demo'
const PROJECT = 'demo-000000c8'
const RLO = '\u202e'

const task = (description: string | null, type: string | null = 'shell', id = 't1') => ({ id, type, description })

describe('the words of the chip and of its tooltip', () => {
  const why = "a background task of the Orchestrator's Session still runs and may work on"
  it.each([
    ['one Ticket and one task', [1], [task('Run the e2e suite')], 'Ticket 01 waits for "Run the e2e suite"', `Ticket 01 is held: ${why} it ("Run the e2e suite")`],
    ['a task without a description', [1], [task(null)], 'Ticket 01 waits for "shell"', `Ticket 01 is held: ${why} it ("shell")`],
    ['a task that says nothing', [1], [task(null, null)], 'Ticket 01 waits for a background task', `Ticket 01 is held: ${why} it`],
    ['two of each', [1, 4], [task('One'), task('Two', null, 't2')], 'Tickets 01, 04 wait for 2 background tasks', `Tickets 01, 04 are held: ${why} them ("One", "Two")`],
    ['three Tickets, each by its number', [1, 4, 5], [task('One')], 'Tickets 01, 04, 05 wait for "One"', `Tickets 01, 04, 05 are held: ${why} them ("One")`],
    ['four Tickets, counted', [1, 4, 5, 6], [task('One')], '4 Tickets wait for "One"', `Tickets 01, 04, 05, 06 are held: ${why} them ("One")`],
    ['hidden characters, spelled out', [1], [task(`Run ${RLO}eus`)], 'Ticket 01 waits for "Run \\u202Eeus"', `Ticket 01 is held: ${why} it ("Run \\u202Eeus")`],
    ['a long name, cut', [1], [task('x'.repeat(81))], `Ticket 01 waits for "${'x'.repeat(79)}…"`, `Ticket 01 is held: ${why} it ("${'x'.repeat(79)}…")`],
    ['a name of 80 characters, whole', [1], [task('x'.repeat(80))], `Ticket 01 waits for "${'x'.repeat(80)}"`, `Ticket 01 is held: ${why} it ("${'x'.repeat(80)}")`],
  ])('%s', (_what, tickets, tasks, label, title) => {
    expect(heldLine({ held: { tickets, tasks } })).toEqual({ label, title })
  })

  it('nothing held: no chip', () => {
    expect(heldLine({})).toBeNull()
  })
})

const ticket = (num: number, state: Ticket['state']): Ticket => ({
  epic: 'demo',
  num,
  slug: `ticket-${num}`,
  title: `Ticket ${num}`,
  statusRaw: state,
  state,
  blockedRaw: null,
  blockedNums: [],
  blockedParsed: true,
  files: [`src/f${num}.ts`],
  filesListed: true,
  fromBranch: null,
})
const EPIC: Epic = { epic: 'demo', hasSpec: true, hasMap: false, title: 'Demo' }
const TICKETS = [ticket(1, 'work'), ticket(2, 'open')]

const running = (over: Partial<AutopilotState> = {}): AutopilotState => ({
  projectId: PROJECT,
  epic: 'demo',
  status: 'running',
  wave: 1,
  backgroundTasks: 1,
  resumesAt: null,
  reason: null,
  message: null,
  resumable: [],
  stopping: false,
  ticketsInWork: 0,
  harnessBehind: null,
  revision: 2,
  held: { tickets: [1], tasks: [task('Run the e2e suite')] },
  ...over,
})

describe('the chip under the Autopilot button', () => {
  let state: AutopilotState
  const listeners = new Map<string, (payload: unknown) => void>()

  beforeEach(() => {
    vi.resetModules()
    const model = { root: ROOT, epics: [EPIC], tickets: TICKETS, error: null, branchErrors: [] } as unknown as WorkflowModel
    let listener = 0
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string) => {
        switch (channel) {
          case 'autopilot.state':
            return Promise.resolve({ ok: true, value: state })
          case 'workflow.open':
            return Promise.resolve({ ok: true, value: model })
          case 'projects.list':
            return Promise.resolve({ ok: true, value: { projects: [{ id: PROJECT, name: 'demo', path: ROOT, branch: 'main' }], activeId: PROJECT, revision: 1 } })
          case 'projects.settings.get':
            return Promise.resolve({ ok: true, value: { actionTemplates: { ...DEFAULT_ACTION_TEMPLATES } } })
          case 'appSettings.get':
            return Promise.resolve({ ok: true, value: { ...defaultAppSettings(), revision: 1 } })
          default:
            return Promise.resolve({ ok: false, error: `no ${channel} here` })
        }
      },
      on: (channel: string, handler: (payload: unknown) => void) => {
        listeners.set(channel, handler)
        return ++listener
      },
      off: () => undefined,
    } as unknown as WorfyBridge
  })

  afterEach(() => {
    cleanup()
    delete (globalThis as { worfy?: WorfyBridge }).worfy
  })

  async function shown(first: AutopilotState) {
    state = first
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    render(<AutopilotAction subject={{ kind: 'epic', projectId: PROJECT, root: ROOT, epic: EPIC, tickets: TICKETS }} />)
    await screen.findByTestId('autopilot-status')
  }
  const changed = (next: AutopilotState) =>
    act(async () => {
      listeners.get('autopilot.changed')!(next)
      await Promise.resolve()
    })

  it('says which Ticket waits and for what while the run holds it, and goes with it', async () => {
    await shown(running())
    const chip = screen.getByTestId('autopilot-held')
    expect(chip.textContent).toBe('Ticket 01 waits for "Run the e2e suite"')
    expect(chip.title).toContain('Ticket 01 is held')
    // The line of the run itself says what it did before.
    expect(screen.getByTestId('autopilot-status').textContent).toBe('Wave 1 · 1 background task')
    await changed(running({ held: undefined, backgroundTasks: 0, revision: 3 }))
    expect(screen.queryByTestId('autopilot-held')).toBeNull()
  })

  it('is not on the frame of another Epic than the one the run is on', async () => {
    const queue = [
      { epic: 'other', status: 'running' as const },
      { epic: 'demo', status: 'next' as const },
    ]
    state = running({ epic: 'other', queue, index: 0 })
    const { default: AutopilotAction } = await import('../../src/renderer/canvas/actions/AutopilotAction')
    render(<AutopilotAction subject={{ kind: 'epic', projectId: PROJECT, root: ROOT, epic: EPIC, tickets: TICKETS }} />)
    await screen.findByTestId('autopilot-queue-chip')
    expect(screen.queryByTestId('autopilot-held')).toBeNull()
  })
})

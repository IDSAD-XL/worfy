// The pause of a Project on screen (worfy-polish ticket 183): the toolbar's one button (shell/toolbar/ProjectPause.tsx)
// over the real renderer IPC client and a fake preload — it pauses and resumes the window's Project, shows the state
// main broadcasts, does nothing on a read-only screen, and tells a refusal in a toast —, the chip of the Projects card
// and the words of the Auto-continue countdown of a held wait. Main's side is test/contract/projects.test.ts.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { countdownLine } from '../../src/shared/ipc/auto-continue'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { ProjectsState } from '../../src/shared/ipc/projects'

const readOnly = vi.hoisted(() => ({ hint: null as string | null }))
vi.mock('../../src/renderer/projects/useProjects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/projects/useProjects')>()),
  useReadOnly: () => readOnly.hint,
}))
vi.mock('../../src/renderer/projects/read-only-now', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/renderer/projects/read-only-now')>()),
  readOnlyNow: () => readOnly.hint,
}))

const A = 'a-00000000'
const B = 'b-00000000'

/** The renderer's copy of the list lives in its module for the whole file, so the revision only grows. */
let revision = 0
const state = (paused: readonly string[], activeId: string | null = A): ProjectsState => ({
  projects: [
    { id: A, name: 'alpha', path: '/repos/a', branch: 'main', ...(paused.includes(A) ? { paused: true } : {}) },
    { id: B, name: 'beta', path: '/repos/b', branch: 'dev', ...(paused.includes(B) ? { paused: true } : {}) },
  ],
  activeId,
  revision: ++revision,
})

/** What reached main of the pause, what the list answers, and why `projects.pause` is refused (null: it is not). */
let pauses: unknown[]
let list: ProjectsState
let refusal: string | null
/** The renderer subscribes once, as its module starts. */
const handlers: ((payload: unknown) => void)[] = []
const broadcast = (next: ProjectsState): void => {
  list = next
  for (const handler of handlers) handler(next)
}

beforeEach(async () => {
  pauses = []
  refusal = null
  readOnly.hint = null
  localStorage.clear()
  const bridge = {
    invoke: (channel: string, input: unknown) => {
      if (channel === 'projects.list') return Promise.resolve({ ok: true, value: list })
      if (channel !== 'projects.pause') return Promise.resolve({ ok: false, error: `no ${channel} here` })
      pauses.push(input)
      if (refusal !== null) return Promise.resolve({ ok: false, error: refusal })
      const { id, paused } = input as { id: string; paused: boolean }
      list = state(paused ? [id] : [], list.activeId)
      return Promise.resolve({ ok: true, value: list })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      if (channel === 'projects.changed') handlers.push(handler)
      return 1
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  list = state([])
  const { acceptProjectsState } = await import('../../src/renderer/projects/useProjects')
  acceptProjectsState(list)
})

afterEach(() => {
  cleanup()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

async function mount(): Promise<void> {
  const { default: ProjectPause } = await import('../../src/renderer/shell/toolbar/ProjectPause')
  render(<ProjectPause />)
  // The list call of the first mount answers.
  await act(() => Promise.resolve())
}

describe('the pause button of the toolbar', () => {
  it('pauses the open Project, then shows Paused and resumes it: one button', async () => {
    await mount()
    const button = screen.getByRole('button', { name: 'Pause Project' })
    expect(button.textContent).toBe('')
    expect(button.title).toContain('worfy starts nothing new in it by itself')
    expect(button.title).toContain('the Assistant does not Wake the Orchestrator or Continue the Session')
    fireEvent.click(button)
    const paused = await screen.findByRole('button', { name: 'Paused: resume Project' })
    expect(paused.textContent).toBe('Paused')
    expect(screen.getAllByRole('button')).toHaveLength(1)
    fireEvent.click(paused)
    await screen.findByRole('button', { name: 'Pause Project' })
    expect(pauses).toEqual([
      { id: A, paused: true },
      { id: A, paused: false },
    ])
  })

  it('shows what main broadcasts — a pause pressed in another window or on a Linked machine — and only that of the open Project', async () => {
    await mount()
    act(() => broadcast(state([B])))
    expect(screen.getByTestId('project-pause').textContent).toBe('')
    act(() => broadcast(state([A])))
    expect(screen.getByTestId('project-pause').textContent).toBe('Paused')
    act(() => broadcast(state([A], B)))
    expect(screen.getByTestId('project-pause').textContent).toBe('')
  })

  it('no open Project: no button', async () => {
    await mount()
    act(() => broadcast(state([], null)))
    expect(screen.queryByTestId('project-pause')).toBeNull()
  })

  it('a read-only Linked machine: the state shows, the click asks nothing and the button is inactive', async () => {
    readOnly.hint = 'Beta gives this Machine read-only access'
    await mount()
    act(() => broadcast(state([A])))
    const button = screen.getByRole('button', { name: 'Paused: resume Project' })
    expect(button.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(button)
    expect(pauses).toEqual([])
  })

  it('a refusal stays on the same state and tells why in a toast', async () => {
    refusal = 'projects.pause failed: no such channel'
    const { toasts } = await import('../../src/renderer/toast/toasts')
    await mount()
    fireEvent.click(screen.getByRole('button', { name: 'Pause Project' }))
    await waitFor(() => expect(toasts.getState().toasts.map((toast) => toast.text)).toEqual([expect.stringContaining('The Project was not paused: ')]))
    expect(pauses).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Pause Project' })).toBeTruthy()
  })
})

describe('the Projects card', () => {
  it('says Paused on a paused Project alone, with no button more in its row', async () => {
    const { default: ProjectsSection } = await import('../../src/renderer/shell/sidebar/ProjectsSection')
    render(<ProjectsSection />)
    await act(() => Promise.resolve())
    act(() => broadcast(state([B])))
    const chip = screen.getByTestId('project-paused')
    // The mark alone: a word would leave the name no room next to a long branch (project-card-long-branch.test.tsx).
    expect(chip.textContent).toBe('')
    expect(screen.getByRole('img', { name: 'Paused' })).toBe(chip)
    expect(chip.title).toBe('Paused: worfy starts nothing new in this Project by itself')
    const row = screen.getAllByTestId('project-row').find((each) => each.contains(chip))
    expect(row?.textContent).toContain('beta')
    expect(row?.querySelectorAll('button')).toHaveLength(1)
    act(() => broadcast(state([])))
    expect(screen.queryByTestId('project-paused')).toBeNull()
  })
})

describe('the countdown of a held wait', () => {
  const retry = { kind: 'retry', attempt: 2, of: 5, error: 'overloaded', at: 1_000, source: 'manual' } as const

  it('says it is held once its time has come on the pause; before it, and for a run, it counts down as before', () => {
    expect(countdownLine(retry, 1_000, true)).toBe('API error 529 (overloaded) · retry 2 of 5 · held while the Project is paused')
    expect(countdownLine({ kind: 'limits', window: '7-day', at: 1_000, source: 'manual' }, 2_000, true)).toBe('Limits: 7-day window · held while the Project is paused')
    expect(countdownLine({ kind: 'limits', window: null, at: 1_000, source: 'manual' }, 2_000, true)).toBe('Limits: no reset time reported · held while the Project is paused')
    expect(countdownLine(retry, 0, true)).toBe('API error 529 (overloaded) · retry 2 of 5 in 0:01')
    expect(countdownLine(retry, 1_000)).toBe('API error 529 (overloaded) · retry 2 of 5 in 0:00')
    expect(countdownLine({ ...retry, source: 'run' }, 1_000, true)).toBe('API error 529 (overloaded) · retry 2 of 5 in 0:00')
  })
})

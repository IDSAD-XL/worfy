// The captions "Model" and "Permissions" of the composer's pickers
// (src/renderer/session/composer/Pickers.tsx): a caption goes when a value of the pickers would be
// cut with it, the model's first. jsdom lays nothing out, so the layout is a stand-in: the bar
// gives the pickers ROOM px, and a value is cut when ROOM is less than the pickers need with the
// captions shown in that layout (NEED). The captions shown are read the way session.css hides
// them: from `data-probe` while the pickers measure, otherwise from the buttons' classes.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionSettings } from '../../src/shared/agent/settings'
import type { WorfyBridge } from '../../src/shared/ipc/channels'

const DEFAULTS: SessionSettings = { model: null, effort: null, permissionMode: 'bypassPermissions' }
const MODELS = [{ value: null, displayName: 'Default (recommended)', efforts: ['low', 'high'] }]

/** The pickers' full width with both captions, as the "natural" layout gives it. */
const FULL = 568
/** What the pickers need for every value to be whole, by the captions hidden. */
const NEED = { none: FULL, model: 530, both: 460 } as const

let room = FULL
let observed: (() => void)[] = []
/** The frames asked for: the observer's callback measures in the next frame (Pickers.tsx). */
let frames: FrameRequestCallback[] = []
const restore: (() => void)[] = []

/** Replaces a getter of an element prototype for the test. */
function stub<K extends 'clientWidth' | 'scrollWidth'>(name: K, get: (element: HTMLElement) => number): void {
  const before = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)
  Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get(this: HTMLElement) { return get(this) } })
  restore.push(() => (before === undefined ? delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name] : Object.defineProperty(HTMLElement.prototype, name, before)))
}

/** Which captions the stand-in layout hides now. */
function hidden(pickers: HTMLElement): { model: boolean; permissions: boolean } {
  const probe = pickers.dataset['probe']
  if (probe !== undefined) return { model: probe.split(' ').includes('model'), permissions: probe.split(' ').includes('permissions') }
  const bare = (name: string) => pickers.querySelector(`.w-pickers__select--${name}`)?.classList.contains('w-pickers__select--bare') === true
  return { model: bare('model'), permissions: bare('permissions') }
}

const need = (pickers: HTMLElement): number => {
  const off = hidden(pickers)
  return off.model && off.permissions ? NEED.both : off.model ? NEED.model : off.permissions ? NEED.model : NEED.none
}

beforeEach(() => {
  vi.resetModules()
  room = FULL
  observed = []
  const bridge = {
    invoke: (channel: string, input: unknown) => {
      if (channel === 'agent.controls') return Promise.resolve({ ok: true, value: { settings: DEFAULTS, queue: { items: [], paused: false } } })
      if (channel === 'agent.models') return Promise.resolve({ ok: true, value: { models: MODELS } })
      return Promise.resolve({ ok: true, value: { ...DEFAULTS, ...(input as { change: object }).change } })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  stub('clientWidth', () => 100)
  stub('scrollWidth', (element) => {
    const pickers = element.closest<HTMLElement>('.w-pickers')
    return pickers !== null && element.classList.contains('w-select__value') && room < need(pickers) ? 101 : 100
  })
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
  rect.mockImplementation(function (this: HTMLElement) {
    const width = this.classList.contains('w-pickers') && this.dataset['probe'] === 'natural' ? FULL : 0
    return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: 24, width, height: 24, toJSON: () => ({}) } as DOMRect
  })
  const globals = globalThis as { ResizeObserver?: unknown }
  const had = globals.ResizeObserver
  globals.ResizeObserver = class {
    private readonly callback: () => void
    constructor(callback: () => void) {
      this.callback = callback
    }
    observe() {
      observed.push(this.callback)
    }
    disconnect() {
      observed = observed.filter((callback) => callback !== this.callback)
    }
  }
  restore.push(() => {
    globals.ResizeObserver = had
  })
  frames = []
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback))
  vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => undefined)
})

afterEach(() => {
  for (const undo of restore.splice(0).reverse()) undo()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

async function mount(): Promise<void> {
  const { default: Pickers } = await import('../../src/renderer/session/composer/Pickers')
  render(<Pickers sessionId="s" busy={false} text="" setText={() => undefined} />)
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

/** The bar gives the pickers `width` px: what a ResizeObserver reports when the window is resized, then the next frame. */
const resize = (width: number): void => {
  room = width
  act(() => {
    for (const callback of [...new Set(observed)]) callback()
    for (const frame of frames.splice(0)) frame(0)
  })
}

const model = (): HTMLElement => screen.getByTestId('picker-model')
const mode = (): HTMLElement => screen.getByTestId('picker-permissions')
const captions = (): { model: boolean; permissions: boolean } => ({
  model: !model().classList.contains('w-pickers__select--bare'),
  permissions: !mode().classList.contains('w-pickers__select--bare'),
})

describe('the pickers drawn anew, as when the window comes back to the Project (worfy-polish ticket 506)', () => {
  it('name the model of the Session in their first frame, and of no other Session', async () => {
    const { default: Pickers } = await import('../../src/renderer/session/composer/Pickers')
    const pickers = (sessionId: string) => render(<Pickers sessionId={sessionId} busy={false} text="" setText={() => undefined} />)
    const first = pickers('s')
    const empty = model().textContent
    await waitFor(() => expect(model().textContent).toContain('Default (recommended)'))
    expect(empty).not.toContain('Default (recommended)')
    first.unmount()
    const other = pickers('other')
    expect(model().textContent).toBe(empty)
    other.unmount()
    pickers('s')
    expect(model().textContent).toContain('Default (recommended)')
  })
})

describe('the captions of the model and permission pickers', () => {
  it('both show while every value fits with them', async () => {
    await mount()
    expect(captions()).toEqual({ model: true, permissions: true })
    expect(screen.getByTestId('pickers').style.getPropertyValue('--w-pickers-width')).toBe(`${FULL}px`)
  })

  it("the model's goes first; the permission mode's goes too when a value is still cut", async () => {
    await mount()
    resize(NEED.none - 1)
    expect(captions()).toEqual({ model: false, permissions: true })
    resize(NEED.model)
    expect(captions()).toEqual({ model: false, permissions: true })
    resize(NEED.model - 1)
    expect(captions()).toEqual({ model: false, permissions: false })
    // Too narrow for the values even without captions: none comes back.
    resize(100)
    expect(captions()).toEqual({ model: false, permissions: false })
    resize(NEED.none)
    expect(captions()).toEqual({ model: true, permissions: true })
  })

  it('are decided by the room the pickers are given, not by the room a hidden caption frees: a second look changes nothing', async () => {
    await mount()
    for (const width of [NEED.none - 1, NEED.model - 1]) {
      resize(width)
      const first = captions()
      for (let look = 0; look < 3; look += 1) {
        resize(width)
        expect(captions(), `${width} px, look ${look + 2}`).toEqual(first)
      }
    }
  })

  it('keep the accessible names and the titles of the buttons', async () => {
    await mount()
    for (const width of [FULL, NEED.none - 1, NEED.model - 1]) {
      resize(width)
      expect(model().getAttribute('aria-label')).toBe('Model')
      expect(model().title).toBe('Default (recommended)')
      expect(mode().getAttribute('aria-label')).toBe('Permission mode')
      expect(mode().title).toBe('Bypass permissions')
      expect(model().textContent).toBe('ModelDefault (recommended)')
    }
  })
})

// worfy-multi-vendor ticket 25: the pickers offer what the Session's Vendor offers (agent.capabilities).
describe("the pickers read the Vendor's capabilities", () => {
  const REASON = 'This agent keeps its model for the whole Session.'
  const asked: { channel: string; input: unknown }[] = []

  async function mountOn(capabilities: unknown): Promise<void> {
    asked.length = 0
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string, input: unknown) => {
        asked.push({ channel, input })
        if (channel === 'agent.controls') return Promise.resolve({ ok: true, value: { settings: { model: null, effort: null, permissionMode: 'full-access' }, queue: { items: [], paused: false } } })
        if (channel === 'agent.models') return Promise.resolve({ ok: true, value: { models: [{ value: null, displayName: 'Default (GPT)', efforts: ['high', 'minimal'] }] } })
        if (channel === 'agent.capabilities') return Promise.resolve({ ok: true, value: capabilities })
        return Promise.resolve({ ok: true, value: { model: null, effort: null, permissionMode: 'full-access' } })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    await mount()
  }

  const codexLike = async () => {
    const { CLAUDE_CAPABILITIES } = await import('../../src/shared/vendors/capabilities')
    return {
      ...CLAUDE_CAPABILITIES,
      modelSwitchStable: false,
      permissionPresets: [
        { id: 'read-only', label: 'Read only', description: 'Reads files; asks before anything else.' },
        { id: 'auto', label: 'Auto', description: 'Works in the project folder.' },
        { id: 'full-access', label: 'Full access', description: 'Runs anything without asking.' },
      ],
      effortLevels: ['minimal', 'low', 'high'],
      unsupported: { ...CLAUDE_CAPABILITIES.unsupported, modelSwitchStable: REASON },
    }
  }

  it('a capability the Vendor lacks makes its picker inactive, with the reason as the tooltip', async () => {
    await mountOn(await codexLike())
    expect((model() as HTMLButtonElement).disabled).toBe(true)
    expect(model().title.split('\n')).toEqual([REASON, 'Default (GPT)'])
    // What the Vendor can do stays active.
    expect((mode() as HTMLButtonElement).disabled).toBe(false)
  })

  it("lists the Vendor's presets with its labels and descriptions, and sends the picked preset's id", async () => {
    await mountOn(await codexLike())
    expect(mode().textContent).toBe('PermissionsFull access')
    expect(mode().title).toBe('Full access')
    act(() => {
      fireEvent.click(mode())
    })
    const rows = within(screen.getByTestId('picker-permissions-list')).getAllByRole('option')
    expect(rows.map((row) => [row.textContent, row.title])).toEqual([
      ['Read only', 'Reads files; asks before anything else.'],
      ['Auto', 'Works in the project folder.'],
      ['Full access', 'Runs anything without asking.'],
    ])
    act(() => {
      fireEvent.click(rows[1]!)
    })
    expect(asked).toContainEqual({ channel: 'agent.configure', input: { sessionId: 's', change: { permissionMode: 'auto' } } })
  })

  it("orders the effort marks as the Vendor orders its levels", async () => {
    await mountOn(await codexLike())
    act(() => {
      fireEvent.click(screen.getByTestId('picker-effort'))
    })
    expect(screen.getAllByTestId('effort-mark').map((mark) => mark.dataset['mark'])).toEqual(['default', 'minimal', 'high'])
  })

  it('a Session seen from its start is asked again once its agent runs: a Codex one names no model and no level before', async () => {
    const live = await codexLike()
    let running = false
    asked.length = 0
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string, input: unknown) => {
        asked.push({ channel, input })
        if (channel === 'agent.controls') return Promise.resolve({ ok: true, value: { settings: { model: null, effort: null, permissionMode: 'full-access' }, queue: { items: [], paused: false } } })
        if (channel === 'agent.models') return Promise.resolve({ ok: true, value: { models: running ? [{ value: null, displayName: 'Default (GPT)', efforts: ['high', 'minimal'], defaultEffort: 'high' }] : [] } })
        if (channel === 'agent.capabilities') return Promise.resolve({ ok: true, value: running ? live : { ...live, effortLevels: [] } })
        return Promise.resolve({ ok: false, error: `no ${channel} here` })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    const { acceptOrchestratorView } = await import('../../src/renderer/canvas/nodes/orchestrator-view')
    const view = (state: 'starting' | 'idle', version: number) => ({ projectId: 'demo-0000000d', nodeId: 'orch-node', sessionId: 's', state, error: null, vendor: 'codex' as const, model: null, costUsd: 0, statusBlock: null, version })
    acceptOrchestratorView(view('starting', 1))
    await mount()
    const effort = (): HTMLButtonElement => screen.getByTestId('picker-effort')
    expect(effort().disabled).toBe(true)
    running = true
    act(() => acceptOrchestratorView(view('idle', 2)))
    await waitFor(() => expect(effort().disabled).toBe(false))
    expect(effort().title).toBe('No level is picked: Codex runs at high, its default for this Session')
    expect(asked.filter((each) => each.channel === 'agent.models')).toHaveLength(2)
  })

  it("takes a Session whose capabilities main cannot give for Claude Code's", async () => {
    await mountOn({ not: 'capabilities' })
    expect((model() as HTMLButtonElement).disabled).toBe(false)
    act(() => {
      fireEvent.click(mode())
    })
    expect(within(screen.getByTestId('picker-permissions-list')).getAllByRole('option').map((row) => row.textContent)).toEqual(['Bypass permissions', 'Accept edits', 'Ask before tools', 'Plan only'])
  })
})

// worfy-limits-ledger ticket 11: under each model other than the Session's, the model list says what a switch re-reads
// — the context of the Session's last `context` event, at the write weight of that model — and what share of the week
// that is by k of the ledger (`ledger.cache`); without an estimate, the tokens only. Nothing asks before the switch.
describe('the line of a model switch in the model list', () => {
  const PROJECT = 'demo-0000000d'
  const CONTEXT = 180_000
  /** k such that re-reading CONTEXT on Sonnet (5-minute write, 2.5 $ per million) is 0.7 % of the week. */
  const K = 0.007 / (CONTEXT * 2.5e-6)
  const ESTIMATE = { estimate: true, utilization: 0.4, since: 0, until: 1, weight: 0.4 / K, k: K, low: K * 0.99, high: K * 1.01, unreadable: 0 }
  const NONE = { estimate: false, reason: 'below-minimum', why: 'too early', utilization: 0.01, since: 0, until: 1, weight: 1, unreadable: 0 }
  /** The Session's last response by the ledger: its cache lived 5 minutes, so the share of a switch is known. */
  const LAST = { at: 0, model: 'claude-opus-5-5', lifetime: '5m', context: CONTEXT }
  const asked: { channel: string; input: unknown }[] = []

  interface Setup {
    /** The model setting of the Session; null: Claude Code's default. */
    model?: string | null
    /** The model of the Session's `init` event; null: no `init` yet. */
    init?: string | null
    /** The ledger's last response of the Session. */
    last?: unknown
    /** The Vendor of the Orchestrator's Session; absent: Claude Code. */
    vendor?: 'claude' | 'codex'
  }

  async function mountWith(calibration: unknown, context: number | null, { model: setting = 'opus', init = null, last = LAST, vendor }: Setup = {}): Promise<void> {
    asked.length = 0
    ;(globalThis as { worfy?: WorfyBridge }).worfy = {
      invoke: (channel: string, input: unknown) => {
        asked.push({ channel, input })
        if (channel === 'agent.controls') return Promise.resolve({ ok: true, value: { settings: { model: setting, effort: null, permissionMode: 'bypassPermissions' }, queue: { items: [], paused: false } } })
        if (channel === 'agent.models') {
          const models = [
            { value: 'opus', displayName: 'Opus', efforts: [] },
            { value: 'sonnet', displayName: 'Sonnet', efforts: [] },
            { value: 'claude-sonnet-5-5', displayName: 'Sonnet 5.5', efforts: [] },
          ]
          return Promise.resolve({ ok: true, value: { models } })
        }
        if (channel === 'ledger.cache') return Promise.resolve({ ok: true, value: { projectId: PROJECT, calibration, last, newStart: null } })
        return Promise.resolve({ ok: false, error: `no ${channel} here` })
      },
      on: () => 1,
      off: () => undefined,
    } as unknown as WorfyBridge
    const { acceptOrchestratorView } = await import('../../src/renderer/canvas/nodes/orchestrator-view')
    acceptOrchestratorView({ projectId: PROJECT, nodeId: 'orch-node', sessionId: 's', state: 'idle', error: null, ...(vendor === undefined ? {} : { vendor }), model: null, costUsd: 0, statusBlock: null, version: 1 })
    const { acceptAgentEvent } = await import('../../src/renderer/session/store')
    if (init !== null) acceptAgentEvent({ sessionId: 's', event: { type: 'init', sdkSessionId: 'sdk', model: init, permissionMode: 'bypassPermissions', apiKeySource: 'none', cwd: '/p', claudeCodeVersion: null, slashCommands: [] } })
    if (context !== null) {
      const usage = { percentage: 18, totalTokens: context, windowTokens: 1_000_000, autoCompactThreshold: null, autoCompactEnabled: true }
      acceptAgentEvent({ sessionId: 's', event: { type: 'context', usage } })
    }
    await mount()
  }

  /** The rows of the opened model list by value: '' is Claude Code's default model. */
  const rows = (): Record<string, HTMLElement> => {
    act(() => {
      fireEvent.click(model())
    })
    return Object.fromEntries(within(screen.getByTestId('picker-model-list')).getAllByRole('option').map((row) => [row.dataset['value'] ?? '', row]))
  }

  it("another model: the tokens and the share of the week it re-reads; the Session's own model and the default: nothing", async () => {
    await mountWith(ESTIMATE, CONTEXT)
    expect(asked).toContainEqual({ channel: 'ledger.cache', input: { projectId: PROJECT, session: 's' } })
    const { opus, sonnet, '': fallback } = rows()
    expect(sonnet?.title).toBe('Switching to Sonnet re-reads ≈180K tokens of this conversation (≈0.7% of the week)')
    expect(sonnet?.textContent).toBe('Sonnet≈180K · ≈0.7%')
    expect(opus?.title).toBe('')
    expect(opus?.textContent).toBe('Opus')
    // Which model the default is, the window does not know: no line.
    expect(fallback?.title).toBe('')
  })

  it('without an estimate of the week: the tokens only', async () => {
    await mountWith(NONE, CONTEXT)
    const { sonnet } = rows()
    expect(sonnet?.title).toBe('Switching to Sonnet re-reads ≈180K tokens of this conversation')
    expect(sonnet?.textContent).toBe('Sonnet≈180K')
  })

  it('the default setting: no line under the model the Session runs (its init model), a line under the other', async () => {
    await mountWith(ESTIMATE, CONTEXT, { model: null, init: 'claude-opus-5-6' })
    const { opus, sonnet, '': fallback } = rows()
    expect(opus?.title).toBe('')
    expect(opus?.textContent).toBe('Opus')
    expect(sonnet?.title).toBe('Switching to Sonnet re-reads ≈180K tokens of this conversation (≈0.7% of the week)')
    // The default row is the model the Session runs: no line either.
    expect(fallback?.title).toBe('')
  })

  it('a model missing from the price table is not its family\'s current one: claude-sonnet-4-5 to `sonnet` or claude-sonnet-5-5 keeps the line', async () => {
    await mountWith(ESTIMATE, CONTEXT, { model: null, init: 'claude-sonnet-4-5' })
    const list = rows()
    expect(list['sonnet']?.title).toBe('Switching to Sonnet re-reads ≈180K tokens of this conversation (≈0.7% of the week)')
    expect(list['claude-sonnet-5-5']?.title).toBe('Switching to Sonnet 5.5 re-reads ≈180K tokens of this conversation (≈0.7% of the week)')
  })

  it('an older model of the table (claude-opus-4-8) to `opus`: the line, `opus` being the current Opus', async () => {
    await mountWith(ESTIMATE, CONTEXT, { model: null, init: 'claude-opus-4-8' })
    expect(rows()['opus']?.title).toMatch(/^Switching to Opus re-reads ≈180K tokens of this conversation/u)
  })

  it('the lifetime of the cache not known: the tokens only, no share of the week', async () => {
    await mountWith(ESTIMATE, CONTEXT, { last: null })
    const { sonnet } = rows()
    expect(sonnet?.title).toBe('Switching to Sonnet re-reads ≈180K tokens of this conversation')
  })

  it('a Session of another Vendor (Codex): no line under any model — the weights, lifetimes and k are Claude\'s', async () => {
    await mountWith(ESTIMATE, CONTEXT, { vendor: 'codex' })
    // Nor is the ledger asked for it.
    expect(asked.some((call) => call.channel === 'ledger.cache')).toBe(false)
    const list = rows()
    for (const row of Object.values(list)) {
      expect(row.title).toBe('')
      expect(row.textContent).not.toContain('of the week')
      expect(row.textContent).not.toContain('≈')
    }
  })

  it('no context known yet: no line; picking the model still goes straight to main', async () => {
    await mountWith(ESTIMATE, null, { last: null })
    const { sonnet } = rows()
    expect(sonnet?.title).toBe('')
    act(() => {
      if (sonnet !== undefined) fireEvent.click(sonnet)
    })
    expect(asked).toContainEqual({ channel: 'agent.configure', input: { sessionId: 's', change: { model: 'sonnet' } } })
  })
})

// The part of the Jira view about Research (worfy-jira ticket 05, src/renderer/jira/ScopingPart.tsx, drawn by
// TriagePart.tsx) over the answers of main, main a fake preload bridge: the button with what it sends and the run with Stop.
// What was found is the Scoping screen: test/unit/jira-scoping-screen.test.tsx. Every issue and text is invented.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TriagePart } from '../../src/renderer/jira/TriagePart'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { TriageRun, TriageView } from '../../src/shared/jira/triage'
import { EPIC, ONE, result, triage } from '../fixtures/jira/scoping'

const running = (more: Partial<Extract<TriageRun, { kind: 'running' }>> = {}): TriageRun => ({ kind: 'running', research: true, step: 'research', activity: null, ...more })

let calls: { channel: string; input: unknown }[]
let now: TriageView
let next: Record<string, TriageView>
let off: string | null
let tell: () => void
/** The channel whose call fails. */
let refused: string | null

beforeEach(() => {
  calls = []
  now = triage()
  next = {}
  off = null
  refused = null
  const heard: (() => void)[] = []
  tell = () => heard.forEach((each) => each())
  const bridge: WorfyBridge = {
    invoke: async (channel, input) => {
      calls.push({ channel, input })
      await Promise.resolve()
      if (refused === channel) return { ok: false, error: 'the file is not free' } as never
      if (channel === 'jira.triageOff') return { ok: true, value: { reason: off } } as never
      now = next[channel] ?? now
      return { ok: true, value: structuredClone(now) } as never
    },
    on: (channel, handler) => (channel === 'jira.triageChanged' ? heard.push(() => (handler as (payload: unknown) => void)(ONE)) : 0),
    off: () => undefined,
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const view = async (): Promise<void> => {
  render(<TriagePart projectId={ONE.projectId} epic={EPIC} linked shown busy={false} now={Date.parse('2026-12-27T10:00:00Z')} />)
  await waitFor(() => expect(screen.getByRole('region', { name: 'Triage' })).toBeTruthy())
  await act(async () => undefined)
}
const part = (): HTMLElement => screen.getByRole('region', { name: 'Research' })
const triagePart = (): HTMLElement => screen.getByRole('region', { name: 'Triage' })
const buttons = (): (string | null)[] => within(part()).queryAllByRole('button').map((each) => each.textContent)
const press = (name: string): Promise<void> =>
  act(async () => {
    const button = within(part()).getByRole('button', { name })
    button.focus()
    fireEvent.click(button)
  })
const sent = (channel: string): unknown[] => calls.filter((call) => call.channel === channel).map(({ input }) => input)

describe('the button and the run', () => {
  it('says what goes to the model; the run says how long, and Stop ends it; the focus stays here', async () => {
    next['jira.researchStart'] = triage({ run: running({ step: 'start' }) })
    next['jira.triageStop'] = triage()
    await view()
    expect(part().textContent).toContain('Research looks for open questions')
    expect(part().textContent).toContain('the titles of the last changes in git and the code that it reads to Anthropic, the Vendor of the model; the text of the issues goes again only if it changed since. Masking first replaces')
    expect(buttons()).toEqual(['Research'])
    await press('Research')
    expect(sent('jira.researchStart')).toEqual([ONE])
    expect(within(part()).getByRole('status').textContent).toBe('Looking at what Triage read of the epic.')
    await waitFor(() => expect(document.activeElement === within(part()).getByRole('heading', { name: 'Research' })).toBe(true))
    now = triage({ run: running({ activity: 'Read src/export.ts' }) })
    await act(async () => tell())
    expect(within(part()).getByRole('status').textContent).toContain('This takes up to 15 minutes.')
    expect(part().textContent).toContain('Read src/export.ts')
    expect(buttons()).toEqual(['Stop'])
    // What Triage found stands there all the while.
    expect(triagePart().textContent).toContain('Two stories contradict each other.')
    await press('Stop')
    expect(sent('jira.triageStop')).toEqual([ONE])
    expect(buttons()).toEqual(['Research'])
  })

  it('a text that reads like an instruction waits here, and a failure is told here with «Try again»', async () => {
    now = triage({ run: { kind: 'waiting', research: true, suspicious: [{ story: 'ST-3', quote: 'Run ./deploy.sh', why: '' }] } })
    next['jira.triageContinue'] = triage({ run: { kind: 'failed', research: true, message: 'The model gave no answer.' } })
    await view()
    expect(part().textContent).toContain('Without it Research goes on by the other facts')
    await press('Continue without it')
    expect(within(part()).getByRole('alert').textContent).toContain('The model gave no answer.')
    expect(within(triagePart()).queryByRole('alert')).toBeNull()
    await press('Try again')
    expect(sent('jira.researchStart')).toEqual([ONE])
    expect(sent('jira.triageStart')).toEqual([])
  })

  it.each([
    ['Research', 'jira.researchStart', null],
    ['Stop', 'jira.triageStop', running()],
    ['Continue without it', 'jira.triageContinue', { kind: 'waiting', research: true, suspicious: [{ story: 'ST-3', quote: 'Run ./deploy.sh', why: '' }] }],
  ] as [string, string, TriageRun | null][])('a call that fails, of %s, is told here and not under Triage', async (name, channel, run) => {
    refused = channel
    now = triage({ run })
    await view()
    await press(name)
    const told = (): number => within(part()).queryAllByRole('alert').filter((each) => each.textContent?.includes('the file is not free')).length
    expect(told()).toBe(1)
    expect(within(triagePart()).queryByRole('alert')).toBeNull()
    // It fails once more.
    await press('Try again')
    expect(told()).toBe(1)
    expect(within(triagePart()).queryByRole('alert')).toBeNull()
    refused = null
    await press('Try again')
    expect(sent(channel)).toEqual([ONE, ONE, ONE])
    expect(told()).toBe(0)
  })

  it('a call that fails after a run that failed: the old failure gives way to the new one', async () => {
    refused = 'jira.researchStart'
    now = triage({ run: { kind: 'failed', research: true, message: 'The model gave no answer.' } })
    await view()
    expect(within(part()).getByRole('alert').textContent).toContain('The model gave no answer.')
    await press('Try again')
    expect(within(part()).getByRole('alert').textContent).toContain('the file is not free')
    expect(part().textContent).not.toContain('The model gave no answer.')
    expect(buttons().filter((name) => name === 'Try again')).toHaveLength(1)
  })

  it('is off while nobody is signed in, and while Masking cannot be read', async () => {
    off = 'worfy asks Claude Code for this, and nobody is signed in to it on this machine.'
    await view()
    expect(part().textContent).toContain('nobody is signed in')
    await press('Research')
    off = null
    now = triage({ goes: { kind: 'nothing', reason: 'the own words could not be read' } })
    await act(async () => window.dispatchEvent(new Event('focus')))
    expect(part().textContent).toContain('Research does not begin, and nothing is sent to a model: the own words could not be read.')
    await press('Research')
    expect(sent('jira.researchStart')).toEqual([])
  })

  it('stands there neither before a Triage nor for an epic that says nothing', async () => {
    now = triage({ result: null })
    await view()
    expect(screen.queryByRole('region', { name: 'Research' })).toBeNull()
    now = triage({ result: result({ size: undefined }) })
    await act(async () => tell())
    expect(screen.queryByRole('region', { name: 'Research' })).toBeNull()
    expect(sent('jira.triageOff')).toHaveLength(1)
  })
})

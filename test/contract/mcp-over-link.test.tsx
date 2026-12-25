// The actions of the chip «MCP n/m» in a window of a Linked machine, over a real link that waits less than they take
// there (worfy-polish ticket 435; the scan of 2026-12-25 found «Sign in failed» while the person was still signing in):
// the row waits for the end of the same action, one page opens, and a refusal left by a lost answer goes once the server
// is connected, whosever it is.
/// <reference types="node" />
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { McpServerRow } from '../../src/shared/agent/mcp-status'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { McpChip } from '../../src/renderer/session/McpChip'
import { resetToasts, toasts } from '../../src/renderer/toast/toasts'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { on: () => undefined }, BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null }, shell: { openExternal: () => Promise.resolve() } }))
// jsdom's Uint8Array is not Node's, which the link's crypto asks for.
vi.hoisted(() => {
  globalThis.Uint8Array = (Object.getPrototypeOf(Buffer.prototype) as Uint8Array).constructor as typeof Uint8Array
})

const NEEDS: McpServerRow = { name: 'github', status: 'needs-auth', tools: null, error: null, source: 'user', sourceWord: null, actions: ['sign-in', 'reconnect'] }
const CONNECTED: McpServerRow = { ...NEEDS, status: 'connected', tools: 2, actions: [] }
const NOT_STARTED: McpServerRow = { ...NEEDS, status: 'not-started', actions: ['restart'] }

/** What mcpMachines (mcp-machines.ts, main's code, which the web tests' types do not follow) answers. */
interface Machines {
  machine: string
  beta: { pages: number; signedIn: boolean; refusal: string | null; restarts: (() => void)[] }
  call: (channel: string, input: unknown) => Promise<unknown>
  dropLink: () => Promise<void>
  startAgain: () => Promise<void>
  close: () => Promise<void>
}
let machines: Machines
/** The inputs of the calls of agent.mcpAction to beta. */
let asked: { action?: string; follow?: boolean; actionId?: string }[]

async function open(row: McpServerRow, options: { older?: boolean } = {}) {
  const path: string = './mcp-machines'
  machines = await ((await import(/* @vite-ignore */ path)) as { mcpMachines: (row: McpServerRow, options: { older?: boolean }) => Promise<Machines> }).mcpMachines(row, options)
  asked = []
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: async (channel: string, input: unknown) => {
      if (channel !== 'linked.invoke') return { ok: false, error: `no ${channel}` }
      const call = input as { channel: string; input: object }
      if (call.channel === 'agent.mcpAction') asked.push(call.input)
      return { ok: true, value: await machines.call(call.channel, call.input) }
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  window.history.replaceState(null, '', `/?machine=${machines.machine}`)
  const view = render(chip(row))
  fireEvent.click(screen.getByTestId('session-mcp'))
  return view
}

beforeEach(() => {
  resetToasts()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(async () => {
  cleanup()
  await machines.close()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
}, ms(20_000))

const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: ms(10_000), interval: 10 })
const chip = (row: McpServerRow) => <McpChip sessionId="s-1" projectId="alpha-0000000a" rows={[row]} autopilot={false} />
const signIn = (): HTMLElement => within(screen.getByTestId('mcp-row')).getByRole('button', { name: 'Sign in' })
const error = (): string | null => within(screen.getByTestId('mcp-row')).queryByTestId('mcp-row-action-error')?.textContent ?? null
const told = (): string[] => toasts.getState().toasts.map((toast) => toast.text)
const follows = (): number => asked.filter((each) => each.follow === true).length

/** Presses Sign in and waits until the link has given up on it more than once. */
async function signInPastTheLink(): Promise<void> {
  fireEvent.click(signIn())
  await until(() => expect(machines.beta.pages).toBe(1))
  await until(() => expect(follows()).toBeGreaterThanOrEqual(2))
}

it('while the person signs in longer than the link waits, the row waits and one page is open', async () => {
  const view = await open(NEEDS)
  await signInPastTheLink()
  expect({ row: error(), toasts: told(), busy: signIn().getAttribute('aria-busy') }).toEqual({ row: null, toasts: [], busy: 'true' })
  machines.beta.signedIn = true
  await until(() => expect(signIn().getAttribute('aria-busy')).toBeNull())
  view.rerender(chip(CONNECTED))
  expect({ row: error(), toasts: told(), pages: machines.beta.pages }).toEqual({ row: null, toasts: [], pages: 1 })
}, ms(30_000))

it('a sign-in that failed there says why, in its own words', async () => {
  await open(NEEDS)
  await signInPastTheLink()
  machines.beta.refusal = 'Claude Code is gone'
  await until(() => expect(error()).toBe('Sign in failed: Claude Code is gone'))
}, ms(30_000))

it('the connection lost meanwhile: the row says the sign-in may go on there, until the server is connected', async () => {
  const view = await open(NEEDS)
  await signInPastTheLink()
  await act(() => machines.dropLink())
  await until(() => expect(error()).toBe('Sign in failed: The connection to beta was lost. The sign-in may still go on there.'))
  expect(told()).toHaveLength(1)
  view.rerender(chip(CONNECTED))
  await until(() => expect({ row: error(), toasts: told() }).toEqual({ row: null, toasts: [] }))
}, ms(30_000))

it('an older worfy there, which cannot be asked for the end: the same words, and they go once the server is connected', async () => {
  const view = await open(NEEDS, { older: true })
  fireEvent.click(signIn())
  await until(() => expect(error()).toBe('Sign in failed: beta did not answer in time. The sign-in may still go on there.'))
  expect(machines.beta.pages).toBe(1)
  view.rerender(chip(CONNECTED))
  await until(() => expect({ row: error(), toasts: told() }).toEqual({ row: null, toasts: [] }))
}, ms(30_000))

it('a chip gone meanwhile asks no more and tells nothing', async () => {
  const view = await open(NEEDS)
  await signInPastTheLink()
  view.unmount()
  const last = asked.length
  // Past several waits of the link.
  await act(() => new Promise((resolve) => setTimeout(resolve, 600)))
  expect(asked.length - last).toBeLessThanOrEqual(1)
  expect(told()).toEqual([])
}, ms(30_000))

it('«Restart Session» of the group longer than the link waits is waited for, and restarts once', async () => {
  await open(NOT_STARTED)
  fireEvent.click(screen.getByTestId('mcp-restart'))
  await until(() => expect(follows()).toBeGreaterThanOrEqual(2))
  expect({ toasts: told(), busy: screen.getByTestId('mcp-restart').getAttribute('aria-busy') }).toEqual({ toasts: [], busy: 'true' })
  expect(machines.beta.restarts).toHaveLength(1)
  machines.beta.restarts.splice(0).forEach((done) => done())
  await until(() => expect(screen.getByTestId('mcp-restart').getAttribute('aria-busy')).toBeNull())
  expect(told()).toEqual([])
}, ms(30_000))

it('worfy started again there: the end of an action from before is answered as not known, with the rows', async () => {
  await open(NEEDS)
  await signInPastTheLink()
  const { actionId } = asked[0]!
  await act(() => machines.dropLink())
  await until(() => expect(error()).not.toBeNull())
  await act(() => machines.startAgain())
  expect(await machines.call('agent.mcpAction', { sessionId: 's-1', actionId, follow: true })).toEqual({ ok: true, value: { servers: [NEEDS], error: 'how it ended is not known: worfy was started again meanwhile' } })
  expect(machines.beta.pages).toBe(1)
}, ms(30_000))

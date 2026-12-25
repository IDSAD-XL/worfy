// "Add project" for a folder of a Linked machine, over a real link that waits less than the draft Session or the write
// take there (worfy-polish ticket 435; the scan of 2026-12-25 found both shown as refused): the dialog waits for the
// end of the same one, Stop still ends it, and a lost connection, a worfy started again there and an older worfy there
// end the wait with a reason. No second Session starts while one runs.
/// <reference types="node" />
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { ConnectProject } from '../../src/renderer/projects/ConnectProject'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { on: () => undefined }, BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null } }))
// jsdom's Uint8Array is not Node's, which the link's crypto asks for.
vi.hoisted(() => {
  globalThis.Uint8Array = (Object.getPrototypeOf(Buffer.prototype) as Uint8Array).constructor as typeof Uint8Array
})

/** What connectMachines (connect-machines.ts, main's code, which the web tests' types do not follow) answers. */
interface Machines {
  machine: string
  root: string
  sessions: { state: string; finish: () => void }[]
  beta: { harnessAsked: number; writes: number; added: string[] }
  holdHarness: () => void
  releaseHarness: () => void
  releaseWrites: () => void
  call: (channel: string, input: unknown) => Promise<unknown>
  dropLink: () => Promise<void>
  restoreLink: (started?: boolean) => Promise<void>
  close: () => Promise<void>
}
let machines: Machines
/** The calls the dialog made to beta. */
let asked: { channel: string; input: { follow?: boolean }; answer: unknown }[]
const connected = vi.fn()

async function open(options: { older?: boolean; slow?: string[] } = {}): Promise<void> {
  const path: string = './connect-machines'
  machines = await ((await import(/* @vite-ignore */ path)) as { connectMachines: (options: { older?: boolean; slow?: string[] }) => Promise<Machines> }).connectMachines(options)
  asked = []
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: async (channel: string, input: unknown) => {
      if (channel !== 'linked.invoke') return { ok: false, error: `no ${channel}` }
      const call = input as { channel: string; input: { follow?: boolean } }
      const one: (typeof asked)[number] = { channel: call.channel, input: call.input, answer: undefined }
      asked.push(one)
      one.answer = await machines.call(call.channel, call.input)
      return { ok: true, value: one.answer }
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  const folder = { kind: 'git' as const, root: machines.root, repos: [{ name: 'shop', path: machines.root }], notice: null }
  render(<ConnectProject folder={folder} machine={machines.machine} machineName="beta" harnessHome="/h" onClose={() => undefined} onConnected={connected} onPickAnother={() => undefined} onFirstRun={() => undefined} />)
}

beforeEach(() => {
  connected.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(async () => {
  cleanup()
  await machines.close()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  vi.restoreAllMocks()
}, ms(20_000))

const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: ms(10_000), interval: 10 })
const press = (name: string): void => void fireEvent.click(screen.getByRole('button', { name }))
const failure = (): string | null => screen.queryByTestId('connect-failed')?.textContent ?? null
const message = (): string | null => screen.queryByTestId('connect-message')?.textContent ?? null
const states = (): string[] => machines.sessions.map((session) => session.state)
const follows = (channel: string): number => asked.filter((each) => each.channel === channel && each.input.follow === true).length
const form = (): Promise<void> => until(() => expect((screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement).disabled).toBe(false))

/** Presses «Write draft» and waits until the link has given up on it more than once. */
async function draftPastTheLink(): Promise<void> {
  press('Write draft')
  await until(() => expect(machines.sessions).toHaveLength(1))
  await until(() => expect(follows('projects.connect.draft')).toBeGreaterThanOrEqual(2))
}
/** The same of «Connect», over a draft that came. */
async function writePastTheLink(): Promise<void> {
  press('Write draft')
  await until(() => expect(machines.sessions).toHaveLength(1))
  machines.sessions[0]!.finish()
  await form()
  press('Connect')
  await until(() => expect(machines.beta.writes).toBe(1))
  await until(() => expect(follows('projects.connect.write')).toBeGreaterThanOrEqual(2))
}

it('a draft longer than the link waits is shown as running, and arrives in the form', async () => {
  await open()
  await draftPastTheLink()
  expect({ failed: failure(), sessions: states() }).toEqual({ failed: null, sessions: ['running'] })
  expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy()
  machines.sessions[0]!.finish()
  await form()
  expect(states()).toEqual(['finished'])
}, ms(30_000))

it('Stop ends a draft the link stopped waiting for', async () => {
  await open()
  await draftPastTheLink()
  press('Stop')
  await until(() => expect(states()).toEqual(['stopped']))
  await until(() => expect(screen.getByRole('button', { name: 'Write draft' })).toBeTruthy())
  expect(failure()).toBeNull()
}, ms(30_000))

it('Stop while the Harness is still asked there starts no Session', async () => {
  await open()
  machines.holdHarness()
  press('Write draft')
  await until(() => expect(machines.beta.harnessAsked).toBe(1))
  press('Stop')
  await until(() => expect(asked.find((each) => each.channel === 'projects.connect.stop')?.answer).toEqual({ ok: true, value: { stopped: true } }))
  machines.releaseHarness()
  await until(() => expect(screen.getByRole('button', { name: 'Write draft' })).toBeTruthy())
  expect(states()).toEqual([])
}, ms(30_000))

it('the connection lost while the draft is written: the dialog says so, and «Try again» takes the same draft', async () => {
  await open()
  await draftPastTheLink()
  await act(() => machines.dropLink())
  await until(() => expect(failure()).toContain('The connection to beta was lost, and the draft may still be written there.'))
  await act(() => machines.restoreLink())
  press('Try again')
  await until(() => expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy())
  machines.sessions[0]!.finish()
  await form()
  expect(states()).toEqual(['finished'])
}, ms(30_000))

it('«Back» after a lost connection stops the draft that still runs there', async () => {
  await open()
  await draftPastTheLink()
  await act(() => machines.dropLink())
  await until(() => expect(failure()).not.toBeNull())
  await act(() => machines.restoreLink())
  press('Back')
  await until(() => expect(states()).toEqual(['stopped']))
}, ms(30_000))

it('worfy started again there while the draft was written: «Try again» writes a new one', async () => {
  await open()
  await draftPastTheLink()
  await act(() => machines.dropLink())
  await until(() => expect(failure()).not.toBeNull())
  await act(() => machines.restoreLink(true))
  press('Try again')
  await until(() => expect(machines.sessions).toHaveLength(2))
  machines.sessions[1]!.finish()
  await form()
}, ms(30_000))

it('an older worfy there: the dialog says it cannot hand the draft over, and leaves no Session running', async () => {
  await open({ older: true })
  press('Write draft')
  await until(() => expect(failure()).toContain('beta runs an older worfy that cannot hand it over later. Update worfy there, then try again.'))
  await until(() => expect(asked.find((each) => each.channel === 'projects.connect.stop')?.answer).toEqual({ ok: true, value: { stopped: true } }))
  expect(states()).not.toContain('running')
}, ms(30_000))

it('a dialog gone while the draft is written asks for it no more', async () => {
  await open()
  await draftPastTheLink()
  cleanup()
  const last = follows('projects.connect.draft')
  // Past several waits of the link: only the one that was under way.
  await act(() => new Promise((resolve) => setTimeout(resolve, 800)))
  expect(follows('projects.connect.draft') - last).toBeLessThanOrEqual(1)
}, ms(30_000))

it('a write longer than the link waits ends with the Project connected, written once', async () => {
  await open()
  await writePastTheLink()
  expect({ told: message(), opened: connected.mock.calls.length }).toEqual({ told: null, opened: 0 })
  machines.releaseWrites()
  await until(() => expect(connected).toHaveBeenCalledTimes(1))
  expect(connected.mock.calls[0]![0]).toMatchObject({ project: { name: 'shop', path: machines.root } })
  expect(machines.beta).toMatchObject({ writes: 1, added: [machines.root] })
}, ms(30_000))

it('a write the link stopped waiting for opens its Project also when the dialog is gone meanwhile', async () => {
  await open()
  await writePastTheLink()
  cleanup()
  const before = follows('projects.connect.write')
  await until(() => expect(follows('projects.connect.write')).toBeGreaterThanOrEqual(before + 2))
  machines.releaseWrites()
  await until(() => expect(connected).toHaveBeenCalledTimes(1))
}, ms(30_000))

it('the connection lost during the write: «Connect» asks how it ended and writes nothing twice', async () => {
  await open()
  await writePastTheLink()
  await act(() => machines.dropLink())
  await until(() => expect(message()).toContain('The connection to beta was lost: the Project may have been connected there all the same.'))
  machines.releaseWrites()
  await until(() => expect(machines.beta.added).toEqual([machines.root]))
  await act(() => machines.restoreLink())
  press('Connect')
  await until(() => expect(connected).toHaveBeenCalledTimes(1))
  expect(machines.beta).toMatchObject({ writes: 1, added: [machines.root] })
}, ms(30_000))

it('worfy started again there during the write: «Connect» writes again', async () => {
  await open()
  await writePastTheLink()
  await act(() => machines.dropLink())
  await until(() => expect(message()).not.toBeNull())
  await act(() => machines.restoreLink(true))
  press('Connect')
  await until(() => expect(machines.beta.writes).toBe(2))
  machines.releaseWrites()
  await until(() => expect(connected).toHaveBeenCalledTimes(1))
}, ms(30_000))

it('an older worfy there: the dialog says the Project may be connected already', async () => {
  await open({ older: true, slow: ['projects.connect.write'] })
  press('Write draft')
  await until(() => expect(machines.sessions).toHaveLength(1))
  machines.sessions[0]!.finish()
  await form()
  press('Connect')
  await until(() => expect(message()).toContain('beta runs an older worfy that cannot say later how this ended: the Project may be connected there already.'))
}, ms(30_000))

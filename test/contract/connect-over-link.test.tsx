// "Add project" for a folder of a Linked machine, over a real link that waits less than the draft Session or the write
// take there (worfy-polish ticket 435; the scan of 2026-12-25 found both shown as refused): the dialog waits for the
// end of the same one, Stop still ends it, and a lost connection, a worfy started again there and an older worfy there
// end the wait with a reason. No second Session starts while one runs.
// In a window of that machine itself a longer cut loads the window again: the dialog is back at its step, with the same
// draft, the edits of the form and the end of a write under way (worfy-polish ticket 467).
/// <reference types="node" />
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { LinkState } from '../../src/shared/ipc/link'
import type { LinkedState } from '../../src/shared/ipc/linked'
import type { ProfileDraft } from '../../src/shared/ipc/projects'
import { CHECK_DELAY_MS, ConnectProject } from '../../src/renderer/projects/ConnectProject'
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
  given: ProfileDraft[]
  linked: () => LinkedState['machines']
  onLinked: (listener: () => void) => void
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

// ── the window of beta on alpha ──
let revision = 0
let told: (() => void) | undefined
/** The window was told to load again. */
let reloads: number
const linked = (): LinkedState => ({ revision: ++revision, machines: machines.linked() })
const linkState = (): LinkState => ({
  revision: 1,
  machine: { id: '11111111-1111-4111-8111-111111111111', name: 'alpha' },
  problem: null,
  listening: true,
  addresses: [],
  bonjour: false,
  linking: { open: false, code: null, expiresAt: null, linked: null, failure: null },
  linked: [{ id: machines.machine, name: 'beta', state: 'online', certificateChanged: false, access: 'all' }],
  discovered: [],
  projectsAccess: false,
  keepAwake: true,
  tailscale: false,
})

async function start(options: { older?: boolean; origin?: boolean; slow?: string[] } = {}): Promise<void> {
  const path: string = './connect-machines'
  machines = await ((await import(/* @vite-ignore */ path)) as { connectMachines: (options: { older?: boolean; origin?: boolean; slow?: string[] }) => Promise<Machines> }).connectMachines(options)
  asked = []
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: async (channel: string, input: unknown) => {
      if (channel === 'linked.state') return { ok: true, value: linked() }
      if (channel === 'link.state') return { ok: true, value: linkState() }
      if (channel === 'linked.open') return { ok: true, value: undefined }
      if (channel !== 'linked.invoke') return { ok: false, error: `no ${channel}` }
      const call = input as { channel: string; input: { follow?: boolean } }
      // The folders of the disk are not this test's.
      if (call.channel === 'projects.browse') return { ok: true, value: { ok: true, value: { ok: true, path: machines.root, parent: null, truncated: false, folders: [] } } }
      const one: (typeof asked)[number] = { channel: call.channel, input: call.input, answer: undefined }
      asked.push(one)
      one.answer = await machines.call(call.channel, call.input)
      return { ok: true, value: one.answer }
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
}

async function open(options: { older?: boolean; origin?: boolean; slow?: string[] } = {}): Promise<void> {
  await start(options)
  const folder = { kind: 'git' as const, root: machines.root, repos: [{ name: 'shop', path: machines.root }], notice: null }
  render(<ConnectProject folder={folder} machine={machines.machine} machineName="beta" harnessHome="/h" onClose={() => undefined} onConnected={connected} onPickAnother={() => undefined} onFirstRun={() => undefined} />)
}

beforeEach(() => {
  connected.mockReset()
  window.sessionStorage.clear()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(async () => {
  cleanup()
  told = undefined
  await machines.close()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  window.history.replaceState(null, '', '/')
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

// Once the write went through, the real `project-connect --check` finds the name and the keys of any draft of the
// folder taken: by the Project that write made.
const ENDED_UNKNOWN = 'The connection to beta was lost: the Project may have been connected there all the same. "Connect" asks how it ended.'
/** A write that went through on beta while the connection was away; `form` is how the dialog stands over it. */
async function lostWrite(options: { origin?: boolean } = {}): Promise<void> {
  await open(options)
  await writePastTheLink()
  await act(() => machines.dropLink())
  await until(() => expect(message()).toBe(ENDED_UNKNOWN))
  machines.releaseWrites()
  await until(() => expect(machines.beta.added).toEqual([machines.root]))
}
const CHECKED = 'projects.connect.check'
/** Longer than an edit waits for its check, and the check for the link. */
const settle = (): Promise<void> => act(() => new Promise<void>((resolve) => setTimeout(resolve, CHECK_DELAY_MS + 250)))
/** The form can be connected, tells of the lost connection, and names no problem with its own Project. */
const askable = (): void => {
  expect({ message: message(), connect: (screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement).disabled, problems: screen.queryAllByText(/is taken|already in the gate registry/).length }).toEqual({ message: ENDED_UNKNOWN, connect: false, problems: 0 })
}

it.each(['after the connection is back', 'while the connection is still away', 'before «Check again» of the accounts'])('a form changed %s: the Project has the one before it, and the notice says so (worfy-polish ticket 501)', async (when) => {
  await lostWrite({ origin: when.includes('Check again') })
  const checks = starts(CHECKED)
  const back = (): Promise<void> => act(() => machines.restoreLink())
  if (when === 'while the connection is still away') {
    typeInto('test', 'pnpm test')
    await settle()
    askable()
    await back()
  } else {
    await back()
    typeInto('test', 'pnpm test')
  }
  if (when.includes('Check again')) {
    press('Check again')
    await until(() => expect((screen.getByRole('button', { name: 'Check again' }) as HTMLButtonElement).disabled).toBe(false))
  }
  await settle()
  askable()
  // The answer would say nothing true before the end of that write is known.
  expect(starts(CHECKED)).toBe(checks)
  press('Connect')
  await until(() => expect(connected).toHaveBeenCalledTimes(1))
  await settle()
  expect(starts(CHECKED)).toBe(checks)
  expect(connected.mock.calls[0]![0]).toMatchObject({ project: { name: 'shop' }, notice: expect.stringContaining('shop has the form as it was before the connection was lost.') as unknown })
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

// ── a window of beta itself (worfy-polish ticket 467) ─────────────────────────

/** The window loads: its modules are fresh, sessionStorage and the address are what they were. */
async function load(): Promise<void> {
  cleanup()
  vi.resetModules()
  const { acceptLinkedState, navigation } = await import('../../src/renderer/projects/useProjects')
  navigation.reload = () => {
    reloads++
  }
  const { default: ProjectsSection, ProjectWindows } = await import('../../src/renderer/shell/sidebar/ProjectsSection')
  acceptLinkedState(linked())
  told = () => acceptLinkedState(linked())
  render(
    <>
      <ProjectsSection />
      <ProjectWindows />
    </>,
  )
  await until(() => expect(screen.getAllByTestId('machine-group')).toHaveLength(2))
}

/** «Add project» in a window of beta, up to its first step over the folder. */
async function openWindow(): Promise<void> {
  await start()
  reloads = 0
  machines.onLinked(() => act(() => told?.()))
  window.history.replaceState(null, '', `/?machine=${machines.machine}`)
  await load()
  press('Add project')
  await until(() => expect(screen.getByTestId('add-project-machine')).toBeTruthy())
  fireEvent.click(screen.getAllByTestId('add-project-machine-option').find((option) => option.getAttribute('data-machine-id') === machines.machine)!)
  await until(() => expect((screen.getByRole('button', { name: 'Choose' }) as HTMLButtonElement).disabled).toBe(false))
  press('Choose')
  await until(() => expect(step()).toBe('mode'))
}

const step = (): string | null => screen.queryByTestId('connect-project')?.getAttribute('data-step') ?? null
/** The connection is away for longer than a window goes on over; `meanwhile` happens on beta. The window loads again. */
async function away(meanwhile: { started?: boolean; run?: () => unknown } = {}): Promise<void> {
  const before = reloads
  await act(() => machines.dropLink())
  await meanwhile.run?.()
  await act(() => machines.restoreLink(meanwhile.started))
  await until(() => expect(reloads).toBe(before + 1))
  await load()
}
const field = (label: string): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(label, { selector: 'input, textarea' })
const typeInto = (label: string, value: string): void => void fireEvent.change(field(label), { target: { value } })
/** The drafts and the writes the window asked beta to start; its questions about one that runs are not among them. */
const starts = (channel: string): number => asked.filter((each) => each.channel === channel && each.input.follow !== true).length
const notice = (): string | null => screen.queryByTestId('projects-notice')?.textContent ?? null
const added = async (): Promise<void> => {
  await until(() => expect(step()).toBeNull())
  await until(() => expect(screen.getAllByTestId('project-row').map((row) => row.textContent)).toEqual([expect.stringContaining('shop')]))
  // The window shows it.
  expect(new URLSearchParams(window.location.search).get('project')).not.toBeNull()
}

it('a window of beta loaded again during the draft: the dialog waits for the same one, twice over', async () => {
  await openWindow()
  await draftPastTheLink()
  await away()
  await until(() => expect(step()).toBe('drafting'))
  expect(screen.getByTestId('connect-folder').textContent).toBe(machines.root)
  await away()
  await until(() => expect(step()).toBe('drafting'))
  machines.sessions[0]!.finish()
  await form()
  expect({ sessions: states(), asked: starts('projects.connect.draft') }).toEqual({ sessions: ['finished'], asked: 1 })
}, ms(60_000))

it('a draft that ended while the window of beta was away is in the form', async () => {
  await openWindow()
  await draftPastTheLink()
  await away({ run: () => machines.sessions[0]!.finish() })
  await form()
  expect(states()).toEqual(['finished'])
}, ms(60_000))

it('Stop in the window loaded again ends that draft', async () => {
  await openWindow()
  await draftPastTheLink()
  await away()
  await until(() => expect(step()).toBe('drafting'))
  press('Stop')
  await until(() => expect(states()).toEqual(['stopped']))
  await until(() => expect(step()).toBe('mode'))
}, ms(60_000))

it('worfy started again on beta: the window says the draft is gone, and only «Try again» writes a new one', async () => {
  await openWindow()
  await draftPastTheLink()
  await away({ started: true })
  await until(() => expect(failure()).toContain('beta does not know this draft any more'))
  expect(starts('projects.connect.draft')).toBe(1)
  press('Try again')
  await until(() => expect(machines.sessions).toHaveLength(2))
  machines.sessions[1]!.finish()
  await form()
}, ms(60_000))

/** The form over a draft, and an edit in a field of each kind. */
async function editedForm(): Promise<void> {
  press('Write draft')
  await until(() => expect(machines.sessions).toHaveLength(1))
  machines.sessions[0]!.finish()
  await form()
  typeInto('Name', 'shop-of-beta')
  typeInto('test', 'pnpm test')
  typeInto('Gate fast', 'pnpm lint')
  typeInto('Review lenses', 'tests, docs')
  typeInto('rules.md', '# typed by the person\n')
  fireEvent.click(screen.getByRole('combobox', { name: 'Finish' }))
  fireEvent.click(await screen.findByRole('option', { name: 'pr-green-ci' }))
  await form()
}
const EDITED = { profile: { name: 'shop-of-beta', commands: { test: 'pnpm test' }, review: { lenses: ['tests', 'docs'] }, workflow: { finish: 'pr-green-ci' } }, rules: '# typed by the person\n', gate: [{ profile: 'shop-of-beta', root: { fast: ['pnpm', 'lint'] } }] }

it('the edits of the form are there after the load, and Connect writes them', async () => {
  await openWindow()
  await editedForm()
  await away()
  await form()
  expect(['Name', 'test', 'Gate fast', 'Review lenses', 'rules.md'].map((label) => field(label).value)).toEqual(['shop-of-beta', 'pnpm test', 'pnpm lint', 'tests, docs', '# typed by the person\n'])
  // They are edits still: closing asks before it drops them.
  press('Cancel')
  expect(screen.getByRole('button', { name: 'Discard edits' })).toBeTruthy()
  press('Keep editing')
  press('Connect')
  await until(() => expect(machines.given).toHaveLength(1))
  expect(machines.given[0]).toMatchObject(EDITED)
  machines.releaseWrites()
  await added()
  expect(states()).toEqual(['finished'])
}, ms(60_000))

/** «Connect» over the edited form, its write under way on beta. */
async function writing(): Promise<void> {
  await openWindow()
  await editedForm()
  press('Connect')
  await until(() => expect(machines.beta.writes).toBe(1))
}

it('a write that ended while the window of beta was away: it says the Project is connected and opens it', async () => {
  await writing()
  await away({
    run: async () => {
      machines.releaseWrites()
      await until(() => expect(machines.beta.added).toEqual([machines.root]))
    },
  })
  await added()
  expect(notice()).toContain('shop was connected while this window loaded again.')
  expect(machines.beta).toMatchObject({ writes: 1, added: [machines.root] })
  // Nothing is left of the dialog.
  await load()
  expect(step()).toBeNull()
}, ms(60_000))

it('a form changed over a lost write, then the window loads again: it asks how that ended and tells of the changes (worfy-polish ticket 501)', async () => {
  await writing()
  await act(() => machines.dropLink())
  await until(() => expect(message()).toBe(ENDED_UNKNOWN))
  typeInto('test', 'npm run all')
  await settle()
  askable()
  await away({
    run: async () => {
      machines.releaseWrites()
      await until(() => expect(machines.beta.added).toEqual([machines.root]))
    },
  })
  await added()
  expect(notice()).toContain('shop was connected while this window loaded again. shop has the form as it was before the connection was lost.')
  expect(machines.beta.writes).toBe(1)
}, ms(60_000))

it('a write that still runs after the load is waited for, and nothing is written twice', async () => {
  await writing()
  await away()
  await until(() => expect(follows('projects.connect.write')).toBeGreaterThanOrEqual(1))
  await until(() => expect(screen.getByRole('button', { name: 'Connecting…' })).toBeTruthy())
  machines.releaseWrites()
  await added()
  expect({ writes: machines.beta.writes, asked: starts('projects.connect.write') }).toEqual({ writes: 1, asked: 1 })
}, ms(60_000))

it('worfy started again on beta before the write ended: the window says nothing was written, and Connect writes the same form', async () => {
  await writing()
  await away({ started: true })
  await until(() => expect(message()).toContain('Nothing was written'))
  expect(machines.beta.writes).toBe(1)
  await form()
  expect(message()).toContain('Nothing was written')
  press('Connect')
  await until(() => expect(machines.given).toHaveLength(2))
  expect(machines.given[1]).toMatchObject(EDITED)
  // The stand-in of the first write went with the worfy that ran it.
  machines.releaseWrites()
  await added()
}, ms(60_000))

it('worfy started again on beta after the write: the Harness there knows the folder, and its Project is opened', async () => {
  await writing()
  await away({
    started: true,
    run: async () => {
      machines.releaseWrites()
      await until(() => expect(machines.beta.added).toEqual([machines.root]))
    },
  })
  await added()
  expect(notice()).toContain('shop was connected while this window loaded again.')
  expect(machines.beta.writes).toBe(1)
}, ms(60_000))

it('a dialog closed before the cut does not come back', async () => {
  await openWindow()
  press('Cancel')
  await until(() => expect(step()).toBeNull())
  await away()
  expect(step()).toBeNull()
  expect(window.sessionStorage).toHaveLength(0)
}, ms(60_000))

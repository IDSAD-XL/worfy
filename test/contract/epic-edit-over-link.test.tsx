// The text typed in a section of the Epic overview in a window of a Linked machine, over a real link that breaks off
// (worfy-polish ticket 435; the scan of 2026-12-25 found it lost): a longer drop loads the window again, and the section
// is open with that text. «Done» goes by the usual check of an edit; after «Done» and «Discard your text» nothing stays.
/// <reference types="node" />
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { EpicRead } from '../../src/shared/ipc/epic'
import type { LinkedState } from '../../src/shared/ipc/linked'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { on: () => undefined }, BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null }, shell: {} }))
// jsdom's Uint8Array is not Node's, which the link's crypto asks for.
vi.hoisted(() => {
  globalThis.Uint8Array = (Object.getPrototypeOf(Buffer.prototype) as Uint8Array).constructor as typeof Uint8Array
})

/** What epicEditMachines (epic-edit-machines.ts, main's code, which the web tests' types do not follow) answers. */
interface Machines {
  machine: string
  projectId: string
  epic: string
  linked: () => LinkedState['machines']
  onLinked: (listener: () => void) => void
  call: (channel: string, input: unknown) => Promise<unknown>
  readSpec: () => string
  writeSpec: (text: string) => void
  dropShortly: () => Promise<void>
  dropLong: () => Promise<void>
  close: () => Promise<void>
}
let machines: Machines
let revision = 0
let told: (() => void) | undefined
/** The window was told to load again. */
let reloads: number
/** The link breaks off after a write there and before its answer; `written`: those answers. */
let answersLost: boolean
let written: unknown[]

const linked = () => ({ revision: ++revision, machines: machines.linked() })
const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: ms(10_000), interval: 10 })

/** The window loads: its modules are fresh, localStorage is what it was. */
async function load(): Promise<typeof import('@codemirror/view').EditorView> {
  cleanup()
  vi.resetModules()
  const { EditorView } = await import('@codemirror/view')
  const { EpicOverviewView } = await import('../../src/renderer/epic-overview/EpicOverview')
  const { acceptLinkedState, navigation } = await import('../../src/renderer/projects/useProjects')
  navigation.reload = () => {
    reloads++
  }
  acceptLinkedState(linked())
  told = () => acceptLinkedState(linked())
  const read = (await machines.call('epic.read', { projectId: machines.projectId, epic: machines.epic })) as { ok: true; value: EpicRead }
  if (!read.ok) throw new Error(JSON.stringify(read))
  render(<EpicOverviewView projectId={machines.projectId} read={read.value} onBack={() => undefined} onEdited={() => undefined} />)
  fireEvent.click(screen.getByRole('tab', { name: 'Spec' }))
  return EditorView
}

beforeEach(async () => {
  const path: string = './epic-edit-machines'
  machines = await ((await import(/* @vite-ignore */ path)) as { epicEditMachines: () => Promise<Machines> }).epicEditMachines()
  reloads = 0
  answersLost = false
  written = []
  window.localStorage.clear()
  window.history.replaceState(null, '', `/?machine=${machines.machine}`)
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: async (channel: string, input: unknown) => {
      if (channel === 'linked.state') return { ok: true, value: linked() }
      if (channel !== 'linked.invoke') return { ok: false, error: `no ${channel}` }
      const call = input as { channel: string; input: unknown }
      const answer = await machines.call(call.channel, call.input)
      if (call.channel !== 'epic.edit' || !answersLost) return { ok: true, value: answer }
      written.push(answer)
      return { ok: true, value: { ok: false, error: 'epic.edit: beta is unreachable' } }
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  machines.onLinked(() => act(() => told?.()))
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
}, ms(20_000))

afterEach(async () => {
  cleanup()
  told = undefined
  await machines.close()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
}, ms(20_000))

const TYPED = '## Problem\n\nHalf a page the person is typing.\n'
const box = (): Promise<HTMLElement> => screen.findByRole('textbox', { name: 'Markdown of «Problem»' }, { timeout: ms(10_000) })
const kept = (): number => Object.keys(window.localStorage).filter((key) => key.startsWith('worfy.epicUnsaved:')).length

/** Opens «Problem» and types TYPED over it. */
async function type(EditorView: Awaited<ReturnType<typeof load>>): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'Edit «Problem»' }))
  const view = EditorView.findFromDOM((await box()).closest<HTMLElement>('.cm-editor')!)!
  act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: TYPED } }))
}
/** beta is away for longer: the window loads again. */
async function away(): Promise<void> {
  const before = reloads
  await act(() => machines.dropLong())
  await until(() => expect(reloads).toBe(before + 1))
  await load()
}

it('a short drop: the window goes on, with the text', async () => {
  await type(await load())
  await act(() => machines.dropShortly())
  expect((await box()).textContent).toContain('Half a page the person is typing.')
  expect(reloads).toBe(0)
}, ms(30_000))

it('a longer drop: the window loads again with the section open and its text, and «Done» writes it; then nothing stays', async () => {
  await type(await load())
  await away()
  expect((await box()).textContent).toContain('Half a page the person is typing.')
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  await until(() => expect(machines.readSpec()).toContain('Half a page the person is typing.'))
  await until(() => expect(screen.getByRole('button', { name: 'Edit «Problem»' })).toBeTruthy())
  expect(kept()).toBe(0)
  await load()
  expect(await screen.findByRole('button', { name: 'Edit «Problem»' })).toBeTruthy()
}, ms(30_000))

it('«Discard your text» under the section that came back leaves the file as it is and nothing in the storage', async () => {
  await type(await load())
  const before = machines.readSpec()
  await away()
  await box()
  fireEvent.click(screen.getByRole('button', { name: 'Discard your text of «Problem»' }))
  expect(screen.getByRole('button', { name: 'Edit «Problem»' })).toBeTruthy()
  expect(kept()).toBe(0)
  await load()
  expect(await screen.findByRole('button', { name: 'Edit «Problem»' })).toBeTruthy()
  expect(machines.readSpec()).toBe(before)
}, ms(30_000))

it('«Done» wrote and its answer was lost: after the load «Done» closes the section as written, without two equal versions', async () => {
  await type(await load())
  answersLost = true
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  await until(() => expect(written).toMatchObject([{ ok: true }]))
  answersLost = false
  const after = machines.readSpec()
  expect(after).toContain('Half a page the person is typing.')
  await away()
  await box()
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  await until(() => expect(screen.getByRole('button', { name: 'Edit «Problem»' })).toBeTruthy())
  expect({ refused: screen.queryByRole('alert')?.textContent, kept: kept() }).toEqual({ refused: undefined, kept: 0 })
  expect(machines.readSpec()).toBe(after)
}, ms(30_000))

it('the file changed meanwhile: «Done» writes nothing and shows both texts, also after another load; «Discard your text» ends it', async () => {
  await type(await load())
  const theirs = machines.readSpec().replace('The app and the library drift apart.', 'Somebody else wrote this.')
  machines.writeSpec(theirs)
  await away()
  await box()
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  const both = () => screen.findByRole('region', { name: 'Both versions of «Problem»' }, { timeout: ms(10_000) })
  for (const again of [false, true]) {
    if (again) await away()
    const text = (await both()).textContent
    expect(text).toContain('Half a page the person is typing.')
    expect(text).toContain('Somebody else wrote this.')
  }
  expect(machines.readSpec()).toBe(theirs)
  fireEvent.click(screen.getByRole('button', { name: 'Discard your text' }))
  expect(kept()).toBe(0)
  await load()
  expect(await screen.findByRole('button', { name: 'Edit «Problem»' })).toBeTruthy()
}, ms(30_000))

it('the refused text edited again over the file as it is after the load, and written', async () => {
  await type(await load())
  machines.writeSpec(machines.readSpec().replace('The app and the library drift apart.', 'Somebody else wrote this.'))
  await away()
  await box()
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  await screen.findByRole('region', { name: 'Both versions of «Problem»' }, { timeout: ms(10_000) })
  await away()
  fireEvent.click(await screen.findByRole('button', { name: 'Edit again over the version on disk' }))
  await box()
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  await until(() => expect(machines.readSpec()).toContain('Half a page the person is typing.'))
  await until(() => expect(kept()).toBe(0))
}, ms(30_000))

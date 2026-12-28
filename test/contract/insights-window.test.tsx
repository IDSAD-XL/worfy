// What a window does by itself is not the use of a Feature (worfy-insights ticket 03): the whole renderer starts over the
// real IPC wrapper of main and the real count (insights-window-main.ts), on a Project whose Canvas is on the screen with a
// Browser and a Terminal, and nothing is counted until a person does something. And the calls of a Linked machine.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { IpcResult, WorfyBridge } from '../../src/shared/ipc/channels'
import type { LayoutNode } from '../../src/shared/layout/types'
import { ms } from '../time-scale'

/** What insightsMain (insights-window-main.ts, main's code, which the web tests' types do not follow) answers. */
interface Main {
  called: string[]
  used: string[]
  invoke: (channel: string, input: unknown) => Promise<IpcResult<unknown>>
  linked: (channel: string, input: unknown) => Promise<IpcResult<unknown>>
  usage: () => object[]
  close: () => void
}

const PROJECT = 'shop-1a2b3c4d'
const PROFILE = 'admin-0a0a0a'
const node = (id: string, kind: string, x: number, data: LayoutNode['data']): LayoutNode => ({ id, kind, x, y: 0, w: 640, h: 440, hidden: false, locked: false, pinned: false, tags: [], data })
/** What the start of a window reads, and what a person does in it. */
const ANSWERS: Record<string, unknown> = {
  'appSettings.get': { interfaceScale: 1, sidebar: { collapsed: {}, visible: { normal: true, focus: true } }, autoCompactWindow: { orchestrator: 400_000, other: 500_000 }, memoryIndicator: true, openOn: 'canvas', revision: 1 },
  'projects.list': { projects: [{ id: PROJECT, name: 'shop', path: '/work/shop', branch: 'main' }], activeId: PROJECT, revision: 1 },
  'layout.get': { projectId: PROJECT, revision: 1, layout: { version: 1, nodes: [node('browser-1', 'browser', 0, { profile: PROFILE, url: 'https://shop.example.com/' }), node('terminal-1', 'terminal', 700, {})], edges: [] } },
  'browser.profiles.list': { profiles: [{ id: PROFILE, name: 'admin', origins: [], autopilot: false }] },
  'browser.control.list': { controls: [] },
  'browser.lives.list': { projectId: PROJECT, lives: [{ nodeId: 'browser-1', live: true, unsaved: false, overLimit: false, picture: null, here: true }] },
  'browser.addressed': {},
  'agent.send': {},
}

let main: Main

beforeEach(async () => {
  // The calls a start makes that this test has no answer for.
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  // xterm asks for the density of the screen.
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined }))
  const path: string = './insights-window-main'
  const { insightsMain } = (await import(path)) as { insightsMain: (answers: typeof ANSWERS) => Promise<Main> }
  main = await insightsMain(ANSWERS)
}, ms(60_000))
afterEach(() => {
  cleanup()
  main.close()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

it('the start of a window with a live Browser and a Terminal is no use, and the first act of the person is one', async () => {
  let subscriptions = 0
  ;(globalThis as { worfy?: WorfyBridge }).worfy = { invoke: (channel, input) => main.invoke(channel, input), on: () => (subscriptions += 1), off: () => undefined }
  const { App } = await import('../../src/renderer/main')
  await act(async () => void render(<App />))
  await waitFor(() => expect(screen.getByTestId('browser-address')).toHaveProperty('value', 'https://shop.example.com/'), { timeout: ms(30_000) })
  await waitFor(() => expect(main.called).toEqual(expect.arrayContaining(['terminal.open', 'browser.screen'])), { timeout: ms(30_000) })
  expect(new Set(main.called).size).toBeGreaterThan(30)
  expect(main.used).toEqual([])

  const bar = screen.getByTestId('browser-address')
  fireEvent.focus(bar)
  fireEvent.change(bar, { target: { value: 'https://shop.example.com/basket' } })
  fireEvent.keyDown(bar, { key: 'Enter' })
  await waitFor(() => expect(main.used).toEqual(['browser']), { timeout: ms(10_000) })
  expect(main.usage()).toEqual([{ browser: 1 }])
}, ms(120_000))

it('a call of a Linked machine is one for its Feature each time, and one a day for `machines`; what its window reads is none', async () => {
  expect(await main.linked('layout.get', { projectId: PROJECT })).toMatchObject({ ok: true })
  expect(main.used).toEqual([])
  const send = { sessionId: 'session-1', text: 'go' }
  expect(await main.linked('agent.send', send)).toMatchObject({ ok: true })
  expect(await main.linked('agent.send', send)).toMatchObject({ ok: true })
  expect(main.usage()).toEqual([{ session: 2, machines: 1 }])
}, ms(60_000))

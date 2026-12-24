// The Integrations of a Project on a Linked machine, over a real link whose call gives up before the person has signed
// in or the service has listed its tools (worfy-polish ticket 376; the scan of 2026-12-24 found a refusal shown for
// each), from Project settings and from the chip «MCP n/m»: the screen waits for the sign-in under way on the other
// Machine and never starts a second one, names that Machine (ticket 364), does not call a lost answer the service's,
// and reads where everything stands when the link is back.
/// <reference types="node" />
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { McpServerRow } from '../../src/shared/agent/mcp-status'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { LinkedState } from '../../src/shared/ipc/linked'
import { IntegrationsSection } from '../../src/renderer/integrations/IntegrationsSection'
import { acceptLinkState } from '../../src/renderer/machines/useMachines'
import { acceptLinkedState } from '../../src/renderer/projects/useProjects'
import { McpChip } from '../../src/renderer/session/McpChip'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { on: () => undefined } }))
// jsdom's Uint8Array is not Node's, which the link's crypto asks for.
vi.hoisted(() => {
  globalThis.Uint8Array = (Object.getPrototypeOf(Buffer.prototype) as Uint8Array).constructor as typeof Uint8Array
})

/** What integrationsMachines (integrations-machines.ts, main's code, which the web tests' types do not follow) answers. */
interface Machines {
  projectId: string
  id: string
  machine: string
  linked: () => LinkedState['machines']
  onLinked: (listener: () => void) => void
  call: (channel: string, input: unknown) => Promise<unknown>
  pages: string[]
  windows: string[]
  lists: () => number
  holdTools: () => void
  releaseTools: () => void
  finish: () => Promise<void>
  refuse: () => Promise<void>
  onBeta: { signIn: () => Promise<unknown>; signedIn: () => boolean; cancel: () => Promise<boolean>; registrations: () => number }
  dropLink: () => Promise<void>
  restoreLink: () => Promise<void>
  close: () => Promise<void>
}
let machines: Machines
/** The channels asked of beta. */
let asked: string[]
/** The states of the link this window was told, growing over the whole file as the renderer keeps the newest. */
let revision = 0

beforeEach(async () => {
  const path: string = './integrations-machines'
  machines = await ((await import(/* @vite-ignore */ path)) as { integrationsMachines: () => Promise<Machines> }).integrationsMachines()
  asked = []
  const linked = () => ({ revision: ++revision, machines: machines.linked() })
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: async (channel: string, input: unknown) => {
      if (channel === 'linked.state') return { ok: true, value: linked() }
      if (channel !== 'linked.invoke') return { ok: false, error: `no ${channel}` }
      const call = input as { channel: string; input: unknown }
      asked.push(call.channel)
      return { ok: true, value: call.channel === 'agent.mcp' ? { ok: true, value: { servers: [CONNECTED] } } : await machines.call(call.channel, call.input) }
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  acceptLinkState({ revision: ++revision, linked: [{ id: machines.machine, name: 'beta' }] } as unknown as Parameters<typeof acceptLinkState>[0])
  acceptLinkedState(linked())
  machines.onLinked(() => act(() => acceptLinkedState(linked())))
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
}, ms(20_000))

afterEach(async () => {
  cleanup()
  await machines.close()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
}, ms(20_000))

const row = (): HTMLElement => screen.getByTestId('integration-row')
const sub = (): string => within(row()).getByTestId('integration-sub').textContent ?? ''
const count = (channel: string): number => asked.filter((each) => each === channel).length
const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: ms(5_000), interval: 10 })

async function openSection(): Promise<void> {
  render(<IntegrationsSection project={{ id: machines.projectId, name: 'alpha' }} machine={machines.machine} readOnly={null} />)
  await screen.findByTestId('integration-row')
}

/** Presses Sign in and waits until the link has given up on it more than once. */
async function signInPastTheLink(): Promise<void> {
  fireEvent.click(await screen.findByTestId('integration-sign-in'))
  await until(() => expect(count('integrations.signInFollow')).toBeGreaterThanOrEqual(2))
}

it('a sign-in longer than the link waits: the row names the Machine and waits, one browser page opens, then it is Signed in', async () => {
  await openSection()
  // A refusal shown between two questions and taken back by the next is one too.
  const alerts: string[] = []
  const watch = new MutationObserver(() => alerts.push(...within(row()).queryAllByRole('alert').map((each) => each.textContent ?? '')))
  watch.observe(document.body, { subtree: true, childList: true, characterData: true })
  await signInPastTheLink()
  expect(row().dataset.status).toBe('checking')
  expect(within(row()).getByRole('status').textContent).toBe('Finish signing in in your browser on beta')
  expect(within(row()).queryByRole('alert')).toBeNull()
  expect(count('integrations.signIn')).toBe(1)
  expect(machines.pages).toHaveLength(1)
  await machines.finish()
  await until(() => expect(row().dataset.status).toBe('signed-in'))
  watch.disconnect()
  expect(alerts).toEqual([])
  expect(machines.onBeta.signedIn()).toBe(true)
  expect(machines.onBeta.registrations()).toBe(1)
  await until(() => expect(within(row()).getByTestId('integration-cost').textContent).toContain('2 tools'))
})

it('refused there: the row says why, and is as before; the reason outlives a break of the link', async () => {
  await openSection()
  await signInPastTheLink()
  await machines.refuse()
  await until(() => expect(row().dataset.status).toBe('needs-sign-in'))
  expect(within(row()).getByRole('alert').textContent).toBe('Jira: the service did not sign you in: the sign-in was cancelled or refused on its page')
  // The link drops and comes back: why the sign-in was refused is as true as before.
  await machines.dropLink()
  await machines.restoreLink()
  const read = count('integrations.status')
  await until(() => expect(count('integrations.status')).toBeGreaterThanOrEqual(read))
  expect(within(row()).getByRole('alert').textContent).toContain('cancelled or refused on its page')
})

it('cancelled on that Machine: the row says so; cancelled here: it needs no reason', async () => {
  await openSection()
  await signInPastTheLink()
  await machines.onBeta.cancel()
  await until(() => expect(within(row()).getByRole('alert').textContent).toBe('Jira: The sign-in was cancelled.'))
  asked = []
  await signInPastTheLink()
  fireEvent.click(within(row()).getByRole('button', { name: 'Cancel' }))
  await until(() => expect(row().dataset.status).toBe('needs-sign-in'))
  expect(within(row()).queryByRole('alert')).toBeNull()
  expect(machines.pages).toHaveLength(2)
  // The listener there is closed: a late answer of the service finds nobody.
  await expect(machines.finish()).rejects.toThrow()
  expect(machines.onBeta.signedIn()).toBe(false)
})

it('«Use a worfy window» after the link gave up opens the window there and follows that one', async () => {
  await openSection()
  await signInPastTheLink()
  fireEvent.click(within(row()).getByRole('button', { name: 'Use a worfy window' }))
  await until(() => expect(machines.windows).toEqual([`persist:integration-${machines.id}`]))
  expect(within(row()).getByRole('status').textContent).toBe('Finish signing in in the worfy window on beta')
  await machines.finish()
  await until(() => expect(row().dataset.status).toBe('signed-in'))
  expect(within(row()).queryByRole('alert')).toBeNull()
})

it('a sign-in started on that Machine is shown and followed when the section opens', async () => {
  const there = machines.onBeta.signIn()
  await until(() => expect(machines.pages).toHaveLength(1))
  await openSection()
  await until(() => expect(within(row()).getByRole('status').textContent).toBe('Finish signing in in your browser on beta'))
  await machines.finish()
  await there
  await until(() => expect(row().dataset.status).toBe('signed-in'))
  expect(count('integrations.signIn')).toBe(0)
  expect(machines.pages).toHaveLength(1)
})

const NEEDS: McpServerRow = {
  name: 'jira',
  status: 'needs-auth',
  tools: null,
  error: 'Sign-in needed: Jira.',
  source: 'integration',
  sourceWord: null,
  label: 'Jira',
  actions: ['sign-in'],
} as unknown as McpServerRow
const CONNECTED = { ...NEEDS, status: 'connected', error: null, tools: 2, actions: [] } as unknown as McpServerRow

it('the same from the chip «MCP n/m» of a window on that Machine', async () => {
  window.history.replaceState(null, '', `/?machine=${machines.machine}`)
  render(<McpChip sessionId="s-1" projectId={machines.projectId} rows={[{ ...NEEDS, integrationId: machines.id } as McpServerRow]} autopilot={false} />)
  fireEvent.click(screen.getByTestId('session-mcp'))
  const line = screen.getByTestId('mcp-row')
  fireEvent.click(within(line).getByRole('button', { name: 'Sign in' }))
  await until(() => expect(count('integrations.signInFollow')).toBeGreaterThanOrEqual(2))
  expect(within(line).getByRole('status').textContent).toBe('Finish signing in in your browser on beta')
  expect(within(line).queryByTestId('mcp-row-action-error')).toBeNull()
  await machines.finish()
  await until(() => expect(count('agent.mcp')).toBe(1))
  expect(within(line).queryByTestId('mcp-row-action-error')).toBeNull()
  expect(count('integrations.signIn')).toBe(1)
  expect(machines.pages).toHaveLength(1)
  expect(machines.onBeta.signedIn()).toBe(true)
})

/** Signs in on beta itself, so the section finds the Integration signed in. */
async function signedInThere(): Promise<void> {
  const there = machines.onBeta.signIn()
  await until(() => expect(machines.pages).toHaveLength(1))
  await machines.finish()
  await there
}

it('tools listed longer than the link waits come all the same, over one question to the service', async () => {
  await signedInThere()
  machines.holdTools()
  await openSection()
  await until(() => expect(count('integrations.tools')).toBeGreaterThanOrEqual(3))
  expect(row().dataset.status).toBe('checking')
  machines.releaseTools()
  await until(() => expect(row().dataset.status).toBe('signed-in'))
  expect(within(row()).getByTestId('integration-cost').textContent).toContain('2 tools')
  expect(machines.lists()).toBe(1)
})

it('an answer the link lost is not told as the service`s; when the Machine is back the row reads anew', async () => {
  await signedInThere()
  machines.holdTools()
  await openSection()
  await until(() => expect(count('integrations.tools')).toBeGreaterThanOrEqual(1))
  await machines.dropLink()
  await until(() => expect(row().dataset.status).toBe('error'))
  expect(sub()).toContain('The connection to beta was lost.')
  expect(sub()).not.toContain('answered')
  machines.releaseTools()
  await machines.restoreLink()
  await until(() => expect(row().dataset.status).toBe('signed-in'))
}, ms(20_000))

it('a sign-in finished while the link was away: the row says the connection was lost, then Signed in', async () => {
  await openSection()
  await signInPastTheLink()
  await machines.dropLink()
  await until(() => expect(within(row()).getByRole('alert').textContent).toBe('The connection to beta was lost. The sign-in may still go on there.'))
  await machines.finish()
  await until(() => expect(machines.onBeta.signedIn()).toBe(true))
  await machines.restoreLink()
  await until(() => expect(row().dataset.status).toBe('signed-in'))
  expect(within(row()).queryByRole('alert')).toBeNull()
}, ms(20_000))

it('refused while the link was away: once it is back the row says why', async () => {
  await openSection()
  await signInPastTheLink()
  await machines.dropLink()
  await until(() => expect(within(row()).getByRole('alert').textContent).toContain('The connection to beta was lost.'))
  // Asked for again while the Machine is away: it never comes there, and the end of the one before is still to be told.
  fireEvent.click(screen.getByTestId('integration-sign-in'))
  await until(() => expect(count('integrations.signIn')).toBe(2))
  await until(() => expect(within(row()).getByRole('alert').textContent).toContain('The connection to beta was lost.'))
  await machines.refuse()
  await machines.restoreLink()
  await until(() => expect(within(row()).getByRole('alert').textContent).toBe('Jira: the service did not sign you in: the sign-in was cancelled or refused on its page'))
  await until(() => expect(row().dataset.status).toBe('needs-sign-in'))
  expect(machines.pages).toHaveLength(1)
}, ms(20_000))

it('a sign-in asked for while the Machine is away is not told an older refusal as its own', async () => {
  await openSection()
  await signInPastTheLink()
  await machines.refuse()
  await until(() => expect(within(row()).getByRole('alert').textContent).toContain('refused on its page'))
  await machines.dropLink()
  fireEvent.click(screen.getByTestId('integration-sign-in'))
  await until(() => expect(within(row()).getByRole('alert').textContent).toContain('The connection to beta was lost.'))
  asked = []
  await machines.restoreLink()
  await until(() => expect(within(row()).queryByRole('alert')).toBeNull())
  await until(() => expect(count('integrations.status')).toBeGreaterThanOrEqual(1))
  await until(() => expect(row().dataset.status).toBe('needs-sign-in'))
  expect(within(row()).queryByRole('alert')).toBeNull()
  expect(count('integrations.signInFollow')).toBe(0)
}, ms(20_000))

it('a sign-in that still goes on when the link is back is followed again', async () => {
  await openSection()
  await signInPastTheLink()
  await machines.dropLink()
  await until(() => expect(within(row()).getByRole('alert')).toBeTruthy())
  await machines.restoreLink()
  await until(() => expect(within(row()).getByRole('status').textContent).toBe('Finish signing in in your browser on beta'))
  expect(within(row()).queryByRole('alert')).toBeNull()
  await machines.finish()
  await until(() => expect(row().dataset.status).toBe('signed-in'))
  expect(count('integrations.signIn')).toBe(1)
}, ms(20_000))

// Two Machines of integrations-over-link.test.tsx (worfy-polish tickets 364 and 376), linked over a real connection of
// the link bench. The screens are Machine alpha's; the Project, its Integration «Jira», the real `integrations`
// handlers, the OAuth sign-in with its loopback listener and the proxy are Machine beta's, against the OAuth stub.
// The browser of beta is a stand-in: it keeps the page it was asked to open until the test finishes there. The link
// waits LINK_WAIT_MS instead of its 30 seconds for the answers these tests are about; the limit itself is not touched.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import { ClientRegistry } from '../../src/main/clients'
import { IntegrationOAuth, redirectOutcome, type OpenWindow } from '../../src/main/integrations/auth/oauth'
import { IntegrationProxy } from '../../src/main/integrations/proxy'
import { IntegrationStore } from '../../src/main/integrations/store'
import { integrationsHandlers } from '../../src/main/ipc/integrations'
import { LinkConnection } from '../../src/main/link/connection'
import { RemoteCalls } from '../../src/main/link/remote-calls'
import { settingsPath, writeProjectIntegrations } from '../../src/main/projects/settings'
import { newProjectIntegration } from '../../src/shared/integrations/types'
import type { LinkedState } from '../../src/shared/ipc/linked'
import { defaultProjectSettings } from '../../src/shared/projects/action-templates'
import { firstVendorAccount } from '../../src/shared/vendors/account'
import { startOAuthStub } from '../fixtures/integrations/oauth-stub'
import { ms } from '../time-scale'
import { LinkBench } from './link-bench'

const PROJECT = 'alpha-0000000a'
/** The answers that may take longer than the link waits. */
const SLOW = ['integrations.signIn', 'integrations.signInFollow', 'integrations.tools']
/** How long the link waits for them here. */
export const LINK_WAIT_MS = 150

export async function integrationsMachines() {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-integrations-link-')))
  const dataDir = (): string => join(scratch, 'projects', PROJECT)
  mkdirSync(dataDir(), { recursive: true })
  writeFileSync(settingsPath(dataDir()), `${JSON.stringify(defaultProjectSettings('plugin'))}\n`)

  const call = LinkConnection.prototype.call
  vi.spyOn(LinkConnection.prototype, 'call').mockImplementation(function (this: LinkConnection, channel, input, timeoutMs) {
    return call.call(this, channel, input, SLOW.includes(channel) ? LINK_WAIT_MS : timeoutMs)
  })

  /** While `held` is not settled, a tools/list of beta's proxy waits; `lists` counts them. */
  let release: (() => void) | null = null
  let held: Promise<void> = Promise.resolve()
  let lists = 0
  const stub = await startOAuthStub()
  const store = new IntegrationStore(join(scratch, 'integrations'))
  /** The pages beta's default browser was asked to open, and the partitions of its sign-in windows. */
  const pages: string[] = []
  const windows: string[] = []
  const openWindow: OpenWindow = (request) => {
    windows.push(request.partition)
    pages.push(String(request.authorizationUrl))
    return { outcome: new Promise((resolve) => (finishWindow = (location) => resolve(redirectOutcome(location, request.id, request.state)!))), close: () => undefined }
  }
  let finishWindow: ((location: string) => void) | null = null
  const oauth = new IntegrationOAuth({ store, openWindow, openExternal: async (url) => void pages.push(url), toFront: async () => undefined, clearPartition: async () => undefined })
  const proxy = new IntegrationProxy({
    store,
    oauth: (integration) => {
      const transport = oauth.transport(integration)
      if (transport === undefined) return undefined
      const base = transport.fetch ?? fetch
      return {
        ...transport,
        fetch: async (input, init) => {
          if (typeof init?.body === 'string' && init.body.includes('"tools/list"')) {
            lists++
            await held
          }
          return base(input, init)
        },
      }
    },
  })
  const id = store.add({ service: 'custom', label: 'Jira', auth: 'oauth', transport: { kind: 'http', url: stub.url } }).id
  writeProjectIntegrations(dataDir(), [newProjectIntegration(id)])
  const onBeta = integrationsHandlers({
    store: () => store,
    projects: { list: () => [{ id: PROJECT, name: 'alpha' }], dataDir },
    oauth: () => oauth,
    proxy: () => proxy,
    closeConnections: async () => undefined,
    accounts: () => [firstVendorAccount('claude'), firstVendorAccount('codex')],
  })

  const clients = new ClientRegistry(() => [])
  const bench = new LinkBench({ ipcModules: { './integrations.ts': async () => onBeta }, addClient: (client) => clients.add(client) })
  const a = await bench.machine('alpha')
  const b = await bench.machine('beta')
  await bench.link(a, b)
  const machine = b.service.machine.id
  b.service.settings.set({ projectsAccess: true, machines: { [a.service.machine.id]: 'all' } })
  // Calls wait for a lost connection only that long, so a drop is told to the screen soon.
  const calls = new RemoteCalls(a.service, { continueWithinMs: 100 })
  let onBetaCalls = new RemoteCalls(b.service)
  if (!a.service.isConnected(machine)) await a.service.connect(machine)
  const shared = (): Promise<void> => vi.waitFor(() => expect(calls.machines().find((each) => each.id === machine)).toMatchObject({ online: true, sharing: 'yes' }), { timeout: ms(5_000), interval: 5 })
  await shared()

  /** The person approves on the service's page: where the service sends the browser back. */
  const approve = async (page: string): Promise<string> => (await fetch(page, { redirect: 'manual' })).headers.get('location')!
  return {
    projectId: PROJECT,
    id,
    machine,
    /** What alpha's main knows of beta, and when it changes. */
    linked: (): LinkedState['machines'] => calls.machines(),
    onLinked: (listener: () => void): void => void calls.on('changed', listener),
    call: (channel: string, input: unknown): Promise<unknown> => calls.call(machine, channel, input),
    pages,
    windows,
    /** How many times the tools were listed at the service. */
    lists: (): number => lists,
    holdTools: (): void => {
      held = new Promise((resolve) => (release = resolve))
    },
    releaseTools: (): void => release?.(),
    /** The person finishes on the last page opened, in the browser or in the window. */
    finish: async (): Promise<void> => {
      const location = await approve(pages.at(-1)!)
      if (finishWindow !== null) finishWindow(location)
      else await fetch(location)
    },
    /** The person refuses on the last page the browser opened. */
    refuse: async (): Promise<void> => {
      const asked = new URL(pages.at(-1)!).searchParams
      await fetch(`${asked.get('redirect_uri')}?error=access_denied&state=${asked.get('state')}`)
    },
    /** What beta itself knows and does, with no link between. */
    onBeta: {
      signIn: () => oauth.signIn(id, { via: 'browser' }),
      signedIn: (): boolean => store.hasSecret(id, 'access') && store.get(id)?.signIn !== null,
      cancel: () => oauth.cancel(id),
      registrations: (): number => stub.registrations.length,
    },
    dropLink: async (): Promise<void> => {
      await b.service.stop()
      await vi.waitFor(() => expect(calls.machines().find((each) => each.id === machine)?.online).toBe(false), { timeout: ms(5_000), interval: 5 })
    },
    restoreLink: async (): Promise<void> => {
      await bench.restart(b)
      onBetaCalls = new RemoteCalls(b.service)
      if (!a.service.isConnected(machine)) await a.service.connect(machine).catch(() => undefined)
      await shared()
    },
    close: async (): Promise<void> => {
      release?.()
      onBetaCalls.removeAllListeners()
      await oauth.cancel(id)
      await bench.close()
      await proxy.close()
      await stub.close()
      await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    },
  }
}

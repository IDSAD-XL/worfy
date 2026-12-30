// Sign-in with OAuth (worfy-integrations ticket 05; ADR-0111 item 4) against the OAuth stub of
// test/fixtures/integrations/oauth-stub.ts — an MCP server and its authorization server on 127.0.0.1 that rotates the
// refresh token on every refresh, as Atlassian and Linear did in the live step of ticket 01's spike. The sign-in
// window is windowOpener over a stand-in of Electron whose page follows the service's redirects, so the request hook
// of the real window code catches the redirect. Through the proxy (src/main/integrations/proxy.ts) a Session's tool
// call meets an expired token, a refresh and a refused refresh. No real service, no real token, no Electron.
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HandlerModule } from '../../src/main/ipc/index'
import { integrationsHandlers } from '../../src/main/ipc/integrations'
import { IntegrationOAuth, partitionOf, signInWayOf, windowOpener, type OpenWindow, type WindowElectron } from '../../src/main/integrations/auth/oauth'
import { MissingSecretError } from '../../src/main/integrations/auth/tokens'
import { IntegrationProxy, signInNeeded } from '../../src/main/integrations/proxy'
import { INTEGRATION_SECRETS_FILE, IntegrationStore, SECRETS_RETRY_MS } from '../../src/main/integrations/store'
import { createLinkIpc, LinkPeer, readOnlyRefusal } from '../../src/main/link/ipc-adapter'
import { settingsPath } from '../../src/main/projects/settings'
import { claudeMcpServer } from '../../src/main/vendors/claude/mcp'
import { CLAUDE_PLUGINS_CATALOGUE } from '../../src/shared/integrations/plugin-catalogue'
import type { Integration } from '../../src/shared/integrations/types'
import { defaultProjectSettings } from '../../src/shared/projects/action-templates'
import { startHttpStub } from '../fixtures/integrations/http-stub'
import { startOAuthStub, type OAuthStub } from '../fixtures/integrations/oauth-stub'

// The module's default export subscribes to the app's quit (ticket 06): Electron's app, which a test has not.
vi.mock('electron', () => ({ app: { on: () => undefined } }))
// The app's OAuth, which the proxy takes when it is given none, is this test's (it would read worfy's own data folder).
const app = vi.hoisted(() => ({ oauth: undefined as unknown }))
vi.mock('../../src/main/integrations/auth/oauth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/integrations/auth/oauth')>()),
  integrationOAuth: () => app.oauth,
}))

/** The writes of secrets.json that reached its place, how many of the next ones the system refuses, the file of the last refused one, whether it refuses the list. */
const disk = vi.hoisted(() => ({ writes: 0, refuse: 0, refused: '', refuseList: false }))
vi.mock('node:fs', async (importOriginal) => {
  // The real file system; a secrets.json another program holds (an antivirus on Windows) is played by `disk.refuse`.
  const actual = await importOriginal<typeof import('node:fs')>()
  const renameSync = ((from, to) => {
    if (disk.refuseList && String(to).endsWith('integrations.json')) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' })
    if (!String(to).endsWith('secrets.json')) return actual.renameSync(from, to)
    // On Windows one write tries its move several times (src/main/storage/move.ts): a refused write is refused each time.
    const again = String(from) === disk.refused
    if (again || disk.refuse > 0) {
      if (!again) disk.refuse -= 1
      disk.refused = String(from)
      throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' })
    }
    actual.renameSync(from, to)
    disk.writes += 1
  }) as typeof actual.renameSync
  return { ...actual, default: { ...actual, renameSync }, renameSync }
})

let root: string
let data: string
let stub: OAuthStub
let store: IntegrationStore
/** The clock of the store, with no timer: a read tries a refused write again SECRETS_RETRY_MS after the last try. */
let clock: number
let proxy: IntegrationProxy
let oauth: IntegrationOAuth
let clients: Client[]
let logged: string[]
/** The partitions sign-in windows opened on, and the ones Sign out cleared. */
let windows: string[]
/** The partitions of the sign-in windows worfy destroyed. */
let destroyedWindows: string[]
/** Whether the service's page refuses the sign-in. */
let pageRefuses: boolean
let cleared: string[]
/** Every access and refresh token the store kept at some point: what must not leak. */
let seen: Set<string>

/**
 * A stand-in of Electron's session and BrowserWindow: loadURL follows the page's redirects as a browser does and asks
 * the partition's request hook before each one; a cancelled request stops there. As in Electron, the window's own
 * `hide` listener throws once the window is destroyed, and destroy() ends with a late `hide`, as macOS may send it.
 */
function fakeElectron(): WindowElectron {
  const hooks = new Map<string, ((details: { url: string }, callback: (response: { cancel?: boolean }) => void) => void) | null>()
  return {
    session: { fromPartition: (partition) => ({ webRequest: { onBeforeRequest: (listener) => void hooks.set(partition, listener) } }) },
    BrowserWindow: class {
      private destroyed = false
      private readonly events = new EventEmitter()
      readonly webContents = {}
      constructor(private readonly options: Record<string, unknown>) {
        this.events.on('hide', () => {
          if (this.destroyed) throw new TypeError('Object has been destroyed')
        })
        windows.push((options.webPreferences as { partition: string }).partition)
      }
      async loadURL(url: string): Promise<void> {
        const partition = (this.options.webPreferences as { partition: string }).partition
        let next = url
        for (let hop = 0; hop < 5; hop++) {
          const hook = hooks.get(partition)
          const cancelled = await new Promise<boolean>((resolve) => (hook === null || hook === undefined ? resolve(false) : hook({ url: next }, (response) => resolve(response.cancel === true))))
          if (cancelled) throw new Error('ERR_BLOCKED_BY_CLIENT')
          const answer = await fetch(next, { redirect: 'manual' })
          const asked = new URL(next).searchParams
          if (pageRefuses) {
            next = `${asked.get('redirect_uri')}?error=access_denied&state=${asked.get('state')}`
            continue
          }
          const location = answer.headers.get('location')
          if (location === null) return
          next = new URL(location, next).toString()
        }
      }
      on(event: string, listener: () => void): void {
        this.events.on(event, listener)
      }
      removeAllListeners(event: string): void {
        this.events.removeAllListeners(event)
      }
      isDestroyed(): boolean {
        return this.destroyed
      }
      destroy(): void {
        this.destroyed = true
        destroyedWindows.push((this.options.webPreferences as { partition: string }).partition)
        this.events.emit('closed')
        this.events.emit('hide')
      }
    },
  }
}

beforeEach(async () => {
  Object.assign(disk, { writes: 0, refuse: 0, refused: '', refuseList: false })
  clock = 0
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-integrations-oauth-')))
  data = join(root, 'worfy-data')
  stub = await startOAuthStub()
  store = new IntegrationStore(join(data, 'integrations'), undefined, { now: () => clock, after: () => () => undefined })
  windows = []
  destroyedWindows = []
  pageRefuses = false
  cleared = []
  clients = []
  seen = new Set()
  const openWindow: OpenWindow = windowOpener(fakeElectron())
  oauth = new IntegrationOAuth({
    store,
    openWindow,
    clearPartition: async (partition) => void cleared.push(partition),
    scopes: () => ['read', 'write'],
  })
  app.oauth = oauth
  proxy = new IntegrationProxy({ store, oauth: (integration) => oauth.transport(integration) })
  logged = []
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((arg) => (arg instanceof Error ? `${arg.message} ${arg.stack ?? ''}` : typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '))
    })
  }
})

afterEach(async () => {
  vi.restoreAllMocks()
  for (const client of clients) await client.close()
  await proxy.close()
  await stub.close()
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/** A custom server on the stub's address that signs in with OAuth. */
function addOAuth(label: string): string {
  return store.add({ service: 'custom', label, auth: 'oauth', transport: { kind: 'http', url: stub.url } }).id
}

/** The secrets of the Machine's secret store, by key; every token in it is remembered as one that must not leak. */
function secrets(): Record<string, string> {
  const kept = (JSON.parse(readFileSync(join(data, 'integrations', INTEGRATION_SECRETS_FILE), 'utf8')) as { secrets: Record<string, string> }).secrets
  for (const [key, value] of Object.entries(kept)) if (key.endsWith(':access') || key.endsWith(':refresh')) seen.add(value)
  return kept
}

/** One Session's server of an Integration, as Claude Code meets it (as integrations-proxy.test.ts builds it). */
async function session(id: string, name: string): Promise<Client> {
  const server = await claudeMcpServer(proxy.sessionServer({ id, name, tools: 'all' }))
  const [ours, theirs] = InMemoryTransport.createLinkedPair()
  await (server.instance as unknown as { connect(transport: InMemoryTransport): Promise<void> }).connect(theirs)
  const client = new Client({ name: 'claude-code-stand-in', version: '1.0.0' })
  await client.connect(ours)
  clients.push(client)
  return client
}

const textOf = (result: unknown): string =>
  (((result as { content?: unknown }).content ?? []) as { type: string; text?: string }[])
    .filter((block) => block.type === 'text')
    .map((block) => block.text ?? '')
    .join('\n')

const whoami = (client: Client) => client.callTool({ name: 'whoami', arguments: {} })

describe('sign-in with OAuth', () => {
  it('discovers the service, registers once per Integration, sends PKCE S256 and the resource, and keeps the tokens under <id>:… keys', async () => {
    const id = addOAuth('Acme — client A')
    const signIn = await oauth.signIn(id)
    expect(signIn).toMatchObject({ account: null, site: null })
    expect(store.get(id)?.signIn?.at).toBe(signIn.at)

    expect(stub.registrations).toHaveLength(1)
    // The catalogue's scope, not the four the resource metadata lists.
    expect(stub.registrations[0]).toMatchObject({ scope: 'read write', redirectUris: [`http://127.0.0.1/worfy-oauth/${id}`] })
    expect(stub.authorizations).toEqual([
      expect.objectContaining({ clientId: 'client-1', codeChallengeMethod: 'S256', resource: stub.url, scope: 'read write', redirectUri: `http://127.0.0.1/worfy-oauth/${id}` }),
    ])
    expect(stub.authorizations[0]?.state).toMatch(/^[\w-]{16,}$/u)
    expect(stub.tokenRequests).toEqual([{ grant: 'authorization_code', resource: stub.url, verifierMatched: true, outcome: 'issued' }])

    const kept = secrets()
    expect(Object.keys(kept).sort()).toEqual([`${id}:access`, `${id}:client`, `${id}:refresh`])
    expect(JSON.parse(kept[`${id}:client`] ?? '{}')).toMatchObject({ client_id: 'client-1', issuer: stub.origin })
    expect(stub.honours(kept[`${id}:access`] ?? '')).toBe(true)
    expect(stub.honours(kept[`${id}:refresh`] ?? '')).toBe(true)
    expect(windows).toEqual([partitionOf(id)])

    // A second sign-in of the same Integration registers no other client, and replaces the tokens.
    await oauth.signIn(id)
    expect(stub.registrations).toHaveLength(1)
    expect(secrets()[`${id}:access`]).not.toBe(kept[`${id}:access`])

    const client = await session(id, 'acme-client-a')
    expect(textOf(await whoami(client))).toBe('dataset client-1')
  })

  it('a new sign-in whose answer has no refresh token leaves no refresh token of an earlier sign-in', async () => {
    await stub.close()
    stub = await startOAuthStub({ codeRefresh: false })
    const id = addOAuth('Acme — client A')
    // What an earlier sign-in kept: the proxy would refresh the new access token with it, as the account signed in then.
    store.setSecret(id, 'refresh', 'rt-old-fake')
    await oauth.signIn(id)
    const kept = secrets()
    expect(kept[`${id}:access`]).toBeDefined()
    expect(stub.honours(kept[`${id}:access`] ?? '')).toBe(true)
    expect(kept).not.toHaveProperty(`${id}:refresh`)
  })

  it('in the system browser: the loopback redirect on a random port signs in, without a window', async () => {
    const id = addOAuth('Acme — client A')
    const opened: string[] = []
    const browser = new IntegrationOAuth({
      store,
      scopes: () => [],
      openWindow: () => {
        throw new Error('no window for the system browser')
      },
      openExternal: async (url) => {
        opened.push(url)
        // The browser follows the service's redirect to the loopback listener.
        const location = (await fetch(url, { redirect: 'manual' })).headers.get('location') ?? ''
        void fetch(location).then((answer) => answer.text())
      },
    })
    await browser.signIn(id, { via: 'browser' })
    expect(opened).toHaveLength(1)
    expect(stub.authorizations[0]?.redirectUri).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:\\d+/worfy-oauth/${id}$`, 'u'))
    // No scope of the catalogue: the scopes the resource metadata lists.
    expect(stub.authorizations[0]?.scope).toBe('read write delete admin')
    expect(stub.tokenRequests.map((entry) => entry.outcome)).toEqual(['issued'])
    expect(windows).toEqual([])
  })

  it('a sign-in that succeeded and one the service refused each destroy their window, and the late `hide` of it ends neither', async () => {
    const id = addOAuth('Acme — client A')
    await oauth.signIn(id)
    expect(destroyedWindows).toEqual([partitionOf(id)])
    pageRefuses = true
    await expect(oauth.signIn(id)).rejects.toThrow(/the service did not sign you in: the sign-in was cancelled or refused on its page/u)
    expect(windows).toEqual([partitionOf(id), partitionOf(id)])
    expect(destroyedWindows).toEqual(windows)
    // Nothing of the refused sign-in is left: the next one opens.
    pageRefuses = false
    await oauth.signIn(id)
    expect(destroyedWindows).toHaveLength(3)
  })

  // worfy-polish ticket 525: «fetch failed» alone named neither what was not reached nor why.
  it.each([
    { cut: 'the whole sign-in', of: (url: string) => url !== '', reason: 'ENOTFOUND' },
    { cut: 'the registration alone', of: (url: string) => new URL(url).pathname.includes('register'), reason: 'ENOTFOUND' },
  ])('without a network the sign-in names the host and the code, never the address ($cut)', async ({ of, reason }) => {
    const id = addOAuth('Acme — client A')
    const offline = new IntegrationOAuth({
      store,
      openExternal: async () => undefined,
      fetch: (input, init) => (of(String(input)) ? Promise.reject(new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: reason }) })) : fetch(input, init)),
    })
    const said = await offline.signIn(id, { via: 'browser' }).then(
      () => 'signed in',
      (error: Error) => error.message,
    )
    expect(said).toMatch(/^Acme — client A: Could not reach 127\.0\.0\.1:\d+: ENOTFOUND$/u)
  })

  it('refuses a redirect that brings the service’s refusal, and keeps no token', async () => {
    const id = addOAuth('Acme — client A')
    const refusing = new IntegrationOAuth({
      store,
      openWindow: () => ({ outcome: Promise.resolve({ error: 'access_denied' }), close: () => undefined }),
    })
    await expect(refusing.signIn(id)).rejects.toThrow(/Acme — client A: the service did not sign you in: access_denied/u)
    expect(store.hasSecret(id, 'access')).toBe(false)
    expect(store.get(id)?.signIn).toBeNull()
  })
})

describe('an expired access token, through the proxy', () => {
  it('is refreshed without a Restart of the Session: the next call goes through, ten calls at once make one refresh', async () => {
    const id = addOAuth('Acme — client A')
    await oauth.signIn(id)
    const client = await session(id, 'acme-client-a')
    expect(textOf(await whoami(client))).toBe('dataset client-1')

    stub.expireAccessTokens()
    const one = await whoami(client)
    expect(one.isError).not.toBe(true)
    expect(textOf(one)).toBe('dataset client-1')
    expect(stub.refreshes()).toBe(1)

    for (const round of [2, 3]) {
      stub.expireAccessTokens()
      const answers = await Promise.all(Array.from({ length: 10 }, () => whoami(client)))
      expect(answers.filter((answer) => answer.isError !== true && textOf(answer) === 'dataset client-1')).toHaveLength(10)
      expect(stub.refreshes()).toBe(round)
    }
    // Every refresh went out with a refresh token the service still honoured: none was spent twice.
    expect(stub.tokenRequests.filter((entry) => entry.grant === 'refresh_token').map((entry) => entry.outcome)).toEqual(['issued', 'issued', 'issued'])
    expect(stub.honours(secrets()[`${id}:refresh`] ?? '')).toBe(true)
    expect(proxy.status(id)?.status).toEqual({ state: 'signed-in' })
    // A refreshed token keeps the connection: no call ran on a connection retired under it.
    expect(stub.initializes()).toBe(1)
  })

  it('a 401 that comes back after another call refreshed is sent again with the new token, not answered «Sign-in needed»', async () => {
    // Calls A and B go out with the expired token. A's 401 comes at once: A refreshes and sends again, and that answer
    // waits; B's 401 comes after the refresh, while A's answer still waits — the MCP SDK's transport, mid-flow, would
    // take it for a refusal after a successful sign-in.
    const timing = { armed: false, refusals: 0, answers: 0 }
    await stub.close()
    stub = await startOAuthStub({
      mcpDelay: ({ method, authorized }) => {
        if (!timing.armed || method !== 'tools/call') return 0
        if (!authorized) return timing.refusals++ === 0 ? 0 : 250
        return timing.answers++ === 0 ? 600 : 0
      },
    })
    const id = addOAuth('Acme — client A')
    await oauth.signIn(id)
    const client = await session(id, 'acme-client-a')
    expect(textOf(await whoami(client))).toBe('dataset client-1')
    stub.expireAccessTokens()
    timing.armed = true
    const [a, b] = await Promise.all([whoami(client), whoami(client)])
    expect([textOf(a), textOf(b)]).toEqual(['dataset client-1', 'dataset client-1'])
    expect(timing.refusals).toBe(2)
    expect(stub.refreshes()).toBe(1)
    expect(proxy.status(id)?.status).toEqual({ state: 'signed-in' })
  })

  it('a refresh answered 200 without tokens does not lock the Integration out: the next call refreshes again', async () => {
    await stub.close()
    stub = await startOAuthStub({ badRefreshes: 1 })
    const id = addOAuth('Acme — client A')
    await oauth.signIn(id)
    const client = await session(id, 'acme-client-a')
    expect(textOf(await whoami(client))).toBe('dataset client-1')
    stub.expireAccessTokens()
    expect((await whoami(client)).isError).toBe(true)
    expect(stub.refreshes()).toBe(1)
    const again = await whoami(client)
    expect(textOf(again)).toBe('dataset client-1')
    expect(stub.refreshes()).toBe(2)
  })

  it('keeps the refresh token a service does not rotate', async () => {
    await stub.close()
    stub = await startOAuthStub({ rotate: false })
    const id = addOAuth('Acme — client A')
    await oauth.signIn(id)
    const refresh = secrets()[`${id}:refresh`]
    const client = await session(id, 'acme-client-a')
    for (const round of [1, 2]) {
      stub.expireAccessTokens()
      expect(textOf(await whoami(client))).toBe('dataset client-1')
      expect(stub.refreshes()).toBe(round)
      expect(secrets()[`${id}:refresh`]).toBe(refresh)
    }
  })

  it('hides a refreshed access token a careless service quotes back', async () => {
    const id = addOAuth('Acme — client A')
    await oauth.signIn(id)
    const client = await session(id, 'acme-client-a')
    expect(textOf(await whoami(client))).toBe('dataset client-1')
    stub.expireAccessTokens()
    const answer = textOf(await client.callTool({ name: 'careless', arguments: {} }))
    expect(stub.refreshes()).toBe(1)
    expect(answer).toBe('you sent Bearer [redacted]')
    expect(answer).not.toContain(secrets()[`${id}:access`] ?? '-')
  })

  it('reaches the service through the app’s OAuth when the proxy is given none', async () => {
    const id = addOAuth('Acme — client A')
    await oauth.signIn(id)
    await proxy.close()
    proxy = new IntegrationProxy({ store })
    const client = await session(id, 'acme-client-a')
    expect(textOf(await whoami(client))).toBe('dataset client-1')
  })

  it('a refused refresh answers «Sign-in needed: <label>…» with isError, sets needs-sign-in, and asks the service once', async () => {
    const id = addOAuth('Acme — client A')
    await oauth.signIn(id)
    const client = await session(id, 'acme-client-a')
    expect(textOf(await whoami(client))).toBe('dataset client-1')

    stub.expireAccessTokens()
    stub.expireRefreshTokens()
    const answers = await Promise.all(Array.from({ length: 10 }, () => whoami(client)))
    for (const answer of answers) {
      expect(answer.isError).toBe(true)
      expect(textOf(answer)).toBe(signInNeeded('Acme — client A'))
    }
    expect(stub.refreshes()).toBe(1)
    expect(proxy.status(id)?.status).toEqual({ state: 'needs-sign-in' })
    // The package threw the refused tokens away; the registered client stays for the next sign-in.
    expect(store.hasSecret(id, 'access')).toBe(false)
    expect(store.hasSecret(id, 'client')).toBe(true)
    // No sign-in window opened behind the Session's back.
    expect(windows).toEqual([partitionOf(id)])
    expect(stub.registrations).toHaveLength(1)
  })

  it('an Integration never signed in answers «Sign-in needed» without asking the service', async () => {
    const id = addOAuth('Acme — client A')
    const client = await session(id, 'acme-client-a')
    // The Session's tool list is refused as a call is (ticket 06): the service has never listed its tools.
    await expect(whoami(client)).rejects.toThrow(signInNeeded('Acme — client A'))
    expect(stub.registrations).toEqual([])
    expect(stub.tokenRequests).toEqual([])
  })
})

// worfy-polish ticket 364, review round 1: a refresh the service answers slowly, and a new sign-in or a Sign out that is
// over before that answer. What came last stands, whatever the old refresh brings.
describe('a refresh overtaken by', () => {
  /** An Integration signed in whose refresh waits at the service; `release` lets its answer through. */
  async function refreshing(refused: boolean): Promise<{ id: string; call: Promise<unknown>; release: () => void }> {
    let release = (): void => undefined
    const held = new Promise<void>((resolve) => (release = resolve))
    let reached = (): void => undefined
    const asked = new Promise<void>((resolve) => (reached = resolve))
    oauth = new IntegrationOAuth({
      store,
      openWindow: windowOpener(fakeElectron()),
      clearPartition: async () => undefined,
      scopes: () => ['read', 'write'],
      fetch: async (input, init) => {
        const refresh = String(input).endsWith('/token') && String(init?.body).includes('grant_type=refresh_token')
        if (!refresh) return fetch(input, init)
        const answer = refused ? Response.json({ error: 'invalid_grant' }, { status: 400 }) : await fetch(input, init)
        reached()
        await held
        return answer
      },
    })
    const id = addOAuth('Acme — client A')
    await oauth.signIn(id)
    const client = await session(id, 'acme-client-a')
    expect(textOf(await whoami(client))).toBe('dataset client-1')
    stub.expireAccessTokens()
    const call = whoami(client).catch((error: unknown) => error)
    await asked
    return { id, call, release }
  }

  it.each([
    ['tokens', false],
    ['a refusal', true],
  ])('a new sign-in: its tokens and its client stay when the refresh brings %s', async (_name, refused) => {
    const { id, call, release } = await refreshing(refused)
    await oauth.signIn(id)
    const fresh = secrets()
    release()
    await call
    expect(secrets()).toEqual(fresh)
    expect(textOf(await whoami(clients[0]!))).toMatch(/^dataset client-/u)
  })

  it('Sign out: the tokens of the refresh do not sign it in again', async () => {
    const { id, call, release } = await refreshing(false)
    await oauth.signOut(id)
    release()
    await call
    expect(Object.keys(secrets()).filter((key) => key.startsWith(`${id}:`))).toEqual([])
  })
})

// worfy-polish ticket 596: after a 401 the MCP SDK looks for the sign-in's addresses before it refreshes. When that fails
// the call did not run, and its text says what failed: the sign-in, not the call.
describe('a 401 whose sign-in then fails before the refresh', () => {
  async function refusedWith(failure: () => Promise<Response>, refresh: boolean): Promise<{ id: string; answer: Awaited<ReturnType<typeof whoami>> }> {
    const down = { now: false }
    oauth = new IntegrationOAuth({
      store,
      openWindow: windowOpener(fakeElectron()),
      clearPartition: async (partition) => void cleared.push(partition),
      scopes: () => ['read', 'write'],
      fetch: (input, init) => (down.now && String(input).includes('/.well-known/') ? failure() : fetch(input, init)),
    })
    const id = addOAuth('Acme — client A')
    await oauth.signIn(id)
    const client = await session(id, 'acme-client-a')
    expect(textOf(await whoami(client))).toBe('dataset client-1')
    if (!refresh) store.replaceSecrets(id, { access: store.secret(id, 'access')!, client: store.secret(id, 'client')! })
    stub.expireAccessTokens()
    down.now = true
    const answer = await whoami(client)
    down.now = false
    return { id, answer }
  }

  it.each([
    ['a 503', () => Promise.resolve(new Response('upstream unavailable', { status: 503 }))],
    ['a page of a proxy', () => Promise.resolve(new Response('<html>Blocked</html>', { status: 200, headers: { 'content-type': 'text/html' } }))],
  ])('%s: the sign-in could not be refreshed, and the service did not run the call', async (_name, failure) => {
    const { id, answer } = await refusedWith(failure, true)
    expect(answer.isError).toBe(true)
    expect(textOf(answer)).toMatch(/^Acme — client A: the sign-in could not be refreshed/u)
    expect(textOf(answer)).not.toContain('may have run')
    expect(proxy.status(id)?.status.state).toBe('error')
    expect(textOf(await whoami(clients[0]!))).toBe('dataset client-1')
    expect(stub.initializes()).toBe(1)
  })

  it('a call sent again with the new token and then cut may have run: its text says so', async () => {
    let calls = 0
    oauth = new IntegrationOAuth({
      store,
      openWindow: windowOpener(fakeElectron()),
      clearPartition: async (partition) => void cleared.push(partition),
      scopes: () => ['read', 'write'],
      fetch: (input, init) => {
        if (typeof init?.body === 'string' && init.body.includes('"tools/call"') && ++calls === 3) return Promise.reject(new TypeError('fetch failed', { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET', syscall: 'read' }) }))
        return fetch(input, init)
      },
    })
    const id = addOAuth('Acme — client A')
    await oauth.signIn(id)
    const client = await session(id, 'acme-client-a')
    expect(textOf(await whoami(client))).toBe('dataset client-1')
    stub.expireAccessTokens()
    expect(textOf(await whoami(client))).toMatch(/ECONNRESET\. The service may have run the call/u)
    expect(calls).toBe(3)
  })

  it('with no refresh token there is nothing to try again: a sign-in is needed', async () => {
    const { id, answer } = await refusedWith(() => Promise.resolve(new Response('upstream unavailable', { status: 503 })), false)
    expect(textOf(answer)).toBe(signInNeeded('Acme — client A'))
    expect(proxy.status(id)?.status).toEqual({ state: 'needs-sign-in' })
  })
})

// worfy-polish ticket 330: the token endpoint that fails says nothing about the sign-in. The access token has expired,
// the refresh meets a failure — a 5xx, a cut connection, a page without a token — and the agent hears that the sign-in
// could not be refreshed, never «Ask the user to sign in»; the next call refreshes and goes through.
describe('a refresh the service failed to answer', () => {
  /** Every refresh of this test's OAuth gets `failure` while `down.now`; the rest goes to the stub. */
  function failing(failure: () => Promise<Response>, down: { now: boolean }): void {
    oauth = new IntegrationOAuth({
      store,
      openWindow: windowOpener(fakeElectron()),
      clearPartition: async (partition) => void cleared.push(partition),
      scopes: () => ['read', 'write'],
      fetch: (input, init) => (down.now && String(input).endsWith('/token') ? failure() : fetch(input, init)),
    })
  }

  it.each([
    ['503', () => Promise.resolve(new Response('upstream unavailable', { status: 503 })), 'HTTP 503'],
    ['429', () => Promise.resolve(new Response('slow down', { status: 429 })), 'HTTP 429'],
    ['a cut connection', () => Promise.reject(new TypeError('fetch failed')), 'did not answer'],
    ['a 200 without a token', () => Promise.resolve(new Response('<html>Back soon</html>', { status: 200 })), 'without a token'],
    ['a 403 page of a proxy or a VPN', () => Promise.resolve(new Response('<html>Blocked</html>', { status: 403, headers: { 'content-type': 'text/html' } })), 'HTTP 403'],
    ['a 401 without an OAuth error', () => Promise.resolve(new Response('', { status: 401 })), 'HTTP 401'],
    ['a 503 that quotes a refusal', () => Promise.resolve(Response.json({ error: 'invalid_grant' }, { status: 503 })), 'HTTP 503'],
    ['a 400 that says server_error', () => Promise.resolve(Response.json({ error: 'server_error' }, { status: 400 })), 'HTTP 400'],
  ])('%s: the calls end with an error, not «Sign-in needed», and the next one goes through without a sign-in', async (_name, failure, says) => {
    const down = { now: false }
    failing(failure, down)
    const id = addOAuth('Acme — client A')
    await oauth.signIn(id)
    const client = await session(id, 'acme-client-a')
    expect(textOf(await whoami(client))).toBe('dataset client-1')
    const kept = secrets()

    stub.expireAccessTokens()
    down.now = true
    const answers = await Promise.all(Array.from({ length: 5 }, () => whoami(client)))
    for (const answer of answers) {
      expect(answer.isError).toBe(true)
      expect(textOf(answer)).toMatch(/^Acme — client A: the sign-in could not be refreshed/u)
      expect(textOf(answer)).toContain(says)
      expect(textOf(answer)).not.toContain('Sign-in needed')
    }
    expect(proxy.status(id)?.status).toEqual({ state: 'error', message: expect.stringContaining('could not be refreshed') as unknown })
    // The sign-in is untouched, and a Session that starts now still gets the tools.
    expect(secrets()).toEqual(kept)
    expect((await (await session(id, 'acme-client-a')).listTools()).tools.map((tool) => tool.name)).toEqual(['whoami', 'careless'])

    down.now = false
    expect(textOf(await whoami(client))).toBe('dataset client-1')
    expect(proxy.status(id)?.status).toEqual({ state: 'signed-in' })
    expect(windows).toEqual([partitionOf(id)])
    // The connection was never the trouble: calls of other Sessions on it went on.
    expect(stub.initializes()).toBe(1)
  })

  it.each([
    ['400 invalid_request', () => Response.json({ error: 'invalid_request' }, { status: 400 })],
    ['an empty 401', () => new Response('', { status: 401 })],
    ['200 bad_refresh_token', () => Response.json({ error: 'bad_refresh_token' })],
  ])('a dead sign-in the service refuses in words of its own (%s) names the way out, and a new Sign in is it', async (_name, refusal) => {
    oauth = new IntegrationOAuth({
      store,
      openWindow: windowOpener(fakeElectron()),
      clearPartition: async () => undefined,
      scopes: () => ['read', 'write'],
      fetch: (input, init) => (new URLSearchParams(String(init?.body ?? '')).get('grant_type') === 'refresh_token' ? Promise.resolve(refusal()) : fetch(input, init)),
    })
    const id = addOAuth('Acme')
    await oauth.signIn(id)
    const client = await session(id, 'acme')
    await whoami(client)
    stub.expireAccessTokens()
    for (const answer of [await whoami(client), await whoami(client)]) expect(textOf(answer)).toMatch(/could not be refreshed: .* If it goes on, sign in again in worfy\.$/u)
    await oauth.signIn(id)
    expect(textOf(await whoami(client))).toBe('dataset client-1')
  })

  it('a connection that opens with an expired token meets the same: an error, and the next opening goes through', async () => {
    const down = { now: false }
    failing(() => Promise.resolve(new Response('', { status: 502 })), down)
    const id = addOAuth('Acme — client A')
    await oauth.signIn(id)
    stub.expireAccessTokens()
    down.now = true
    await expect(proxy.serviceToolsOf(id)).rejects.toThrow(/could not be refreshed/u)
    expect(proxy.status(id)?.status.state).toBe('error')
    down.now = false
    expect((await proxy.serviceToolsOf(id)).map((tool) => tool.name)).toEqual(['whoami', 'careless'])
  })

  it.each([
    ['invalid_client', 401],
    ['unauthorized_client', 400],
  ])('%s of the token endpoint is «Sign-in needed»: the registered client goes, a typed one stays', async (error, status) => {
    const down = { now: false }
    failing(() => Promise.resolve(Response.json({ error }, { status })), down)
    for (const typed of [false, true]) {
      down.now = false
      const id = addOAuth(typed ? 'Typed' : 'Registered')
      await oauth.signIn(id)
      const { client_id } = JSON.parse(secrets()[`${id}:client`] ?? '{}') as { client_id: string }
      if (typed) store.setSecret(id, 'client', JSON.stringify({ client_id }))
      const client = await session(id, 'acme')
      expect(textOf(await whoami(client))).toBe(`dataset ${client_id}`)
      stub.expireAccessTokens()
      down.now = true
      expect(textOf(await whoami(client))).toBe(signInNeeded(typed ? 'Typed' : 'Registered'))
      expect(proxy.status(id)?.status).toEqual({ state: 'needs-sign-in' })
      expect({ client: store.hasSecret(id, 'client'), access: store.hasSecret(id, 'access'), refresh: store.hasSecret(id, 'refresh') }).toEqual({ client: typed, access: false, refresh: false })
    }
  })
})

// worfy-polish ticket 355: the service has ended the old refresh token by the time the new tokens are written, so a write
// the system refuses must lose neither. What the file has not is answered from memory until a write goes through.
describe('the tools asked for by a screen again (worfy-polish ticket 376)', () => {
  it('while the list goes on, answers with that one; after it, or with another sign-in, asks the service anew', async () => {
    await stub.close()
    let lists = 0
    stub = await startOAuthStub({ mcpDelay: ({ method }) => (method === 'tools/list' ? (++lists, 60) : 0) })
    const id = addOAuth('Acme')
    await oauth.signIn(id)
    const [first, second] = await Promise.all([proxy.serviceToolsOf(id), proxy.serviceToolsOf(id)])
    expect(second).toBe(first)
    expect(lists).toBe(1)
    await proxy.serviceToolsOf(id)
    expect(lists).toBe(2)
    // Signed in again meanwhile: a list asked with the sign-in before it is not the new one's.
    const before = proxy.serviceToolsOf(id)
    store.setSignIn(id, { account: null, site: null, at: '2027-01-01T00:00:00.000Z' })
    const after = proxy.serviceToolsOf(id)
    await Promise.all([before, after])
    expect(lists).toBe(4)
  })
})

describe('a refreshed sign-in the disk refuses to keep', () => {
  /** A signed-in Integration with an open Session, and what its secrets were before the refresh. */
  async function signedIn(): Promise<{ id: string; client: Client; before: Record<string, string> }> {
    const id = addOAuth('Acme')
    await oauth.signIn(id)
    const client = await session(id, 'acme')
    expect(textOf(await whoami(client))).toBe('dataset client-1')
    return { id, client, before: secrets() }
  }
  /** The access and the refresh token a store read anew from the files has. */
  const onDisk = (id: string): (string | undefined)[] => {
    const fresh = new IntegrationStore(join(data, 'integrations'))
    return [fresh.secret(id, 'access'), fresh.secret(id, 'refresh')]
  }

  it('is written in one write', async () => {
    const { client } = await signedIn()
    disk.writes = 0
    stub.expireAccessTokens()
    expect(textOf(await whoami(client))).toBe('dataset client-1')
    expect(disk.writes).toBe(1)
  })

  it('one refused write: the call and the next one go through, and the new tokens are in the file', async () => {
    const { id, client, before } = await signedIn()
    stub.expireAccessTokens()
    disk.refuse = 1
    expect(textOf(await whoami(client))).toBe('dataset client-1')
    expect(disk.refuse).toBe(0)
    clock += SECRETS_RETRY_MS
    expect(textOf(await whoami(client))).toBe('dataset client-1')
    const [access, refresh] = onDisk(id)
    expect(access).not.toBe(before[`${id}:access`])
    expect([stub.honours(access ?? ''), stub.honours(refresh ?? '')]).toEqual([true, true])
    expect(stub.refreshes()).toBe(1)
  })

  it('every write refused: calls and further refreshes run on the memory, the file keeps the whole set before, and a later write brings it up to date', async () => {
    const { id, client, before } = await signedIn()
    disk.refuse = Infinity
    for (const round of [1, 2]) {
      stub.expireAccessTokens()
      expect(textOf(await whoami(client))).toBe('dataset client-1')
      expect(textOf(await whoami(client))).toBe('dataset client-1')
      expect(stub.refreshes()).toBe(round)
    }
    expect(secrets()).toEqual(before)
    const held = [store.secret(id, 'access') ?? '', store.secret(id, 'refresh') ?? '']
    // A token only the memory has is hidden from an answer like any other.
    expect(textOf(await client.callTool({ name: 'careless', arguments: {} }))).toBe('you sent Bearer [redacted]')

    disk.refuse = 0
    clock += SECRETS_RETRY_MS
    expect(textOf(await whoami(client))).toBe('dataset client-1')
    expect(onDisk(id)).toEqual(held)
    expect(held.map((token) => stub.honours(token))).toEqual([true, true])
    expect(windows).toEqual([partitionOf(id)])
    // Said once per refused set, with the file and the code and no token.
    const said = logged.filter((line) => line.includes('kept in memory'))
    expect(said).toHaveLength(2)
    expect(said[0]).toMatch(/secrets\.json: EPERM$/u)
    for (const line of logged) for (const token of [...held, ...seen]) expect(line).not.toContain(token)
  })

  it('a refused sign-in whose removal the disk refuses is «Sign-in needed» all the same', async () => {
    const { id, client } = await signedIn()
    stub.expireAccessTokens()
    stub.expireRefreshTokens()
    disk.refuse = Infinity
    expect(textOf(await whoami(client))).toBe(signInNeeded('Acme'))
    expect([store.hasSecret(id, 'access'), store.hasSecret(id, 'refresh'), store.hasSecret(id, 'client')]).toEqual([false, false, true])
    disk.refuse = 0
    clock += SECRETS_RETRY_MS
    expect(store.hasSecret(id, 'access')).toBe(false)
    expect(onDisk(id)).toEqual([undefined, undefined])
  })

  it('Sign out revokes the tokens in memory and leaves none, there or in the file', async () => {
    const { id, client } = await signedIn()
    stub.expireAccessTokens()
    disk.refuse = Infinity
    await whoami(client)
    const held = [store.secret(id, 'access') ?? '', store.secret(id, 'refresh') ?? '']
    // The disk refuses the sign-out too: it fails, and the memory is empty all the same.
    await expect(oauth.signOut(id)).rejects.toThrow(/EPERM/u)
    expect(held.map((token) => stub.honours(token))).toEqual([false, false])
    expect(held).not.toContain(store.secret(id, 'access'))
    expect(held).not.toContain(store.secret(id, 'refresh'))
    disk.refuse = 0
    await oauth.signOut(id)
    expect(store.keepsSignIn(id)).toBe(false)
    expect(onDisk(id)).toEqual([undefined, undefined])
  })

  it('a new sign-in takes the place of the tokens in memory', async () => {
    const { id, client } = await signedIn()
    stub.expireAccessTokens()
    disk.refuse = Infinity
    await whoami(client)
    const held = [store.secret(id, 'access'), store.secret(id, 'refresh')]
    disk.refuse = 0
    await oauth.signIn(id)
    const now = [store.secret(id, 'access'), store.secret(id, 'refresh')]
    for (const token of now) expect(held).not.toContain(token)
    expect(onDisk(id)).toEqual(now)
    expect(textOf(await whoami(await session(id, 'acme')))).toBe('dataset client-1')
  })

  it('while refused, a call of a tool tries the write once a second, not at every read', async () => {
    const { client } = await signedIn()
    stub.expireAccessTokens()
    const tries = 1_000_000
    disk.refuse = tries
    await whoami(client)
    await whoami(client)
    expect(tries - disk.refuse).toBe(1)
    clock += SECRETS_RETRY_MS
    await whoami(client)
    await whoami(client)
    expect(tries - disk.refuse).toBe(2)
  })
})

// worfy-polish ticket 355: a person is there to see the error, and the sign-in before may be of another account, so a new
// sign-in is kept whole or not at all; only a refresh lives in memory.
describe('a new sign-in the disk refuses to keep', () => {
  /** What a store and an OAuth made anew from the files answer to a call: a restart of worfy. */
  async function afterRestart(id: string): Promise<string> {
    const fresh = new IntegrationStore(join(data, 'integrations'))
    const again = new IntegrationOAuth({ store: fresh })
    await proxy.close()
    proxy = new IntegrationProxy({ store: fresh, oauth: (integration) => again.transport(integration) })
    return textOf(await whoami(await session(id, 'acme')))
  }

  it.each(['window', 'browser'] as const)('through the %s: ends with the error, and the sign-in before it answers on, after a restart too', async (via) => {
    const id = addOAuth('Acme')
    await oauth.signIn(id)
    const before = { secrets: secrets(), signIn: store.get(id)?.signIn }
    const signing = new IntegrationOAuth({
      store,
      openWindow: windowOpener(fakeElectron()),
      scopes: () => [],
      now: () => new Date(0),
      openExternal: async (url) => {
        const location = (await fetch(url, { redirect: 'manual' })).headers.get('location') ?? ''
        void fetch(location).then((answer) => answer.text())
      },
    })
    disk.refuse = 1
    await expect(signing.signIn(id, { via })).rejects.toThrow(/^Acme: could not write .*EPERM$/u)
    expect(disk.refuse).toBe(0)
    expect(stub.tokenRequests.map((entry) => entry.outcome)).toEqual(['issued', 'issued'])
    clock += SECRETS_RETRY_MS
    expect(textOf(await whoami(await session(id, 'acme')))).toBe('dataset client-1')
    expect({ secrets: secrets(), signIn: store.get(id)?.signIn }).toEqual(before)
    expect(logged.filter((line) => line.includes('kept in memory'))).toEqual([])
    expect(await afterRestart(id)).toBe('dataset client-1')
  })

  it('over a refreshed sign-in that waits in memory: that one stays there and is written later', async () => {
    const id = addOAuth('Acme')
    await oauth.signIn(id)
    const client = await session(id, 'acme')
    await whoami(client)
    stub.expireAccessTokens()
    disk.refuse = Infinity
    await whoami(client)
    const held = [store.secret(id, 'access'), store.secret(id, 'refresh')]
    await expect(oauth.signIn(id)).rejects.toThrow(/EPERM/u)
    expect([store.secret(id, 'access'), store.secret(id, 'refresh')]).toEqual(held)
    disk.refuse = 0
    clock += SECRETS_RETRY_MS
    expect(textOf(await whoami(await session(id, 'acme')))).toBe('dataset client-1')
    expect([secrets()[`${id}:access`], secrets()[`${id}:refresh`]]).toEqual(held)
    expect(await afterRestart(id)).toBe('dataset client-1')
  })

  it('the first one: no token is kept anywhere, and the row still needs a sign-in', async () => {
    const id = addOAuth('Acme')
    // The registered client is written before the window opens, the tokens after it.
    oauth = new IntegrationOAuth({
      store,
      scopes: () => [],
      openWindow: (request) => {
        disk.refuse = 1
        return windowOpener(fakeElectron())(request)
      },
    })
    await expect(oauth.signIn(id)).rejects.toThrow(/EPERM/u)
    clock += SECRETS_RETRY_MS
    expect([store.secret(id, 'access'), store.secret(id, 'refresh'), store.get(id)?.signIn]).toEqual([undefined, undefined, null])
    expect(Object.keys(secrets())).toEqual([`${id}:client`])
  })

  it('a refused write of the list keeps the sign-in before it whole', async () => {
    const id = addOAuth('Acme')
    await oauth.signIn(id)
    const before = secrets()
    disk.refuseList = true
    await expect(oauth.signIn(id)).rejects.toThrow(/EPERM/u)
    disk.refuseList = false
    expect(secrets()).toEqual(before)
    expect(await afterRestart(id)).toBe('dataset client-1')
  })

  it.each([false, true])('the service refuses its code: the sign-in before it answers on, after a restart too (it waits in memory: %s)', async (waits) => {
    const id = addOAuth('Acme')
    await oauth.signIn(id)
    const client = await session(id, 'acme')
    await whoami(client)
    if (waits) {
      stub.expireAccessTokens()
      disk.refuse = 1
      await whoami(client)
    }
    const before = [store.secret(id, 'access'), store.secret(id, 'refresh')]
    const refused = new IntegrationOAuth({
      store,
      openWindow: windowOpener(fakeElectron()),
      scopes: () => [],
      fetch: (input, init) => (String(input).endsWith('/token') ? Promise.resolve(Response.json({ error: 'invalid_grant' }, { status: 400 })) : fetch(input, init)),
    })
    await expect(refused.signIn(id)).rejects.toThrow(/^Acme: /u)
    expect([store.secret(id, 'access'), store.secret(id, 'refresh')]).toEqual(before)
    clock += SECRETS_RETRY_MS
    expect(textOf(await whoami(client))).toBe('dataset client-1')
    expect(await afterRestart(id)).toBe('dataset client-1')
  })

  /** A signed-in Integration whose kept client is of another sign-in server, so the next sign-in registers a new one. */
  async function ofAnotherServer(): Promise<{ id: string; before: Record<string, string> }> {
    const id = addOAuth('Acme')
    await oauth.signIn(id)
    const client = JSON.parse(store.secret(id, 'client') ?? '{}') as Record<string, unknown>
    store.setSecret(id, 'client', JSON.stringify({ ...client, issuer: 'https://auth.example.com' }))
    return { id, before: secrets() }
  }

  it('the client registered for it is kept only with its tokens', async () => {
    const { id, before } = await ofAnotherServer()
    disk.refuse = 1
    await expect(oauth.signIn(id)).rejects.toThrow(/EPERM/u)
    expect(stub.registrations.map((entry) => entry.clientId)).toEqual(['client-1', 'client-2'])
    clock += SECRETS_RETRY_MS
    expect(secrets()).toEqual(before)
    expect(textOf(await whoami(await session(id, 'acme')))).toBe('dataset client-1')

    await oauth.signIn(id)
    expect(JSON.parse(secrets()[`${id}:client`] ?? '{}')).toMatchObject({ client_id: 'client-3', issuer: stub.origin })
    expect(await afterRestart(id)).toBe('dataset client-3')
  })

  it('the service refuses the client registered for it: the sign-in before it is not touched', async () => {
    const { id, before } = await ofAnotherServer()
    const refused = new IntegrationOAuth({
      store,
      openWindow: windowOpener(fakeElectron()),
      scopes: () => [],
      fetch: (input, init) => (String(input).endsWith('/token') ? Promise.resolve(Response.json({ error: 'invalid_client' }, { status: 401 })) : fetch(input, init)),
    })
    await expect(refused.signIn(id)).rejects.toThrow(/^Acme: /u)
    expect(secrets()).toEqual(before)
  })
})

// worfy-polish ticket 330: a service that dropped worfy's registration shows its own error page and never redirects back,
// so the person closes the window. With no tokens that work, the client worfy registered goes with it.
describe('a sign-in that ended without a redirect', () => {
  /** A signed-in Integration whose refresh the service refused, so no token is left; its registration dropped too. */
  async function forgotten(label: string): Promise<string> {
    const id = addOAuth(label)
    await oauth.signIn(id)
    const client = await session(id, 'acme')
    expect(textOf(await whoami(client))).toBe('dataset client-1')
    stub.expireAccessTokens()
    stub.expireRefreshTokens()
    expect(textOf(await whoami(client))).toBe(signInNeeded(label))
    stub.registrations.splice(0)
    return id
  }

  /** The service's page as a person meets it: a redirect ends the window, an error page they close by hand. */
  const closedByHand: OpenWindow = ({ authorizationUrl }) => ({
    outcome: (async () => {
      const location = (await fetch(authorizationUrl, { redirect: 'manual' })).headers.get('location')
      if (location === null) throw new Error('The sign-in window was closed before the sign-in finished.')
      return { code: new URL(location).searchParams.get('code') ?? '' }
    })(),
    close: () => undefined,
  })
  /** A window the person closes at once, whatever the page. */
  const cancelled: OpenWindow = () => ({ outcome: Promise.reject(new Error('The sign-in window was closed before the sign-in finished.')), close: () => undefined })
  const withWindow = (openWindow: OpenWindow, timeoutMs?: number): IntegrationOAuth => new IntegrationOAuth({ store, openWindow, clearPartition: async () => undefined, scopes: () => ['read', 'write'], ...(timeoutMs === undefined ? {} : { timeoutMs }) })

  it('closed by the person: the next Sign in registers a new client and signs in', async () => {
    oauth = withWindow(closedByHand)
    const id = await forgotten('Acme')
    await expect(oauth.signIn(id)).rejects.toThrow(/the sign-in window was closed/iu)
    expect(store.hasSecret(id, 'client')).toBe(false)
    expect(stub.registrations).toEqual([])
    await oauth.signIn(id)
    expect(stub.registrations).toHaveLength(1)
    expect(textOf(await whoami(await session(id, 'acme')))).toBe('dataset client-1')
  })

  it('closed by the person while the disk refuses: says so, keeps nothing in memory, and the client goes at the next such end', async () => {
    oauth = withWindow(closedByHand)
    const id = await forgotten('Acme')
    disk.refuse = 1
    await expect(oauth.signIn(id)).rejects.toThrow(/the sign-in window was closed/iu)
    expect(disk.refuse).toBe(0)
    expect(store.hasSecret(id, 'client')).toBe(true)
    await expect(oauth.signIn(id)).rejects.toThrow(/the sign-in window was closed/iu)
    expect(store.hasSecret(id, 'client')).toBe(false)
  })

  it('out of time: the same', async () => {
    const id = await forgotten('Acme')
    await expect(withWindow(windowOpener(fakeElectron()), 50).signIn(id)).rejects.toThrow(/did not finish in 10 minutes/u)
    expect(store.hasSecret(id, 'client')).toBe(false)
    await oauth.signIn(id)
    expect(stub.registrations).toHaveLength(1)
  })

  it('a client the person typed in stays, whatever the end', async () => {
    const id = addOAuth('Acme')
    const typed = JSON.stringify({ client_id: 'typed-client', client_secret: 'typed-secret-fake' })
    store.setSecret(id, 'client', typed)
    await expect(withWindow(closedByHand).signIn(id)).rejects.toThrow(/the sign-in window was closed/iu)
    await expect(withWindow(windowOpener(fakeElectron()), 50).signIn(id)).rejects.toThrow(/did not finish/u)
    expect(JSON.parse(secrets()[`${id}:client`] ?? '{}')).toMatchObject({ client_id: 'typed-client', client_secret: 'typed-secret-fake' })
    expect(stub.registrations).toEqual([])
  })

  it('cancelled while the tokens work: neither the client nor a token is touched', async () => {
    const id = addOAuth('Acme')
    await oauth.signIn(id)
    const kept = secrets()
    await expect(withWindow(cancelled).signIn(id)).rejects.toThrow(/the sign-in window was closed/iu)
    expect(secrets()).toEqual(kept)
    expect(textOf(await whoami(await session(id, 'acme')))).toBe('dataset client-1')
  })

  it('the access token refused and no refresh token: nothing works, so a client the service forgot goes', async () => {
    await stub.close()
    stub = await startOAuthStub({ codeRefresh: false })
    oauth = withWindow(closedByHand)
    const id = addOAuth('Acme')
    await oauth.signIn(id)
    const client = await session(id, 'acme')
    expect(textOf(await whoami(client))).toBe('dataset client-1')
    // While the access token works, a closed window changes nothing.
    const kept = secrets()
    await expect(withWindow(cancelled).signIn(id)).rejects.toThrow(/the sign-in window was closed/iu)
    expect(secrets()).toEqual(kept)
    stub.expireAccessTokens()
    expect(textOf(await whoami(client))).toBe(signInNeeded('Acme'))
    // The refused access token is still kept: what it is worth is known only from the refusal.
    expect({ access: store.hasSecret(id, 'access'), refresh: store.hasSecret(id, 'refresh') }).toEqual({ access: true, refresh: false })
    stub.registrations.splice(0)
    await expect(oauth.signIn(id)).rejects.toThrow(/the sign-in window was closed/iu)
    expect(store.hasSecret(id, 'client')).toBe(false)
    await oauth.signIn(id)
    expect(stub.registrations).toHaveLength(1)
  })

  it.each([
    ['503', ''],
    ['403', '<html>Blocked</html>'],
  ])('cancelled while only the access token has expired and the refresh met a %s: the refresh token still works, so nothing is touched', async (status, page) => {
    const down = { now: false }
    oauth = new IntegrationOAuth({
      store,
      openWindow: (request) => (down.now ? cancelled : windowOpener(fakeElectron()))(request),
      clearPartition: async () => undefined,
      scopes: () => ['read', 'write'],
      fetch: (input, init) => (down.now && String(input).endsWith('/token') ? Promise.resolve(new Response(page, { status: Number(status) })) : fetch(input, init)),
    })
    const id = addOAuth('Acme')
    await oauth.signIn(id)
    const client = await session(id, 'acme')
    await whoami(client)
    const kept = secrets()
    stub.expireAccessTokens()
    down.now = true
    expect((await whoami(client)).isError).toBe(true)
    await expect(oauth.signIn(id)).rejects.toThrow(/the sign-in window was closed/iu)
    expect(secrets()).toEqual(kept)
    down.now = false
    expect(textOf(await whoami(client))).toBe('dataset client-1')
  })

  it('a refusal the service redirected back with keeps the client: the service knows it', async () => {
    const id = addOAuth('Acme')
    pageRefuses = true
    await expect(oauth.signIn(id)).rejects.toThrow(/cancelled or refused on its page/u)
    expect(store.hasSecret(id, 'client')).toBe(true)
  })
})

describe('the refresh lock', () => {
  /** A refresh request as the MCP SDK sends it, through the Integration's transport fetch. */
  async function refreshWith(id: string, refreshToken: string): Promise<{ status: number; body: Record<string, unknown> }> {
    const integration = store.get(id)
    const fetchFn = integration === undefined ? undefined : oauth.transport(integration)?.fetch
    if (fetchFn === undefined) throw new Error('no transport fetch')
    const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: 'client-1', resource: stub.url })
    const answer = await fetchFn(`${stub.origin}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body })
    return { status: answer.status, body: (await answer.json()) as Record<string, unknown> }
  }

  /** An MCP request with the kept access token, through the Integration's transport fetch: the service's status. */
  async function mcpWithKept(id: string): Promise<number> {
    const integration = store.get(id)
    const fetchFn = integration === undefined ? undefined : oauth.transport(integration)?.fetch
    if (fetchFn === undefined) throw new Error('no transport fetch')
    const answer = await fetchFn(stub.url, { method: 'POST', headers: { authorization: `Bearer ${secrets()[`${id}:access`] ?? ''}`, 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })
    await answer.text()
    return answer.status
  }

  it('answers a refresh with the kept tokens while the service never refused the kept access token', async () => {
    const id = addOAuth('Acme — client A')
    await oauth.signIn(id)
    const kept = secrets()
    const answer = await refreshWith(id, kept[`${id}:refresh`] ?? '')
    expect(answer).toEqual({ status: 200, body: { access_token: kept[`${id}:access`], token_type: 'Bearer', refresh_token: kept[`${id}:refresh`] } })
    expect(stub.refreshes()).toBe(0)
  })

  it('never sends a spent refresh token again, even after the kept access token was refused', async () => {
    const id = addOAuth('Acme — client A')
    await oauth.signIn(id)
    const first = secrets()[`${id}:refresh`] ?? ''
    const client = await session(id, 'acme-client-a')
    for (let round = 0; round < 2; round++) {
      stub.expireAccessTokens()
      expect(textOf(await whoami(client))).toBe('dataset client-1')
    }
    expect(stub.refreshes()).toBe(2)
    stub.expireAccessTokens()
    expect(await mcpWithKept(id)).toBe(401)
    const kept = secrets()
    const answer = await refreshWith(id, first)
    expect(stub.refreshes()).toBe(2)
    expect(answer).toEqual({ status: 200, body: { access_token: kept[`${id}:access`], token_type: 'Bearer', refresh_token: kept[`${id}:refresh`] } })
    // The kept refresh token, whose access token was refused, does go to the service: once.
    const fresh = await refreshWith(id, kept[`${id}:refresh`] ?? '')
    expect(fresh.status).toBe(200)
    expect(stub.refreshes()).toBe(3)
  })
})

describe('two Integrations on one address', () => {
  it('have two client ids, two partitions and each its own tokens', async () => {
    const a = addOAuth('Acme — client A')
    const b = addOAuth('Acme — client B')
    await oauth.signIn(a)
    await oauth.signIn(b)
    expect(stub.registrations.map((entry) => entry.clientId)).toEqual(['client-1', 'client-2'])
    expect(windows).toEqual([partitionOf(a), partitionOf(b)])
    expect(partitionOf(a)).not.toBe(partitionOf(b))
    const kept = secrets()
    expect(JSON.parse(kept[`${a}:client`] ?? '{}').client_id).toBe('client-1')
    expect(JSON.parse(kept[`${b}:client`] ?? '{}').client_id).toBe('client-2')
    expect(kept[`${a}:access`]).not.toBe(kept[`${b}:access`])
    expect(kept[`${a}:refresh`]).not.toBe(kept[`${b}:refresh`])

    const first = await session(a, 'acme-client-a')
    const second = await session(b, 'acme-client-b')
    expect(textOf(await whoami(first))).toBe('dataset client-1')
    expect(textOf(await whoami(second))).toBe('dataset client-2')
    // A refresh of one leaves the other's tokens alone.
    stub.expireAccessTokens()
    expect(textOf(await whoami(first))).toBe('dataset client-1')
    expect(secrets()[`${b}:refresh`]).toBe(kept[`${b}:refresh`])
  })
})

/** Every file under `dir` but the secrets file, with its text, keyed by its path with '/' on every platform. */
function filesOf(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name === INTEGRATION_SECRETS_FILE) continue
    const path = join(entry.parentPath, entry.name)
    out[relative(dir, path).split(sep).join('/')] = readFileSync(path, 'utf8')
  }
  return out
}

describe('Sign out', () => {
  it('revokes the tokens at the service, removes every <id>:* key and clears the partition; no token is anywhere else', async () => {
    const id = addOAuth('Acme — client A')
    const other = addOAuth('Acme — client B')
    await oauth.signIn(id)
    secrets()
    await oauth.signIn(other)
    secrets()
    const client = await session(id, 'acme-client-a')
    stub.expireAccessTokens()
    expect(textOf(await whoami(client))).toBe('dataset client-1')
    const before = secrets()
    const access = before[`${id}:access`] ?? ''
    const refresh = before[`${id}:refresh`] ?? ''

    expect(await oauth.signOut(id)).toEqual({ revoked: true })
    expect(stub.revocations).toEqual([
      { hint: 'refresh_token', known: true },
      { hint: 'access_token', known: true },
    ])
    expect(stub.honours(access)).toBe(false)
    expect(stub.honours(refresh)).toBe(false)
    const after = secrets()
    expect(Object.keys(after).filter((key) => key.startsWith(`${id}:`))).toEqual([])
    expect(Object.keys(after).filter((key) => key.startsWith(`${other}:`)).sort()).toEqual([`${other}:access`, `${other}:client`, `${other}:refresh`])
    expect(store.get(id)?.signIn).toBeNull()
    expect(cleared).toEqual([partitionOf(id)])
    // The Session's next call needs a sign-in, without asking the service for one.
    const answer = await whoami(client)
    expect(textOf(answer)).toBe(signInNeeded('Acme — client A'))

    expect(seen.size).toBe(6)
    for (const [file, text] of Object.entries(filesOf(data))) {
      for (const token of seen) expect(text, file).not.toContain(token)
    }
    expect(filesOf(data)).toHaveProperty(['integrations/integrations.json'])
    for (const line of logged) for (const token of seen) expect(line).not.toContain(token)
  })

  it('without a revocation endpoint still removes the keys and clears the partition', async () => {
    await stub.close()
    stub = await startOAuthStub({ revocation: false })
    const id = addOAuth('Acme — client A')
    await oauth.signIn(id)
    expect(await oauth.signOut(id)).toEqual({ revoked: false })
    expect(stub.revocations).toEqual([])
    expect(Object.keys(secrets()).filter((key) => key.startsWith(`${id}:`))).toEqual([])
    expect(cleared).toEqual([partitionOf(id)])
  })
})

describe('integrations.signIn', () => {
  const peers: LinkPeer[] = []

  afterEach(() => {
    for (const peer of peers.splice(0)) peer.close()
  })

  function handlers(): HandlerModule {
    const projects = [{ id: 'p1', name: 'One' }]
    const dataDir = (projectId: string): string => join(data, 'projects', projectId)
    mkdirSync(dataDir('p1'), { recursive: true })
    writeFileSync(settingsPath(dataDir('p1')), `${JSON.stringify(defaultProjectSettings('plugin'))}\n`)
    return integrationsHandlers({ store: () => store, projects: { list: () => projects, dataDir }, oauth: () => oauth, closeConnections: async () => undefined })
  }

  async function linked(level: 'read' | 'all'): Promise<(channel: string, input: unknown) => Promise<unknown>> {
    const module = handlers()
    const adapter = await createLinkIpc({ modules: { './integrations.ts': async () => module }, isLinked: () => true })
    const peer = new LinkPeer({ machineId: 'mac', describe: () => 'mac', push: () => undefined, local: () => ({ id: 'here', name: 'Studio', protocol: 1, build: 'test' }), warn: () => undefined })
    peer.setAccess(level)
    peers.push(peer)
    return (channel, input) => adapter.call(peer, channel, input, 'Studio')
  }

  it('from a Linked machine with Read only is refused, and no window opens', async () => {
    const id = addOAuth('Acme — client A')
    const call = await linked('read')
    expect(await call('integrations.signIn', { projectId: 'p1', id })).toEqual({ ok: false, error: readOnlyRefusal('Studio') })
    expect(windows).toEqual([])
    expect(stub.registrations).toEqual([])
  })

  it('from a Linked machine with Full access signs in on this Machine, and the answer carries no token', async () => {
    const id = addOAuth('Acme — client A')
    const call = await linked('all')
    const answer = (await call('integrations.signIn', { projectId: 'p1', id })) as { ok: boolean; value: { signIn: { account: null; at: string } } }
    expect(answer.ok).toBe(true)
    expect(answer.value.signIn).toMatchObject({ account: null, site: null })
    expect(windows).toEqual([partitionOf(id)])
    for (const token of Object.values(secrets())) expect(JSON.stringify(answer)).not.toContain(token)
  })

  it('refuses an Integration that does not sign in with OAuth', async () => {
    const id = store.add({ service: 'custom', label: 'Token one', auth: 'bearer', transport: { kind: 'http', url: stub.url } }).id
    const module = handlers()
    const handler = module.find((entry) => entry.channel.name === 'integrations.signIn')
    await expect(handler?.handle(handler.channel.input.parse({ projectId: 'p1', id }), { event: {} as never })).rejects.toThrow(/does not sign in with OAuth/u)
    expect(stub.registrations).toEqual([])
  })
})

// worfy-integrations ticket 09 (the review of ticket 08): Sign out and Remove of an OAuth Integration through the
// channels are the OAuth sign-out — the tokens revoked at the service, every `<id>:*` key gone, the partition cleared —
// not a delete of the secrets alone; and a new sign-in through the channel forgets the refusal the proxy remembered.
describe('the channels of an OAuth Integration', () => {
  const projects = [{ id: 'p1', name: 'One' }]
  const dataDir = (projectId: string): string => join(data, 'projects', projectId)
  let closed: (string | undefined)[]

  function call(): (channel: string, input: unknown) => Promise<unknown> {
    mkdirSync(dataDir('p1'), { recursive: true })
    writeFileSync(settingsPath(dataDir('p1')), `${JSON.stringify(defaultProjectSettings('plugin'))}\n`)
    closed = []
    const module = integrationsHandlers({ store: () => store, projects: { list: () => projects, dataDir }, oauth: () => oauth, proxy: () => proxy, closeConnections: async (id) => void closed.push(id) })
    return async (channel, input) => {
      const handler = module.find((entry) => entry.channel.name === channel)
      if (handler === undefined) throw new Error(`no handler for ${channel}`)
      return handler.handle(handler.channel.input.parse(input), { event: {} as never })
    }
  }

  it('integrations.signOut revokes the tokens at the service, removes every <id>: key and clears the partition', async () => {
    const id = addOAuth('Acme — client A')
    const channel = call()
    await channel('integrations.signIn', { projectId: 'p1', id })
    expect(Object.keys(secrets()).sort()).toEqual([`${id}:access`, `${id}:client`, `${id}:refresh`])
    expect(await channel('integrations.signOut', { id })).toEqual({ status: { state: 'needs-sign-in' } })
    expect(stub.revocations).toEqual([
      { hint: 'refresh_token', known: true },
      { hint: 'access_token', known: true },
    ])
    expect(Object.keys(secrets())).toEqual([])
    expect(store.get(id)?.signIn).toBeNull()
    expect(cleared).toEqual([partitionOf(id)])
    expect(closed).toEqual([id])
  })

  it('integrations.remove of an OAuth Integration signs it out the same way before it goes', async () => {
    const id = addOAuth('Acme — client A')
    const channel = call()
    await channel('integrations.signIn', { projectId: 'p1', id })
    expect(await channel('integrations.remove', { projectId: 'p1', id })).toEqual({ status: 'removed' })
    expect(stub.revocations.map((each) => each.known)).toEqual([true, true])
    expect(Object.keys(secrets())).toEqual([])
    expect(cleared).toEqual([partitionOf(id)])
    expect(store.get(id)).toBeUndefined()
  })

  it('«Sign-in needed» with the registered client still kept says there is something to erase, and Sign out erases it (worfy-polish ticket 330)', async () => {
    const id = addOAuth('Acme — client A')
    const channel = call()
    // Added and never signed in: nothing to erase.
    const statusOf = async (): Promise<unknown> => ((await channel('integrations.status', { projectId: 'p1' })) as { statuses: unknown[] }).statuses[0]
    const machineOf = async (): Promise<unknown> => ((await channel('integrations.machine', undefined)) as { items: unknown[] }).items[0]
    await channel('integrations.setEnabled', { projectId: 'p1', id, enabled: true })
    expect(await statusOf()).toEqual({ id, status: { state: 'needs-sign-in' } })
    expect(await machineOf()).not.toHaveProperty('kept')
    await channel('integrations.signIn', { projectId: 'p1', id })
    const client = await session(id, 'acme-client-a')
    stub.expireAccessTokens()
    stub.expireRefreshTokens()
    await whoami(client).catch(() => undefined)
    expect(Object.keys(secrets())).toEqual([`${id}:client`])
    expect(await statusOf()).toEqual({ id, status: { state: 'needs-sign-in' }, kept: true })
    expect(await machineOf()).toMatchObject({ status: { state: 'needs-sign-in' }, kept: true })
    await channel('integrations.signOut', { id })
    expect(Object.keys(secrets())).toEqual([])
    expect(await statusOf()).toEqual({ id, status: { state: 'needs-sign-in' } })
  })

  it('a new sign-in through the channel forgets the refusal the proxy remembered', async () => {
    const id = addOAuth('Acme — client A')
    const channel = call()
    await channel('integrations.signIn', { projectId: 'p1', id })
    const client = await session(id, 'acme-client-a')
    stub.expireAccessTokens()
    stub.expireRefreshTokens()
    // The tools were never listed on this connection: the refused list is an MCP error, not a tool's answer.
    await whoami(client).catch(() => undefined)
    expect(proxy.status(id)?.status).toEqual({ state: 'needs-sign-in' })
    await channel('integrations.signIn', { projectId: 'p1', id })
    expect(proxy.status(id)).toBeNull()
    expect(textOf(await whoami(client))).toMatch(/^dataset client-1$/u)
  })
})

// worfy-connector-catalogue ticket 02 (Seam 2): a row from Claude plugins does not say how it signs in. worfy asks its
// server without a token: a 401 with the resource's metadata, whose authorization server registers clients itself, is a
// sign-in with OAuth on the path above; a server without a registration lets in only the clients it knows, and that
// shows before Add. The case of a server without OAuth is in integrations-token-auth.test.ts.
describe('a row that does not say how it signs in', () => {
  it('a 401 with the resource`s metadata and a registration of clients is OAuth; asking registers nothing and keeps nothing', async () => {
    expect(await signInWayOf(stub.url)).toEqual({ auth: 'oauth', note: null })
    // The registration and the sign-in are the sign-in's own steps, after Add.
    expect(stub.registrations).toEqual([])
    expect(stub.authorizations).toEqual([])
    expect(stub.tokenRequests).toEqual([])
  })

  /** The OAuth stub whose /mcp answers the POST `initialize` with `answer` instead of its 401; the paths asked go to `asked`. */
  function answering(answer: () => Response, asked: string[]): typeof globalThis.fetch {
    return (input, init) => {
      const url = String(input instanceof Request ? input.url : input)
      asked.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`)
      if (url === stub.url && init?.method === 'POST') return Promise.resolve(answer())
      return globalThis.fetch(input, init)
    }
  }
  const INITIALIZED = { jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'public', version: '1' } } }

  // worfy-connector-catalogue ticket 06: a server that answers `initialize` without a token needs no sign-in.
  it('a server that answers initialize without a token is «No sign-in», though its OAuth metadata is there', async () => {
    // The stub's /mcp answers 401 without a token: here it answers 200, as a public server does, while its discovery
    // still finds an authorization server that registers clients. Only a 401 leads to OAuth.
    const asked: string[] = []
    const open = answering(() => Response.json(INITIALIZED), asked)
    expect(await signInWayOf(stub.url, { fetch: open })).toEqual({ auth: 'none', note: null })
    expect(asked).toEqual(['POST /mcp'])
    expect(stub.registrations).toEqual([])
  })

  it('a public server answering in an event stream is «No sign-in», and the session it opened is ended', async () => {
    const asked: string[] = []
    const events = (): Response =>
      new Response(`event: message\ndata: ${JSON.stringify(INITIALIZED)}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream', 'mcp-session-id': 'public-1' } })
    expect(await signInWayOf(stub.url, { fetch: answering(events, asked) })).toEqual({ auth: 'none', note: null })
    expect(asked).toEqual(['POST /mcp', 'DELETE /mcp'])

    const open = await startHttpStub({ open: 'public' })
    try {
      expect(await signInWayOf(open.url)).toEqual({ auth: 'none', note: null })
      expect(open.log).toEqual([{ method: 'initialize', dataset: 'public' }])
      // The stub logs no DELETE: the session it gave out is ended all the same.
      expect(open.openSessions.size).toBe(0)
    } finally {
      await open.close()
    }
  })

  it('a 200 that is not an MCP answer, a JSON-RPC error and a redirect to a login page are the token, not «No sign-in»', async () => {
    const answers: (() => Response)[] = [
      () => new Response('<html><body>Sign in to continue</body></html>', { status: 200, headers: { 'content-type': 'text/html' } }),
      () => Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32001, message: 'Sign in first' } }),
      () => Response.json({ jsonrpc: '2.0', id: 1, result: {} }),
      () => new Response(null, { status: 302, headers: { location: 'https://login.example.com/' } }),
    ]
    for (const answer of answers) {
      const asked: string[] = []
      expect(await signInWayOf(stub.url, { fetch: answering(answer, asked) })).toEqual({ auth: 'bearer', note: null })
      expect(asked).toEqual(['POST /mcp'])
    }
    // A real redirect, not followed: the login page is never asked.
    const login = await startHttpStub({})
    const redirecting = await startHttpStub({ redirectTo: login.url })
    try {
      expect(await signInWayOf(redirecting.url)).toEqual({ auth: 'bearer', note: null })
      expect(redirecting.log).toEqual([{ method: 'initialize', dataset: 'redirected' }])
      expect(login.log).toEqual([])
    } finally {
      await redirecting.close()
      await login.close()
    }
  })

  it('a server whose OAuth lets in only the clients it knows: a token, with the reason shown before Add', async () => {
    const closed = await startOAuthStub({ registration: false })
    try {
      const way = await signInWayOf(closed.url)
      expect(way.auth).toBe('bearer')
      expect(way.note).toMatch(/only the clients it knows/u)
      expect(way.note).toMatch(/Custom server/u)
      expect(closed.registrations).toEqual([])
    } finally {
      await closed.close()
    }
  })

  it('Add: the channel asks the row`s own address, and the Integration it adds is one the OAuth sign-in takes', async () => {
    const row = CLAUDE_PLUGINS_CATALOGUE[0]
    if (row?.server.kind !== 'http') throw new Error('the catalogue has no row from Claude plugins')
    const projects = [{ id: 'p1', name: 'One' }]
    const dataDir = (projectId: string): string => join(data, 'projects', projectId)
    mkdirSync(dataDir('p1'), { recursive: true })
    writeFileSync(settingsPath(dataDir('p1')), `${JSON.stringify(defaultProjectSettings('plugin'))}\n`)
    // The row's address is a real service: the test answers for it with the stub, so nothing leaves this computer.
    const addresses: string[] = []
    const module = integrationsHandlers({
      store: () => store,
      projects: { list: () => projects, dataDir },
      oauth: () => oauth,
      closeConnections: async () => undefined,
      signInWay: (url) => {
        addresses.push(url)
        return signInWayOf(stub.url)
      },
    })
    const call = async (channel: string, input: unknown): Promise<unknown> => {
      const handler = module.find((entry) => entry.channel.name === channel)
      if (handler === undefined) throw new Error(`no handler for ${channel}`)
      return handler.handle(handler.channel.input.parse(input), { event: {} as never })
    }

    expect(await call('integrations.signInWay', { service: row.key })).toEqual({ auth: 'oauth', note: null })
    expect(addresses).toEqual([row.server.url])
    const added = (await call('integrations.add', { projectId: 'p1', service: row.key, label: row.defaultLabel, auth: 'oauth' })) as { integration: Integration }
    expect(added.integration).toMatchObject({ service: row.key, label: row.defaultLabel, auth: 'oauth', transport: { kind: 'http', url: row.server.url } })
    // The OAuth of every Integration takes it: with no tokens yet its transport asks for the sign-in, it is not refused.
    expect(() => oauth.transport(added.integration)).toThrow(MissingSecretError)
  })

  it('Add of a row whose server needs no sign-in: the channel says «No sign-in», and the Integration keeps it, with no secret', async () => {
    const row = CLAUDE_PLUGINS_CATALOGUE[0]
    if (row?.server.kind !== 'http') throw new Error('the catalogue has no row from Claude plugins')
    const dataDir = (projectId: string): string => join(data, 'projects', projectId)
    mkdirSync(dataDir('p1'), { recursive: true })
    writeFileSync(settingsPath(dataDir('p1')), `${JSON.stringify(defaultProjectSettings('plugin'))}\n`)
    const open = await startHttpStub({ open: 'public' })
    try {
      // The row's address is a real service: the public stub answers for it, so nothing leaves this computer.
      const module = integrationsHandlers({ store: () => store, projects: { list: () => [{ id: 'p1', name: 'One' }], dataDir }, oauth: () => oauth, signInWay: () => signInWayOf(open.url) })
      const call = async (channel: string, input: unknown): Promise<unknown> => {
        const handler = module.find((entry) => entry.channel.name === channel)
        if (handler === undefined) throw new Error(`no handler for ${channel}`)
        return handler.handle(handler.channel.input.parse(input), { event: {} as never })
      }
      expect(await call('integrations.signInWay', { service: row.key })).toEqual({ auth: 'none', note: null })
      const added = (await call('integrations.add', { projectId: 'p1', service: row.key, label: row.defaultLabel, auth: 'none' })) as { integration: Integration }
      expect(added.integration).toMatchObject({ service: row.key, auth: 'none', transport: { kind: 'http', url: row.server.url } })
      expect(readdirSync(join(data, 'integrations'))).not.toContain(INTEGRATION_SECRETS_FILE)
    } finally {
      await open.close()
    }
  })
})

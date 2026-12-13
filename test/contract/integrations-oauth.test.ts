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
import { INTEGRATION_SECRETS_FILE, IntegrationStore } from '../../src/main/integrations/store'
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

let root: string
let data: string
let stub: OAuthStub
let store: IntegrationStore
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
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-integrations-oauth-')))
  data = join(root, 'worfy-data')
  stub = await startOAuthStub()
  store = new IntegrationStore(join(data, 'integrations'))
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
    await expect(oauth.signIn(id)).rejects.toThrow(/the service did not sign you in: access_denied/u)
    expect(windows).toEqual([partitionOf(id), partitionOf(id)])
    expect(destroyedWindows).toEqual(windows)
    // Nothing of the refused sign-in is left: the next one opens.
    pageRefuses = false
    await oauth.signIn(id)
    expect(destroyedWindows).toHaveLength(3)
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

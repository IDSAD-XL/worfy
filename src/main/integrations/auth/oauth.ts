// Sign-in with OAuth (worfy-integrations ticket 05; ADR-0111 item 4; spec, implementation decisions, sign-in with
// OAuth; owner's answers Q4, Q5 and Q10). The protocol is the MCP SDK's own (`@modelcontextprotocol/sdk` 1.32.0,
// client/auth.js): discovery of the protected resource (RFC 9728) and of its authorization server (RFC 8414), Dynamic
// Client Registration (RFC 7591), PKCE S256 and the `resource` of the MCP server (RFC 8707). worfy writes only:
// - an OAuthClientProvider over the Integration store's secret store: the registered client under `<id>:client`
//   (JSON, as the package gave it, with its `issuer`), the tokens under `<id>:access` and `<id>:refresh`, the PKCE
//   code verifier in memory for the time of one sign-in. A client is registered once per Integration and kept
//   until Sign out, or until a sign-in with it brings no redirect back while no token works (worfy-polish ticket
//   330); one a person typed in goes only with Sign out. The first sign-in in the browser registers the listener's
//   address with its port, and the later ones listen there again: a service may compare the address letter by letter,
//   though RFC 8252 lets the port differ. A client without that address, or a port another program took, makes the
//   sign-in register another client. Two Integrations on one address register two clients and keep two sets of tokens.
// - the sign-in itself (IntegrationOAuth.signIn): in the person's default browser, where their logins, passwords and
//   passkeys are (worfy-polish ticket 364), with a listener on 127.0.0.1 (RFC 8252) that takes one answer and waits at
//   most 10 minutes; or, for a second account of the same service, in a worfy window on the cookie partition
//   `persist:integration-<id>`, which does not pick up the first one's login: its redirect to
//   http://127.0.0.1/worfy-oauth/<id> is caught by the window's own request hook with no listener, the window closed
//   after the code is exchanged. One sign-in per Integration goes on at a time; Cancel, the other way and Sign out end
//   it, and nothing that comes to it later is kept. The scope is the catalogue's when it names one (explicit, so
//   Atlassian does not ask for every write scope its metadata lists); a service without one gets what its metadata lists.
// - the refresh lock (IntegrationOAuth.transport): the transport of the proxy (src/main/integrations/proxy.ts)
//   refreshes an expired access token itself, but each request that meets 401 calls the package's auth() on its own
//   and the package holds no lock — the spike of ticket 01 (step 5) saw two refreshes for one call and ten for ten.
//   Atlassian and Linear rotate the refresh token on every refresh, so the second refresh with a spent token gets
//   invalid_grant and the package throws the sign-in away. The OAuthClientProvider has no place around a refresh;
//   the transport's `fetch` has: there one refresh request per Integration goes out at a time, every other one gets
//   a copy of its answer, and a refresh with a refresh token that is no longer the kept one — or while the kept access
//   token was never refused — is answered with the kept tokens without asking the service. So a refresh token is
//   never sent twice. A refresh the service answers after a new sign-in or a Sign out is over keeps and removes nothing.
// - Sign out: the tokens revoked at the revocation endpoint when the service has one (RFC 7009), every `<id>:*` key
//   removed, the partition's cookies and storage cleared. A sign-in asked for meanwhile starts after it.
// - the way to sign in of a catalogue row that does not say (signInWayOf; worfy-connector-catalogue ticket 02): asked of
//   the server before Add, by the same discovery the sign-in runs, so OAuth is offered only where it can work; a server
//   that answers `initialize` without a token needs no sign-in (ticket 06).
// The proxy's transport never opens a window: a sign-in it would need ends as UnauthorizedError, which the proxy
// answers «Sign-in needed: <label>…» (an unattended Session never opens one either, ADR-0111 item 7). No token goes
// into a message, a log line, integrations.json or a channel's answer.
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import { catalogueEntry } from '../../../shared/integrations/catalogue'
import type { Integration, IntegrationSecretPart, IntegrationSignIn } from '../../../shared/integrations/types'
import { NO_SIGN_IN, SIGN_IN_REPLACED, type SignInVia, type SignInWay } from '../../../shared/ipc/integrations'
import type { OAuthTransport } from '../proxy'
import { integrationStore, type IntegrationSecrets } from '../store'
import { keysOf } from '../private-parts'
import { couldNotReach, MissingSecretError, PROTOCOL_VERSION, rpcAnswer, scrubServiceText, type TokenStore } from './tokens'

export type { SignInVia, SignInWay }

/** How long a sign-in may take, the time of the person in the window or the browser included. */
export const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000
/** How long Sign out waits for each request to the service. */
const SIGN_OUT_TIMEOUT_MS = 15_000
/** The path every redirect of a sign-in comes back to, before the Integration's id. */
const REDIRECT_PATH = '/worfy-oauth/'

/** The redirect URI of Integration `id`: without a port for the window, with the listener's port for the system browser. */
export function redirectUrlOf(id: string, port?: number): string {
  return `http://127.0.0.1${port === undefined ? '' : `:${port}`}${REDIRECT_PATH}${id}`
}

/** The cookie partition of Integration `id`'s sign-in window: kept on disk, one per Integration. */
export function partitionOf(id: string): string {
  return `persist:integration-${id}`
}

/** Whether `url` is a redirect of some worfy sign-in: never loaded, whichever Integration it is for. */
export function isSignInRedirect(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1' && parsed.pathname.startsWith(REDIRECT_PATH)
  } catch {
    return false
  }
}

/** What a redirect brought: the code, or the service's refusal. */
export type RedirectOutcome = { code: string } | { error: string }

/**
 * What `url` brings to the sign-in of Integration `id` with `state`: null unless it is that sign-in's redirect — its
 * path, its `state`, and its port (`port`; none for the window).
 */
export function redirectOutcome(url: string, id: string, state: string, port?: number): RedirectOutcome | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1') return null
  if (parsed.port !== (port === undefined ? '' : String(port))) return null
  if (parsed.pathname !== `${REDIRECT_PATH}${id}`) return null
  if (parsed.searchParams.get('state') !== state) return null
  const code = parsed.searchParams.get('code')
  if (code !== null && code !== '') return { code }
  const error = parsed.searchParams.get('error')
  return { error: parsed.searchParams.get('error_description') ?? (error === 'access_denied' ? 'the sign-in was cancelled or refused on its page' : error) ?? 'the service sent no code' }
}

/** How a sign-in ended, for the page the browser came back to: signed in, not completed, or ended in worfy. */
export type SignInEnd = 'signed-in' | 'failed' | 'ended'

/** One wait for a sign-in's redirect: its outcome, and how to end the wait — the window or the listener with it. */
export interface RedirectWait {
  outcome: Promise<RedirectOutcome>
  /** `end` — what the page of the browser says; `ended` when absent. A window has no such page. */
  close(end?: SignInEnd): void
}

/** What the sign-in window needs: the page, the Integration and its sign-in's state, the partition and the wait. */
export interface WindowRequest {
  authorizationUrl: URL
  id: string
  state: string
  partition: string
  title: string
}

/** Opens the sign-in window; the app's is windowOpener(Electron). */
export type OpenWindow = (request: WindowRequest) => RedirectWait

/** The events of a window that Electron's own BrowserWindow code listens to (its listener `visibilityChanged`). */
const VISIBILITY_EVENTS = ['show', 'hide', 'minimize', 'maximize', 'restore'] as const
type VisibilityEvent = (typeof VISIBILITY_EVENTS)[number]

/** The parts of Electron the sign-in window uses; tests pass a stand-in. */
export interface WindowElectron {
  session: {
    fromPartition(partition: string): {
      webRequest: {
        onBeforeRequest(listener: ((details: { url: string }, callback: (response: { cancel?: boolean }) => void) => void) | null): void
      }
    }
  }
  BrowserWindow: new (options: Record<string, unknown>) => {
    loadURL(url: string): Promise<void>
    on(event: 'closed', listener: () => void): void
    removeAllListeners(event: VisibilityEvent): unknown
    isDestroyed(): boolean
    destroy(): void
    webContents: unknown
  }
}

/**
 * The sign-in window: a BrowserWindow on the Integration's partition, with no preload and no Node. Every request of its
 * pages to a worfy redirect is cancelled, so none reaches 127.0.0.1; the one of this sign-in — its id and its state —
 * ends the wait with its code. Closing the window ends the wait with an error; the time limit is the sign-in's
 * (IntegrationOAuth.run). `prepare` lets main fit the window into its walls (src/main/window.ts) before the first page
 * loads.
 */
export function windowOpener(electron: WindowElectron, prepare: (contents: unknown, partition: string) => void = () => undefined): OpenWindow {
  return ({ authorizationUrl, id, state, partition, title }) => {
    const hooks = electron.session.fromPartition(partition).webRequest
    const win = new electron.BrowserWindow({
      width: 960,
      height: 780,
      title,
      show: true,
      webPreferences: { partition, contextIsolation: true, nodeIntegration: false, sandbox: true },
    })
    prepare(win.webContents, partition)
    let settle: ((outcome: RedirectOutcome | Error) => void) | null = null
    const outcome = new Promise<RedirectOutcome>((resolve, reject) => {
      settle = (value) => (value instanceof Error ? reject(value) : resolve(value))
    })
    // Ended before anyone waits on it (the sign-in failed first): not an unhandled rejection.
    outcome.catch(() => undefined)
    let ended = false
    const end = (value: RedirectOutcome | Error | null): void => {
      if (ended) return
      ended = true
      hooks.onBeforeRequest(null)
      if (value !== null) settle?.(value)
    }
    hooks.onBeforeRequest((details, callback) => {
      if (!isSignInRedirect(details.url)) return callback({})
      callback({ cancel: true })
      const found = redirectOutcome(details.url, id, state)
      if (found !== null) end(found)
    })
    win.on('closed', () => end(new Error('The sign-in window was closed before the sign-in finished.')))
    // The cancelled redirect fails the load; the outcome comes from the request hook.
    win.loadURL(String(authorizationUrl)).catch(() => undefined)
    return {
      outcome,
      close: () => {
        end(new Error('The sign-in was ended.'))
        if (win.isDestroyed()) return
        // On macOS a shown window may get `hide` after destroy(). Electron's own listener of that event asks the window
        // whether it is visible and throws «Object has been destroyed», an uncaught exception of main (worfy-polish
        // ticket 184). The window goes away here, so nobody needs these events any more: their listeners go first. Not
        // hide() and a wait for `hide`: on macOS that event tells a change of occlusion, and none may come for a window
        // already covered by another, which would then stay for good.
        for (const event of VISIBILITY_EVENTS) win.removeAllListeners(event)
        win.destroy()
      },
    }
  }
}

/** A loopback listener waiting for the redirect of a sign-in in the browser. */
export interface LoopbackWait extends RedirectWait {
  redirectUrl: string
  /** Whether the listener still listens. */
  listening(): boolean
}

/** The page the browser shows after its redirect: worfy's own words, never the code, a token or a text of the service. */
const PAGES = {
  'signed-in': ['Signed in', 'The sign-in is finished. You can close this tab and go back to worfy.'],
  failed: ['Not signed in', 'The service did not complete the sign-in. Go back to worfy: it says why.'],
  ended: ['Not signed in', 'This sign-in was ended in worfy. Go back to worfy to sign in again.'],
  denied: ['Not signed in', 'The sign-in was cancelled or refused on the page of the service. Go back to worfy to try again.'],
  refused: ['Not signed in', 'The service refused the sign-in. Go back to worfy: it says why.'],
} as const

/** Takes the code and the state out of the address bar and of the tab's history. */
const FORGET_ADDRESS = "history.replaceState(null, '', location.pathname)"

function showPage(response: ServerResponse, page: keyof typeof PAGES): void {
  const [title, text] = PAGES[page]
  response.writeHead(page === 'signed-in' ? 200 : 400, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${createHash('sha256').update(FORGET_ADDRESS).digest('base64')}'`,
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    connection: 'close',
  })
  response.end(
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title} — worfy</title><style>:root{color-scheme:light dark}body{font:15px/1.5 system-ui,sans-serif;max-width:28rem;margin:20vh auto;padding:0 1rem}h1{font-size:1.25rem}</style><script>${FORGET_ADDRESS}</script><h1>${title}</h1><p>${text}</p></html>`,
  )
}

/**
 * Listens on 127.0.0.1 for the redirect of Integration `id`'s sign-in with `state` (RFC 8252), on `port` when it is free
 * and on a random port otherwise. The first GET that is that redirect ends the wait and the listener; any other request,
 * a second answer among them, gets 404. The page waits for close(), which knows how the sign-in ended; a refusal of the
 * service gets its page at once. The time limit is the sign-in's (IntegrationOAuth.run), which closes the listener.
 */
export async function listenLoopback(request: { id: string; state: string; port?: number }): Promise<LoopbackWait> {
  let settle: ((outcome: RedirectOutcome | Error) => void) | null = null
  const outcome = new Promise<RedirectOutcome>((resolve, reject) => {
    settle = (value) => (value instanceof Error ? reject(value) : resolve(value))
  })
  outcome.catch(() => undefined)
  let port = 0
  let open = true
  /** The browser's request, answered when the sign-in is over. */
  let waiting: ServerResponse | null = null
  const server: Server = createServer((incoming, response) => {
    const address = `http://127.0.0.1:${port}${incoming.url ?? '/'}`
    const found = open && incoming.method === 'GET' ? redirectOutcome(address, request.id, request.state, port) : null
    if (found === null) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' })
      response.end('Not found')
      return
    }
    if ('code' in found) waiting = response
    else showPage(response, new URL(address).searchParams.get('error') === 'access_denied' ? 'denied' : 'refused')
    end(found)
  })
  const end = (value: RedirectOutcome | Error): void => {
    if (!open) return
    open = false
    server.close()
    server.closeIdleConnections()
    settle?.(value)
  }
  const listen = (on: number): Promise<void> =>
    new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(on, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
  // Another program may have taken the port since the last sign-in.
  if (request.port === undefined) await listen(0)
  else await listen(request.port).catch(() => listen(0))
  port = (server.address() as AddressInfo).port
  return {
    redirectUrl: redirectUrlOf(request.id, port),
    outcome,
    close: (how = 'ended') => {
      end(new Error('The sign-in was ended.'))
      if (waiting !== null) showPage(waiting, how)
      waiting = null
    },
    listening: () => open,
  }
}

// ── the provider ──────────────────────────────────────────────────────────────

/** The MCP SDK's auth part, loaded on first use, as the proxy loads its parts. */
const authSdk = () => import('@modelcontextprotocol/sdk/client/auth.js')

/** The client and the tokens of an Integration as the secret store keeps them. */
interface Kept {
  client: OAuthClientInformationMixed | undefined
  access: string | undefined
  refresh: string | undefined
}

function keptOf(store: TokenStore, id: string): Kept {
  const raw = store.secret(id, 'client')
  let client: OAuthClientInformationMixed | undefined
  if (raw !== undefined && raw !== '') {
    try {
      client = JSON.parse(raw) as OAuthClientInformationMixed
    } catch {
      client = undefined
    }
  }
  const value = (part: IntegrationSecretPart): string | undefined => {
    const secret = store.secret(id, part)
    return secret === undefined || secret === '' ? undefined : secret
  }
  return { client, access: value('access'), refresh: value('refresh') }
}

/** Only `parts` of Integration `id`'s secrets. */
function only(store: TokenStore, id: string, parts: readonly IntegrationSecretPart[]): IntegrationSecrets {
  return Object.fromEntries(parts.map((part) => [part, store.secret(id, part)]))
}

/**
 * Whether worfy registered `client` for Integration `id` itself: a registration names worfy's redirect URI
 * (clientMetadataOf, sent back by RFC 7591), a client a person typed in does not. Only the first may be thrown away.
 */
function registeredByWorfy(client: OAuthClientInformationMixed | undefined, id: string): boolean {
  return client !== undefined && 'redirect_uris' in client && Array.isArray(client.redirect_uris) && client.redirect_uris.includes(redirectUrlOf(id))
}

/** The port of the listener's address in `client`'s registration by worfy; undefined when it has none. */
function registeredPort(client: OAuthClientInformationMixed | undefined, id: string): number | undefined {
  if (client === undefined || !registeredByWorfy(client, id)) return undefined
  const ports = (client as { redirect_uris: string[] }).redirect_uris.map((uri) => (URL.canParse(uri) ? Number(new URL(uri).port) : 0))
  return ports.find((port, index) => port > 0 && (client as { redirect_uris: string[] }).redirect_uris[index] === redirectUrlOf(id, port))
}

/**
 * The client metadata worfy registers with: a public client (PKCE, no secret) with the window's redirect URI and, for a
 * sign-in in the browser, the listener's (`redirectUrl`).
 */
function clientMetadataOf(id: string, scope: string | undefined, redirectUrl: string = redirectUrlOf(id)): OAuthClientMetadata {
  return {
    client_name: 'worfy',
    redirect_uris: [...new Set([redirectUrlOf(id), redirectUrl])],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    ...(scope === undefined ? {} : { scope }),
  }
}

/**
 * The provider of Integration `id`. `signIn` — the provider of a sign-in a person runs: it starts from no tokens, so
 * the package authorizes anew instead of refreshing, keeps the code verifier in memory and hands the authorization URL
 * to `redirect`. Without it — the proxy's: it never registers a client and never redirects, so a sign-in it would need
 * ends as UnauthorizedError. `save` keeps the client and the tokens given, together. A sign-in that has `ended` keeps
 * nothing more: what the service answers to it after that throws. `newClient` — the kept client is not registered with the
 * address this sign-in comes back to, so it registers another. `overtaken` — for the proxy's: whether the kept tokens are
 * no longer those its last refresh began with, so a refusal of that refresh is not theirs.
 */
function providerOf(
  store: TokenStore,
  id: string,
  save: (secrets: IntegrationSecrets) => void,
  signIn?: { redirectUrl: string; state: string; scope: string | undefined; redirect: (url: URL) => void; ended: AbortSignal; newClient: boolean; secret: (value: string) => void },
  overtaken: () => boolean = () => false,
): OAuthClientProvider {
  let verifier: string | undefined
  /** The client a sign-in registered while it may not use the kept one: earlier tokens are the kept client's, so it is saved only with the new ones. */
  let registered: OAuthClientInformationMixed | undefined
  const unauthorized = async (message: string): Promise<never> => {
    const { UnauthorizedError } = await authSdk()
    throw new UnauthorizedError(message)
  }
  return {
    redirectUrl: signIn?.redirectUrl ?? redirectUrlOf(id),
    clientMetadata: clientMetadataOf(id, signIn?.scope, signIn?.redirectUrl),
    ...(signIn === undefined ? {} : { state: () => signIn.state }),
    clientInformation: async () => {
      if (registered !== undefined) return registered
      if (signIn?.newClient === true) return undefined
      const { client } = keptOf(store, id)
      if (client === undefined && signIn === undefined) return unauthorized('sign-in needed: no client is registered')
      return client
    },
    saveClientInformation: async (information) => {
      // The proxy only stamps the kept client with its issuer; a new registration is a sign-in's.
      const kept = keptOf(store, id)
      if (signIn === undefined && kept.client?.client_id !== information.client_id) return unauthorized('sign-in needed: the client must register again')
      signIn?.ended.throwIfAborted()
      const tokensKept = kept.access !== undefined || kept.refresh !== undefined
      if (signIn !== undefined && (tokensKept || signIn.newClient)) registered = information
      if (signIn === undefined || !tokensKept) store.setSecret(id, 'client', JSON.stringify(information))
    },
    tokens: (): OAuthTokens | undefined => {
      if (signIn !== undefined) return undefined
      const kept = keptOf(store, id)
      if (kept.access === undefined) return undefined
      return {
        access_token: kept.access,
        token_type: 'Bearer',
        ...(kept.refresh === undefined ? {} : { refresh_token: kept.refresh }),
        ...(kept.client?.issuer === undefined ? {} : { issuer: kept.client.issuer }),
      }
    },
    saveTokens: (tokens) => {
      // Both are replaced: after a refresh that gave no new refresh token the package hands the old one back itself
      // (refreshAuthorization, RFC 6749 6).
      const client = registered === undefined ? store.secret(id, 'client') : JSON.stringify(registered)
      save({ client, access: tokens.access_token, refresh: tokens.refresh_token })
    },
    redirectToAuthorization: (url) => {
      signIn?.redirect(url)
    },
    saveCodeVerifier: (value) => {
      if (signIn === undefined) return
      verifier = value
      signIn.secret(value)
    },
    codeVerifier: () => {
      if (verifier === undefined) throw new Error('no sign-in is running')
      return verifier
    },
    invalidateCredentials: (scope) => {
      signIn?.ended.throwIfAborted()
      if (overtaken()) return
      if (scope === 'verifier') verifier = undefined
      else if (scope === 'discovery') return
      else if (scope === 'tokens') {
        // In a sign-in the service refused its code, and the tokens kept are of the sign-in before it.
        if (signIn === undefined) store.replaceOrHoldSecrets(id, only(store, id, ['client']))
      }
      // The service refused the client this sign-in registered: nothing of it was kept.
      else if (registered !== undefined) registered = undefined
      // The service refused the client: worfy's own registers anew at the next sign-in, one a person typed in stays.
      else store.replaceOrHoldSecrets(id, only(store, id, registeredByWorfy(keptOf(store, id).client, id) ? [] : ['client']))
    },
  }
}

// ── the refresh lock ─────────────────────────────────────────────────────────

/** An answer read whole, so every request that waited for it gets its own copy. */
interface Captured {
  status: number
  headers: [string, string][]
  body: string
}

const replay = (answer: Captured): Response => new Response(answer.body, { status: answer.status, headers: answer.headers })

/** The access token a token endpoint's answer carries; null for none: a 200 with an HTML page or an empty body. */
function accessTokenIn(body: string): string | null {
  try {
    const token = (JSON.parse(body) as { access_token?: unknown } | null)?.access_token
    return typeof token === 'string' && token !== '' ? token : null
  } catch {
    return null
  }
}

/** Whether a client registration was refused for its redirect address (RFC 7591 3.2.2). */
async function refusesAddress(response: Response): Promise<boolean> {
  try {
    return ((await response.json()) as { error?: unknown } | null)?.error === 'invalid_redirect_uri'
  } catch {
    return false
  }
}

/** The errors with which a token endpoint refuses the refresh token or the client (RFC 6749 5.2). */
const REFUSALS = ['invalid_grant', 'invalid_client', 'unauthorized_client']

/**
 * What a refresh met when its answer says nothing about the sign-in — a 5xx, a 4xx without an OAuth refusal, such as the
 * 403 page of a proxy or a VPN, a 2xx with no access token — or null for tokens and for a refusal (REFUSALS).
 */
function refreshTrouble({ status, body }: Captured): string | null {
  if (status >= 200 && status < 300) return accessTokenIn(body) !== null ? null : 'the service answered without a token'
  let error: unknown
  try {
    error = (JSON.parse(body) as { error?: unknown } | null)?.error
  } catch {
    error = undefined
  }
  return status < 500 && REFUSALS.includes(String(error)) ? null : `the service answered HTTP ${status}`
}

/** What a refresh that failed for no reason of the sign-in's says. */
export const notRefreshed = (why: string): string => `the sign-in could not be refreshed: ${why}. The sign-in is kept; try again later. If it goes on, sign in again in worfy.`

/**
 * The error of a refresh that failed for no reason of the sign-in's (worfy-polish ticket 330). An OAuthError other than
 * ServerError is what the package's auth() passes on as it is; anything else thrown there it swallows and goes to a new
 * sign-in, which the proxy would answer «Sign-in needed». The proxy knows it by this class (failureOf). A service may
 * refuse in words of its own, which reads as a failure for ever: the text names the way out.
 */
async function refreshFailed(why: string): Promise<Error> {
  const { TemporarilyUnavailableError } = await import('@modelcontextprotocol/sdk/server/auth/errors.js')
  return new TemporarilyUnavailableError(notRefreshed(why))
}

/** Sends a refresh and reads its answer whole: tokens or a refusal; a failure of the service throws refreshFailed. */
async function sendRefresh(send: () => Promise<Response>): Promise<Captured> {
  let captured: Captured
  try {
    const response = await send()
    captured = { status: response.status, headers: [...response.headers.entries()], body: await response.text() }
  } catch {
    // Without the reason: a fetch may name anything in it, and the agent can only try again.
    throw await refreshFailed('the service did not answer')
  }
  const trouble = refreshTrouble(captured)
  if (trouble !== null) throw await refreshFailed(trouble)
  return captured
}

/** `value` as a request's form body carries it: `~`, which a PKCE verifier may have, reads %7E there. */
const formEncoded = (value: string): string => new URLSearchParams([['', value]]).toString().slice(1)

const jsonAnswer = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** The refresh token of a token request with grant_type=refresh_token; null for any other request. */
function refreshTokenOf(init: RequestInit | undefined): string | null {
  if ((init?.method ?? 'GET').toUpperCase() !== 'POST') return null
  const body = init?.body
  const form = body instanceof URLSearchParams ? body : typeof body === 'string' ? new URLSearchParams(body) : null
  if (form?.get('grant_type') !== 'refresh_token') return null
  return form.get('refresh_token')
}

/** The Bearer token a request carries. */
function bearerOf(init: RequestInit | undefined): string | null {
  const value = new Headers(init?.headers).get('authorization')
  return /^Bearer (.+)$/iu.exec(value ?? '')?.[1] ?? null
}

/** What the lock of one Integration remembers. */
interface LockState {
  /** Access tokens the service answered 401 to since the tokens were last saved. */
  refused: Set<string>
  /**
   * The last refresh that went to the service: its refresh token, its answer, and whether that answer is still on its
   * way into the store (`pending`: from the request until the tokens it gave are saved, or it failed). Dropped when it
   * failed for no reason of the token's (refreshFailed). `gave` — the access token of its answer.
   */
  last: { from: string; answer: Promise<Captured>; pending: boolean; gave: string | null } | null
}

// ── the way to sign in of a row that does not say ────────────────────────────

/** How long each request of signInWayOf waits for the server. */
const SIGN_IN_WAY_TIMEOUT_MS = 15_000

/** Why a server that does OAuth gets a token: it lets in only the clients it knows (worfy-connector-catalogue ticket 02). */
export const KNOWN_CLIENTS_ONLY =
  'The OAuth of this server lets in only the clients it knows, and worfy cannot register with it. Use a token, or add the server as a Custom server with a header of its own.'

/**
 * How the server at `serverUrl` signs in, for a catalogue row that does not say (`authFrom: 'server'`; worfy-connector-
 * catalogue ticket 02): an MCP `initialize` without a token. A 401, and the discovery the sign-in itself runs
 * (discoverOAuthServerInfo: the resource's metadata the WWW-Authenticate header names or its well-known address gives,
 * then its authorization server's) finds an authorization server that registers clients — OAuth, the sign-in of
 * IntegrationOAuth.signIn. One without a registration endpoint lets in only the clients it knows: a token, saying so
 * (KNOWN_CLIENTS_ONLY), as Figma's row says it may refuse worfy. A JSON-RPC result of `initialize` without a token —
 * «No sign-in», a public server (ticket 06). Any other answer, a redirect or a 200 that is not MCP included — a token.
 * Registers no client and keeps nothing; a server that does not answer throws, naming the address.
 */
export async function signInWayOf(serverUrl: string, options: { fetch?: typeof globalThis.fetch } = {}): Promise<SignInWay> {
  const base = options.fetch ?? globalThis.fetch
  const fetchFn: typeof globalThis.fetch = (input, init) => base(input, { ...init, signal: AbortSignal.timeout(SIGN_IN_WAY_TIMEOUT_MS) })
  const token: SignInWay = { auth: 'bearer', note: null }
  let answer: Response
  try {
    answer = await fetchFn(serverUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'worfy', version: '1' } } }),
      redirect: 'manual',
    })
  } catch (error) {
    const reason = error instanceof Error ? (error.cause instanceof Error && 'code' in error.cause ? String(error.cause.code) : error.name === 'TimeoutError' ? 'no answer in time' : error.message) : String(error)
    throw new Error(`${serverUrl}: the server did not answer: ${scrubServiceText(reason, [])}`, { cause: error })
  }
  // A 2xx is a public server's own answer to `initialize` (ticket 06) only when it is a JSON-RPC result naming a
  // protocol version, in JSON or an event stream: a login page answered 200, or a JSON-RPC error, is not.
  let initialized = false
  if (answer.ok) {
    try {
      const rpc = rpcAnswer(answer.headers.get('content-type') ?? '', await answer.text())
      initialized = rpc?.result !== undefined && rpc.error === undefined
    } catch {
      // A body that did not come in time is no answer.
    }
  } else await answer.body?.cancel()
  // A server that let the request in opened a session for it: ended, as the token check ends its own.
  const session = answer.headers.get('mcp-session-id')
  if (session !== null) {
    await fetchFn(serverUrl, { method: 'DELETE', headers: { 'mcp-session-id': session }, redirect: 'manual' })
      .then((ended) => ended.body?.cancel())
      .catch(() => undefined)
  }
  if (initialized) return { auth: 'none', note: null }
  if (answer.status !== 401) return token
  const { discoverOAuthServerInfo, extractResourceMetadataUrl } = await authSdk()
  let metadata: { registration_endpoint?: string } | undefined
  try {
    metadata = (await discoverOAuthServerInfo(serverUrl, { resourceMetadataUrl: extractResourceMetadataUrl(answer), fetchFn })).authorizationServerMetadata
  } catch {
    // Metadata that could not be read is not a sign-in worfy can run.
    return token
  }
  if (metadata === undefined) return token
  return metadata.registration_endpoint === undefined ? { auth: 'bearer', note: KNOWN_CLIENTS_ONLY } : { auth: 'oauth', note: null }
}

// ── the sign-in ───────────────────────────────────────────────────────────────

export interface IntegrationOAuthOptions {
  /** The Machine's Integrations and their secrets; the app's store by default. */
  store?: TokenStore
  /** The fetch every request to the service goes through; the platform's by default. */
  fetch?: typeof globalThis.fetch
  /** Opens the sign-in window; Electron's (windowOpener) by default. */
  openWindow?: OpenWindow
  /** Starts the loopback listener of a sign-in in the browser; listenLoopback by default. */
  listen?: typeof listenLoopback
  /** Opens a page in the default browser; Electron's shell.openExternal by default. */
  openExternal?: (url: string) => Promise<void>
  /** Brings worfy to the front after a sign-in in the browser; the app's window by default. */
  toFront?: () => Promise<void>
  /** Clears the cookies and storage of a partition; Electron's session by default. */
  clearPartition?: (partition: string) => Promise<void>
  /** The scopes to ask for; the catalogue's by default — none, the service's metadata decides. */
  scopes?: (integration: Integration) => readonly string[]
  /** How long a whole sign-in may take; SIGN_IN_TIMEOUT_MS by default. */
  timeoutMs?: number
  now?: () => Date
}

/** The app's sign-in window, made on first use: Electron's BrowserWindow fitted into main's walls. */
const appWindow: OpenWindow = (request) => {
  let wait: RedirectWait | null = null
  let closed = false
  const outcome = (async () => {
    const electron = await import('electron')
    const { allowSignInNavigation, guardBrowserSession } = await import('../../window')
    if (closed) throw new Error('The sign-in was ended.')
    const prepare = (contents: unknown, partition: string): void => {
      allowSignInNavigation(contents as import('electron').WebContents)
      guardBrowserSession(electron.session.fromPartition(partition))
    }
    wait = windowOpener(electron as unknown as WindowElectron, prepare)(request)
    return wait.outcome
  })()
  return {
    outcome,
    close: () => {
      closed = true
      wait?.close()
    },
  }
}

const openWithShell = async (url: string): Promise<void> => {
  const { shell } = await import('electron')
  await shell.openExternal(url)
}

/** worfy comes to the front after the browser: its window back from the Dock or the tray, and the focus. */
const appToFront = async (): Promise<void> => {
  const [{ app, BrowserWindow }, { appWindows }, { quietWindows }] = await Promise.all([import('electron'), import('../../sign-in-windows'), import('../../quiet-windows')])
  const window = appWindows(BrowserWindow.getAllWindows()).find((each) => !each.isDestroyed())
  if (window === undefined || !quietWindows().takesFocus) return
  if (window.isMinimized()) window.restore()
  if (!window.isVisible()) window.show()
  app.focus({ steal: true })
}

/**
 * The address of the service's sign-in page as it may be opened: https, or http on this computer (a local server, a
 * stub), as the address of a custom server (integrationTransportSchema). The service names it, so any other is refused.
 */
function signInPage(url: URL): string {
  const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !local) throw new Error('the service named a sign-in page that is not https://: it was not opened')
  return url.href
}

/** Why a sign-in in the browser that the service would not send back to this computer did not start (RFC 7591 3.2.2). */
export const ADDRESS_REFUSED = 'the service does not accept the address your browser would come back to on this computer. Use a worfy window.'
const CANCELLED = 'The sign-in was cancelled.'
const OUT_OF_TIME = 'The sign-in did not finish in 10 minutes.'

/** A sign-in that goes on. */
interface Attempt {
  via: SignInVia
  /** What signIn answers, to everyone who waits for it. */
  outcome: Promise<IntegrationSignIn>
  /** Ends it with `reason`, unless its tokens are kept already. */
  end(reason: string): void
  /** Opens its page in the browser again; null for a window, before the page first opened and after its answer. */
  openAgain: (() => Promise<void>) | null
}

const clearWithSession = async (partition: string): Promise<void> => {
  const { session } = await import('electron')
  await session.fromPartition(partition).clearStorageData()
}

export class IntegrationOAuth {
  private readonly locks = new Map<string, LockState>()
  private readonly running = new Map<string, Attempt>()
  /** How the last sign-in of an Integration ended, for a screen that asks after its end (follow). */
  private readonly ended = new Map<string, Promise<IntegrationSignIn>>()
  /** The Sign outs that go on: a sign-in asked for meanwhile waits, or Sign out would erase it. */
  private readonly signingOut = new Map<string, Promise<unknown>>()

  constructor(private readonly options: IntegrationOAuthOptions = {}) {}

  private get store(): TokenStore {
    return this.options.store ?? integrationStore()
  }

  private integration(id: string): Integration & { transport: { kind: 'http'; url: string } } {
    const integration = this.store.get(id)
    if (integration === undefined) throw new Error(`no Integration ${id} on this Machine`)
    if (integration.auth !== 'oauth' || integration.transport.kind !== 'http') throw new Error(`${integration.label} does not sign in with OAuth`)
    return integration as Integration & { transport: { kind: 'http'; url: string } }
  }

  private lock(id: string): LockState {
    let state = this.locks.get(id)
    if (state === undefined) {
      state = { refused: new Set(), last: null }
      this.locks.set(id, state)
    }
    return state
  }

  /**
   * The fetch of Integration `id`'s requests: a 401 is remembered against the access token it refused, and a refresh
   * goes to the service only when the kept access token was refused and no refresh with this refresh token went
   * before; otherwise the answer is the refresh in flight's, or the kept tokens.
   */
  private fetchOf(id: string): typeof globalThis.fetch {
    const base = this.options.fetch ?? globalThis.fetch
    return async (input, init) => {
      const state = this.lock(id)
      const spent = refreshTokenOf(init)
      if (spent === null) {
        const sent = bearerOf(init)
        const response = await base(input, init)
        if (response.status !== 401 || sent === null) return response
        // A 401 to a token another call has refreshed since this one went out: sent again, once, with the kept token.
        // The SDK's transport, which has just finished a sign-in for that other call, would take it for a refusal of
        // the new token and give up («Server returned 401 after successful authentication»).
        const kept = keptOf(this.store, id).access
        if (kept === undefined || kept === sent || state.refused.has(kept)) {
          state.refused.add(sent)
          return response
        }
        await response.body?.cancel()
        const headers = new Headers(init?.headers)
        headers.set('authorization', `Bearer ${kept}`)
        const again = await base(input, { ...init, headers })
        if (again.status === 401) state.refused.add(kept)
        return again
      }
      const kept = keptOf(this.store, id)
      const last = state.last
      // The refresh of this token on its way, or done and its access token not refused since: its answer. A service that
      // does not rotate the refresh token gets a new refresh with it once the access token it gave was refused.
      if (last?.from === spent && (last.pending || kept.access === undefined || !state.refused.has(kept.access))) return replay(await last.answer)
      if (kept.refresh !== spent) {
        // Spent by a refresh before this one, or signed out since: never sent again.
        return kept.access === undefined ? jsonAnswer(400, { error: 'invalid_grant', error_description: 'signed out' }) : this.keptAnswer(kept)
      }
      if (kept.access !== undefined && !state.refused.has(kept.access)) return this.keptAnswer(kept)
      const answer = sendRefresh(() => base(input, init))
      const current: NonNullable<LockState['last']> = { from: spent, answer, pending: true, gave: null }
      state.last = current
      try {
        const captured = await answer
        current.gave = accessTokenIn(captured.body)
        // A refusal (invalid_grant) stays the answer to this token.
        if (captured.status >= 300) current.pending = false
        return replay(captured)
      } catch (error) {
        // A failure of the service: a later refresh tries again.
        if (state.last === current) state.last = null
        throw error
      }
    }
  }

  /** The kept tokens as a token endpoint's answer, for a refresh that needs none. */
  private keptAnswer(kept: Kept): Response {
    return jsonAnswer(200, { access_token: kept.access, token_type: 'Bearer', ...(kept.refresh === undefined ? {} : { refresh_token: kept.refresh }) })
  }

  /**
   * Whether the kept tokens of Integration `id` still work, as far as the service has said: an access token it did not
   * refuse, or a refresh token: a refused one is not kept (invalidateCredentials).
   */
  private tokensWork(id: string): boolean {
    const { access, refresh } = keptOf(this.store, id)
    return refresh !== undefined || (access !== undefined && !this.lock(id).refused.has(access))
  }

  /** Tokens were saved: the refusals were of the tokens before them, and the last refresh's answer is in the store. */
  private saved(id: string): void {
    const state = this.lock(id)
    state.refused.clear()
    if (state.last !== null) state.last.pending = false
  }

  /**
   * OAuth's part of the proxy's transport of `integration`: the provider and the fetch with the refresh lock; none for
   * an Integration that does not sign in with OAuth. One with no access token kept throws MissingSecretError, so the
   * proxy answers «Sign-in needed» without asking the service.
   */
  transport(integration: Integration): OAuthTransport | undefined {
    if (integration.auth !== 'oauth' || integration.transport.kind !== 'http') return undefined
    if (keptOf(this.store, integration.id).access === undefined) throw new MissingSecretError('access')
    const { id } = integration
    /**
     * Whether `access` is what the last refresh gave for the refresh token still kept. A sign-in or a Sign out that ended
     * while the service answered the refresh has the last word: the tokens of the sign-in before it must not come back,
     * least of all with the client of the new one.
     */
    const ofKept = (access: string | undefined): boolean => {
      const { last } = this.lock(id)
      return last !== null && access !== undefined && last.gave === access && last.from === keptOf(this.store, id).refresh
    }
    const save = (secrets: IntegrationSecrets): void => {
      if (secrets.access !== keptOf(this.store, id).access && !ofKept(secrets.access)) return
      // The service has ended the refresh token before this one: tokens the disk refuses are used from memory.
      this.store.replaceOrHoldSecrets(id, secrets)
      this.saved(id)
    }
    const overtaken = (): boolean => this.lock(id).last?.from !== keptOf(this.store, id).refresh
    return { authProvider: providerOf(this.store, id, save, undefined, overtaken), fetch: this.fetchOf(id) }
  }

  /**
   * Keeps a new sign-in of Integration `id`, whole or not at all: a write the disk refuses throws, and the sign-in before
   * it stays as it was (worfy-polish ticket 355). The list first: should taking it back be refused too, only the time of
   * the sign-in is wrong, while tokens written first would be of the new account.
   */
  private keepSignIn(id: string, signIn: IntegrationSignIn, secrets: IntegrationSecrets): void {
    const before = this.store.get(id)?.signIn ?? null
    this.store.setSignIn(id, signIn)
    try {
      this.store.replaceSecrets(id, secrets)
    } catch (error) {
      try {
        this.store.setSignIn(id, before)
      } catch {
        // The refusal of the secrets is the error to show.
      }
      throw error
    }
    this.saved(id)
  }

  /** Where the sign-in of Integration `id` that goes on now is; null when none does. */
  signingIn(id: string): SignInVia | null {
    return this.running.get(id)?.via ?? null
  }

  /**
   * Signs Integration `id` in: the package discovers the service and registers a client when it has none, the person
   * signs in in the browser or the window, and the code is exchanged with the PKCE verifier. Answers what the sign-in
   * shows — never a token. One sign-in per Integration at a time: asked for the way that goes on already it opens that
   * page again and answers with the same sign-in; asked for the other way it ends the one before first.
   */
  async signIn(id: string, request: { via: SignInVia } = { via: 'window' }): Promise<IntegrationSignIn> {
    const integration = this.integration(id)
    const before = this.running.get(id)
    if (before !== undefined && before.via === request.via) {
      // A browser that does not open now does not end the sign-in in the page opened before, and one that hangs does not
      // hold its answer.
      void before.openAgain?.().catch(() => undefined)
      return before.outcome
    }
    before?.end(SIGN_IN_REPLACED)
    const control = new AbortController()
    let kept = false
    const aborted = new Promise<void>((resolve) => control.signal.addEventListener('abort', () => resolve(), { once: true }))
    const attempt: Attempt = {
      via: request.via,
      end: (reason) => {
        if (!kept) control.abort(new Error(reason))
      },
      openAgain: null,
      // The one before is closed whole first: its clean-up must not touch the client this one registers.
      outcome: Promise.resolve(before?.outcome.catch(() => undefined))
        .then(() => Promise.race([this.signingOut.get(id), aborted]))
        .then(() => this.run(integration, attempt, control.signal, () => (kept = true)))
        .finally(() => {
          if (this.running.get(id) === attempt) this.running.delete(id)
        }),
    }
    // From here on, the wait for a Sign out or for the sign-in before included: nothing of it holds the sign-in for good.
    const timer = setTimeout(() => attempt.end(OUT_OF_TIME), this.options.timeoutMs ?? SIGN_IN_TIMEOUT_MS)
    attempt.outcome.catch(() => undefined).finally(() => clearTimeout(timer))
    this.running.set(id, attempt)
    this.ended.set(id, attempt.outcome)
    return attempt.outcome
  }

  /**
   * How the sign-in of Integration `id` ends, starting none: the one that goes on, or the last one that ended. For a
   * screen that did not start it, or whose call the link to another Machine cut short (worfy-polish ticket 376).
   */
  async follow(id: string): Promise<IntegrationSignIn> {
    const integration = this.integration(id)
    const outcome = this.ended.get(id)
    if (outcome === undefined) throw new Error(`${integration.label}: ${NO_SIGN_IN}`)
    return outcome
  }

  /** Opens the page of the sign-in that goes on in the browser again: the same one, not another. Whether there was one. */
  async openAgain(id: string): Promise<boolean> {
    const open = this.running.get(id)?.openAgain ?? null
    if (open === null) return false
    await open()
    return true
  }

  /** Ends the sign-in of Integration `id` that goes on, its window or its listener closed by the answer. Whether there was one. */
  async cancel(id: string): Promise<boolean> {
    const attempt = this.running.get(id)
    if (attempt === undefined) return false
    attempt.end(CANCELLED)
    await attempt.outcome.catch(() => undefined)
    return true
  }

  /**
   * The sign-in itself, for signIn(): `signal` ends it, and `onKept` is told the moment its tokens are kept. The time limit
   * signIn() sets covers all of it: the service's discovery, the browser that opens, the person, the exchange of the code.
   */
  private async run(integration: Integration & { transport: { kind: 'http'; url: string } }, attempt: Attempt, signal: AbortSignal, onKept: () => void): Promise<IntegrationSignIn> {
    const id = integration.id
    /** What no message may carry, though a service may quote the request in its answer: a key in the address, the state, the verifier, the code. */
    const secrets: string[] = keysOf(integration.transport)
    const scrub = (text: string): string => scrubServiceText(text, [...secrets, ...secrets.map(formEncoded)])
    const stopped = new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason as Error))
    })
    stopped.catch(() => undefined)
    /** `work`, or the end of the sign-in when that comes first: a service that does not answer holds nothing. */
    const unlessEnded = <T>(work: Promise<T>): Promise<T> => Promise.race([work, stopped])
    let wait: RedirectWait | null = null
    let signIn: IntegrationSignIn | null = null
    let addressRefused = false
    /** The last request of the sign-in that got no answer: its address and the error, by which the end of the sign-in knows it. */
    let unanswered: { address: string; error: unknown } | null = null
    try {
      signal.throwIfAborted()
      const { auth } = await authSdk()
      const state = randomBytes(16).toString('base64url')
      secrets.push(state)
      const scopes = (this.options.scopes ?? ((each: Integration) => catalogueEntry(each.service)?.scopes ?? []))(integration)
      const scope = scopes.length === 0 ? undefined : scopes.join(' ')
      const { client } = keptOf(this.store, id)
      const port = registeredPort(client, id)
      const loopback = attempt.via === 'browser' ? await (this.options.listen ?? listenLoopback)({ id, state, ...(port === undefined ? {} : { port }) }) : null
      wait = loopback
      signal.throwIfAborted()
      const redirectUrl = loopback?.redirectUrl ?? redirectUrlOf(id)
      let authorizationUrl: URL | null = null
      const save = (tokens: IntegrationSecrets): void => {
        signal.throwIfAborted()
        const made: IntegrationSignIn = { account: null, site: null, at: (this.options.now ?? (() => new Date()))().toISOString() }
        this.keepSignIn(id, made, tokens)
        signIn = made
        onKept()
      }
      const provider = providerOf(this.store, id, save, {
        redirectUrl,
        state,
        scope,
        redirect: (url) => {
          authorizationUrl = url
        },
        ended: signal,
        newClient: registeredByWorfy(client, id) && (client as { redirect_uris: string[] }).redirect_uris.includes(redirectUrl) === false,
        secret: (value) => void secrets.push(value),
      })
      const serverUrl = integration.transport.url
      const base = this.fetchOf(id)
      const fetchFn: typeof globalThis.fetch = async (input, init) => {
        const response = await base(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal }).catch((error: unknown) => {
          unanswered = { address: input instanceof Request ? input.url : String(input), error }
          throw error
        })
        if (response.status === 400 && attempt.via === 'browser') addressRefused = await refusesAddress(response.clone())
        return response
      }
      const started = await unlessEnded(auth(provider, { serverUrl, fetchFn, ...(scope === undefined ? {} : { scope }) }))
      const url = authorizationUrl as URL | null
      if (started !== 'REDIRECT' || url === null) throw new Error(`${integration.label}: the service gave no sign-in page`)
      const page = signInPage(url)
      let current: RedirectWait
      if (loopback !== null) {
        current = loopback
        const open = async (): Promise<void> => {
          try {
            await (this.options.openExternal ?? openWithShell)(page)
          } catch {
            // Without the reason: the system may quote the address, which carries the state.
            throw new Error(`${integration.label}: your browser did not open. Use a worfy window.`)
          }
        }
        await unlessEnded(open())
        attempt.openAgain = open
      } else {
        current = (this.options.openWindow ?? appWindow)({ authorizationUrl: url, id, state, partition: partitionOf(id), title: `Sign in — ${integration.label}` })
        wait = current
      }
      const outcome = await unlessEnded(current.outcome).catch((error: unknown) => {
        // No redirect came back: closed by the person, or out of time — perhaps because the service no longer knows the
        // client and shows its own error page, at every sign-in with it (worfy-polish ticket 330). With no tokens that
        // work, the client worfy registered goes, and the next sign-in registers another. A disk that refuses it leaves
        // the client for the next such end; the person is told how this sign-in ended.
        try {
          if (!this.tokensWork(id) && registeredByWorfy(keptOf(this.store, id).client, id)) this.store.replaceSecrets(id, only(this.store, id, ['access', 'refresh']))
        } catch (refused) {
          console.warn(`[integrations] ${id}: the registered client could not be removed: ${refused instanceof Error ? refused.message : 'the write failed'}`)
        }
        throw error
      })
      attempt.openAgain = null
      if ('error' in outcome) throw new Error(`${integration.label}: the service did not sign you in: ${scrub(outcome.error)}`)
      secrets.push(outcome.code)
      await unlessEnded(auth(provider, { serverUrl, fetchFn, authorizationCode: outcome.code, ...(scope === undefined ? {} : { scope }) }))
      const kept = signIn as IntegrationSignIn | null
      if (kept === null) throw new Error(`${integration.label}: the service gave no tokens`)
      if (loopback !== null) void (this.options.toFront ?? appToFront)().catch(() => undefined)
      return kept
    } catch (error) {
      // Without the error as its `cause`, which the log of the channels would print whole (src/main/ipc/index.ts): the
      // package's errors quote the service's answer, and that may quote the request.
      const lost = unanswered as { address: string; error: unknown } | null
      const message = (!signal.aborted && lost !== null && lost.error === error ? couldNotReach(lost.address, error) : null) ?? (error instanceof Error ? error.message : String(error))
      throw this.failed(integration, addressRefused && !signal.aborted ? ADDRESS_REFUSED : scrub(message))
    } finally {
      attempt.openAgain = null
      wait?.close(signIn !== null ? 'signed-in' : signal.aborted ? 'ended' : 'failed')
    }
  }

  /** The error of a sign-in that ended with `reason`, under its Integration's label. */
  private failed(integration: Integration, reason: string): Error {
    return new Error(reason.startsWith(`${integration.label}: `) ? reason : `${integration.label}: ${reason}`)
  }

  /** Signs Integration `id` out (signOutNow); a sign-in asked for meanwhile starts after it. */
  async signOut(id: string): Promise<{ revoked: boolean }> {
    const work = this.signOutNow(id)
    const over = work.catch(() => undefined)
    this.signingOut.set(id, over)
    try {
      return await work
    } finally {
      if (this.signingOut.get(id) === over) this.signingOut.delete(id)
    }
  }

  /**
   * Signs Integration `id` out: its refresh and access tokens revoked at the service's revocation endpoint when it has
   * one — a service that does not answer does not stop the rest — every `<id>:*` key removed from the secret store, the
   * sign-in forgotten, and the cookies and storage of its partition cleared. Answers whether the service took the
   * revocation.
   */
  private async signOutNow(id: string): Promise<{ revoked: boolean }> {
    const integration = this.integration(id)
    // A sign-in that goes on would sign it in again once the person finishes.
    await this.cancel(id)
    this.ended.delete(id)
    const kept = keptOf(this.store, id)
    let revoked = false
    if (kept.access !== undefined || kept.refresh !== undefined) {
      try {
        revoked = await this.revoke(integration.transport.url, kept)
      } catch {
        revoked = false
      }
    }
    this.store.deleteSecrets(id)
    this.store.setSignIn(id, null)
    this.locks.delete(id)
    await (this.options.clearPartition ?? clearWithSession)(partitionOf(id))
    return { revoked }
  }

  /** Revokes `kept`'s tokens (RFC 7009), the refresh token first; true when the service answered 200 to each. */
  private async revoke(serverUrl: string, kept: Kept): Promise<boolean> {
    const { discoverOAuthServerInfo } = await authSdk()
    const base = this.options.fetch ?? globalThis.fetch
    const fetchFn: typeof globalThis.fetch = (input, init) => base(input, { ...init, signal: AbortSignal.timeout(SIGN_OUT_TIMEOUT_MS) })
    // RFC 8414 metadata names it; OpenID Connect discovery metadata may too, outside its type.
    const metadata = (await discoverOAuthServerInfo(serverUrl, { fetchFn })).authorizationServerMetadata as { revocation_endpoint?: unknown } | undefined
    const endpoint = metadata?.revocation_endpoint
    if (typeof endpoint !== 'string') return false
    const client = kept.client
    let all = true
    for (const [hint, token] of [
      ['refresh_token', kept.refresh],
      ['access_token', kept.access],
    ] as const) {
      if (token === undefined) continue
      const form = new URLSearchParams({ token, token_type_hint: hint })
      const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' }
      if (client !== undefined) {
        const secret = 'client_secret' in client ? client.client_secret : undefined
        const method = 'token_endpoint_auth_method' in client ? client.token_endpoint_auth_method : undefined
        if (secret !== undefined && method === 'client_secret_basic') headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(client.client_id)}:${encodeURIComponent(secret)}`).toString('base64')}`
        else {
          form.set('client_id', client.client_id)
          if (secret !== undefined) form.set('client_secret', secret)
        }
      }
      const answer = await fetchFn(endpoint, { method: 'POST', headers, body: form, redirect: 'manual' })
      await answer.body?.cancel()
      if (answer.status !== 200) all = false
    }
    return all
  }
}

let appOAuth: IntegrationOAuth | undefined

/** The OAuth sign-in of this Machine's Integrations, shared by the channels and the proxy. */
export function integrationOAuth(): IntegrationOAuth {
  appOAuth ??= new IntegrationOAuth()
  return appOAuth
}

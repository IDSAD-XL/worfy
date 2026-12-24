// Sign in of an Integration in the person's default browser (worfy-polish ticket 364), against the OAuth stub of
// test/fixtures/integrations/oauth-stub.ts, with the real loopback listener and a stand-in of the browser that follows
// the service's redirects as one does. What is checked: the addresses registered and asked for, what ends a sign-in
// (Cancel, another way, Sign out, the time limit), that nothing which comes after its end is kept, and that no code,
// state or token reaches a page, a message or the log. No real service, no Electron.
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ADDRESS_REFUSED, IntegrationOAuth, listenLoopback, type IntegrationOAuthOptions, type LoopbackWait, type RedirectOutcome, type WindowRequest } from '../../src/main/integrations/auth/oauth'
import { INTEGRATION_SECRETS_FILE, IntegrationStore } from '../../src/main/integrations/store'
import { startOAuthStub, type OAuthStub, type OAuthStubOptions } from '../fixtures/integrations/oauth-stub'

let root: string
let store: IntegrationStore
let stub: OAuthStub
let oauth: IntegrationOAuth
/** The pages the default browser was asked to open. */
let opened: string[]
/** What the system answers to opening the browser; null: it opens. */
let browserError: Error | null
/** The windows asked for, each with the end the test gives its wait. */
let windows: { request: WindowRequest; closed: boolean; settle: (outcome: RedirectOutcome) => void }[]
let listeners: LoopbackWait[]
let fronts: number
let logged: string[]

const make = (more: IntegrationOAuthOptions = {}): IntegrationOAuth =>
  new IntegrationOAuth({
    store,
    openExternal: async (url) => {
      opened.push(url)
      if (browserError !== null) throw browserError
    },
    listen: async (request) => {
      const wait = await listenLoopback(request)
      listeners.push(wait)
      return wait
    },
    openWindow: (request) => {
      const entry: (typeof windows)[number] = { request, closed: false, settle: () => undefined }
      const outcome = new Promise<RedirectOutcome>((resolve) => (entry.settle = resolve))
      windows.push(entry)
      return { outcome, close: () => void (entry.closed = true) }
    },
    toFront: async () => void fronts++,
    clearPartition: async () => undefined,
    scopes: () => ['read'],
    ...more,
  })

async function startStub(options: OAuthStubOptions = {}): Promise<void> {
  await stub?.close()
  stub = await startOAuthStub(options)
}

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-browser-sign-in-')))
  store = new IntegrationStore(join(root, 'integrations'))
  stub = await startOAuthStub()
  opened = []
  browserError = null
  windows = []
  listeners = []
  fronts = 0
  logged = []
  oauth = make()
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')))
  }
})

afterEach(async () => {
  vi.restoreAllMocks()
  for (const each of listeners) each.close()
  await stub.close()
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const add = (label = 'Acme'): string => store.add({ service: 'custom', label, auth: 'oauth', transport: { kind: 'http', url: stub.url } }).id

const secrets = (): Record<string, string> => {
  const file = join(root, 'integrations', INTEGRATION_SECRETS_FILE)
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { secrets: Record<string, string> }).secrets : {}
}

/** The nth page the browser was asked to open, once it was. */
const page = async (n = 1): Promise<string> => {
  await vi.waitFor(() => expect(opened.length).toBeGreaterThanOrEqual(n))
  return opened[n - 1]!
}

/** The person approves on the service's page `url`: the address the service sends the browser back to. */
async function approve(url: string): Promise<string> {
  const answer = await fetch(url, { redirect: 'manual' })
  expect(answer.status).toBe(302)
  return answer.headers.get('location')!
}

/** The browser follows the service back to worfy: the page it shows. */
async function comeBack(location: string): Promise<{ status: number; html: string }> {
  const answer = await fetch(location)
  return { status: answer.status, html: await answer.text() }
}

/** Signs Integration `id` in in the browser, whole. */
async function signInWhole(id: string): Promise<{ status: number; html: string }> {
  const n = opened.length + 1
  const done = oauth.signIn(id, { via: 'browser' })
  const [shown] = await Promise.all([page(n).then(approve).then(comeBack), done])
  return shown
}

describe('a sign-in in the default browser', () => {
  it('opens the service`s page there, keeps the tokens, says so on the page and brings worfy to the front', async () => {
    const id = add()
    const done = oauth.signIn(id, { via: 'browser' })
    const url = new URL(await page())
    expect(url.origin).toBe(stub.origin)
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('redirect_uri')).toBe(listeners[0]!.redirectUrl)
    expect(oauth.signingIn(id)).toBe('browser')
    expect(fronts).toBe(0)

    const shown = await comeBack(await approve(url.href))
    expect(shown).toEqual({ status: 200, html: expect.stringContaining('You can close this tab and go back to worfy') })
    const signIn = await done
    expect(store.get(id)?.signIn).toEqual(signIn)
    expect(secrets()[`${id}:access`]).toMatch(/^at-/u)
    expect(windows).toEqual([])
    expect(fronts).toBe(1)
    expect(oauth.signingIn(id)).toBeNull()
    expect(listeners[0]!.listening()).toBe(false)
    expect(stub.tokenRequests).toEqual([expect.objectContaining({ grant: 'authorization_code', verifierMatched: true, outcome: 'issued' })])

    // Neither the page nor the log has the code, the state or a token.
    const secret = [url.searchParams.get('state')!, secrets()[`${id}:access`]!, secrets()[`${id}:refresh`]!]
    for (const value of secret) for (const text of [shown.html, ...logged]) expect(text).not.toContain(value)
    expect(`${shown.html}${logged.join('')}`).not.toMatch(/code-[0-9a-f]{24}/u)
  })

  it('the page of a code the service refuses says so, and the sign-in ends with the reason', async () => {
    const id = add()
    const done = oauth.signIn(id, { via: 'browser' })
    const refused = expect(done).rejects.toThrow(/^Acme: .*The code is not valid/u)
    const { searchParams } = new URL(await page())
    const shown = await comeBack(`${searchParams.get('redirect_uri')}?code=made-up&state=${searchParams.get('state')}`)
    expect(shown.status).toBe(400)
    expect(shown.html).toContain('The service did not complete the sign-in')
    expect(shown.html).not.toContain('The code is not valid')
    await refused
    expect(store.get(id)?.signIn).toBeNull()
    expect(fronts).toBe(0)
  })

  it('a refusal on the service`s page ends it with the reason and leaves the sign-in before it', async () => {
    const id = add()
    await signInWhole(id)
    const before = { signIn: store.get(id)?.signIn, secrets: secrets() }
    const done = oauth.signIn(id, { via: 'browser' })
    const refused = expect(done).rejects.toThrow('Acme: the service did not sign you in: access_denied')
    const { searchParams } = new URL(await page(2))
    const shown = await comeBack(`${searchParams.get('redirect_uri')}?error=access_denied&state=${searchParams.get('state')}`)
    expect(shown.html).toContain('cancelled or refused on the page of the service')
    await refused
    expect({ signIn: store.get(id)?.signIn, secrets: secrets() }).toEqual(before)
  })

  it('an answer with a foreign state changes nothing: the sign-in goes on and takes its own', async () => {
    const id = add()
    const done = oauth.signIn(id, { via: 'browser' })
    const url = await page()
    const back = new URL(url).searchParams.get('redirect_uri')!
    expect((await comeBack(`${back}?code=foreign&state=forged`)).status).toBe(404)
    expect((await comeBack(`${back}?code=foreign`)).status).toBe(404)
    expect(oauth.signingIn(id)).toBe('browser')
    expect(stub.tokenRequests).toEqual([])
    await comeBack(await approve(url))
    await expect(done).resolves.toMatchObject({ account: null })
  })

  it('a second answer changes nothing', async () => {
    const id = add()
    const done = oauth.signIn(id, { via: 'browser' })
    const url = await page()
    const [first, second] = [await approve(url), await approve(url)]
    await comeBack(first)
    await done
    const kept = secrets()
    await expect(fetch(second)).rejects.toThrow()
    expect(secrets()).toEqual(kept)
    expect(stub.tokenRequests).toHaveLength(1)
  })

  it('does not open a page the service names that is not https://', async () => {
    const id = add()
    const plain: typeof fetch = async (input, init) => {
      const answer = await fetch(input, init)
      if (!String(input).includes('oauth-authorization-server')) return answer
      return Response.json({ ...((await answer.json()) as object), authorization_endpoint: 'http://signin.example.test/authorize' })
    }
    oauth = make({ fetch: plain })
    await expect(oauth.signIn(id, { via: 'browser' })).rejects.toThrow(/not https:\/\//u)
    await expect(oauth.signIn(id, { via: 'window' })).rejects.toThrow(/not https:\/\//u)
    expect(opened).toEqual([])
    expect(windows).toEqual([])
    expect(listeners[0]!.listening()).toBe(false)
  })

  it('a browser that does not open says so without the address, and closes the listener', async () => {
    const id = add()
    browserError = new Error('no application for https://service.example.test/?state=secret-state')
    const failed = oauth.signIn(id, { via: 'browser' })
    await expect(failed).rejects.toThrow(/^Acme: your browser did not open\. Use a worfy window\.$/u)
    expect(listeners[0]!.listening()).toBe(false)
    expect(oauth.signingIn(id)).toBeNull()
  })

  it('ends at its time limit: the listener closes, and the sign-in says so', async () => {
    const id = add()
    oauth = make({ timeoutMs: 300 })
    await expect(oauth.signIn(id, { via: 'browser' })).rejects.toThrow('Acme: The sign-in did not finish in 10 minutes.')
    expect(listeners[0]!.listening()).toBe(false)
    expect(store.get(id)?.signIn).toBeNull()
  })
})

describe('what ends a sign-in that goes on', () => {
  it('Cancel closes the listener by its answer; the answer of the service after it changes nothing', async () => {
    const id = add()
    const done = oauth.signIn(id, { via: 'browser' })
    const cancelled = expect(done).rejects.toThrow('Acme: The sign-in was cancelled.')
    const late = await approve(await page())
    expect(await oauth.cancel(id)).toBe(true)
    expect(listeners[0]!.listening()).toBe(false)
    expect(oauth.signingIn(id)).toBeNull()
    await cancelled
    await expect(fetch(late)).rejects.toThrow()
    expect(stub.tokenRequests).toEqual([])
    expect(store.get(id)?.signIn).toBeNull()
    // Nothing is left to cancel.
    expect(await oauth.cancel(id)).toBe(false)
  })

  it('Cancel while the code is exchanged: the tokens that come after it are not kept, and the page says it was ended', async () => {
    const id = add()
    await signInWhole(id)
    const before = { signIn: store.get(id)?.signIn, secrets: secrets() }
    let reached = (): void => undefined
    const exchanging = new Promise<void>((resolve) => (reached = resolve))
    let release = (): void => undefined
    const held = new Promise<void>((resolve) => (release = resolve))
    // A service that has issued the tokens when the person cancels, and whose answer cannot be called back.
    oauth = make({
      fetch: async (input, init) => {
        if (!String(input).endsWith('/token')) return fetch(input, init)
        const answer = await fetch(input, { ...init, signal: null })
        reached()
        await held
        return answer
      },
    })
    const done = oauth.signIn(id, { via: 'browser' })
    const cancelled = expect(done).rejects.toThrow('Acme: The sign-in was cancelled.')
    const shown = page(2).then(approve).then(comeBack)
    await exchanging
    await oauth.cancel(id)
    release()
    await cancelled
    expect((await shown).html).toContain('This sign-in was ended in worfy')
    // The answer is read after its release: give it the time to do harm.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect({ signIn: store.get(id)?.signIn, secrets: secrets() }).toEqual(before)
    expect(fronts).toBe(1)
  })

  it('«Use a worfy window» closes the listener, then opens the window on the Integration`s own cookies', async () => {
    const id = add()
    const browser = oauth.signIn(id, { via: 'browser' })
    const replaced = expect(browser).rejects.toThrow('another way to sign in was chosen')
    const late = await approve(await page())
    const window = oauth.signIn(id, { via: 'window' })
    await replaced
    expect(listeners[0]!.listening()).toBe(false)
    await vi.waitFor(() => expect(windows).toHaveLength(1))
    expect(windows[0]!.request.partition).toBe(`persist:integration-${id}`)
    expect(oauth.signingIn(id)).toBe('window')
    await expect(fetch(late)).rejects.toThrow()
    const back = new URL(await approve(String(windows[0]!.request.authorizationUrl)))
    expect(back.port).toBe('')
    windows[0]!.settle({ code: back.searchParams.get('code')! })
    await expect(window).resolves.toMatchObject({ account: null })
    expect(windows[0]!.closed).toBe(true)
    // A window is worfy's own: nothing to bring to the front.
    expect(fronts).toBe(0)
  })

  it('the window is closed by a sign-in in the browser, and by Cancel', async () => {
    const id = add()
    const first = expect(oauth.signIn(id, { via: 'window' })).rejects.toThrow('another way to sign in was chosen')
    await vi.waitFor(() => expect(windows).toHaveLength(1))
    const second = expect(oauth.signIn(id, { via: 'browser' })).rejects.toThrow('another way to sign in was chosen')
    await page()
    expect(windows[0]!.closed).toBe(true)
    await first
    const third = expect(oauth.signIn(id, { via: 'window' })).rejects.toThrow('The sign-in was cancelled.')
    await vi.waitFor(() => expect(windows).toHaveLength(2))
    await second
    await oauth.cancel(id)
    await third
    expect(windows[1]!.closed).toBe(true)
  })

  it('Sign out ends it: a sign-in finished later does not sign the Integration in again', async () => {
    const id = add()
    const ended = expect(oauth.signIn(id, { via: 'browser' })).rejects.toThrow('The sign-in was cancelled.')
    const late = await approve(await page())
    await oauth.signOut(id)
    await ended
    await expect(fetch(late)).rejects.toThrow()
    expect(secrets()).toEqual({})
  })

  it('of one Integration does not touch the sign-in of another', async () => {
    const [a, b] = [add('A'), add('B')]
    const first = expect(oauth.signIn(a, { via: 'browser' })).rejects.toThrow('A: The sign-in was cancelled.')
    await page()
    const second = oauth.signIn(b, { via: 'browser' })
    const url = await page(2)
    await oauth.cancel(a)
    await first
    await comeBack(await approve(url))
    await expect(second).resolves.toMatchObject({ account: null })
    expect(store.get(a)?.signIn).toBeNull()
  })
})

describe('asked again while it goes on', () => {
  it('the same way joins it: the same page once more, one sign-in, one answer to both', async () => {
    const id = add()
    const first = oauth.signIn(id, { via: 'browser' })
    const url = await page()
    const second = oauth.signIn(id, { via: 'browser' })
    expect(await page(2)).toBe(url)
    const followed = oauth.follow(id)
    expect(stub.registrations).toHaveLength(1)
    expect(listeners).toHaveLength(1)
    await comeBack(await approve(url))
    expect(await second).toEqual(await first)
    expect(await followed).toEqual(await first)
    expect(opened).toHaveLength(2)
    // After its end follow still answers how it ended, and opens nothing.
    expect(await oauth.follow(id)).toEqual(await first)
    expect(opened).toHaveLength(2)
  })

  it('follow opens none: with no sign-in it says so', async () => {
    const id = add()
    await expect(oauth.follow(id)).rejects.toThrow('Acme: no sign-in is open.')
    expect(opened).toEqual([])
    expect(oauth.signingIn(id)).toBeNull()
  })

  it('«Open again» opens the page of the sign-in that goes on, and only then', async () => {
    const id = add()
    expect(await oauth.openAgain(id)).toBe(false)
    const done = expect(oauth.signIn(id, { via: 'browser' })).rejects.toThrow('cancelled')
    const url = await page()
    await vi.waitFor(async () => expect(await oauth.openAgain(id)).toBe(true))
    expect(opened).toEqual([url, url])
    await oauth.cancel(id)
    await done
    expect(await oauth.openAgain(id)).toBe(false)
    expect(opened).toHaveLength(2)
  })
})

describe('the address the browser comes back to', () => {
  it('is registered with its port, and the next sign-in listens there again: a service that compares letter by letter takes both', async () => {
    await startStub({ loopback: 'exact' })
    const id = add()
    await signInWhole(id)
    await signInWhole(id)
    expect(stub.registrations).toHaveLength(1)
    expect(stub.registrations[0]!.redirectUris).toEqual([`http://127.0.0.1/worfy-oauth/${id}`, listeners[0]!.redirectUrl])
    expect(listeners[1]!.redirectUrl).toBe(listeners[0]!.redirectUrl)
  })

  it('a client registered by a worfy window, and a port another program took, make it register another client', async () => {
    await startStub({ loopback: 'exact' })
    const id = add()
    const window = oauth.signIn(id, { via: 'window' })
    await vi.waitFor(() => expect(windows).toHaveLength(1))
    windows[0]!.settle({ code: new URL(await approve(String(windows[0]!.request.authorizationUrl))).searchParams.get('code')! })
    await window
    await signInWhole(id)
    expect(stub.registrations.map((each) => each.redirectUris.length)).toEqual([1, 2])
    const client = (): string => (JSON.parse(secrets()[`${id}:client`]!) as { client_id: string }).client_id
    expect(client()).toBe('client-2')

    const taken = createServer()
    await new Promise<void>((resolve) => taken.listen(Number(new URL(listeners[0]!.redirectUrl).port), '127.0.0.1', resolve))
    await signInWhole(id)
    expect(stub.registrations).toHaveLength(3)
    expect(client()).toBe('client-3')
    await new Promise((resolve) => taken.close(resolve))
  })

  it('another client not finished with leaves the kept one and its tokens as they were', async () => {
    await startStub({ loopback: 'exact' })
    const id = add()
    const window = oauth.signIn(id, { via: 'window' })
    await vi.waitFor(() => expect(windows).toHaveLength(1))
    windows[0]!.settle({ code: new URL(await approve(String(windows[0]!.request.authorizationUrl))).searchParams.get('code')! })
    await window
    const before = secrets()
    const done = expect(oauth.signIn(id, { via: 'browser' })).rejects.toThrow('cancelled')
    await page()
    await oauth.cancel(id)
    await done
    expect(stub.registrations).toHaveLength(2)
    expect(secrets()).toEqual(before)
  })

  it('a client the person typed in is used as it is: worfy registers none in its place', async () => {
    const id = add()
    store.setSecret(id, 'client', JSON.stringify({ client_id: 'typed-in' }))
    const done = expect(oauth.signIn(id, { via: 'browser' })).rejects.toThrow('cancelled')
    expect(new URL(await page()).searchParams.get('client_id')).toBe('typed-in')
    await oauth.cancel(id)
    await done
    expect(stub.registrations).toEqual([])
  })

  it('a service that refuses it gives the reason and names the other way, which still works', async () => {
    await startStub({ loopback: 'refused' })
    const id = add()
    await expect(oauth.signIn(id, { via: 'browser' })).rejects.toThrow(`Acme: ${ADDRESS_REFUSED}`)
    expect(opened).toEqual([])
    expect(listeners[0]!.listening()).toBe(false)
    const window = oauth.signIn(id, { via: 'window' })
    await vi.waitFor(() => expect(windows).toHaveLength(1))
    windows[0]!.settle({ code: new URL(await approve(String(windows[0]!.request.authorizationUrl))).searchParams.get('code')! })
    await expect(window).resolves.toMatchObject({ account: null })
  })
})

// The redirect of an OAuth sign-in (worfy-integrations ticket 05): the window catches
// http://127.0.0.1/worfy-oauth/<id> with its own request hook, the system browser's sign-in comes back to a loopback
// listener on a random port (RFC 8252). Each takes only the redirect of its own Integration and its own `state`; the
// window lets no worfy redirect reach 127.0.0.1; the listener closes after its answer and after 10 minutes, and the page
// it shows says how the sign-in ended without its code, its state or a text of the service (worfy-polish ticket 364).
import { createHash } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { connect } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isSignInRedirect, listenLoopback, redirectOutcome, SIGN_IN_TIMEOUT_MS, windowOpener, type WindowElectron } from '../../src/main/integrations/auth/oauth'

const ID = 'a1b2c3d4e5f60718'
const OTHER = 'ffeeddccbbaa0099'
const STATE = 'state-of-this-sign-in'

afterEach(() => {
  vi.useRealTimers()
})

describe('redirectOutcome', () => {
  it('takes the code of its own Integration and state', () => {
    expect(redirectOutcome(`http://127.0.0.1/worfy-oauth/${ID}?code=c-1&state=${STATE}`, ID, STATE)).toEqual({ code: 'c-1' })
    expect(redirectOutcome(`http://127.0.0.1:5123/worfy-oauth/${ID}?state=${STATE}&code=c-2`, ID, STATE, 5123)).toEqual({ code: 'c-2' })
  })

  it('brings the service’s refusal', () => {
    expect(redirectOutcome(`http://127.0.0.1/worfy-oauth/${ID}?error=access_denied&state=${STATE}`, ID, STATE)).toEqual({ error: 'access_denied' })
    expect(redirectOutcome(`http://127.0.0.1/worfy-oauth/${ID}?error=x&error_description=Not+allowed&state=${STATE}`, ID, STATE)).toEqual({ error: 'Not allowed' })
  })

  it.each([
    ['another Integration', `http://127.0.0.1/worfy-oauth/${OTHER}?code=c&state=${STATE}`],
    ['another state', `http://127.0.0.1/worfy-oauth/${ID}?code=c&state=other`],
    ['no state', `http://127.0.0.1/worfy-oauth/${ID}?code=c`],
    ['a path past the id', `http://127.0.0.1/worfy-oauth/${ID}/x?code=c&state=${STATE}`],
    ['an id with more after it', `http://127.0.0.1/worfy-oauth/${ID}x?code=c&state=${STATE}`],
    ['localhost', `http://localhost/worfy-oauth/${ID}?code=c&state=${STATE}`],
    ['https', `https://127.0.0.1/worfy-oauth/${ID}?code=c&state=${STATE}`],
    ['a port the window has not', `http://127.0.0.1:8080/worfy-oauth/${ID}?code=c&state=${STATE}`],
    ['not a URL', 'nothing'],
  ])('is not its sign-in’s: %s', (_case, url) => {
    expect(redirectOutcome(url, ID, STATE)).toBeNull()
  })

  it('on the listener, only its own port', () => {
    expect(redirectOutcome(`http://127.0.0.1:5124/worfy-oauth/${ID}?code=c&state=${STATE}`, ID, STATE, 5123)).toBeNull()
    expect(redirectOutcome(`http://127.0.0.1/worfy-oauth/${ID}?code=c&state=${STATE}`, ID, STATE, 5123)).toBeNull()
  })

  it('tells every worfy redirect from a page of the service', () => {
    expect(isSignInRedirect(`http://127.0.0.1/worfy-oauth/${OTHER}?code=c`)).toBe(true)
    expect(isSignInRedirect('http://127.0.0.1:9/worfy-oauth/x')).toBe(true)
    expect(isSignInRedirect('https://auth.example.test/authorize?redirect_uri=http://127.0.0.1/worfy-oauth/x')).toBe(false)
    expect(isSignInRedirect('http://127.0.0.1/other')).toBe(false)
  })
})

/** The events Electron's BrowserWindow listens to itself (lib/browser/api/browser-window.ts of Electron 44). */
const VISIBILITY_EVENTS = ['show', 'hide', 'minimize', 'maximize', 'restore'] as const

/**
 * A stand-in of Electron with one window: the test plays its page's requests through the partition's hook. As in
 * Electron, the window's own listener of VISIBILITY_EVENTS calls a method of the window and throws once it is
 * destroyed; destroy() ends with a late `hide`, as macOS may send it.
 */
function fakeElectron() {
  let hook: ((details: { url: string }, callback: (response: { cancel?: boolean }) => void) => void) | null = null
  const window = new EventEmitter()
  const state = { destroyed: false, destroyCalls: 0, loaded: [] as string[], partitions: [] as string[] }
  const visibilityChanged = (): void => {
    if (state.destroyed) throw new TypeError('Object has been destroyed')
  }
  for (const event of VISIBILITY_EVENTS) window.on(event, visibilityChanged)
  // As the person does it: Electron destroys the window, then tells `closed`.
  const close = (): void => {
    state.destroyed = true
    window.emit('closed')
  }
  const electron: WindowElectron = {
    session: {
      fromPartition: (partition) => {
        state.partitions.push(partition)
        return { webRequest: { onBeforeRequest: (listener) => void (hook = listener) } }
      },
    },
    BrowserWindow: class {
      readonly webContents = {}
      async loadURL(url: string): Promise<void> {
        state.loaded.push(url)
      }
      on(event: 'closed', listener: () => void): void {
        window.on(event, listener)
      }
      removeAllListeners(event: string): void {
        window.removeAllListeners(event)
      }
      isDestroyed(): boolean {
        return state.destroyed
      }
      destroy(): void {
        state.destroyCalls += 1
        close()
        window.emit('hide')
      }
    },
  }
  /** A request of the page: whether the hook cancelled it; null when no hook is on. */
  const request = (url: string): boolean | null => {
    if (hook === null) return null
    let cancelled = false
    hook({ url }, (response) => (cancelled = response.cancel === true))
    return cancelled
  }
  return { electron, state, window, request, close, hooked: () => hook !== null }
}

const open = (fake: ReturnType<typeof fakeElectron>, timeoutMs = SIGN_IN_TIMEOUT_MS) =>
  windowOpener(fake.electron)({ authorizationUrl: new URL('https://auth.example.test/authorize?x=1'), id: ID, state: STATE, partition: `persist:integration-${ID}`, title: 'Sign in', timeoutMs })

describe('the sign-in window', () => {
  it('opens the page on the Integration’s partition and ends with the code of its own redirect only', async () => {
    const fake = fakeElectron()
    const wait = open(fake)
    expect(fake.state.partitions).toEqual([`persist:integration-${ID}`])
    expect(fake.state.loaded).toEqual(['https://auth.example.test/authorize?x=1'])
    // The service's own pages load.
    expect(fake.request('https://auth.example.test/login')).toBe(false)
    // Another Integration's redirect, and this one's with another state: cancelled, the wait goes on.
    expect(fake.request(`http://127.0.0.1/worfy-oauth/${OTHER}?code=c&state=${STATE}`)).toBe(true)
    expect(fake.request(`http://127.0.0.1/worfy-oauth/${ID}?code=c&state=forged`)).toBe(true)
    expect(fake.hooked()).toBe(true)
    // Its own: cancelled too — nothing reaches 127.0.0.1 — and the wait ends with its code.
    expect(fake.request(`http://127.0.0.1/worfy-oauth/${ID}?code=the-code&state=${STATE}`)).toBe(true)
    await expect(wait.outcome).resolves.toEqual({ code: 'the-code' })
    expect(fake.hooked()).toBe(false)
    wait.close()
    expect(fake.state.destroyed).toBe(true)
  })

  it('closed by the person ends the wait with an error', async () => {
    const fake = fakeElectron()
    const wait = open(fake)
    fake.close()
    await expect(wait.outcome).rejects.toThrow(/closed before the sign-in finished/u)
    expect(fake.hooked()).toBe(false)
    // Electron destroyed it: close() leaves it as it is, with Electron's listeners.
    wait.close()
    expect(fake.state.destroyCalls).toBe(0)
    for (const event of VISIBILITY_EVENTS) expect(fake.window.listenerCount(event)).toBe(1)
  })

  it.each(VISIBILITY_EVENTS)('closed by worfy is destroyed once, and a late `%s` of the destroyed window throws nothing', (event) => {
    const fake = fakeElectron()
    const wait = open(fake)
    // While the sign-in goes on, Electron keeps its listener.
    expect(fake.window.listenerCount(event)).toBe(1)
    wait.close()
    expect(fake.state.destroyCalls).toBe(1)
    expect(() => fake.window.emit(event)).not.toThrow()
    // A second close finds no window.
    wait.close()
    expect(fake.state.destroyCalls).toBe(1)
  })

  it('cancelled before any redirect ends the wait with an error and leaves neither the window, nor the hook, nor the timer', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const fake = fakeElectron()
    const wait = open(fake)
    expect(vi.getTimerCount()).toBe(1)
    wait.close()
    await expect(wait.outcome).rejects.toThrow(/^The sign-in was ended\.$/u)
    expect(fake.state.destroyed).toBe(true)
    expect(fake.hooked()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ends after 10 minutes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const fake = fakeElectron()
    const wait = open(fake)
    vi.advanceTimersByTime(SIGN_IN_TIMEOUT_MS - 1)
    expect(fake.hooked()).toBe(true)
    vi.advanceTimersByTime(1)
    await expect(wait.outcome).rejects.toThrow(/did not finish in 10 minutes/u)
    expect(fake.hooked()).toBe(false)
    expect(SIGN_IN_TIMEOUT_MS).toBe(10 * 60 * 1000)
  })
})

describe('the loopback listener', () => {
  it('listens on 127.0.0.1 on a random port, answers 404 to anything but its redirect, and closes after its answer', async () => {
    const wait = await listenLoopback({ id: ID, state: STATE, timeoutMs: SIGN_IN_TIMEOUT_MS })
    const port = Number(new URL(wait.redirectUrl).port)
    expect(wait.redirectUrl).toBe(`http://127.0.0.1:${port}/worfy-oauth/${ID}`)
    expect(port).toBeGreaterThan(0)
    for (const path of [`/worfy-oauth/${OTHER}?code=c&state=${STATE}`, `/worfy-oauth/${ID}?code=c&state=forged`, '/']) {
      expect((await fetch(`http://127.0.0.1:${port}${path}`)).status).toBe(404)
      expect(wait.listening()).toBe(true)
    }
    const page = fetch(`${wait.redirectUrl}?code=the-code&state=${STATE}`)
    await expect(wait.outcome).resolves.toEqual({ code: 'the-code' })
    expect(wait.listening()).toBe(false)
    // The page waits for how the sign-in ended: the code alone is not a sign-in.
    wait.close('signed-in')
    const answer = await page
    expect(answer.status).toBe(200)
    expect(await answer.text()).toMatch(/Signed in/u)
    await expect(fetch(`${wait.redirectUrl}?code=again&state=${STATE}`)).rejects.toThrow()
  })

  it.each([
    ['signed-in', 200, 'You can close this tab and go back to worfy'],
    ['failed', 400, 'The service did not complete the sign-in'],
    ['ended', 400, 'This sign-in was ended in worfy'],
  ] as const)('its page of a sign-in that ended «%s» carries neither the code nor the state, and nothing may load on it', async (end, status, text) => {
    const wait = await listenLoopback({ id: ID, state: STATE, timeoutMs: SIGN_IN_TIMEOUT_MS })
    const page = fetch(`${wait.redirectUrl}?code=the-code&state=${STATE}`)
    await wait.outcome
    wait.close(end)
    const answer = await page
    expect(answer.status).toBe(status)
    expect(answer.headers.get('cache-control')).toBe('no-store')
    expect(answer.headers.get('content-security-policy')).toMatch(/^default-src 'none'/u)
    expect(answer.headers.get('referrer-policy')).toBe('no-referrer')
    const html = await answer.text()
    expect(html).toContain(text)
    expect(html).not.toContain('the-code')
    expect(html).not.toContain(STATE)
    // The code and the state leave the address bar; the policy lets exactly this script run.
    const script = /<script>(.*?)<\/script>/u.exec(html)![1]!
    expect(script).toContain('history.replaceState')
    expect(answer.headers.get('content-security-policy')).toContain(`'sha256-${createHash('sha256').update(script).digest('base64')}'`)
  })

  it.each([
    ['access_denied', 'cancelled or refused on the page of the service'],
    ['server_error', 'The service refused the sign-in'],
  ])('a refusal (%s) gets its page at once, in worfy`s words and without the service`s', async (error, text) => {
    const wait = await listenLoopback({ id: ID, state: STATE, timeoutMs: SIGN_IN_TIMEOUT_MS })
    const answer = await fetch(`${wait.redirectUrl}?error=${error}&error_description=${encodeURIComponent('<b>person@example.test</b>')}&state=${STATE}`)
    expect(answer.status).toBe(400)
    const html = await answer.text()
    expect(html).toContain(text)
    expect(html).not.toContain('person@example.test')
    await expect(wait.outcome).resolves.toEqual({ error: '<b>person@example.test</b>' })
    expect(wait.listening()).toBe(false)
  })

  it('a POST and a second answer change nothing', async () => {
    const wait = await listenLoopback({ id: ID, state: STATE, timeoutMs: SIGN_IN_TIMEOUT_MS })
    const { port } = new URL(wait.redirectUrl)
    expect((await fetch(`${wait.redirectUrl}?code=posted&state=${STATE}`, { method: 'POST' })).status).toBe(404)
    expect(wait.listening()).toBe(true)
    // A connection opened before the first answer still reaches the listener after it.
    const second = connect(Number(port), '127.0.0.1')
    await once(second, 'connect')
    const page = fetch(`${wait.redirectUrl}?code=the-code&state=${STATE}`)
    await wait.outcome
    const answered = once(second, 'data')
    second.write(`GET /worfy-oauth/${ID}?code=second&state=${STATE} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n`)
    expect(String((await answered)[0])).toMatch(/^HTTP\/1\.1 404/u)
    second.destroy()
    await expect(wait.outcome).resolves.toEqual({ code: 'the-code' })
    wait.close('signed-in')
    expect((await page).status).toBe(200)
  })

  it('listens on the port asked for, and on another one when that is taken', async () => {
    const first = await listenLoopback({ id: ID, state: STATE, timeoutMs: SIGN_IN_TIMEOUT_MS })
    const port = Number(new URL(first.redirectUrl).port)
    const other = await listenLoopback({ id: ID, state: STATE, timeoutMs: SIGN_IN_TIMEOUT_MS, port })
    expect(new URL(other.redirectUrl).port).not.toBe(String(port))
    other.close()
    first.close()
    await expect(fetch(first.redirectUrl)).rejects.toThrow()
    const again = await listenLoopback({ id: ID, state: STATE, timeoutMs: SIGN_IN_TIMEOUT_MS, port })
    expect(again.redirectUrl).toBe(first.redirectUrl)
    again.close()
  })

  it('closes after 10 minutes without a redirect', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const wait = await listenLoopback({ id: ID, state: STATE, timeoutMs: SIGN_IN_TIMEOUT_MS })
    vi.advanceTimersByTime(SIGN_IN_TIMEOUT_MS - 1)
    expect(wait.listening()).toBe(true)
    vi.advanceTimersByTime(1)
    await expect(wait.outcome).rejects.toThrow(/did not finish in 10 minutes/u)
    expect(wait.listening()).toBe(false)
    vi.useRealTimers()
    await expect(fetch(`${wait.redirectUrl}?code=late&state=${STATE}`)).rejects.toThrow()
  })
})

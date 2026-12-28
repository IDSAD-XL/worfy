// The sign-in of a Browser profile in Health check, when the person works on the Browser's page and no Session calls
// (worfy-polish ticket 548): a <webview> guest made under installWebPolicy (src/main/window.ts), handed to main over
// `browser.page.live` (src/main/ipc/browser.ts), and the events Electron sends for its documents, over a mocked
// `electron`. The row is the app's own (appBrowserSignIns), as a Session's call left it.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { healthReports } from '../../src/main/first-run/health-reports'
import browserHandlers from '../../src/main/ipc/browser'
import { appBrowserSignIns } from '../../src/main/mcp/browser-server'
import { installWebPolicy } from '../../src/main/window'
import type { BrowserProfile } from '../../src/shared/browser/profiles'
import { browserPageLive } from '../../src/shared/ipc/browser'

type Listener = (...args: unknown[]) => void

const SITE = 'http://127.0.0.1:4100'
const LOGIN = `${SITE}/login`
const USER: BrowserProfile = { id: 'user-cccccc', name: 'user', origins: [SITE], autopilot: false, signIn: LOGIN }
const NODE = { id: 'browser-1', kind: 'browser', data: { profile: USER.id } }

const fake = vi.hoisted(() => ({
  created: [] as Listener[],
  sessions: new Map<string, object>(),
  guests: new Map<number, unknown>(),
  profiles: [] as unknown[],
  projects: new Set<string>(),
}))

vi.mock('electron', () => {
  const fromPartition = (partition: string): object => {
    const known = fake.sessions.get(partition) ?? { setPermissionRequestHandler: () => undefined, setPermissionCheckHandler: () => undefined }
    fake.sessions.set(partition, known)
    return known
  }
  return {
    app: { isPackaged: false, getAppPath: () => '/nowhere', on: (event: string, listener: Listener) => event === 'web-contents-created' && fake.created.push(listener) },
    BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
    nativeTheme: {},
    screen: {},
    session: { defaultSession: { setPermissionRequestHandler: () => undefined }, fromPartition },
    webContents: { fromId: (id: number) => fake.guests.get(id) },
  }
})
vi.mock('../../src/main/layout/store', () => ({ layoutStore: () => ({ get: () => ({ layout: { nodes: [NODE] } }) }) }))
vi.mock('../../src/main/projects/store', () => ({ projectStore: () => ({ find: (id: string) => (fake.projects.has(id) ? { id } : undefined) }) }))
vi.mock('../../src/main/browser/profiles', () => ({ browserProfileStore: () => ({ list: () => fake.profiles }) }))
vi.mock('../../src/main/browser/live', () => ({ liveBrowsers: () => ({ register: () => ({}) }) }))

/** The window that draws the Browser. */
const host = { id: 7 }
let made = 0

/** A page of the Browser under the profile USER of `projectId`, sending the events Electron sends (src/main/clients.ts). */
class Page {
  readonly id = (made += 1)
  readonly hostWebContents = host
  readonly session: object
  private url = ''
  private loading = false
  private readonly listeners = new Map<string, Listener[]>()

  constructor(private readonly projectId: string) {
    const partition = `persist:worfy-browser-${projectId.slice(-8)}-${USER.id}`
    this.session = fake.sessions.get(partition) ?? { setPermissionRequestHandler: () => undefined, setPermissionCheckHandler: () => undefined }
    fake.sessions.set(partition, this.session)
    fake.guests.set(this.id, this)
    for (const listener of fake.created) listener({}, this)
  }

  getType = () => 'webview'
  isDestroyed = () => false
  getURL = () => this.url
  isLoadingMainFrame = () => this.loading
  setWindowOpenHandler = () => undefined
  on = (event: string, listener: Listener) => void this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
  private send = (event: string, ...args: unknown[]) => this.listeners.get(event)?.forEach((listener) => listener({}, ...args))

  /** A new document that loads whole; `then`: the page sends itself on to that address before it has loaded. */
  async load(url: string, status = 200, then?: string): Promise<void> {
    this.loading = true
    this.url = url
    this.send('did-navigate', url, status, '')
    // The window hands the page to main at each `dom-ready` (BrowserLayer.tsx).
    await this.announce()
    if (then !== undefined) this.moveInside(then)
    this.loading = false
    this.send('did-stop-loading')
  }

  /** The address changes inside the document, as an app does by itself. */
  moveInside(url: string): void {
    this.url = url
    this.send('did-navigate-in-page', url, true)
  }

  /** The site does not answer: Chromium's error page is on `url`, and no document came. */
  fail(url: string): void {
    this.loading = true
    this.url = url
    this.send('did-fail-provisional-load', -102, 'ERR_CONNECTION_REFUSED', url, true)
    this.loading = false
    this.send('did-stop-loading')
  }

  async announce(): Promise<void> {
    const handler = browserHandlers.find((each) => each.channel === browserPageLive)!
    expect(await handler.handle({ projectId: this.projectId, nodeId: NODE.id, webContentsId: this.id } as never, { event: { sender: host } as never })).toEqual({ live: true })
  }
}

let project: string

const rows = (): (string | undefined)[] => (healthReports().current()?.checks ?? []).filter((check) => check.id === 'browser-profile' && check.status === 'fail' && check.project?.id === project).map((check) => check.detail)

beforeEach(() => {
  fake.created.length = 0
  installWebPolicy(() => false)
  // The rows are kept by Project for as long as the module lives.
  made += 1
  project = `demo-${made.toString(16).padStart(8, '0')}`
  fake.projects = new Set([project])
  fake.profiles = [USER]
  appBrowserSignIns(project, () => 'demo').expired(USER, NODE.id, 'expired')
  expect(rows()).toHaveLength(1)
})

describe('a page the person opened, under a profile whose sign-in expired', () => {
  it('stays in the row on the sign-in page, and leaves it with the page after the sign-in', async () => {
    const page = new Page(project)
    await page.load(LOGIN)
    expect(rows()).toHaveLength(1)
    await page.load(`${SITE}/account`)
    expect(rows()).toEqual([])
  })

  it('leaves the row when the app signs in without a new document', async () => {
    const page = new Page(project)
    await page.load(LOGIN)
    page.moveInside(`${SITE}/account`)
    expect(rows()).toEqual([])
  })

  it('leaves the row when the page had loaded before the window handed it to main', async () => {
    const page = new Page(project)
    await page.load(`${SITE}/account`)
    appBrowserSignIns(project, () => 'demo').expired(USER, NODE.id, 'expired')
    await page.announce()
    expect(rows()).toEqual([])
  })

  it('stays in the row for a page that answers 401, sends itself to the sign-in page, does not load, or is of another site', async () => {
    const page = new Page(project)
    await page.load(`${SITE}/account`, 401)
    expect(rows(), '401').toHaveLength(1)
    await page.load(`${SITE}/account`, 200, LOGIN)
    expect(rows(), 'sent on to the sign-in page').toHaveLength(1)
    page.fail(`${SITE}/account`)
    expect(rows(), 'no answer of the site').toHaveLength(1)
    await page.load('http://127.0.0.1:4200/authorize')
    expect(rows(), 'a single sign-on service').toHaveLength(1)
  })

  it('goes by the profile as it is now, and a Project removed meanwhile changes nothing', async () => {
    const page = new Page(project)
    await page.load(LOGIN)
    fake.profiles = [{ ...USER, signIn: `${SITE}/enter` }]
    fake.projects.clear()
    page.moveInside(`${SITE}/login?again`)
    expect(rows()).toHaveLength(1)
    fake.projects.add(project)
    page.moveInside(`${SITE}/enter`)
    expect(rows()).toHaveLength(1)
    page.moveInside(LOGIN)
    expect(rows()).toEqual([])
  })
})

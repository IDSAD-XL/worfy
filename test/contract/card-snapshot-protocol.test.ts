// The snapshot page of a Card as the worfy-card handler of the snapshot session serves it (worfy-results ticket 07;
// ADR-0121, the rights of the snapshot page; src/main/cards/protocol.ts): the Card's own files with the snapshot CSP — no
// network, a sandbox without downloads, popups or modals — and its Card API answered by the page itself. The runtime
// runs here in a context of its own (node:vm), as the page would run it: data.get and workflow.get answer, data.set
// answers success, ask answers «canceled»; nothing reaches the window, and nothing is written.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CARD_CSP, createSnapshotCardHandler, SNAPSHOT_CARD_CSP, snapshotCardRuntime, type SnapshotCardPage } from '../../src/main/cards/protocol'
import { removeTestTree } from '../remove'

const LABEL = '0000000a'
let scratch: string
let cardsDir: string
let page: SnapshotCardPage | null

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-card-snapshot-')))
  cardsDir = join(scratch, 'cards')
  mkdirSync(join(cardsDir, 'c1'), { recursive: true })
  mkdirSync(join(cardsDir, 'c2'), { recursive: true })
  writeFileSync(join(cardsDir, 'c1', 'index.html'), '<!doctype html><html><head><title>One</title></head><body>one</body></html>')
  writeFileSync(join(cardsDir, 'c1', 'app.js'), 'console.log(1)')
  writeFileSync(join(cardsDir, 'c2', 'index.html'), '<title>Two</title>')
  page = { cardId: 'c1', projectLabel: LABEL, cardsDir, runtime: snapshotCardRuntime({ n: 1 }, { epics: [], tickets: [] }) }
})

afterEach(() => removeTestTree(scratch))

const handler = () => createSnapshotCardHandler(() => page)
const get = (url: string, method = 'GET') => handler()({ url, method })

/** The directives of a CSP, by name. */
function directives(csp: string): Map<string, string> {
  return new Map(csp.split(';').map((part) => part.trim().split(/\s+/u)).map(([name = '', ...values]) => [name, values.join(' ')]))
}

interface SnapshotApi {
  data: { get(): Promise<unknown>; set(value: unknown): Promise<unknown> }
  ask(text: string): Promise<unknown>
  workflow: { get(): Promise<unknown>; subscribe(listener: (snapshot: unknown) => void): () => void }
}

/** Runs the runtime as the page would, in a context of its own; answers its window.worfy. */
function runRuntime(runtime: string): SnapshotApi {
  const window: Record<string, unknown> = {}
  runInNewContext(runtime, { window, JSON, Promise, Object })
  return window.worfy as SnapshotApi
}

describe('the snapshot CSP: less than on the Canvas', () => {
  it('no network: connect none, images and fonts only its own and data:, no https anywhere', () => {
    const csp = directives(SNAPSHOT_CARD_CSP)
    expect(csp.get('connect-src')).toBe("'none'")
    expect(csp.get('img-src')).toBe("'self' data:")
    expect(csp.get('font-src')).toBe("'self' data:")
    expect(SNAPSHOT_CARD_CSP).not.toContain('https')
    // The Canvas lets a Card reach https: the snapshot is the one with less.
    expect(CARD_CSP).toContain('connect-src https:')
  })

  it('a sandbox with scripts and the Card’s own origin, but no downloads, popups, modals or forms', () => {
    const sandbox = directives(SNAPSHOT_CARD_CSP).get('sandbox')!.split(' ')
    expect(sandbox.sort()).toEqual(['allow-same-origin', 'allow-scripts'])
    expect(directives(SNAPSHOT_CARD_CSP).get('form-action')).toBe("'none'")
    expect(directives(SNAPSHOT_CARD_CSP).get('frame-src')).toBe("'none'")
  })
})

describe('the snapshot handler serves the Card of the picture under way, and nothing else', () => {
  it('its HTML with the snapshot runtime first in <head>, under the snapshot CSP; its other files as they are', async () => {
    const answer = await get(`worfy-card://c1.${LABEL}/index.html`)
    expect(answer.status).toBe(200)
    expect(answer.headers.get('content-security-policy')).toBe(SNAPSHOT_CARD_CSP)
    expect(answer.headers.get('x-content-type-options')).toBe('nosniff')
    const html = await answer.text()
    expect(html.indexOf('<script data-worfy-snapshot>')).toBe(html.indexOf('<head>') + '<head>'.length)
    // Not the Card API runtime of the Canvas: that one talks to the window.
    expect(html).not.toContain('data-worfy-runtime')
    const script = await get(`worfy-card://c1.${LABEL}/app.js`)
    expect(await script.text()).toBe('console.log(1)')
    expect(script.headers.get('content-security-policy')).toBe(SNAPSHOT_CARD_CSP)
  })

  it('another Card, a Card of a Linked machine, a path out of the Card, and anything between pictures are 404', async () => {
    expect((await get(`worfy-card://c2.${LABEL}/index.html`)).status).toBe(404)
    expect((await get(`worfy-card://c1.0000000b/index.html`)).status).toBe(404)
    expect((await get(`worfy-card://c1.${LABEL}.${'a'.repeat(32)}/index.html`)).status).toBe(404)
    expect((await get(`worfy-card://c1.${LABEL}/..%2Fc2%2Findex.html`)).status).toBe(404)
    expect((await get('https://example.com/')).status).toBe(404)
    expect((await get(`worfy-card://c1.${LABEL}/index.html`, 'POST')).status).toBe(405)
    page = null
    const between = await get(`worfy-card://c1.${LABEL}/index.html`)
    expect(between.status).toBe(404)
    expect(between.headers.get('content-security-policy')).toBe(SNAPSHOT_CARD_CSP)
  })
})

describe('the Card API of the snapshot page answers by itself', () => {
  it('data.get answers the Card’s data; data.set answers success and keeps nothing', async () => {
    const api = runRuntime(snapshotCardRuntime({ n: 1, list: [1, 2] }, null))
    expect(await api.data.get()).toEqual({ n: 1, list: [1, 2] })
    expect(await api.data.set({ changedBy: 'snapshot' })).toBeUndefined()
    expect(await api.data.get()).toEqual({ n: 1, list: [1, 2] })
    // What data.get gave cannot change what it gives next.
    const got = (await api.data.get()) as { n: number }
    got.n = 99
    expect(await api.data.get()).toEqual({ n: 1, list: [1, 2] })
  })

  it('ask answers «canceled» with no dialog: there is nothing it could reach', async () => {
    const api = runRuntime(snapshotCardRuntime(null, null))
    expect(await api.ask('from a snapshot')).toEqual({ sent: false, canceled: true })
  })

  it('workflow.get and workflow.subscribe give the workflow as it was at the start of the picture', async () => {
    const workflow = { epics: [{ epic: 'e' }], tickets: [] }
    const api = runRuntime(snapshotCardRuntime(null, workflow))
    expect(await api.workflow.get()).toEqual(workflow)
    const heard = await new Promise((resolve) => api.workflow.subscribe(resolve))
    expect(heard).toEqual(workflow)
  })

  it('window.worfy cannot be replaced by the page, and data holding </script> does not end the script', async () => {
    const runtime = snapshotCardRuntime({ text: '</script><script>alert(1)</script>' }, null)
    expect(runtime).not.toMatch(/<\/script/iu)
    const window: Record<string, unknown> = {}
    runInNewContext(runtime, { window, JSON, Promise, Object })
    expect(() => runInNewContext('"use strict"; window.worfy = {}', { window })).toThrow()
    expect(await (window.worfy as SnapshotApi).data.get()).toEqual({ text: '</script><script>alert(1)</script>' })
  })

  it('serving the page writes nothing into the Card’s folder', async () => {
    const before = readdirSync(join(cardsDir, 'c1')).map((name) => `${name}:${readFileSync(join(cardsDir, 'c1', name), 'utf8')}`)
    await (await get(`worfy-card://c1.${LABEL}/index.html`)).text()
    expect(readdirSync(join(cardsDir, 'c1')).map((name) => `${name}:${readFileSync(join(cardsDir, 'c1', name), 'utf8')}`)).toEqual(before)
  })
})

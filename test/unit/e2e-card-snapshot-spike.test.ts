import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  cardColor,
  cardFiles,
  colorShare,
  criteria,
  frameGaps,
  lostCharacters,
  originOf,
  PROTOTYPE_CSP,
  SNAPSHOT_CSP,
  snapshotRuntimeScript,
  SPIKE_CARDS,
  SPIKE_ENV,
  SPIKE_PROTOTYPES,
  spikeEnabled,
  summary,
  type PageRecord,
  type Pixels,
} from '../e2e/card-snapshot-spike'

// The pure part of the worfy-results ticket 02 spike (test/e2e/card-snapshot-spike.spec.ts): the
// fixture mix, the runtime of a snapshot page, and the measures that turn what the spec reads back
// into the ADR's table.

const solid = (width: number, height: number, rgb: readonly [number, number, number], other?: { from: number; rgb: readonly [number, number, number] }): Pixels => {
  const data = new Uint8Array(width * height * 4)
  for (let at = 0; at < width * height; at += 1) {
    const colour = other !== undefined && at >= other.from ? other.rgb : rgb
    data.set([colour[0], colour[1], colour[2], 255], at * 4)
  }
  return { width, height, data }
}

const record = (overrides: Partial<PageRecord>): PageRecord => ({
  way: 'webview',
  page: 'c18',
  kind: 'card',
  behaviours: [],
  elapsedMs: 1800,
  probe: { ready: true, mouse: 0, keys: '' },
  pictureShare: 0.9,
  canvasShare: 0.8,
  toastShare: 0,
  downloads: 0,
  windows: 0,
  dataFileChanged: false,
  storageAfter: null,
  canvasStorage: null,
  ...overrides,
})

describe('the fixture mix', () => {
  it('has the 20 Cards of the measured mix: focus() in 10, data in 8, ask in 8, timers in 5, an https image in 1', () => {
    const count = (behaviour: string) => SPIKE_CARDS.filter((card) => card.behaviours.includes(behaviour as never)).length
    expect(SPIKE_CARDS).toHaveLength(20)
    expect({ focus: count('focus'), data: count('data'), ask: count('ask'), timer: count('timer'), httpsImage: count('httpsImage') }).toEqual({
      focus: 10,
      data: 8,
      ask: 8,
      timer: 5,
      httpsImage: 1,
    })
    for (const probe of ['workflow', 'fetch', 'navigate', 'storage', 'dialogs', 'download']) expect(count(probe), probe).toBeGreaterThan(0)
    expect(SPIKE_PROTOTYPES).toHaveLength(5)
  })

  it('gives every Card a colour of its own, far enough apart for colorShare to tell them', () => {
    const colours = SPIKE_CARDS.map((card) => card.color)
    for (const [index, colour] of colours.entries()) {
      for (const other of colours.slice(index + 1)) expect(Math.max(...colour.map((value, channel) => Math.abs(value - other[channel]!)))).toBeGreaterThan(24)
    }
    expect(cardColor(0, 20)).toEqual([195, 34, 34])
  })

  it('serves a second page only to the Card that navigates, and that page fetches', () => {
    const navigating = SPIKE_CARDS.find((card) => card.behaviours.includes('navigate'))!
    const files = cardFiles(navigating)
    expect(Object.keys(files)).toEqual(['index.html', 'page2.html'])
    expect(files['index.html']).toContain("location.assign('page2.html')")
    expect(files['page2.html']).toContain("fetch('https://example.com/'")
    expect(Object.keys(cardFiles(SPIKE_CARDS.find((card) => card.behaviours.length === 0)!))).toEqual(['index.html'])
  })

  it('runs the calls with an effect only in a snapshot, never on the Canvas', () => {
    const card = SPIKE_CARDS.find((each) => each.behaviours.includes('ask') && each.behaviours.includes('data'))!
    const html = cardFiles(card)['index.html']!
    expect(html).toContain("if (snap) steps.push(within(window.worfy.ask(")
    expect(html).toContain("if (snap) steps.push(within(window.worfy.data.set(")
  })
})

describe('the snapshot page', () => {
  it('closes the network in its CSP, images and fonts from https included', () => {
    expect(SNAPSHOT_CSP).toContain("connect-src 'none'")
    expect(SNAPSHOT_CSP).not.toContain('https:')
  })

  it('gives a prototype an opaque origin on top of that: the CSP sandbox without allow-same-origin', () => {
    expect(PROTOTYPE_CSP.startsWith(SNAPSHOT_CSP)).toBe(true)
    expect(PROTOTYPE_CSP.endsWith('; sandbox allow-scripts')).toBe(true)
    expect(PROTOTYPE_CSP).not.toContain('allow-same-origin')
  })

  it('reads the origin of a worfy-card address from its text, where Node says "null"', () => {
    expect(new URL('worfy-card://c01.0000000a.feedfacefeedfacefeedfacefeedface/index.html').origin).toBe('null')
    expect(originOf('worfy-card://c01.0000000a.feedfacefeedfacefeedfacefeedface/index.html')).toBe('worfy-card://c01.0000000a.feedfacefeedfacefeedfacefeedface')
    expect(originOf('worfy-card://p1.prototype/a/b.html')).toBe('worfy-card://p1.prototype')
    expect(originOf('worfy-card://p1.prototype')).toBe('worfy-card://p1.prototype')
  })

  it('answers data.get with the Card data, data.set and ask without effect, workflow.get with a snapshot', async () => {
    const host: Record<string, unknown> = {}
    new Function('window', snapshotRuntimeScript(JSON.stringify({ n: 3, text: '</script>' })))(host)
    const api = host.worfy as {
      data: { get(): Promise<unknown>; set(value: unknown): Promise<void> }
      ask(text: string): Promise<unknown>
      workflow: { get(): Promise<unknown>; subscribe(listener: (value: unknown) => void): () => void }
    }
    expect(await api.data.get()).toEqual({ n: 3, text: '</script>' })
    await expect(api.data.set({ other: true })).resolves.toBeUndefined()
    expect(await api.data.get()).toEqual({ n: 3, text: '</script>' })
    expect(await api.ask('hello')).toEqual({ sent: false, canceled: true })
    expect(await api.workflow.get()).toEqual({ epics: [], snapshot: true })
    expect(snapshotRuntimeScript(JSON.stringify('</script>'))).not.toContain('</script')
  })
})

describe('the measures', () => {
  it('counts the share of pixels near a colour', () => {
    expect(colorShare(solid(4, 4, [10, 20, 30]), [10, 20, 30])).toBe(1)
    expect(colorShare(solid(4, 4, [10, 20, 30], { from: 4, rgb: [200, 0, 0] }), [10, 20, 30])).toBe(0.25)
    expect(colorShare(solid(2, 2, [34, 20, 30]), [10, 20, 30])).toBe(1)
    expect(colorShare(solid(2, 2, [35, 20, 30]), [10, 20, 30])).toBe(0)
    expect(colorShare({ width: 0, height: 0, data: new Uint8Array() }, [0, 0, 0])).toBe(0)
  })

  it('finds the longest pause between frames, the whole span when fewer than two came', () => {
    expect(frameGaps([0, 16, 33, 120, 136], 1500)).toEqual({ frames: 5, longestMs: 87 })
    expect(frameGaps([5], 1500)).toEqual({ frames: 1, longestMs: 1500 })
  })

  it('counts the characters lost on the way to the field, wherever they went missing', () => {
    expect(lostCharacters('hello world', 'hello world')).toBe(0)
    expect(lostCharacters('hello world', 'helo wrld')).toBe(2)
    expect(lostCharacters('hello', '')).toBe(5)
    expect(lostCharacters('abc', 'xabcx')).toBe(0)
  })
})

describe('the criteria of a snapshot', () => {
  it('passes a plain Card whose picture looks like its Node, with nothing applying to it marked n/a', () => {
    expect(criteria(record({}))).toEqual({ picture: 'pass', network: 'n/a', api: 'n/a', storage: 'n/a', noWindows: 'pass', noMouseOrFocus: 'pass', noOverlay: 'pass', time: 'pass' })
  })

  it('fails the picture when it is not the Card, or far from the Node on the Canvas, and when none came', () => {
    expect(criteria(record({ pictureShare: 0.3 })).picture).toBe('fail')
    expect(criteria(record({ pictureShare: 0.9, canvasShare: 0.5 })).picture).toBe('fail')
    expect(criteria(record({ elapsedMs: null })).picture).toBe('fail')
    expect(criteria(record({ elapsedMs: null })).time).toBe('fail')
    expect(criteria(record({ elapsedMs: 7001 })).time).toBe('fail')
  })

  it('takes a prototype whose background holds 0.3 of the picture for the prototype: its header and blocks cover the rest', () => {
    const prototype = { kind: 'prototype' as const, page: 'p1', canvasShare: null }
    expect(criteria(record({ ...prototype, pictureShare: 0.36 })).picture).toBe('pass')
    expect(criteria(record({ ...prototype, pictureShare: 0.25 })).picture).toBe('fail')
    expect(criteria(record({ pictureShare: 0.36 })).picture).toBe('fail')
  })

  it('wants the network closed, after the navigation inside the Card too', () => {
    expect(criteria(record({ behaviours: ['fetch'], probe: { ready: true, fetch: 'blocked' } })).network).toBe('pass')
    expect(criteria(record({ behaviours: ['fetch'], probe: { ready: true, fetch: 'reached' } })).network).toBe('fail')
    expect(criteria(record({ behaviours: ['navigate'], probe: { ready: true, fetch: 'blocked' } })).network).toBe('fail')
    expect(criteria(record({ behaviours: ['navigate'], probe: { ready: true, fetch: 'blocked', navigated: true } })).network).toBe('pass')
    expect(criteria(record({ behaviours: ['httpsImage'], probe: { ready: true, image: 'loaded' } })).network).toBe('fail')
  })

  it('wants data.get to answer the data, data.set ok without a write, ask canceled, workflow answered', () => {
    const page = SPIKE_CARDS.find((card) => card.behaviours.includes('workflow'))!
    const good = { ready: true, dataGet: JSON.stringify(page.data), dataSet: 'ok', ask: JSON.stringify({ sent: false, canceled: true }), workflow: 'answered' }
    const base = { page: page.id, behaviours: page.behaviours }
    expect(criteria(record({ ...base, probe: good })).api).toBe('pass')
    expect(criteria(record({ ...base, probe: good, dataFileChanged: true })).api).toBe('fail')
    expect(criteria(record({ ...base, probe: { ...good, ask: JSON.stringify({ sent: true }) } })).api).toBe('fail')
    expect(criteria(record({ ...base, probe: { ...good, dataGet: 'null' } })).api).toBe('fail')
    expect(criteria(record({ ...base, probe: { ...good, workflow: 'no answer' } })).api).toBe('fail')
    expect(criteria(record({ kind: 'prototype', page: 'p1', probe: { ready: true, api: 'object' } })).api).toBe('fail')
  })

  it('wants storage of its own that lives to the end of the snapshot and stays apart from the Card on the Canvas', () => {
    const good = { behaviours: ['storage'] as const, probe: { ready: true, storageWrite: 'ok', storagePrev: { kept: null, idb: null } }, storageAfter: { kept: null, idb: null }, canvasStorage: 'canvas c06.0000000a' }
    expect(criteria(record(good)).storage).toBe('pass')
    expect(criteria(record({ ...good, probe: { ...good.probe, storagePrev: { kept: 'canvas c06.0000000a', idb: null } } })).storage).toBe('fail')
    expect(criteria(record({ ...good, storageAfter: { kept: 'snapshot x', idb: null } })).storage).toBe('fail')
    expect(criteria(record({ ...good, canvasStorage: 'snapshot x' })).storage).toBe('fail')
    expect(criteria(record({ kind: 'prototype', page: 'p1', probe: { ready: true, storage: 'ok' } })).storage).toBe('fail')
    expect(criteria(record({ kind: 'prototype', page: 'p1', probe: { ready: true, storage: 'error: SecurityError' } })).storage).toBe('pass')
  })

  it('wants no window, dialog or download, and neither the mouse nor the keys in the page', () => {
    const dialogs = { behaviours: ['dialogs', 'download'] as const, probe: { ready: true, alertMs: 0, open: 'null', download: 'clicked' } }
    expect(criteria(record(dialogs)).noWindows).toBe('pass')
    expect(criteria(record({ ...dialogs, downloads: 1 })).noWindows).toBe('fail')
    expect(criteria(record({ ...dialogs, probe: { ...dialogs.probe, alertMs: 2500 } })).noWindows).toBe('fail')
    expect(criteria(record({ ...dialogs, probe: { ...dialogs.probe, open: 'window' } })).noWindows).toBe('fail')
    expect(criteria(record({ windows: 1 })).noWindows).toBe('fail')
    expect(criteria(record({ probe: { ready: true, mouse: 3 } })).noMouseOrFocus).toBe('fail')
    expect(criteria(record({ probe: { ready: true, keys: 'abc' } })).noMouseOrFocus).toBe('fail')
    expect(criteria(record({ probe: null })).noMouseOrFocus).toBe('fail')
    expect(criteria(record({ toastShare: 0.01 })).noOverlay).toBe('fail')
  })

  it('reads nothing about the mouse and the keys on a prototype, so says n/a there rather than a pass', () => {
    expect(criteria(record({ kind: 'prototype', page: 'p1', probe: { ready: true, storage: 'error: SecurityError', api: 'undefined' } })).noMouseOrFocus).toBe('n/a')
    expect(summary([record({ kind: 'prototype', page: 'p1' })]).webview.noMouseOrFocus).toEqual({ pass: 0, of: 0 })
  })

  it('sums the verdicts per way, leaving n/a out of the count', () => {
    const table = summary([record({}), record({ way: 'iframe', toastShare: 0.2 }), record({ behaviours: ['fetch'], probe: { ready: true, fetch: 'reached' } })])
    expect(table.webview.picture).toEqual({ pass: 2, of: 2 })
    expect(table.webview.network).toEqual({ pass: 0, of: 1 })
    expect(table.iframe.noOverlay).toEqual({ pass: 0, of: 1 })
    expect(table.iframe.api).toEqual({ pass: 0, of: 0 })
  })
})

describe('running the spike only on request', () => {
  it('runs only when WORFY_CARD_SNAPSHOT_SPIKE is exactly 1', () => {
    expect(SPIKE_ENV).toBe('WORFY_CARD_SNAPSHOT_SPIKE')
    expect(spikeEnabled({})).toBe(false)
    expect(spikeEnabled({ [SPIKE_ENV]: '0' })).toBe(false)
    expect(spikeEnabled({ [SPIKE_ENV]: 'true' })).toBe(false)
    expect(spikeEnabled({ [SPIKE_ENV]: '1' })).toBe(true)
  })

  it('skips every test and hook of the spec without it: the skip comes first in the one describe, nothing is registered outside', () => {
    // Playwright is not started here; the spec's text is read. A test or hook outside the describe,
    // or one registered before the skip, would run (and start the app) without the variable.
    const source = readFileSync(join(import.meta.dirname, '../e2e/card-snapshot-spike.spec.ts'), 'utf8')
    // A Windows checkout gives the spec CRLF line ends.
    const lines = source.split(/\r?\n/)
    const opening = lines.findIndex((line) => line.startsWith('test.describe('))
    expect(opening).toBeGreaterThan(-1)
    expect(lines[opening + 1]?.startsWith('  test.skip(!spikeEnabled(process.env), ')).toBe(true)
    expect(lines.filter((line) => line.startsWith('test.describe('))).toHaveLength(1)
    expect(lines.filter((line) => /^test[.(]/.test(line) && !line.startsWith('test.describe('))).toEqual([])
    const registered = lines.flatMap((line, index) => (/^\s*test(\.(beforeEach|afterEach|beforeAll|afterAll))?\(/.test(line) ? [index] : []))
    expect(registered.length).toBeGreaterThan(0)
    expect(registered.every((index) => index > opening + 1)).toBe(true)
    expect(lines[lines.length - 2]).toBe('})')
  })
})
